use crate::agent::approval::authorize_docker_exec;
use crate::agent::model::ModelProfile;
use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::tools_ssh::truncate_head_tail;
use crate::agent::types::StepNode;
use crate::agent::AgentRuntime;
use crate::container::docker::manager::DockerManager;
use async_trait::async_trait;
use bollard::exec::{CreateExecOptions, StartExecResults};
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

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

    fn records_own_step(&self) -> bool {
        true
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

        if ctx.cancel.is_cancelled() {
            return ToolResult::err("命令执行已取消");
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
                let Some(tokens) = shlex::split(command) else {
                    return ToolResult::err(format!(
                        "Failed to create exec ({}) and fallback command parsing failed: invalid or unclosed quotes",
                        err
                    ));
                };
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
        let mut incomplete = false;

        if let StartExecResults::Attached { mut output, .. } = started {
            let timeout_fut = tokio::time::sleep(Duration::from_secs(30));
            tokio::pin!(timeout_fut);

            loop {
                tokio::select! {
                    _ = ctx.cancel.cancelled() => {
                        return ToolResult::err("已停止等待容器命令，执行结果未知，请先复核状态");
                    }
                    _ = &mut timeout_fut => {
                        incomplete = true;
                        stderr_buf.push_str("\n[Execution timed out after 30s. Verify state before retrying.]");
                        break;
                    }
                    msg = output.next() => {
                        match msg {
                            Some(Ok(log_msg)) => match log_msg {
                                bollard::container::LogOutput::StdOut { message } => {
                                    stdout_buf.push_str(&String::from_utf8_lossy(&message));
                                }
                                bollard::container::LogOutput::StdErr { message } => {
                                    stderr_buf.push_str(&String::from_utf8_lossy(&message));
                                }
                                _ => {}
                            },
                            Some(Err(e)) => {
                                incomplete = true;
                                stderr_buf.push_str(&format!("\n[Stream error: {}]", e));
                                break;
                            }
                            None => break,
                        }
                    }
                }
            }
        }

        let exit_code = if incomplete {
            None
        } else {
            tokio::select! {
                _ = ctx.cancel.cancelled() => return ToolResult::err("命令执行已取消，结果未知"),
                res = tokio::time::timeout(Duration::from_secs(5), cli.cli.inspect_exec(&exec.id)) =>
                    res.ok().and_then(Result::ok)
                        .filter(|info| info.running != Some(true))
                        .and_then(|info| info.exit_code),
            }
        };
        if exit_code.is_none() {
            stderr_buf.push_str("\n[Exit status unknown. Verify the container before retrying.]");
        }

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
                status: if exit_code == Some(0) { "completed" } else { "failed" }.to_string(),
                data: json!({
                    "command": format!("docker exec {} {}", container, command),
                    "reason": reason,
                    "stdout": stdout_trunc,
                    "stderr": stderr_trunc,
                    "exitCode": exit_code.unwrap_or(-1),
                    "durationMs": duration_ms,
                    "truncated": is_truncated,
                }),
                duration_ms,
                children: Vec::new(),
            },
        );

        ToolResult::process_result(json!({
            "container": container,
            "command": command,
            "stdout": stdout_trunc,
            "stderr": stderr_trunc,
            "exitCode": exit_code,
            "durationMs": duration_ms,
            "truncated": is_truncated,
            "outcomeUnknown": exit_code.is_none(),
        }))
    }
}
