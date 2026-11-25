use crate::agent::approval::{authorize_docker_compose, authorize_docker_exec};
use crate::agent::model::ModelProfile;
use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::tools_ssh::truncate_head_tail;
use crate::agent::types::StepNode;
use crate::agent::AgentRuntime;
use crate::container::docker::manager::DockerManager;
use crate::container::docker::types::DockerComposeDeployReq;
use crate::core::DockerComposeRecord;
use crate::core::Store;
use async_trait::async_trait;
use bollard::exec::{CreateExecOptions, StartExecResults};
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

// -----------------------------------------------------------------------------
// 1. DockerCliTool (Query resources following standard Docker CLI syntax)
// -----------------------------------------------------------------------------

pub struct DockerCliTool {
    pub server_id: String,
    pub host_label: String,
    pub docker: Arc<DockerManager>,
}

#[async_trait]
impl AgentTool for DockerCliTool {
    fn name(&self) -> &'static str {
        "docker_cli"
    }

    fn description(&self) -> &'static str {
        "Query Docker containers, logs, images, volumes, networks, and system info on the bound Docker instance using standard CLI syntax: \
        e.g. 'ps', 'ps -a', 'logs <container> [--tail 100]', 'inspect <container>', 'images', 'volume ls', 'network ls', 'info', 'version'. \
        Read-only, no approval required."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "command": {
                    "type": "string",
                    "description": "The Docker CLI query command to execute, e.g. 'ps -a', 'logs my-nginx --tail 50', 'inspect redis', 'images', 'volume ls', 'network ls', 'info'"
                }
            },
            "required": ["command"]
        })
    }

    async fn execute(&self, _ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args_val: Value = match serde_json::from_str(arguments) {
            Ok(v) => v,
            Err(e) => return ToolResult::err(format!("Invalid arguments JSON: {}", e)),
        };

        let cmd_raw = args_val
            .get("command")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();

        if cmd_raw.is_empty() {
            return ToolResult::err("Parameter 'command' cannot be empty");
        }

        let cli = match self.docker.get_client(&self.server_id).await {
            Ok(c) => c,
            Err(e) => return ToolResult::err(format!("Failed to get Docker client: {}", e)),
        };

        // Strip leading "docker " if agent passed it
        let cleaned_cmd = cmd_raw.strip_prefix("docker ").unwrap_or(cmd_raw).trim();
        let tokens: Vec<&str> = cleaned_cmd.split_whitespace().collect();
        if tokens.is_empty() {
            return ToolResult::err("Invalid empty Docker command");
        }

        let subcommand = tokens[0].to_ascii_lowercase();

        match subcommand.as_str() {
            "ps" | "container" => {
                let all = tokens.iter().any(|t| *t == "-a" || *t == "--all")
                    || (tokens.len() > 1 && tokens[1] == "ls" && tokens.iter().any(|t| *t == "-a" || *t == "--all"));
                match cli.list_containers(all).await {
                    Ok(containers) => {
                        if containers.is_empty() {
                            return ToolResult::success(json!({
                                "summary": if all { "No containers found" } else { "No running containers found" },
                                "output": "CONTAINER ID   IMAGE   COMMAND   CREATED   STATUS   PORTS   NAMES\n(none)"
                            }));
                        }
                        let mut lines = vec![
                            format!("{:<14} {:<24} {:<20} {:<18} {:<16} {:<16}", "CONTAINER ID", "IMAGE", "STATUS", "CREATED", "PORTS", "NAMES")
                        ];
                        for c in containers {
                            let id_short = if c.id.len() > 12 { &c.id[..12] } else { &c.id };
                            let img_short = if c.image.len() > 22 { format!("{}...", &c.image[..19]) } else { c.image };
                            let status = c.status;
                            let created = c.created;
                            let ports = c.port_str;
                            let names = c.names.join(",");
                            lines.push(format!("{:<14} {:<24} {:<20} {:<18} {:<16} {:<16}", id_short, img_short, status, created, ports, names));
                        }
                        let output = lines.join("\n");
                        ToolResult::success(json!({
                            "summary": format!("Found {} containers", lines.len() - 1),
                            "output": output
                        }))
                    }
                    Err(e) => ToolResult::err(format!("docker ps failed: {}", e)),
                }
            }
            "logs" => {
                let mut target_container = "";
                let mut tail: Option<u64> = Some(100);
                let mut timestamps = false;
                let mut i = 1;
                while i < tokens.len() {
                    let tok = tokens[i];
                    if tok == "--tail" || tok == "-n" {
                        if i + 1 < tokens.len() {
                            tail = tokens[i + 1].parse::<u64>().ok();
                            i += 2;
                            continue;
                        }
                    } else if tok.starts_with("--tail=") {
                        tail = tok.strip_prefix("--tail=").and_then(|v| v.parse::<u64>().ok());
                    } else if tok == "-t" || tok == "--timestamps" {
                        timestamps = true;
                    } else if !tok.starts_with('-') && target_container.is_empty() {
                        target_container = tok;
                    }
                    i += 1;
                }

                if target_container.is_empty() {
                    return ToolResult::err("Missing container name or ID for 'docker logs'");
                }

                match cli.get_container_logs(target_container, tail.unwrap_or(100) as i64, timestamps).await {
                    Ok(log_text) => {
                        let (truncated, is_cut) = truncate_head_tail(&log_text, 8192);
                        ToolResult::success(json!({
                            "summary": format!("Fetched logs for container '{}'{}", target_container, if is_cut { " (truncated)" } else { "" }),
                            "output": truncated
                        }))
                    }
                    Err(e) => ToolResult::err(format!("docker logs failed: {}", e)),
                }
            }
            "inspect" => {
                let target = tokens.get(1).copied().unwrap_or("");
                if target.is_empty() {
                    return ToolResult::err("Missing target container name or ID for 'docker inspect'");
                }
                match cli.inspect_container(target).await {
                    Ok(raw_json) => {
                        // Extract high-value summary fields to avoid blowing up context window
                        let parsed: Value = serde_json::from_str(&raw_json).unwrap_or(Value::Null);
                        if let Some(obj) = parsed.as_object() {
                            let id = obj.get("Id").and_then(|v| v.as_str()).unwrap_or("");
                            let id_short = if id.len() > 12 { &id[..12] } else { id };
                            let name = obj.get("Name").and_then(|v| v.as_str()).unwrap_or("");
                            let state = obj.get("State").cloned().unwrap_or(Value::Null);
                            let config = obj.get("Config").cloned().unwrap_or(Value::Null);
                            let net = obj.get("NetworkSettings").cloned().unwrap_or(Value::Null);
                            let mounts = obj.get("Mounts").cloned().unwrap_or(Value::Null);

                            let summary = json!({
                                "Id": id_short,
                                "Name": name,
                                "State": state,
                                "Config": {
                                    "Image": config.get("Image"),
                                    "Cmd": config.get("Cmd"),
                                    "Env": config.get("Env"),
                                    "WorkingDir": config.get("WorkingDir"),
                                },
                                "NetworkSettings": {
                                    "IPAddress": net.get("IPAddress"),
                                    "Ports": net.get("Ports"),
                                },
                                "Mounts": mounts,
                            });
                            ToolResult::success(json!({
                                "summary": format!("Inspected container '{}'", target),
                                "output": serde_json::to_string_pretty(&summary).unwrap_or(raw_json)
                            }))
                        } else {
                            let (truncated, _) = truncate_head_tail(&raw_json, 8192);
                            ToolResult::success(json!({
                                "summary": format!("Inspected container '{}'", target),
                                "output": truncated
                            }))
                        }
                    }
                    Err(e) => ToolResult::err(format!("docker inspect failed: {}", e)),
                }
            }
            "images" | "image" => {
                match cli.list_images().await {
                    Ok(images) => {
                        let mut lines = vec![
                            format!("{:<30} {:<15} {:<16} {:<14} {:<12}", "REPOSITORY", "TAG", "IMAGE ID", "CREATED", "SIZE")
                        ];
                        for img in images {
                            let repo = if img.repository.len() > 28 { format!("{}...", &img.repository[..25]) } else { img.repository };
                            let tag = img.tag;
                            let id_short = if img.id.len() > 12 { &img.id[..12] } else { &img.id };
                            let created = img.created;
                            let size = img.size_str;
                            lines.push(format!("{:<30} {:<15} {:<16} {:<14} {:<12}", repo, tag, id_short, created, size));
                        }
                        let output = lines.join("\n");
                        ToolResult::success(json!({
                            "summary": format!("Found {} images", lines.len() - 1),
                            "output": output
                        }))
                    }
                    Err(e) => ToolResult::err(format!("docker images failed: {}", e)),
                }
            }
            "volume" | "volumes" => {
                match cli.list_volumes().await {
                    Ok(vols) => {
                        let mut lines = vec![format!("{:<12} {:<36}", "DRIVER", "VOLUME NAME")];
                        for v in vols {
                            lines.push(format!("{:<12} {:<36}", v.driver, v.name));
                        }
                        let output = lines.join("\n");
                        ToolResult::success(json!({
                            "summary": format!("Found {} volumes", lines.len() - 1),
                            "output": output
                        }))
                    }
                    Err(e) => ToolResult::err(format!("docker volume ls failed: {}", e)),
                }
            }
            "network" | "networks" => {
                match cli.list_networks().await {
                    Ok(nets) => {
                        let mut lines = vec![format!("{:<14} {:<24} {:<14} {:<12}", "NETWORK ID", "NAME", "DRIVER", "SCOPE")];
                        for n in nets {
                            let id_short = if n.id.len() > 12 { &n.id[..12] } else { &n.id };
                            lines.push(format!("{:<14} {:<24} {:<14} {:<12}", id_short, n.name, n.driver, n.scope));
                        }
                        let output = lines.join("\n");
                        ToolResult::success(json!({
                            "summary": format!("Found {} networks", lines.len() - 1),
                            "output": output
                        }))
                    }
                    Err(e) => ToolResult::err(format!("docker network ls failed: {}", e)),
                }
            }
            "info" | "version" => {
                match cli.get_overview().await {
                    Ok(ov) => {
                        let text = format!(
                            "Server Version: {}\nAPI Version: {}\nOS / Arch: {} / {}\nKernel: {}\nCPUs / Memory: {} / {:.1} GB\nContainers: {} total, {} running, {} stopped\nImages: {}\nCompose Projects: {}\nVolumes: {}\nNetworks: {}\nEndpoint: {}",
                            ov.server_version,
                            ov.api_version,
                            ov.operating_system,
                            ov.arch,
                            ov.kernel_version,
                            ov.ncpu,
                            (ov.mem_total as f64) / (1024.0 * 1024.0 * 1024.0),
                            ov.containers_total,
                            ov.containers_running,
                            ov.containers_stopped,
                            ov.images_total,
                            ov.compose_total,
                            ov.volumes_total,
                            ov.networks_total,
                            ov.endpoint_target
                        );
                        ToolResult::success(json!({
                            "summary": format!("Docker Engine {}", ov.server_version),
                            "output": text
                        }))
                    }
                    Err(e) => ToolResult::err(format!("docker info failed: {}", e)),
                }
            }
            other => ToolResult::err(format!(
                "Unsupported docker subcommand '{}'. Supported subcommands: ps, logs, inspect, images, volume ls, network ls, info, version",
                other
            )),
        }
    }
}

// -----------------------------------------------------------------------------
// 2. DockerExecTool (Execute non-interactive commands inside container with approval)
// -----------------------------------------------------------------------------

pub struct DockerExecTool {
    pub server_id: String,
    pub host_label: String,
    pub docker: Arc<DockerManager>,
    pub runtime: Arc<AgentRuntime>,
    pub main_profile: ModelProfile,
    pub user_goal: String,
    pub plan_summary: Arc<RwLock<String>>,
}

#[async_trait]
impl AgentTool for DockerExecTool {
    fn name(&self) -> &'static str {
        "docker_exec"
    }

    fn description(&self) -> &'static str {
        "Execute a non-interactive shell command inside a running Docker container and return stdout, stderr, exitCode, and duration. \
        Read-only commands (e.g. ls, cat, grep, ps) run without approval. Modifying or dangerous commands trigger user confirmation."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "container": {
                    "type": "string",
                    "description": "Target container name or ID"
                },
                "command": {
                    "type": "string",
                    "description": "Shell command to execute inside the container, e.g. 'cat /etc/nginx/nginx.conf', 'ps aux', 'python --version'"
                },
                "workdir": {
                    "type": "string",
                    "description": "Optional working directory inside container"
                },
                "user": {
                    "type": "string",
                    "description": "Optional user to execute command as (e.g. 'root')"
                },
                "reason": {
                    "type": "string",
                    "description": "Brief explanation of why this command is being executed"
                },
                "risk_self": {
                    "type": "string",
                    "enum": ["read", "modify", "danger"],
                    "description": "Self-assessed risk level of the command"
                }
            },
            "required": ["container", "command"]
        })
    }

    async fn execute(&self, ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args_val: Value = match serde_json::from_str(arguments) {
            Ok(v) => v,
            Err(e) => return ToolResult::err(format!("Invalid arguments JSON: {}", e)),
        };

        let container = args_val
            .get("container")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let command = args_val
            .get("command")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let workdir = args_val.get("workdir").and_then(|v| v.as_str());
        let user = args_val.get("user").and_then(|v| v.as_str());
        let reason = args_val.get("reason").and_then(|v| v.as_str()).unwrap_or("");
        let risk_self = args_val
            .get("risk_self")
            .and_then(|v| v.as_str())
            .unwrap_or("read");

        if container.is_empty() {
            return ToolResult::err("Parameter 'container' cannot be empty");
        }
        if command.is_empty() {
            return ToolResult::err("Parameter 'command' cannot be empty");
        }

        let plan_str = self
            .plan_summary
            .read()
            .map(|g| g.clone())
            .unwrap_or_default();

        if let Err(deny_err) = authorize_docker_exec(
            &self.runtime,
            &self.main_profile,
            &self.user_goal,
            &plan_str,
            &self.server_id,
            container,
            command,
            reason,
            risk_self,
            ctx,
        )
        .await
        {
            return ToolResult::err(deny_err);
        }

        let cli = match self.docker.get_client(&self.server_id).await {
            Ok(c) => c,
            Err(e) => return ToolResult::err(format!("Failed to get Docker client: {}", e)),
        };

        let exec_start = Instant::now();

        let create_opts = CreateExecOptions {
            attach_stdout: Some(true),
            attach_stderr: Some(true),
            cmd: Some(vec!["sh".to_string(), "-c".to_string(), command.to_string()]),
            working_dir: workdir.filter(|w| !w.trim().is_empty()).map(|w| w.to_string()),
            user: user.filter(|u| !u.trim().is_empty()).map(|u| u.to_string()),
            ..Default::default()
        };

        let exec = match cli.cli.create_exec(container, create_opts).await {
            Ok(e) => e,
            Err(err) => {
                // If sh -c failed (e.g. scratch/distroless container without sh), retry splitting words directly
                let tokens: Vec<String> = command.split_whitespace().map(|s| s.to_string()).collect();
                if tokens.is_empty() {
                    return ToolResult::err(format!("Failed to create exec: {}", err));
                }
                let fallback_opts = CreateExecOptions {
                    attach_stdout: Some(true),
                    attach_stderr: Some(true),
                    cmd: Some(tokens),
                    working_dir: workdir.filter(|w| !w.trim().is_empty()).map(|w| w.to_string()),
                    user: user.filter(|u| !u.trim().is_empty()).map(|u| u.to_string()),
                    ..Default::default()
                };
                match cli.cli.create_exec(container, fallback_opts).await {
                    Ok(e2) => e2,
                    Err(e2) => return ToolResult::err(format!("Failed to create exec in container: {}", e2)),
                }
            }
        };

        let started = match cli.cli.start_exec(&exec.id, None).await {
            Ok(s) => s,
            Err(e) => return ToolResult::err(format!("Failed to start exec: {}", e)),
        };

        let mut stdout_buf = String::new();
        let mut stderr_buf = String::new();

        if let StartExecResults::Attached { mut output, .. } = started {
            let timeout_fut = tokio::time::sleep(Duration::from_secs(30));
            tokio::pin!(timeout_fut);

            loop {
                tokio::select! {
                    _ = &mut timeout_fut => {
                        stderr_buf.push_str("\n[Execution timed out after 30s]");
                        break;
                    }
                    msg = output.next() => {
                        match msg {
                            Some(Ok(log_msg)) => {
                                match log_msg {
                                    bollard::container::LogOutput::StdOut { message } => {
                                        stdout_buf.push_str(&String::from_utf8_lossy(&message));
                                    }
                                    bollard::container::LogOutput::StdErr { message } => {
                                        stderr_buf.push_str(&String::from_utf8_lossy(&message));
                                    }
                                    _ => {}
                                }
                            }
                            Some(Err(e)) => {
                                stderr_buf.push_str(&format!("\n[Stream error: {}]", e));
                                break;
                            }
                            None => break,
                        }
                    }
                }
            }
        }

        let inspect_res = cli.cli.inspect_exec(&exec.id).await;
        let exit_code = inspect_res
            .ok()
            .and_then(|info| info.exit_code)
            .unwrap_or(0);

        let duration_ms = exec_start.elapsed().as_millis() as u64;

        let (stdout_trunc, out_cut) = truncate_head_tail(&stdout_buf, 8192);
        let (stderr_trunc, err_cut) = truncate_head_tail(&stderr_buf, 8192);

        let is_truncated = out_cut || err_cut;

        ctx.collector.push(
            &ctx.run_id,
            StepNode {
                id: ctx.step_id.clone(),
                run_id: ctx.run_id.clone(),
                parent_run_id: ctx.parent_run_id.clone(),
                agent_id: ctx.agent_id.clone(),
                kind: "exec".to_string(),
                title: format!("docker exec {} {}", container, command),
                status: if exit_code == 0 { "completed" } else { "failed" }.to_string(),
                data: json!({
                    "command": format!("docker exec {} {}", container, command),
                    "reason": reason,
                    "stdout": stdout_trunc,
                    "stderr": stderr_trunc,
                    "exitCode": exit_code,
                    "durationMs": duration_ms,
                    "truncated": is_truncated,
                }),
                duration_ms,
                children: Vec::new(),
            },
        );

        ToolResult::success(json!({
            "container": container,
            "command": command,
            "stdout": stdout_trunc,
            "stderr": stderr_trunc,
            "exitCode": exit_code,
            "durationMs": duration_ms,
            "summary": if exit_code == 0 {
                format!("Command in container '{}' succeeded in {:.2}s", container, (duration_ms as f64) / 1000.0)
            } else {
                format!("Command in container '{}' exited with code {}", container, exit_code)
            }
        }))
    }
}

// -----------------------------------------------------------------------------
// 3. DockerComposeTool (Compose stacks integration with client storage & engine)
// -----------------------------------------------------------------------------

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
                    "additionalProperties": {
                        "type": "string"
                    }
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
                let remote_stacks = cli.list_compose_stacks().await.unwrap_or_default();
                let local_records = self.store.list_compose_records(&self.server_id);

                let mut stack_summaries: Vec<Value> = Vec::new();
                let mut matched_names = std::collections::HashSet::new();

                for rec in local_records {
                    let matched = remote_stacks.iter().find(|s| s.name.eq_ignore_ascii_case(&rec.project_name));
                    let (status, running, total, services) = if let Some(m) = matched {
                        matched_names.insert(m.name.clone());
                        (m.status.clone(), m.running_services, m.total_services, m.services.clone())
                    } else {
                        ("not_deployed".to_string(), 0, 0, Vec::new())
                    };

                    let svc_names: Vec<String> = services.iter().map(|s| s.service_name.clone()).collect();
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
                        let svc_names: Vec<String> = rem.services.iter().map(|s| s.service_name.clone()).collect();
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

                // Check if existing record exists to reuse ID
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
                };

                let up_res = cli.up_compose_stack(req).await;
                if let Err(up_err) = up_res {
                    return ToolResult::err(format!("Failed to deploy Compose stack: {}", up_err));
                }

                // Save to client store repository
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

                // Broadcast mutation event to refresh frontend DockerClient ComposeTab
                if let Some(app) = &self.app {
                    let _ = app.emit("docker:mutate", json!({ "serverId": self.server_id }));
                }

                // Query running services for reporting
                let stacks = cli.list_compose_stacks().await.unwrap_or_default();
                let current_stack = stacks.iter().find(|s| s.name.eq_ignore_ascii_case(project_name));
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

                // Clean remote containers/networks via client control_compose_stack
                let down_res = cli.control_compose_stack(project_name, "down").await;
                if let Err(e) = down_res {
                    return ToolResult::err(format!("Failed to stop Compose stack: {}", e));
                }

                // Delete local record if present
                let records = self.store.list_compose_records(&self.server_id);
                for r in records {
                    if r.project_name.eq_ignore_ascii_case(project_name) {
                        let _ = self.store.delete_compose_record(&r.id);
                    }
                }

                // Broadcast mutation event to refresh frontend DockerClient ComposeTab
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
