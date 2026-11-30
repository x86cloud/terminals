use super::{build_auth_summary, format_target_display, ConnManagers};
use crate::agent::approval::authorize_conn_action;
use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::AgentRuntime;
use async_trait::async_trait;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

pub struct ConnActivateTool {
    pub runtime: Arc<AgentRuntime>,
    pub conns: ConnManagers,
}

impl ConnActivateTool {
    async fn finalize_activation(
        &self,
        app: &AppHandle,
        kind: &str,
        server_id: &str,
        session_id: Option<&str>,
        agent_id: &str,
        target_display: &str,
        enable_subagent: bool,
        session_payload: Value,
    ) -> ToolResult {
        if enable_subagent {
            let _ = self
                .runtime
                .set_subagent_enabled(app, &self.conns, agent_id, true)
                .await;
        } else {
            self.runtime.emit_subagents_sync(app, &self.conns).await;
        }

        let _ = app.emit(
            "conn:activated",
            json!({
                "kind": kind,
                "session": session_payload,
            }),
        );

        let mut res = json!({
            "activated": true,
            "kind": kind,
            "serverId": server_id,
            "agentId": agent_id,
            "agentEnabled": self.runtime.is_agent_enabled(agent_id),
            "target": target_display,
        });
        if let Some(sid) = session_id {
            res["sessionId"] = json!(sid);
        }
        ToolResult::success(res)
    }
}

#[async_trait]
impl AgentTool for ConnActivateTool {
    fn name(&self) -> &str {
        "conn_activate"
    }

    fn description(&self) -> &str {
        "Activate a saved connection (matched by server_id or connection name/host): establishes the underlying network connection and syncs it to the UI session bar. \
        For SSH and MySQL connections, enables sub-agent dispatch permission by default so `dispatch_task` can be used immediately."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "server_id": {
                    "type": "string",
                    "description": "Target connection ID (or connection name/host for automatic matching)"
                },
                "enable_subagent": {
                    "type": "boolean",
                    "description": "For SSH/MySQL connections, whether to automatically enable sub-agent dispatch permission after activation (default true)"
                },
                "reason": {
                    "type": "string",
                    "description": "Purpose of activating this connection (shown on approval card)"
                }
            },
            "required": ["server_id"]
        })
    }

    fn format_title(&self, arguments: &str) -> String {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let sid = args.get("server_id").and_then(|v| v.as_str()).unwrap_or("").trim();
        if sid.is_empty() {
            "Activate connection".to_string()
        } else {
            format!("Activate connection `{}`", sid)
        }
    }

    async fn execute(&self, ctx: &ToolCtx, arguments: &str) -> ToolResult {
        if ctx.cancel.is_cancelled() {
            return ToolResult::err("任务已取消");
        }
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let query = args
            .get("server_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if query.is_empty() {
            return ToolResult::err("server_id 不能为空");
        }
        let enable_subagent = args
            .get("enable_subagent")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        let reason = args
            .get("reason")
            .and_then(|v| v.as_str())
            .unwrap_or("激活目标连接以便后续操作")
            .trim()
            .to_string();

        let cfg = if let Some(exact) = self.conns.store.get(query) {
            exact
        } else {
            let all = self.conns.store.list();
            let q_lower = query.to_ascii_lowercase();
            let matched = all.into_iter().find(|s| {
                s.name.eq_ignore_ascii_case(query)
                    || s.label().eq_ignore_ascii_case(query)
                    || s.host.eq_ignore_ascii_case(query)
                    || s.name.to_ascii_lowercase().contains(&q_lower)
            });
            match matched {
                Some(c) => c,
                None => return ToolResult::err(format!("未找到匹配的连接配置: {}", query)),
            }
        };

        let ct = cfg.normalized_type().to_string();
        let target_display = format_target_display(&cfg);
        let auth_summary = build_auth_summary(&cfg);
        let extra_note = if matches!(
            ct.as_str(),
            "ssh" | "mysql" | "docker" | "k8s" | "redis" | "postgres" | "mongo"
        ) && enable_subagent
        {
            "激活后将自动开启子 Agent 调度授权".to_string()
        } else {
            String::new()
        };

        if let Err(deny_err) = authorize_conn_action(
            &self.runtime,
            "conn_activate",
            &ct,
            &cfg.label(),
            &target_display,
            &auth_summary,
            &reason,
            &extra_note,
            ctx,
        )
        .await
        {
            return ToolResult::err(deny_err);
        }

        let Some(ref app) = ctx.app else {
            return ToolResult::err("缺少应用上下文，无法激活连接");
        };

        match ct.as_str() {
            "ssh" => {
                let existing = self
                    .conns
                    .ssh
                    .list_sessions()
                    .await
                    .into_iter()
                    .find(|s| s.server_id == cfg.id && s.connected);

                let session_info = if let Some(s) = existing {
                    s
                } else {
                    match self.conns.ssh.connect(app.clone(), cfg.clone(), 120, 32).await {
                        Ok(info) => info,
                        Err(e) => return ToolResult::err(format!("SSH 连接失败: {}", e)),
                    }
                };
                let agent_id = format!("ssh:{}", session_info.id);
                let sid = session_info.id.clone();
                let payload = json!(session_info);
                self.finalize_activation(
                    app,
                    "ssh",
                    &cfg.id,
                    Some(&sid),
                    &agent_id,
                    &target_display,
                    enable_subagent,
                    payload,
                )
                .await
            }
            "mysql" => {
                if let Err(e) = self
                    .conns
                    .mysql
                    .open_with_app(&cfg.id, cfg.clone(), ctx.app.clone())
                    .await
                {
                    return ToolResult::err(format!("MySQL 连接失败: {}", e));
                }
                let session_info = json!({
                    "id": cfg.id,
                    "serverId": cfg.id,
                    "title": cfg.label(),
                    "host": cfg.host,
                    "port": cfg.display_port(),
                    "database": cfg.database,
                    "connected": true,
                });
                let agent_id = format!("mysql:{}", cfg.id);
                self.finalize_activation(
                    app,
                    "mysql",
                    &cfg.id,
                    None,
                    &agent_id,
                    &target_display,
                    enable_subagent,
                    session_info,
                )
                .await
            }
            "redis" => {
                if let Err(e) = self
                    .conns
                    .redis
                    .open_with_app(cfg.id.clone(), cfg.clone(), ctx.app.clone())
                    .await
                {
                    return ToolResult::err(format!("Redis 连接失败: {}", e));
                }
                let session_info = json!({
                    "id": cfg.id,
                    "serverId": cfg.id,
                    "title": cfg.label(),
                    "host": cfg.host,
                    "port": cfg.display_port(),
                    "db": cfg.db,
                    "connected": true,
                });
                let agent_id = format!("redis:{}", cfg.id);
                self.finalize_activation(
                    app,
                    "redis",
                    &cfg.id,
                    None,
                    &agent_id,
                    &target_display,
                    enable_subagent,
                    session_info,
                )
                .await
            }
            "postgres" => {
                if let Err(e) = self
                    .conns
                    .postgres
                    .connect_ex_with_app(cfg.clone(), ctx.app.clone())
                    .await
                {
                    return ToolResult::err(format!("PostgreSQL 连接失败: {}", e));
                }
                let session_info = json!({
                    "id": cfg.id,
                    "serverId": cfg.id,
                    "title": cfg.label(),
                    "host": cfg.host,
                    "port": cfg.display_port(),
                    "database": cfg.postgres_database,
                    "connected": true,
                });
                let agent_id = format!("postgres:{}", cfg.id);
                self.finalize_activation(
                    app,
                    "postgres",
                    &cfg.id,
                    None,
                    &agent_id,
                    &target_display,
                    enable_subagent,
                    session_info,
                )
                .await
            }
            "mongo" => {
                if let Err(e) = self
                    .conns
                    .mongo
                    .open_with_app(cfg.id.clone(), cfg.clone(), ctx.app.clone())
                    .await
                {
                    return ToolResult::err(format!("MongoDB 连接失败: {}", e));
                }
                let session_info = json!({
                    "id": cfg.id,
                    "serverId": cfg.id,
                    "title": cfg.label(),
                    "host": cfg.host,
                    "port": cfg.display_port(),
                    "database": cfg.mongo_database,
                    "connected": true,
                });
                let agent_id = format!("mongo:{}", cfg.id);
                self.finalize_activation(
                    app,
                    "mongo",
                    &cfg.id,
                    None,
                    &agent_id,
                    &target_display,
                    enable_subagent,
                    session_info,
                )
                .await
            }
            "docker" => {
                let client = match self
                    .conns
                    .docker
                    .connect_with_app(cfg.clone(), ctx.app.clone())
                    .await
                {
                    Ok(c) => c,
                    Err(e) => return ToolResult::err(format!("Docker 连接失败: {}", e)),
                };
                let session_info = json!({
                    "id": cfg.id,
                    "serverId": cfg.id,
                    "title": cfg.label(),
                    "host": client.target_info,
                    "endpointType": client.endpoint_type,
                    "connected": true,
                });
                let agent_id = format!("docker:{}", cfg.id);
                self.finalize_activation(
                    app,
                    "docker",
                    &cfg.id,
                    None,
                    &agent_id,
                    &target_display,
                    enable_subagent,
                    session_info,
                )
                .await
            }
            "k8s" => {
                let client = match self.conns.k8s.connect(cfg.clone()).await {
                    Ok(c) => c,
                    Err(e) => return ToolResult::err(format!("Kubernetes 连接失败: {}", e)),
                };
                let session_info = json!({
                    "id": cfg.id,
                    "serverId": cfg.id,
                    "title": cfg.label(),
                    "context": cfg.k8s_context,
                    "namespace": client.default_namespace,
                    "connected": true,
                });
                let agent_id = format!("k8s:{}", cfg.id);
                self.finalize_activation(
                    app,
                    "k8s",
                    &cfg.id,
                    None,
                    &agent_id,
                    &target_display,
                    enable_subagent,
                    session_info,
                )
                .await
            }
            other => ToolResult::err(format!(
                "{} 连接暂不支持通过 Agent 后台激活，请在左侧连接列表中打开",
                other
            )),
        }
    }
}
