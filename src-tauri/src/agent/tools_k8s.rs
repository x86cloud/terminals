use async_trait::async_trait;
use chrono::Utc;
use serde_json::{json, Map, Value};
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tauri::Emitter;
use uuid::Uuid;

use crate::agent::approval::{authorize_k8s_exec, authorize_k8s_yaml};
use crate::agent::model::ModelProfile;
use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::tools_ssh::truncate_head_tail;
use crate::agent::AgentRuntime;
use crate::container::k8s::manager::K8sManager;
use crate::container::k8s::utils::parse_yaml_resource_summaries;
use crate::core::{K8sOrchestrationRecord, Store};

const MAX_K8S_LOG_CHARS: usize = 14_000;
const MAX_K8S_YAML_CHARS: usize = 16_000;
const MAX_K8S_EXEC_STDOUT_CHARS: usize = 12_000;
const MAX_K8S_EXEC_STDERR_CHARS: usize = 4_000;
const MAX_K8S_YAML_PREVIEW_CHARS: usize = 1_200;
const MAX_K8S_LIST_PAGE_BYTES: usize = 24_000;

fn redact_secret_json(val: Value) -> Value {
    match val {
        Value::Array(items) => Value::Array(items.into_iter().map(redact_secret_json).collect()),
        Value::Object(mut map) => {
            for key in ["data", "stringData", "string_data"] {
                if let Some(v) = map.get_mut(key) {
                    if let Value::Object(data_map) = v {
                        let keys: Vec<String> = data_map.keys().cloned().collect();
                        let mut redacted = Map::new();
                        for k in keys {
                            redacted.insert(k, Value::String("[REDACTED]".to_string()));
                        }
                        *v = Value::Object(redacted);
                    }
                }
            }
            Value::Object(map)
        }
        other => other,
    }
}

fn sanitize_resource(doc: &mut Value) {
    if let Some(annotations) = doc.pointer_mut("/metadata/annotations").and_then(Value::as_object_mut) {
        annotations.remove("kubectl.kubernetes.io/last-applied-configuration");
    }
    if doc["kind"].as_str().is_some_and(|s| s.eq_ignore_ascii_case("Secret")) {
        // Annotations and arbitrary extension fields can also contain copies of the secret.
        let keys: Vec<_> = ["data", "stringData", "string_data"].iter()
            .filter_map(|key| doc.get(*key)?.as_object())
            .flat_map(|m| m.keys().cloned()).collect();
        *doc = json!({
            "apiVersion":doc["apiVersion"], "kind":"Secret", "type":doc["type"],
            "metadata":{"namespace":doc["metadata"]["namespace"], "name":doc["metadata"]["name"]},
            "keys":keys, "redacted":true,
        });
    } else if let Some(items) = doc.get_mut("items").and_then(Value::as_array_mut) {
        for item in items { sanitize_resource(item); }
    }
}

fn redact_secret_yaml(text: &str) -> Result<String, String> {
    use serde::Deserialize;
    let mut out = Vec::new();
    for document in serde_yaml::Deserializer::from_str(text) {
        let mut doc = Value::deserialize(document)
            .map_err(|_| "YAML 无法安全解析，已省略原文")?;
        if doc.is_null() { continue; }
        if !doc.is_object() { return Err("资源格式无效，已省略原文".into()); }
        sanitize_resource(&mut doc);
        out.push(serde_yaml::to_string(&doc).map_err(|_| "YAML 序列化失败")?);
    }
    Ok(out.join("---\n"))
}

// Keep pagination metadata available instead of truncating JSON in the observation layer.
fn resource_page(action: &str, mut items: Vec<Value>, args: &Value) -> Value {
    let name = args["name"].as_str().unwrap_or("").trim();
    if !name.is_empty() {
        items.retain(|it| it["name"].as_str() == Some(name));
    }
    let offset = args["offset"].as_u64().unwrap_or(0) as usize;
    let limit = args["limit"].as_u64().unwrap_or(50).clamp(1, 100) as usize;
    let total = items.len();
    let mut page = Vec::new();
    let mut remaining = MAX_K8S_LIST_PAGE_BYTES;
    for item in items.into_iter().skip(offset).take(limit) {
        let bytes = item.to_string().len() + 1;
        if bytes > remaining {
            if page.is_empty() {
                page.push(json!({"name":item["name"],"namespace":item["namespace"],"detailOmitted":true}));
            }
            break;
        }
        remaining -= bytes;
        page.push(item);
    }
    let next = offset + page.len();
    json!({
        "action":action, "total":total, "offset":offset,
        "nextOffset":(next < total).then_some(next), "items":page,
    })
}

/// Read-only Kubernetes cluster & resource inspection tool.
pub struct K8sCliTool {
    pub server_id: String,
    pub k8s: Arc<K8sManager>,
}

#[async_trait]
impl AgentTool for K8sCliTool {
    fn name(&self) -> &str {
        "k8s_cli"
    }

    fn description(&self) -> &str {
        "Read-only Kubernetes cluster and resource inspection tool (nodes, namespaces, pods, deployments, services, ingresses, configmaps, secrets metadata, pvcs, pod logs, resource YAML). Follow nextOffset for list pages. Use yaml for omitted details. Auto-allowed."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["overview", "nodes", "namespaces", "pods", "deployments", "services", "ingresses", "configmaps", "secrets", "pvcs", "logs", "yaml"],
                    "description": "Inspection action to execute."
                },
                "namespace": {
                    "type": "string",
                    "description": "Kubernetes namespace. Defaults to the connection's default namespace (or all namespaces if omitted where supported)."
                },
                "name": {
                    "type": "string",
                    "description": "Pod name for logs, resource name for yaml, or exact name filter for lists."
                },
                "kind": {
                    "type": "string",
                    "description": "Resource kind for action='yaml', e.g. 'Pod', 'Deployment', 'Service', 'Ingress', 'ConfigMap', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob', 'PersistentVolumeClaim'."
                },
                "container": {
                    "type": "string",
                    "description": "Optional container name when fetching pod logs."
                },
                "limit": {"type":"integer", "minimum":1, "maximum":100, "description":"Page size for lists, default 50."},
                "offset": {"type":"integer", "minimum":0, "description":"Start of the next list page."},
                "tail": {
                    "type": "integer",
                    "description": "Number of tail log lines to fetch (default 200, max 1000)."
                }
            },
            "required": ["action"]
        })
    }

    async fn execute(&self, _ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = match serde_json::from_str(arguments) {
            Ok(v) => v,
            Err(e) => return ToolResult::err(format!("Invalid arguments: {}", e)),
        };
        let action = args.get("action").and_then(|v| v.as_str()).unwrap_or("").trim();
        let cli = match self.k8s.get_client(&self.server_id).await {
            Ok(c) => c,
            Err(e) => return ToolResult::err(e),
        };
        let ns_arg = args.get("namespace").and_then(|v| v.as_str()).unwrap_or("").trim();
        let ns = if ns_arg.is_empty() {
            if cli.default_namespace.trim().is_empty() {
                "default".to_string()
            } else {
                cli.default_namespace.clone()
            }
        } else {
            ns_arg.to_string()
        };

        let val_res: Result<Value, String> = match action {
            "overview" => cli.get_overview().await.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
            "nodes" => cli.list_nodes().await.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
            "namespaces" => cli.list_namespaces().await.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
            "pods" => cli.list_pods(&ns).await.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
            "deployments" => cli.list_deployments(&ns).await.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
            "services" => cli.list_services(&ns).await.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
            "ingresses" => cli.list_ingresses(&ns).await.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
            "configmaps" => cli.list_config_maps(&ns).await.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
            "secrets" => cli
                .list_secrets(&ns)
                .await
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
                .map(redact_secret_json),
            "pvcs" => cli.list_pvcs(&ns).await.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
            "logs" => {
                let pod = args.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
                if pod.is_empty() {
                    return ToolResult::err("name (pod name) is required for action='logs'");
                }
                let container = args
                    .get("container")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                let tail = args.get("tail").and_then(|v| v.as_i64()).unwrap_or(200).clamp(1, 1000);
                match cli
                    .get_pod_logs(&ns, pod, container.as_deref().unwrap_or(""), tail, true)
                    .await
                {
                    Ok(logs) => {
                        let (clipped, truncated) = truncate_head_tail(&logs, MAX_K8S_LOG_CHARS);
                        Ok(json!({
                            "namespace": ns,
                            "pod": pod,
                            "container": container,
                            "tail": tail,
                            "truncated": truncated,
                            "logs": clipped,
                        }))
                    }
                    Err(e) => Err(e),
                }
            }
            "yaml" => {
                let kind = args.get("kind").and_then(|v| v.as_str()).unwrap_or("").trim();
                let name = args.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
                if kind.is_empty() || name.is_empty() {
                    return ToolResult::err("kind and name are required for action='yaml'");
                }
                match cli.get_resource_yaml(kind, &ns, name).await {
                    Ok(raw) => {
                        let safe_yaml = match redact_secret_yaml(&raw) {
                            Ok(yaml) => yaml,
                            Err(err) => return ToolResult::err(err),
                        };
                        let (clipped, truncated) = truncate_head_tail(&safe_yaml, MAX_K8S_YAML_CHARS);
                        Ok(json!({
                            "kind": kind,
                            "namespace": ns,
                            "name": name,
                            "truncated": truncated,
                            "yaml": clipped,
                        }))
                    }
                    Err(e) => Err(e),
                }
            }
            other => Err(format!("Unsupported action: {}", other)),
        };

        match val_res {
            Ok(Value::Array(items)) => ToolResult::success(resource_page(action, items, &args)),
            Ok(v) => ToolResult::success(v),
            Err(e) => ToolResult::err(e),
        }
    }
}

/// Non-interactive Pod command execution tool via K8s Exec WebSocket.
pub struct K8sExecTool {
    pub server_id: String,
    pub k8s: Arc<K8sManager>,
    pub runtime: Arc<AgentRuntime>,
    pub main_profile: ModelProfile,
    pub user_goal: String,
    pub plan_summary: Arc<RwLock<String>>,
}

#[async_trait]
impl AgentTool for K8sExecTool {
    fn name(&self) -> &str {
        "k8s_exec"
    }

    fn description(&self) -> &str {
        "Execute a non-interactive command inside a Kubernetes Pod container via WebSocket exec. Subject to dual-layer risk approval."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "pod": {
                    "type": "string",
                    "description": "Target Pod name."
                },
                "namespace": {
                    "type": "string",
                    "description": "Pod namespace (defaults to cluster default namespace)."
                },
                "container": {
                    "type": "string",
                    "description": "Optional container name if the Pod has multiple containers."
                },
                "command": {
                    "type": "string",
                    "description": "Shell command to run inside the container."
                },
                "reason": {
                    "type": "string",
                    "description": "Short explanation of why this command is needed."
                },
                "risk_self": {
                    "type": "string",
                    "enum": ["read", "modify", "danger"],
                    "description": "Self-assessed risk level."
                },
                "timeout_sec": {
                    "type": "integer",
                    "description": "Timeout in seconds (default 30, range 5-120)."
                }
            },
            "required": ["pod", "command", "reason"]
        })
    }

    async fn execute(&self, ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = match serde_json::from_str(arguments) {
            Ok(v) => v,
            Err(e) => return ToolResult::err(format!("Invalid arguments: {}", e)),
        };
        let pod = args.get("pod").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let command = args.get("command").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let reason = args.get("reason").and_then(|v| v.as_str()).unwrap_or("执行 Pod 命令").trim().to_string();
        let risk_self = args.get("risk_self").and_then(|v| v.as_str()).unwrap_or("modify");
        if pod.is_empty() || command.is_empty() {
            return ToolResult::err("pod and command are required");
        }

        let cli = match self.k8s.get_client(&self.server_id).await {
            Ok(c) => c,
            Err(e) => return ToolResult::err(e),
        };
        let ns_arg = args.get("namespace").and_then(|v| v.as_str()).unwrap_or("").trim();
        let namespace = if ns_arg.is_empty() {
            if cli.default_namespace.trim().is_empty() {
                "default".to_string()
            } else {
                cli.default_namespace.clone()
            }
        } else {
            ns_arg.to_string()
        };
        let container = args
            .get("container")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let timeout_sec = args.get("timeout_sec").and_then(|v| v.as_u64()).unwrap_or(30).clamp(5, 120);

        let plan_summary = self.plan_summary.read().map(|g| g.clone()).unwrap_or_default();
        if let Err(e) = authorize_k8s_exec(
            &self.runtime,
            &self.main_profile,
            &self.user_goal,
            &plan_summary,
            &self.server_id,
            &namespace,
            &pod,
            &command,
            &reason,
            risk_self,
            ctx,
        )
        .await
        {
            return ToolResult::err(e);
        }

        if ctx.cancel.is_cancelled() {
            return ToolResult::err("Pod 命令执行已取消");
        }

        let exec_res = tokio::select! {
            _ = ctx.cancel.cancelled() => return ToolResult::err("Pod 命令执行已取消"),
            res = cli.exec_command_non_interactive(
                &namespace,
                &pod,
                container.as_deref().unwrap_or(""),
                &command,
                Duration::from_secs(timeout_sec),
            ) => res,
        };

        match exec_res {
            Ok((stdout, stderr, exit_code)) => {
                let timed_out = exit_code == 124 && stderr.contains("[Execution timed out after ");
                let (out_clip, out_trunc) = truncate_head_tail(&stdout, MAX_K8S_EXEC_STDOUT_CHARS);
                let (err_clip, mut err_trunc) =
                    truncate_head_tail(&stderr, MAX_K8S_EXEC_STDERR_CHARS);
                if timed_out {
                    let mut warn_stderr = err_clip;
                    warn_stderr.push_str(
                        "\n[远端 Pod 命令执行超时，进程可能仍在运行，请先核对 Pod 状态后再重试。]",
                    );
                    let (final_err, final_trunc) =
                        truncate_head_tail(&warn_stderr, MAX_K8S_EXEC_STDERR_CHARS);
                    err_trunc = err_trunc || final_trunc;
                    return ToolResult {
                        ok: false,
                        data: json!({
                            "namespace": namespace,
                            "pod": pod,
                            "container": container,
                            "exitCode": Value::Null,
                            "stdout": out_clip,
                            "stderr": final_err,
                            "truncated": out_trunc || err_trunc,
                            "outcomeUnknown": true,
                        }),
                        error: Some(format!(
                            "Pod 命令执行超时 ({}s)，远端进程可能仍在运行，执行结果未知，请先核对状态",
                            timeout_sec
                        )),
                    };
                }
                let val = json!({
                    "namespace": namespace,
                    "pod": pod,
                    "container": container,
                    "exitCode": exit_code,
                    "stdout": out_clip,
                    "stderr": err_clip,
                    "truncated": out_trunc || err_trunc,
                    "outcomeUnknown": false,
                });
                ToolResult::process_result(val)
            }
            Err(e) => ToolResult::err(e),
        }
    }
}

/// Kubernetes YAML orchestration tool with persistent audit trail in Store (`K8sOrchestrationRecord`).
/// Both resource creation (`apply`) and deletion (`delete`) go through YAML records so deletions preserve full YAML history (`status = "not_deployed"`).
pub struct K8sYamlTool {
    pub server_id: String,
    pub k8s: Arc<K8sManager>,
    pub store: Arc<Store>,
    pub runtime: Arc<AgentRuntime>,
    pub main_profile: ModelProfile,
    pub user_goal: String,
    pub plan_summary: Arc<RwLock<String>>,
}

#[async_trait]
impl AgentTool for K8sYamlTool {
    fn name(&self) -> &str {
        "k8s_yaml"
    }

    fn description(&self) -> &str {
        "Manage Kubernetes YAML orchestrations (list, apply, delete) synchronized with the UI YAML Orchestration tab. Every create/update ('apply') and deletion ('delete') persists a YAML audit record in Store; deleting marks the record 'not_deployed' while keeping its YAML snapshot for audit and redeploy."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["list", "apply", "delete"],
                    "description": "Action: list saved YAML orchestration records, apply YAML to create/update resources, or delete resources using YAML/record/live resource snapshot."
                },
                "record_id": {
                    "type": "string",
                    "description": "Optional orchestration record ID (to update/redeploy on apply or delete an existing record)."
                },
                "name": {
                    "type": "string",
                    "description": "Orchestration record name (or resource name when deleting a live resource without yaml_content/record_id)."
                },
                "kind": {
                    "type": "string",
                    "description": "Resource kind (used when action='delete' targets an existing cluster resource without yaml_content or record_id, to snapshot its YAML before deletion)."
                },
                "namespace": {
                    "type": "string",
                    "description": "Target namespace (defaults to cluster default namespace)."
                },
                "yaml_content": {
                    "type": "string",
                    "description": "Multi-document or single-document Kubernetes YAML manifest."
                },
                "reason": {
                    "type": "string",
                    "description": "Short explanation for approval and audit trail."
                }
            },
            "required": ["action"]
        })
    }

    async fn execute(&self, ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = match serde_json::from_str(arguments) {
            Ok(v) => v,
            Err(e) => return ToolResult::err(format!("Invalid arguments: {}", e)),
        };
        let action = args.get("action").and_then(|v| v.as_str()).unwrap_or("").trim();

        if action == "list" {
            let records = self.store.list_k8s_orchestration_records(&self.server_id);
            let items: Vec<Value> = records
                .into_iter()
                .map(|r| {
                    json!({
                        "id": r.id,
                        "name": r.name,
                        "namespace": r.namespace,
                        "status": r.status,
                        "resourcesSummary": r.resources_summary,
                        "resources": r.resources,
                        "updatedAt": r.updated_at,
                        "yamlPreview": truncate_head_tail(&redact_secret_yaml(&r.yaml_content).unwrap_or_else(|e| e), MAX_K8S_YAML_PREVIEW_CHARS).0,
                    })
                })
                .collect();
            return ToolResult::success(json!({
                "count": items.len(),
                "records": items,
            }));
        }

        let cli = match self.k8s.get_client(&self.server_id).await {
            Ok(c) => c,
            Err(e) => return ToolResult::err(e),
        };
        let default_ns = if cli.default_namespace.trim().is_empty() {
            "default".to_string()
        } else {
            cli.default_namespace.clone()
        };

        let record_id_arg = args.get("record_id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let name_arg = args.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let kind_arg = args.get("kind").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let ns_arg = args.get("namespace").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let yaml_arg = args.get("yaml_content").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let reason = args
            .get("reason")
            .and_then(|v| v.as_str())
            .unwrap_or(if action == "delete" { "删除 Kubernetes 资源" } else { "部署 Kubernetes YAML" })
            .trim()
            .to_string();
        let plan_summary = self.plan_summary.read().map(|g| g.clone()).unwrap_or_default();

        match action {
            "apply" => {
                let existing = if !record_id_arg.is_empty() {
                    self.store.get_k8s_orchestration_record(&record_id_arg)
                } else {
                    None
                };
                let yaml_content = if !yaml_arg.trim().is_empty() {
                    yaml_arg
                } else if let Some(ref r) = existing {
                    r.yaml_content.clone()
                } else {
                    return ToolResult::err("yaml_content is required for action='apply'");
                };

                let (resources, resources_summary) = parse_yaml_resource_summaries(&yaml_content);
                if resources.is_empty() {
                    return ToolResult::err("yaml_content does not contain any valid Kubernetes resource");
                }
                let ns = if !ns_arg.is_empty() {
                    ns_arg
                } else if let Some(ref r) = existing {
                    r.namespace.clone()
                } else if !resources[0].namespace.is_empty() {
                    resources[0].namespace.clone()
                } else {
                    default_ns
                };
                let rec_name = if !name_arg.is_empty() {
                    name_arg
                } else if let Some(ref r) = existing {
                    r.name.clone()
                } else {
                    format!("{}-{}", resources[0].kind.to_ascii_lowercase(), resources[0].name)
                };

                if let Err(e) = authorize_k8s_yaml(
                    &self.runtime,
                    &self.main_profile,
                    &self.user_goal,
                    &plan_summary,
                    &self.server_id,
                    "apply",
                    &rec_name,
                    &ns,
                    Some(&yaml_content),
                    &reason,
                    ctx,
                )
                .await
                {
                    return ToolResult::err(e);
                }

                let results = match cli.apply_yaml(&yaml_content).await {
                    Ok(r) => r,
                    Err(e) => return ToolResult::err(e),
                };

                let failed_items: Vec<String> = results
                    .iter()
                    .filter(|r| r.action == "failed")
                    .map(|r| {
                        let target = if r.namespace.is_empty() {
                            format!("{}/{}", r.kind, r.name)
                        } else {
                            format!("{}/{}/{}", r.namespace, r.kind, r.name)
                        };
                        format!("{}: {}", target, r.message)
                    })
                    .collect();
                let succeeded_count = results
                    .iter()
                    .filter(|r| r.action == "created" || r.action == "configured")
                    .count();
                let apply_status = if results.is_empty() || (failed_items.len() == results.len()) {
                    "failed"
                } else if !failed_items.is_empty() {
                    "partial"
                } else {
                    "deployed"
                };

                let now = Utc::now().to_rfc3339();
                let record = if let Some(mut rec) = existing {
                    rec.name = rec_name;
                    rec.namespace = ns;
                    rec.yaml_content = yaml_content;
                    rec.status = apply_status.to_string();
                    rec.resources = resources;
                    rec.resources_summary = resources_summary;
                    rec.updated_at = now;
                    rec
                } else {
                    K8sOrchestrationRecord {
                        id: Uuid::new_v4().to_string(),
                        server_id: self.server_id.clone(),
                        name: rec_name,
                        namespace: ns,
                        yaml_content,
                        status: apply_status.to_string(),
                        resources,
                        resources_summary,
                        created_at: now.clone(),
                        updated_at: now,
                    }
                };
                let saved = match self.store.save_k8s_orchestration_record(record) {
                    Ok(s) => s,
                    Err(e) => return ToolResult::err(format!("YAML apply finished (status={}), but failed to persist audit record: {}", apply_status, e)),
                };
                if succeeded_count > 0 {
                    if let Some(app) = ctx.app.as_ref() {
                        let _ = app.emit(
                            "k8s:mutate",
                            json!({
                                "serverId": self.server_id,
                                "action": "apply",
                                "recordId": saved.id,
                            }),
                        );
                    }
                }
                let payload = json!({
                    "action": "apply",
                    "status": apply_status,
                    "succeededCount": succeeded_count,
                    "failedCount": failed_items.len(),
                    "record": {
                        "id": saved.id,
                        "name": saved.name,
                        "namespace": saved.namespace,
                        "status": saved.status,
                        "resourcesSummary": saved.resources_summary,
                        "updatedAt": saved.updated_at,
                    },
                    "results": serde_json::to_value(results).unwrap_or(Value::Null),
                });
                if !failed_items.is_empty() || succeeded_count == 0 {
                    let msg = if failed_items.is_empty() {
                        "YAML 未包含可应用的有效资源".to_string()
                    } else if succeeded_count > 0 {
                        format!("部分 Kubernetes 资源应用失败: {}", failed_items.join("; "))
                    } else {
                        format!("Kubernetes 资源应用失败: {}", failed_items.join("; "))
                    };
                    ToolResult {
                        ok: false,
                        data: payload,
                        error: Some(msg),
                    }
                } else {
                    ToolResult::success(payload)
                }
            }
            "delete" => {
                let mut existing = if !record_id_arg.is_empty() {
                    self.store.get_k8s_orchestration_record(&record_id_arg)
                } else {
                    None
                };
                if existing.is_none() && !name_arg.is_empty() {
                    existing = self
                        .store
                        .list_k8s_orchestration_records(&self.server_id)
                        .into_iter()
                        .find(|r| r.name == name_arg && r.status == "deployed");
                }

                let ns = if !ns_arg.is_empty() {
                    ns_arg
                } else if let Some(ref r) = existing {
                    r.namespace.clone()
                } else {
                    default_ns
                };

                // Resolve full YAML snapshot (from record, direct yaml_content, or live cluster fetch)
                let yaml_snapshot = if !yaml_arg.trim().is_empty() {
                    yaml_arg
                } else if let Some(ref r) = existing {
                    r.yaml_content.clone()
                } else if !kind_arg.is_empty() && !name_arg.is_empty() {
                    match cli.get_resource_yaml(&kind_arg, &ns, &name_arg).await {
                        Ok(y) => y,
                        Err(e) => return ToolResult::err(format!("Failed to snapshot live YAML before deletion: {}", e)),
                    }
                } else {
                    return ToolResult::err("Provide record_id, yaml_content, or (kind + name) to delete and keep YAML audit trail");
                };

                let (resources, resources_summary) = parse_yaml_resource_summaries(&yaml_snapshot);
                let rec_name = if !name_arg.is_empty() {
                    name_arg
                } else if let Some(ref r) = existing {
                    r.name.clone()
                } else if let Some(first) = resources.first() {
                    format!("{}-{}", first.kind.to_ascii_lowercase(), first.name)
                } else {
                    "k8s-delete".to_string()
                };

                if let Err(e) = authorize_k8s_yaml(
                    &self.runtime,
                    &self.main_profile,
                    &self.user_goal,
                    &plan_summary,
                    &self.server_id,
                    "delete",
                    &rec_name,
                    &ns,
                    Some(&yaml_snapshot),
                    &reason,
                    ctx,
                )
                .await
                {
                    return ToolResult::err(e);
                }

                let results = match cli.delete_yaml(&yaml_snapshot).await {
                    Ok(r) => r,
                    Err(e) => return ToolResult::err(e),
                };

                let failed_items: Vec<String> = results
                    .iter()
                    .filter(|r| r.action == "failed")
                    .map(|r| {
                        let target = if r.namespace.is_empty() {
                            format!("{}/{}", r.kind, r.name)
                        } else {
                            format!("{}/{}/{}", r.namespace, r.kind, r.name)
                        };
                        format!("{}: {}", target, r.message)
                    })
                    .collect();
                let succeeded_count = results
                    .iter()
                    .filter(|r| r.action == "deleted" || r.action == "not_found")
                    .count();
                let delete_status = if !failed_items.is_empty() {
                    if succeeded_count > 0 {
                        "partial"
                    } else {
                        "failed"
                    }
                } else {
                    "not_deployed"
                };

                let now = Utc::now().to_rfc3339();
                // Keep the orchestration record in Store for full audit trail & 1-click redeploy.
                let record = if let Some(mut rec) = existing {
                    rec.status = delete_status.to_string();
                    rec.yaml_content = yaml_snapshot;
                    if !resources.is_empty() {
                        rec.resources = resources;
                        rec.resources_summary = resources_summary;
                    }
                    rec.updated_at = now;
                    rec
                } else {
                    K8sOrchestrationRecord {
                        id: Uuid::new_v4().to_string(),
                        server_id: self.server_id.clone(),
                        name: rec_name,
                        namespace: ns,
                        yaml_content: yaml_snapshot,
                        status: delete_status.to_string(),
                        resources,
                        resources_summary,
                        created_at: now.clone(),
                        updated_at: now,
                    }
                };
                let saved = match self.store.save_k8s_orchestration_record(record) {
                    Ok(s) => s,
                    Err(e) => return ToolResult::err(format!("YAML delete finished (status={}), but failed to persist audit record: {}", delete_status, e)),
                };
                if succeeded_count > 0 {
                    if let Some(app) = ctx.app.as_ref() {
                        let _ = app.emit(
                            "k8s:mutate",
                            json!({
                                "serverId": self.server_id,
                                "action": "delete",
                                "recordId": saved.id,
                            }),
                        );
                    }
                }
                let payload = json!({
                    "action": "delete",
                    "status": delete_status,
                    "succeededCount": succeeded_count,
                    "failedCount": failed_items.len(),
                    "record": {
                        "id": saved.id,
                        "name": saved.name,
                        "namespace": saved.namespace,
                        "status": saved.status,
                        "resourcesSummary": saved.resources_summary,
                        "updatedAt": saved.updated_at,
                    },
                    "results": serde_json::to_value(results).unwrap_or(Value::Null),
                });
                if !failed_items.is_empty() {
                    let msg = if succeeded_count > 0 {
                        format!("部分 Kubernetes 资源删除失败: {}", failed_items.join("; "))
                    } else {
                        format!("Kubernetes 资源删除失败: {}", failed_items.join("; "))
                    };
                    ToolResult {
                        ok: false,
                        data: payload,
                        error: Some(msg),
                    }
                } else {
                    ToolResult::success(payload)
                }
            }
            other => ToolResult::err(format!("Unsupported action: {}", other)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_values_and_last_applied_yaml_never_reach_previews() {
        let yaml = "kind: Secret\nmetadata:\n  name: demo\n  annotations:\n    kubectl.kubernetes.io/last-applied-configuration: hidden-copy\ndata:\n  password: hidden-data\nstringData:\n  token: hidden-token";
        let safe = redact_secret_yaml(yaml).unwrap();
        assert!(safe.contains("password") && safe.contains("token"));
        assert!(!safe.contains("hidden"));
        assert!(redact_secret_yaml("kind: Secret\ndata: [").is_err());
    }

    #[test]
    fn paging_respects_filters_and_makes_progress_on_large_items() {
        let rows = vec![json!({"name":"one","value":"x".repeat(40000)}),json!({"name":"two"})];
        let page = resource_page("pods",rows.clone(),&json!({}));
        assert_eq!(page["nextOffset"],1);
        assert_eq!(page["items"][0]["detailOmitted"],true);
        let rest = resource_page("pods",rows.clone(),&json!({"offset":1}));
        assert_eq!(rest["items"][0]["name"],"two");
        assert!(rest["nextOffset"].is_null());
        assert_eq!(resource_page("pods",rows,&json!({"name":"two"}))["total"],1);
    }
}
