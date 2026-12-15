use crate::agent::approval::authorize_docker_compose;
use crate::agent::model::ModelProfile;
use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::AgentRuntime;
use crate::container::docker::manager::DockerManager;
use crate::container::docker::types::DockerComposeDeployReq;
use crate::core::{DockerComposeRecord, Store};
use async_trait::async_trait;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

pub struct DockerComposeTool {
    pub server_id: String,
    pub host_label: String,
    pub docker: Arc<DockerManager>,
    pub store: Arc<Store>,
    pub runtime: Arc<AgentRuntime>,
    pub main_profile: ModelProfile,
    pub user_goal: String,
    pub plan_summary: Arc<RwLock<String>>,
    pub app: Option<AppHandle>,
}

#[async_trait]
impl AgentTool for DockerComposeTool {
    fn name(&self) -> &'static str {
        "docker_compose"
    }

    fn description(&self) -> &'static str {
        "Create, deploy, remove, or list Docker Compose stacks on the bound Docker instance, fully integrated with the client's internal Compose engine and storage repository. \
        Supported actions: 'list' (list all stacks), 'up' (deploy/update stack with yaml_content), 'down' (stop and remove stack containers/networks and cleanup record)."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["list", "up", "down"],
                    "description": "Compose action to perform: 'list', 'up', or 'down'"
                },
                "project_name": {
                    "type": "string",
                    "description": "Compose project name (required for 'up' and 'down')"
                },
                "yaml_content": {
                    "type": "string",
                    "description": "Complete docker-compose.yml content (required for 'up')"
                },
                "env_vars": {
                    "type": "object",
                    "description": "Optional environment variables map for variable interpolation in compose YAML",
                    "additionalProperties": { "type": "string" }
                },
                "reason": {
                    "type": "string",
                    "description": "Brief explanation of why this Compose action is being executed"
                }
            },
            "required": ["action"]
        })
    }

    async fn execute(&self, ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args_val: Value = match serde_json::from_str(arguments) {
            Ok(v) => v,
            Err(e) => return ToolResult::err(format!("Invalid arguments JSON: {}", e)),
        };

        let action = args_val
            .get("action")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();

        let cli = match self.docker.get_client(&self.server_id).await {
            Ok(c) => c,
            Err(e) => return ToolResult::err(format!("Failed to get Docker client: {}", e)),
        };

        match action.as_str() {
            "list" => {
                let remote_stacks = match cli.list_compose_stacks().await {
                    Ok(s) => s,
                    Err(e) => {
                        return ToolResult::err(format!("Failed to list Compose stacks: {}", e));
                    }
                };
                let local_records = self.store.list_compose_records(&self.server_id);

                let mut stack_summaries: Vec<Value> = Vec::new();
                let mut matched_names = std::collections::HashSet::new();

                for rec in local_records {
                    let matched = remote_stacks
                        .iter()
                        .find(|s| s.name.eq_ignore_ascii_case(&rec.project_name));
                    let (status, running, total, services) = if let Some(m) = matched {
                        matched_names.insert(m.name.clone());
                        (
                            m.status.clone(),
                            m.running_services,
                            m.total_services,
                            m.services.clone(),
                        )
                    } else {
                        ("not_deployed".to_string(), 0, 0, Vec::new())
                    };

                    let svc_names: Vec<String> =
                        services.iter().map(|s| s.service_name.clone()).collect();
                    stack_summaries.push(json!({
                        "id": rec.id,
                        "projectName": rec.project_name,
                        "status": status,
                        "runningServices": running,
                        "totalServices": total,
                        "services": svc_names,
                        "source": "client_record",
                        "updatedAt": rec.updated_at,
                    }));
                }

                for rem in remote_stacks {
                    if !matched_names.contains(&rem.name) {
                        let svc_names: Vec<String> =
                            rem.services.iter().map(|s| s.service_name.clone()).collect();
                        stack_summaries.push(json!({
                            "projectName": rem.name,
                            "status": rem.status,
                            "runningServices": rem.running_services,
                            "totalServices": rem.total_services,
                            "services": svc_names,
                            "source": "external_project",
                            "updatedAt": rem.created_at,
                        }));
                    }
                }

                ToolResult::success(json!({
                    "status": "success",
                    "total": stack_summaries.len(),
                    "stacks": stack_summaries,
                    "summary": format!("Found {} Compose stacks", stack_summaries.len())
                }))
            }

            "up" => {
                let project_name = args_val
                    .get("project_name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let yaml_content = args_val
                    .get("yaml_content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let reason = args_val.get("reason").and_then(|v| v.as_str()).unwrap_or("");

                if project_name.is_empty() {
                    return ToolResult::err("Parameter 'project_name' is required for action 'up'");
                }
                if yaml_content.is_empty() {
                    return ToolResult::err("Parameter 'yaml_content' is required for action 'up'");
                }

                let plan_str = self
                    .plan_summary
                    .read()
                    .map(|g| g.clone())
                    .unwrap_or_default();

                if let Err(deny_err) = authorize_docker_compose(
                    &self.runtime,
                    &self.main_profile,
                    &self.user_goal,
                    &plan_str,
                    &self.server_id,
                    "up",
                    project_name,
                    Some(yaml_content),
                    reason,
                    ctx,
                )
                .await
                {
                    return ToolResult::err(deny_err);
                }

                let mut env_map: HashMap<String, String> = HashMap::new();
                if let Some(obj) = args_val.get("env_vars").and_then(|v| v.as_object()) {
                    for (k, v) in obj {
                        if let Some(s) = v.as_str() {
                            env_map.insert(k.clone(), s.to_string());
                        }
                    }
                }

                let existing_records = self.store.list_compose_records(&self.server_id);
                let record_id = existing_records
                    .iter()
                    .find(|r| r.project_name.eq_ignore_ascii_case(project_name))
                    .map(|r| r.id.clone())
                    .unwrap_or_else(|| Uuid::new_v4().to_string());

                let req = DockerComposeDeployReq {
                    id: record_id.clone(),
                    project_name: project_name.to_string(),
                    yaml_content: yaml_content.to_string(),
                    env_vars: env_map.clone(),
                    force_pull: false,
                    recreate: true,
                    remove_orphans: true,
                };

                if let Err(up_err) = cli.up_compose_stack(req).await {
                    return ToolResult::err(format!("Failed to deploy Compose stack: {}", up_err));
                }

                let record = DockerComposeRecord {
                    id: record_id,
                    server_id: self.server_id.clone(),
                    project_name: project_name.to_string(),
                    yaml_content: yaml_content.to_string(),
                    env_vars: env_map,
                    created_at: String::new(),
                    updated_at: String::new(),
                };
                let _ = self.store.save_compose_record(record);

                if let Some(app) = &self.app {
                    let _ = app.emit("docker:mutate", json!({ "serverId": self.server_id }));
                }

                let stacks = cli.list_compose_stacks().await.unwrap_or_default();
                let current_stack = stacks
                    .iter()
                    .find(|s| s.name.eq_ignore_ascii_case(project_name));
                let svc_names: Vec<String> = current_stack
                    .map(|s| s.services.iter().map(|it| it.service_name.clone()).collect())
                    .unwrap_or_default();

                ToolResult::success(json!({
                    "status": "success",
                    "project": project_name,
                    "services": svc_names,
                    "summary": format!("Compose stack '{}' deployed and saved to client successfully", project_name)
                }))
            }

            "down" => {
                let project_name = args_val
                    .get("project_name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let reason = args_val.get("reason").and_then(|v| v.as_str()).unwrap_or("");

                if project_name.is_empty() {
                    return ToolResult::err("Parameter 'project_name' is required for action 'down'");
                }

                let plan_str = self
                    .plan_summary
                    .read()
                    .map(|g| g.clone())
                    .unwrap_or_default();

                if let Err(deny_err) = authorize_docker_compose(
                    &self.runtime,
                    &self.main_profile,
                    &self.user_goal,
                    &plan_str,
                    &self.server_id,
                    "down",
                    project_name,
                    None,
                    reason,
                    ctx,
                )
                .await
                {
                    return ToolResult::err(deny_err);
                }

                if let Err(e) = cli.control_compose_stack(project_name, "down").await {
                    return ToolResult::err(format!("Failed to stop Compose stack: {}", e));
                }

                let records = self.store.list_compose_records(&self.server_id);
                for r in records {
                    if r.project_name.eq_ignore_ascii_case(project_name) {
                        let _ = self.store.delete_compose_record(&r.id);
                    }
                }

                if let Some(app) = &self.app {
                    let _ = app.emit("docker:mutate", json!({ "serverId": self.server_id }));
                }

                ToolResult::success(json!({
                    "status": "success",
                    "project": project_name,
                    "summary": format!("Compose stack '{}' stopped, cleaned up and record removed", project_name)
                }))
            }

            other => ToolResult::err(format!(
                "Unsupported action '{}'. docker_compose only supports 'list', 'up', and 'down'",
                other
            )),
        }
    }
}
