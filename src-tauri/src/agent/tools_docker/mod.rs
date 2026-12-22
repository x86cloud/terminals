pub mod compose;
pub mod exec;

pub use compose::DockerComposeTool;
pub use exec::DockerExecTool;

use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::tools_ssh::truncate_head_tail;
use crate::container::docker::manager::DockerManager;
use async_trait::async_trait;
use serde_json::{json, Value};
use std::sync::Arc;

fn short_id(id: &str) -> String {
    id.chars().take(12).collect()
}

fn truncate_ellipsis(s: &str, max_chars: usize) -> String {
    if s.chars().count() > max_chars {
        let keep = max_chars.saturating_sub(3);
        format!("{}...", s.chars().take(keep).collect::<String>())
    } else {
        s.to_string()
    }
}

fn docker_env_names(env: Option<&Value>) -> Vec<&str> {
    env.and_then(Value::as_array).into_iter().flatten()
        .filter_map(|v| v.as_str()?.split_once('=').map(|(name, _)| name))
        .collect()
}

fn log_args<'a>(tokens: &[&'a str]) -> Result<(&'a str, i64, bool), String> {
    let mut target = None;
    let mut tail = 100;
    let mut timestamps = false;
    let mut args = tokens.iter().copied();
    while let Some(arg) = args.next() {
        let value = match arg {
            "--tail" | "-n" => args.next().ok_or("Missing --tail value")?,
            "-t" | "--timestamps" => { timestamps = true; continue; }
            s if s.starts_with("--tail=") => &s[7..],
            s if !s.starts_with('-') && target.is_none() => { target = Some(s); continue; }
            _ => return Err(format!("Unsupported logs argument: {arg}")),
        };
        tail = value.parse::<i64>().ok().filter(|v| (1..=1000).contains(v))
            .ok_or("Use --tail with 1 to 1000 lines")?;
    }
    Ok((target.ok_or("Missing container name or ID")?, tail, timestamps))
}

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
        e.g. 'ps', 'ps -a', 'logs <container> [--tail 100] [--timestamps] (max 1000 lines)', 'inspect <container>', 'images', 'volume ls', 'network ls', 'info', 'version'. \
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

        let cleaned_cmd = cmd_raw.strip_prefix("docker ").unwrap_or(cmd_raw).trim();
        let tokens: Vec<&str> = cleaned_cmd.split_whitespace().collect();
        if tokens.is_empty() {
            return ToolResult::err("Invalid empty Docker command");
        }

        let subcommand = tokens[0].to_ascii_lowercase();

        match subcommand.as_str() {
            "ps" | "container" => {
                let all = tokens.iter().any(|t| *t == "-a" || *t == "--all")
                    || (tokens.len() > 1
                        && tokens[1] == "ls"
                        && tokens.iter().any(|t| *t == "-a" || *t == "--all"));
                match cli.list_containers(all).await {
                    Ok(containers) => {
                        if containers.is_empty() {
                            return ToolResult::success(json!({
                                "summary": if all { "No containers found" } else { "No running containers found" },
                                "output": "CONTAINER ID   IMAGE   COMMAND   CREATED   STATUS   PORTS   NAMES\n(none)"
                            }));
                        }
                        let mut lines = vec![format!(
                            "{:<14} {:<24} {:<20} {:<18} {:<16} {:<16}",
                            "CONTAINER ID", "IMAGE", "STATUS", "CREATED", "PORTS", "NAMES"
                        )];
                        for c in containers {
                            let id_short = short_id(&c.id);
                            let img_short = truncate_ellipsis(&c.image, 22);
                            let names = c.names.join(",");
                            lines.push(format!(
                                "{:<14} {:<24} {:<20} {:<18} {:<16} {:<16}",
                                id_short, img_short, c.status, c.created, c.port_str, names
                            ));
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
                let (target_container, tail, timestamps) = match log_args(&tokens[1..]) {
                    Ok(args) => args,
                    Err(err) => return ToolResult::err(err),
                };
                match cli
                    .get_container_logs(target_container, tail, timestamps)
                    .await
                {
                    Ok(log_text) => {
                        let (truncated, is_cut) = truncate_head_tail(&log_text, 8192);
                        ToolResult::success(json!({
                            "summary": format!("Fetched logs for container '{}'{}", target_container, if is_cut { " (truncated)" } else { "" }),
                            "container": target_container, "tail": tail, "truncated": is_cut,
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
                        let parsed: Value = serde_json::from_str(&raw_json).unwrap_or(Value::Null);
                        if let Some(obj) = parsed.as_object() {
                            let id = obj.get("Id").and_then(|v| v.as_str()).unwrap_or("");
                            let id_short = short_id(id);
                            let name = obj.get("Name").and_then(|v| v.as_str()).unwrap_or("");
                            let state = obj.get("State").cloned().unwrap_or(Value::Null);
                            let config = obj.get("Config").cloned().unwrap_or(Value::Null);
                            let net = obj.get("NetworkSettings").cloned().unwrap_or(Value::Null);
                            let mounts = obj.get("Mounts").cloned().unwrap_or(Value::Null);

                            let summary = json!({
                                "Id": id_short,
                                "Name": name,
                                "RestartCount": obj.get("RestartCount"),
                                "State": {
                                    "Status": state.get("Status"), "Running": state.get("Running"),
                                    "ExitCode": state.get("ExitCode"), "OOMKilled": state.get("OOMKilled"),
                                    "StartedAt": state.get("StartedAt"), "FinishedAt": state.get("FinishedAt"),
                                    "Health": state.pointer("/Health/Status"),
                                    "FailingStreak": state.pointer("/Health/FailingStreak"),
                                },
                                "Config": {
                                    "Image": config.get("Image"),
                                    "EnvNames": docker_env_names(config.get("Env")),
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
                                "output": summary
                            }))
                        } else {
                            ToolResult::err("Unexpected Docker inspect response, raw configuration withheld")
                        }
                    }
                    Err(e) => ToolResult::err(format!("docker inspect failed: {}", e)),
                }
            }
            "images" | "image" => match cli.list_images().await {
                Ok(images) => {
                    let mut lines = vec![format!(
                        "{:<30} {:<15} {:<16} {:<14} {:<12}",
                        "REPOSITORY", "TAG", "IMAGE ID", "CREATED", "SIZE"
                    )];
                    for img in images {
                        let repo = truncate_ellipsis(&img.repository, 28);
                        let id_short = short_id(&img.id);
                        lines.push(format!(
                            "{:<30} {:<15} {:<16} {:<14} {:<12}",
                            repo, img.tag, id_short, img.created, img.size_str
                        ));
                    }
                    let output = lines.join("\n");
                    ToolResult::success(json!({
                        "summary": format!("Found {} images", lines.len() - 1),
                        "output": output
                    }))
                }
                Err(e) => ToolResult::err(format!("docker images failed: {}", e)),
            },
            "volume" | "volumes" => match cli.list_volumes().await {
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
            },
            "network" | "networks" => match cli.list_networks().await {
                Ok(nets) => {
                    let mut lines = vec![format!(
                        "{:<14} {:<24} {:<14} {:<12}",
                        "NETWORK ID", "NAME", "DRIVER", "SCOPE"
                    )];
                    for n in nets {
                        let id_short = short_id(&n.id);
                        lines.push(format!(
                            "{:<14} {:<24} {:<14} {:<12}",
                            id_short, n.name, n.driver, n.scope
                        ));
                    }
                    let output = lines.join("\n");
                    ToolResult::success(json!({
                        "summary": format!("Found {} networks", lines.len() - 1),
                        "output": output
                    }))
                }
                Err(e) => ToolResult::err(format!("docker network ls failed: {}", e)),
            },
            "info" | "version" => match cli.get_overview().await {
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
            },
            other => ToolResult::err(format!(
                "Unsupported docker subcommand '{}'. Supported subcommands: ps, logs, inspect, images, volume ls, network ls, info, version",
                other
            )),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn log_options_are_bounded_and_target_is_unambiguous() {
        assert_eq!(log_args(&["--tail=50","web","-t"]).unwrap(), ("web",50,true));
        assert_eq!(log_args(&["web","-n","12"]).unwrap(),("web",12,false));
        for args in [&["web","--tail"][..],&["web","--tail=0"],&["web","--tail=9000"],&["web","worker"]] {
            assert!(log_args(args).is_err());
        }
        assert_eq!(docker_env_names(Some(&json!(["HOST=private","AUTH=hidden","invalid"]))), ["HOST","AUTH"]);
    }
}
