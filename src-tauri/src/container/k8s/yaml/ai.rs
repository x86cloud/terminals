use crate::agent::model::{stream_chat_turn, ChatMessage};
use crate::container::k8s::manager::K8sClient;
use crate::container::k8s::utils::{parse_yaml_documents, parse_yaml_resource_summaries, str_at};
use crate::AppState;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::BTreeSet;
use tauri::{AppHandle, Emitter, State};

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct K8sAiGenerateYamlReq {
    pub request_id: String,
    pub server_id: String,
    pub namespace: String,
    pub prompt: String,
    pub selected_kinds: Vec<String>,
    pub selected_config_maps: Vec<String>,
    pub selected_secrets: Vec<String>,
    pub selected_pvcs: Vec<String>,
    pub mode: String, // "create" | "modify"
    pub current_yaml: String,
    pub current_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct K8sAiYamlResult {
    pub stack_name: String,
    pub yaml_content: String,
}

fn sanitize_k8s_stack_name(raw: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in raw.trim().to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if (ch == '-' || ch == '_' || ch == ' ') && !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
        if out.len() >= 63 {
            break;
        }
    }
    out.trim_matches('-').to_string()
}

async fn collect_k8s_context(
    cli: &K8sClient,
    ns: &str,
    req: &K8sAiGenerateYamlReq,
) -> String {
    let cluster_version = match cli.get_json("/version").await {
        Ok(ver) => str_at(&ver, &["gitVersion"]).unwrap_or_else(|| "unknown".to_string()),
        Err(_) => "unknown".to_string(),
    };

    let cm_section = if req.selected_config_maps.is_empty() {
        "（未选择已有 ConfigMap）".to_string()
    } else {
        let all_cms = cli.list_config_maps(ns).await.unwrap_or_default();
        let mut lines = Vec::new();
        for name in &req.selected_config_maps {
            if let Some(info) = all_cms.iter().find(|c| &c.name == name) {
                let mut keys: Vec<&str> = info.data.keys().map(|s| s.as_str()).collect();
                keys.sort_unstable();
                lines.push(format!(
                    "- ConfigMap `{}` (ns: {}, keys: [{}])",
                    info.name,
                    info.namespace,
                    keys.join(", ")
                ));
            } else {
                lines.push(format!("- ConfigMap `{}` (ns: {})", name, ns));
            }
        }
        lines.join("\n")
    };

    let secret_section = if req.selected_secrets.is_empty() {
        "（未选择已有 Secret）".to_string()
    } else {
        let all_secs = cli.list_secrets(ns).await.unwrap_or_default();
        let mut lines = Vec::new();
        for name in &req.selected_secrets {
            if let Some(info) = all_secs.iter().find(|s| &s.name == name) {
                lines.push(format!(
                    "- Secret `{}` (ns: {}, type: {}, keys: [{}])",
                    info.name,
                    info.namespace,
                    if info.secret_type.is_empty() {
                        "Opaque"
                    } else {
                        &info.secret_type
                    },
                    info.keys.join(", ")
                ));
            } else {
                lines.push(format!("- Secret `{}` (ns: {})", name, ns));
            }
        }
        lines.join("\n")
    };

    let pvc_section = if req.selected_pvcs.is_empty() {
        "（未选择已有 PVC）".to_string()
    } else {
        let all_pvcs = cli.list_pvcs(ns).await.unwrap_or_default();
        let mut lines = Vec::new();
        for name in &req.selected_pvcs {
            if let Some(info) = all_pvcs.iter().find(|p| &p.name == name) {
                lines.push(format!(
                    "- PVC `{}` (ns: {}, capacity: {}, accessModes: [{}], storageClass: {}, status: {})",
                    info.name,
                    info.namespace,
                    if info.capacity.is_empty() { "-" } else { &info.capacity },
                    info.access_modes.join(", "),
                    if info.storage_class.is_empty() { "-" } else { &info.storage_class },
                    info.status
                ));
            } else {
                lines.push(format!("- PVC `{}` (ns: {})", name, ns));
            }
        }
        lines.join("\n")
    };

    let sc_section = match cli.get_json("/apis/storage.k8s.io/v1/storageclasses").await {
        Ok(v) => {
            let mut classes = Vec::new();
            if let Some(items) = v.get("items").and_then(|x| x.as_array()) {
                for sc in items {
                    let name = str_at(sc, &["metadata", "name"]).unwrap_or_default();
                    if name.is_empty() {
                        continue;
                    }
                    let provisioner = str_at(sc, &["provisioner"]).unwrap_or_default();
                    let is_default = str_at(
                        sc,
                        &[
                            "metadata",
                            "annotations",
                            "storageclass.kubernetes.io/is-default-class",
                        ],
                    )
                    .map(|val| val == "true")
                    .unwrap_or(false);
                    if is_default {
                        classes.push(format!("{} (default, {})", name, provisioner));
                    } else {
                        classes.push(format!("{} ({})", name, provisioner));
                    }
                }
            }
            if classes.is_empty() {
                "（未探测到 StorageClass）".to_string()
            } else {
                classes.join(", ")
            }
        }
        Err(_) => "（未能获取 StorageClass 列表）".to_string(),
    };

    let mut used_node_ports = BTreeSet::new();
    if let Ok(svcs) = cli.list_services("_all").await {
        for svc in svcs {
            for p_str in svc.ports {
                if let Some((_, right)) = p_str.split_once(':') {
                    let np_str = right.split('/').next().unwrap_or("");
                    if let Ok(np) = np_str.parse::<i32>() {
                        if np > 0 {
                            used_node_ports.insert(np);
                        }
                    }
                }
            }
        }
    }
    let node_port_section = if used_node_ports.is_empty() {
        "（集群当前暂无已占用的 NodePort）".to_string()
    } else {
        used_node_ports
            .into_iter()
            .take(60)
            .map(|p| p.to_string())
            .collect::<Vec<_>>()
            .join(", ")
    };

    let kinds_section = if req.selected_kinds.is_empty() {
        "（未指定，请根据需求描述自动推断并生成最合适的资源组合）".to_string()
    } else {
        req.selected_kinds.join(", ")
    };

    format!(
        "【集群版本】{}\n【目标命名空间】{}\n\n\
        【目标生成资源类型 (Resource Kinds)】\n{}\n\n\
        【选中的已有 ConfigMap（仅键名）】\n{}\n\n\
        【选中的已有 Secret（脱敏，仅类型与键名）】\n{}\n\n\
        【选中的已有 PVC】\n{}\n\n\
        【集群可用 StorageClass】\n{}\n\n\
        【集群已被占用的 NodePort（若生成 NodePort Service 请避开这些端口）】\n{}",
        cluster_version,
        ns,
        kinds_section,
        cm_section,
        secret_section,
        pvc_section,
        sc_section,
        node_port_section
    )
}

fn parse_ai_k8s_output(raw: &str, streaming: bool) -> (Option<String>, String) {
    let mut s = raw.trim().to_string();
    if s.is_empty() {
        return (None, String::new());
    }

    if s.starts_with("```") {
        if let Some(nl) = s.find('\n') {
            s = s[nl + 1..].to_string();
        } else {
            return (None, String::new());
        }
    }

    if !streaming || s.trim_end().ends_with("```") {
        let trimmed_end = s.trim_end();
        if let Some(stripped) = trimmed_end.strip_suffix("```") {
            s = stripped.trim_end().to_string();
        }
    }

    let mut stack_name: Option<String> = None;
    let first_line_end = s.find('\n');
    let first_line = match first_line_end {
        Some(idx) => s[..idx].trim(),
        None => s.trim(),
    };

    let lower_first = first_line.to_ascii_lowercase();
    if streaming
        && first_line_end.is_none()
        && (lower_first.starts_with("# stack") || "# stack_name:".starts_with(&lower_first))
    {
        return (None, String::new());
    }

    if let Some(rest) = lower_first
        .strip_prefix("# stack_name:")
        .or_else(|| lower_first.strip_prefix("#stack_name:"))
    {
        let clean = sanitize_k8s_stack_name(rest.trim());
        if !clean.is_empty() {
            stack_name = Some(clean);
        }
        if let Some(idx) = first_line_end {
            s = s[idx + 1..]
                .trim_start_matches('\r')
                .trim_start_matches('\n')
                .to_string();
        } else {
            s.clear();
        }
    }

    (stack_name, s.trim_start_matches(['\r', '\n']).to_string())
}

#[tauri::command]
pub async fn k8s_ai_generate_yaml(
    app: AppHandle,
    state: State<'_, AppState>,
    req: K8sAiGenerateYamlReq,
) -> Result<K8sAiYamlResult, String> {
    let is_modify = req.mode == "modify" && !req.current_yaml.trim().is_empty();
    let has_selected_res = !req.selected_kinds.is_empty()
        || !req.selected_config_maps.is_empty()
        || !req.selected_secrets.is_empty()
        || !req.selected_pvcs.is_empty();
    if req.prompt.trim().is_empty() && !(is_modify && has_selected_res) {
        return Err("请先填写编排需求描述".to_string());
    }
    if req.request_id.trim().is_empty() {
        return Err("requestId 不能为空".to_string());
    }

    let (mut profile, _) = state.agent.resolve_model_by_id(None)?;
    profile.temperature = profile.temperature.min(0.3);

    let cli = state.k8s.get_client(&req.server_id).await?;
    let target_ns = if !req.namespace.trim().is_empty() && req.namespace.trim() != "_all" {
        req.namespace.trim().to_string()
    } else if !cli.default_namespace.trim().is_empty() {
        cli.default_namespace.clone()
    } else {
        "default".to_string()
    };

    let cluster_ctx = collect_k8s_context(&cli, &target_ns, &req).await;

    let system_prompt = format!(
        "你是 Kubernetes 资源编排专家，请根据集群实时上下文与用户需求生成可直接通过 Kubernetes API / Server-Side Apply 部署的 YAML 清单。\n\n\
        【严格输出格式与兼容性规范】\n\
        1. {}直接输出纯 Kubernetes YAML（多资源之间使用 `---` 分隔），严禁使用 ```yaml 代码块包裹，严禁附带任何解释性文字。\n\
        2. 所有资源的 `apiVersion` 与 `kind` 必须使用标准规范版本（如 `apps/v1` + `Deployment`/`StatefulSet`/`DaemonSet`、`v1` + `Service`/`ConfigMap`/`Secret`/`PersistentVolumeClaim`/`Pod`、`networking.k8s.io/v1` + `Ingress`、`batch/v1` + `Job`/`CronJob`、`autoscaling/v2` + `HorizontalPodAutoscaler` 等）。\n\
        3. 所有命名空间级别的资源必须显式设置 `metadata.namespace: {}`。\n\
        4. 若用户在「目标生成资源类型」中指定了特定 Kind（如 Deployment、Service、Ingress、ConfigMap 等），生成的 YAML **必须**包含这些类型对应的资源清单（多文档以 `---` 分隔）。\n\
        5. 若用户选中了「已有 ConfigMap / Secret / PVC」，请在生成的 Pod/Deployment/StatefulSet 中合理挂载或注入引用（优先使用其给出的精确键名，不要重复声明已存在的资源）。\n\
        6. 确保 `Deployment`/`Service` 等标签选择器（`spec.selector`）与 `Pod template.metadata.labels` 严格匹配；若使用 `NodePort` Service，必须避开已占用的 `NodePort`；若需新建 PVC 且集群存在 `StorageClass`，请使用有效的 `storageClassName`。\n\
        7. 配置合理的基础容器字段（镜像、端口、环境变量、存活/就绪探针或资源请求等）。",
        if !is_modify {
            "第一行**必须**输出编排名称注释 `# stack_name: <小写英文-数字-中划线>`（如 `# stack_name: nginx-web-stack`），从第二行开始"
        } else {
            ""
        },
        target_ns
    );

    let user_prompt = if is_modify {
        format!(
            "{}\n\n【当前编排名称】\n{}\n\n【当前 Kubernetes YAML】\n{}\n\n【用户的修改需求】\n{}\n\n请基于当前 YAML 完成增量修改，输出更新后的完整多文档 YAML。",
            cluster_ctx,
            if req.current_name.trim().is_empty() {
                "my-k8s-stack"
            } else {
                req.current_name.trim()
            },
            req.current_yaml,
            if req.prompt.trim().is_empty() {
                "请将上方新选中的 ConfigMap/Secret/PVC 资源合理接入当前工作负载中。"
            } else {
                req.prompt.trim()
            }
        )
    } else {
        format!(
            "{}\n\n【用户的编排需求】\n{}\n\n请按规范输出第一行 `# stack_name: ...` 及完整的 Kubernetes YAML 清单。",
            cluster_ctx,
            req.prompt.trim()
        )
    };

    let cancel_key = format!("k8s_ai_yaml:{}", req.request_id);
    let cancel = state.agent.register_conv_cancel(&cancel_key);
    let messages = vec![
        ChatMessage::system(system_prompt),
        ChatMessage::user(user_prompt),
    ];

    let mut in_think_tag = false;
    let mut acc = String::new();
    let mut last_emitted_yaml = String::new();
    let req_id_for_emit = req.request_id.clone();
    let app_for_emit = app.clone();

    let stream_res = stream_chat_turn(
        &profile,
        &messages,
        &[],
        &cancel,
        &mut in_think_tag,
        |chunk| {
            acc.push_str(chunk);
            let (name_opt, partial_yaml) = parse_ai_k8s_output(&acc, true);
            if !partial_yaml.is_empty() && partial_yaml != last_emitted_yaml {
                last_emitted_yaml = partial_yaml.clone();
                let _ = app_for_emit.emit(
                    "k8s:ai-yaml-stream",
                    json!({
                        "requestId": req_id_for_emit,
                        "stackName": name_opt,
                        "yaml": partial_yaml,
                        "done": false,
                    }),
                );
            }
        },
        |_reasoning| {},
    )
    .await;

    state.agent.clear_conv_cancel(&cancel_key, "");
    let turn_out = stream_res?;

    let raw_final = if turn_out.content.trim().is_empty() {
        acc
    } else {
        turn_out.content
    };
    let (name_opt, yaml) = parse_ai_k8s_output(&raw_final, false);
    if yaml.trim().is_empty() {
        return Err("AI 未返回有效的 Kubernetes YAML 内容".to_string());
    }

    let _docs = parse_yaml_documents(&yaml)
        .map_err(|e| format!("AI 生成的 YAML 语法解析失败（仍已保留在编辑器中以便微调）: {}", e))?;
    let (summaries, _) = parse_yaml_resource_summaries(&yaml);
    if summaries.is_empty() {
        return Err("AI 生成的 YAML 中未解析出任何有效的 Kubernetes 资源 (缺少 kind/metadata.name)".to_string());
    }

    let stack_name = name_opt.filter(|s| !s.is_empty()).unwrap_or_else(|| {
        let fallback = sanitize_k8s_stack_name(&summaries[0].name);
        if fallback.is_empty() {
            let cur = sanitize_k8s_stack_name(&req.current_name);
            if cur.is_empty() {
                "ai-k8s-stack".to_string()
            } else {
                cur
            }
        } else {
            fallback
        }
    });

    let _ = app.emit(
        "k8s:ai-yaml-stream",
        json!({
            "requestId": req.request_id,
            "stackName": stack_name,
            "yaml": yaml,
            "done": true,
        }),
    );

    Ok(K8sAiYamlResult {
        stack_name,
        yaml_content: yaml,
    })
}

#[tauri::command]
pub async fn k8s_ai_cancel_yaml(
    state: State<'_, AppState>,
    request_id: String,
) -> Result<(), String> {
    state
        .agent
        .stop_conversation(&format!("k8s_ai_yaml:{}", request_id));
    Ok(())
}
