use async_trait::async_trait;
use serde_json::{json, Value};
use std::sync::{Arc, RwLock};

use crate::agent::approval::authorize_redis_command;
use crate::agent::model::ModelProfile;
use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::tools_ssh::truncate_head_tail;
use crate::agent::AgentRuntime;
use crate::db::redis::{format_redis_result, value_to_string, RedisManager};

fn parse_command(line: &str) -> Result<(String, redis::Cmd), String> {
    let tokens = shlex::split(line).ok_or("Invalid Redis command quoting")?;
    let (verb, args) = tokens.split_first().ok_or("Missing command")?;
    let verb = verb.to_ascii_uppercase();
    if verb == "SELECT" {
        return Err("请使用已绑定目标库的连接，不要切换共享连接的逻辑库".into());
    }
    let mut cmd = redis::cmd(&verb);
    for arg in args {
        cmd.arg(arg.as_str());
    }
    Ok((verb, cmd))
}

fn scan_page(verb: &str, value: &redis::Value) -> Option<Value> {
    if !matches!(verb, "SCAN" | "HSCAN" | "SSCAN" | "ZSCAN") {
        return None;
    }
    let redis::Value::Array(parts) = value else {
        return None;
    };
    let [cursor, entries] = parts.as_slice() else {
        return None;
    };
    let cursor = value_to_string(cursor);
    cursor.parse::<u64>().ok()?;
    let count = match entries {
        redis::Value::Array(items) => items.len(),
        redis::Value::Map(items) => items.len(),
        _ => return None,
    };
    Some(json!({"nextCursor":cursor, "finished":cursor=="0", "responseElements":count}))
}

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
        "Execute a Redis command (supports quoting, e.g. `INFO server`, `SCAN 0 MATCH user:* COUNT 100`, `GET mykey`, `SET foo \"hello world\" EX 60`). Read commands execute directly; write commands go through dual-layer approval; dangerous commands require explicit user confirmation. Use SCAN instead of KEYS *. Continue with scan.nextCursor until scan.finished. A truncated page is incomplete. SELECT is unavailable on shared connections."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "command": {
                    "type": "string",
                    "description": "Single Redis command line to execute."
                },
                "expected_db": {
                    "type": "integer", "minimum": 0,
                    "description": "Optional expected logical DB number. Mismatch stops the command."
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
        let command = args
            .get("command")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if command.is_empty() {
            return ToolResult::err("command is required");
        }
        let reason = args
            .get("reason")
            .and_then(|v| v.as_str())
            .unwrap_or("执行 Redis 命令")
            .trim()
            .to_string();
        let risk_self = args
            .get("risk_self")
            .and_then(|v| v.as_str())
            .unwrap_or("read");

        let (verb, cmd) = match parse_command(&command) {
            Ok(parsed) => parsed,
            Err(err) => return ToolResult::err(err),
        };
        let entry = match self.redis.get(&self.server_id).await {
            Ok(e) => e,
            Err(e) => return ToolResult::err(e),
        };
        let db = entry.cur_db.load(std::sync::atomic::Ordering::SeqCst);
        if let Some(expected) = args.get("expected_db") {
            if expected.as_i64() != Some(i64::from(db)) {
                return ToolResult::err(format!("目标逻辑库不匹配，当前为 DB {db}，未执行命令"));
            }
        }

        let plan_summary = self
            .plan_summary
            .read()
            .map(|g| g.clone())
            .unwrap_or_default();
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

        match self.redis.get(&self.server_id).await {
            Ok(current)
                if Arc::ptr_eq(&current, &entry)
                    && current.cur_db.load(std::sync::atomic::Ordering::SeqCst) == db => {}
            _ => return ToolResult::err("连接或逻辑库在审批期间改变，未执行命令"),
        }
        let exec_res = tokio::select! {
            _ = ctx.cancel.cancelled() => return ToolResult::err("Redis 命令执行已取消"),
            res = tokio::time::timeout(std::time::Duration::from_secs(30), entry.exec_cmd(&cmd)) => match res {
                Ok(inner) => inner,
                Err(_) => return ToolResult::err("Redis command timed out after 30s. Verify state before repeating writes."),
            },
        };
        match exec_res {
            Ok(val) => {
                let formatted = format_redis_result(&val);
                let (clipped, truncated) = truncate_head_tail(&formatted, 16_000);
                ToolResult::success(json!({
                    "command": verb,
                    "database": db,
                    "scan": scan_page(&verb, &val),
                    "truncated": truncated,
                    "output": clipped,
                }))
            }
            Err(e) => ToolResult::err(e),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cursor_is_lossless_and_empty_page_may_not_be_final() {
        let reply = redis::Value::Array(vec![
            redis::Value::BulkString(b"18446744073709551615".to_vec()),
            redis::Value::Array(vec![]),
        ]);
        let page = scan_page("SCAN", &reply).unwrap();
        assert_eq!(page["nextCursor"], "18446744073709551615");
        assert_eq!(page["finished"], false);
        assert!(scan_page("GET", &reply).is_none());
    }

    #[test]
    fn shared_connection_rejects_db_switch_and_bad_quoting() {
        assert!(parse_command("select 2").is_err());
        assert!(parse_command("SET x 'missing").is_err());
        assert_eq!(parse_command("get 'two words'").unwrap().0, "GET");
    }
}
