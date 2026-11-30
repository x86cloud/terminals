use async_trait::async_trait;
use serde_json::{json, Value};
use std::sync::{Arc, RwLock};

use crate::agent::approval::authorize_redis_command;
use crate::agent::model::ModelProfile;
use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::tools_ssh::truncate_head_tail;
use crate::agent::AgentRuntime;
use crate::db::redis::{format_redis_result, parse_cmd_line, RedisManager};

/// Unified Redis command execution tool gated by command risk classification.
pub struct RedisCommandTool {
    pub server_id: String,
    pub redis: Arc<RedisManager>,
    pub runtime: Arc<AgentRuntime>,
    pub main_profile: ModelProfile,
    pub user_goal: String,
    pub plan_summary: Arc<RwLock<String>>,
}

#[async_trait]
impl AgentTool for RedisCommandTool {
    fn name(&self) -> &str {
        "redis_command"
    }

    fn description(&self) -> &str {
        "Execute a Redis command (supports quoting, e.g. `INFO server`, `SCAN 0 MATCH user:* COUNT 100`, `GET mykey`, `SET foo \"hello world\" EX 60`). Read commands execute directly; write commands go through dual-layer approval; dangerous commands require explicit user confirmation. Prefer SCAN over wildcard KEYS *."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "command": {
                    "type": "string",
                    "description": "Single Redis command line to execute."
                },
                "reason": {
                    "type": "string",
                    "description": "Short explanation of why this command is needed."
                },
                "risk_self": {
                    "type": "string",
                    "enum": ["read", "modify", "danger"],
                    "description": "Self-assessed risk level."
                }
            },
            "required": ["command"]
        })
    }

    async fn execute(&self, ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = match serde_json::from_str(arguments) {
            Ok(v) => v,
            Err(e) => return ToolResult::err(format!("Invalid arguments: {}", e)),
        };
        let command = args.get("command").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        if command.is_empty() {
            return ToolResult::err("command is required");
        }
        let reason = args.get("reason").and_then(|v| v.as_str()).unwrap_or("执行 Redis 命令").trim().to_string();
        let risk_self = args.get("risk_self").and_then(|v| v.as_str()).unwrap_or("read");

        let cmd = match parse_cmd_line(&command) {
            Some(c) => c,
            None => return ToolResult::err("Invalid or empty Redis command"),
        };

        let plan_summary = self.plan_summary.read().map(|g| g.clone()).unwrap_or_default();
        if let Err(e) = authorize_redis_command(
            &self.runtime,
            &self.main_profile,
            &self.user_goal,
            &plan_summary,
            &self.server_id,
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
            return ToolResult::err("Redis 命令执行已取消");
        }

        let entry = match self.redis.get(&self.server_id).await {
            Ok(e) => e,
            Err(e) => return ToolResult::err(e),
        };
        let exec_res = tokio::select! {
            _ = ctx.cancel.cancelled() => return ToolResult::err("Redis 命令执行已取消"),
            res = tokio::time::timeout(std::time::Duration::from_secs(30), entry.exec_cmd(&cmd)) => match res {
                Ok(inner) => inner,
                Err(_) => return ToolResult::err("Redis command timed out after 30s"),
            },
        };
        match exec_res {
            Ok(val) => {
                let formatted = format_redis_result(&val);
                let (clipped, truncated) = truncate_head_tail(&formatted, 16_000);
                ToolResult::success(json!({
                    "command": command,
                    "truncated": truncated,
                    "output": clipped,
                }))
            }
            Err(e) => ToolResult::err(e),
        }
    }
}
