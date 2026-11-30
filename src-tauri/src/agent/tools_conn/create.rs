use super::{build_auth_summary, format_target_display, sanitize_server_config, ConnManagers};
use crate::agent::approval::authorize_conn_action;
use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::AgentRuntime;
use crate::core::ServerConfig;
use async_trait::async_trait;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::Emitter;

pub struct ConnCreateTool {
    pub runtime: Arc<AgentRuntime>,
    pub conns: ConnManagers,
}

#[async_trait]
impl AgentTool for ConnCreateTool {
    fn name(&self) -> &str {
        "conn_create"
    }

    fn description(&self) -> &str {
        "Create and persist a new server/database/container connection configuration (supports ssh / mysql / redis / postgres / mongo / docker / k8s / sqlite / mqtt). \
        If required credentials such as password or private key are missing, ask the user via `ask_user` first before calling this tool. \
        Triggers a masked confirmation card for user approval and never echoes plaintext secrets in the tool result."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "name": {
                    "type": "string",
                    "description": "Connection display name (e.g. 'Production MySQL Primary')"
                },
                "type": {
                    "type": "string",
                    "enum": ["ssh", "mysql", "redis", "postgres", "mongo", "docker", "k8s", "sqlite", "mqtt"],
                    "description": "Connection protocol type"
                },
                "host": {
                    "type": "string",
                    "description": "Hostname or IP address"
                },
                "port": {
                    "type": "integer",
                    "description": "Port number (defaults automatically by protocol if omitted: 22/3306/6379/5432/27017)"
                },
                "username": {
                    "type": "string",
                    "description": "Login username"
                },
                "auth_type": {
                    "type": "string",
                    "enum": ["password", "key"],
                    "description": "SSH authentication method: password or key (default password)"
                },
                "password": {
                    "type": "string",
                    "description": "Login password (leave empty if none)"
                },
                "private_key": {
                    "type": "string",
                    "description": "SSH private key path or PEM content"
                },
                "passphrase": {
                    "type": "string",
                    "description": "Private key passphrase (if any)"
                },
                "database": {
                    "type": "string",
                    "description": "Default database name (for mysql / postgres / mongo)"
                },
                "remark": {
                    "type": "string",
                    "description": "Optional remark or notes"
                },
                "sqlite_path": {
                    "type": "string",
                    "description": "SQLite database file path (sqlite only)"
                },
                "docker_endpoint_type": {
                    "type": "string",
                    "enum": ["unix", "tcp", "ssh"],
                    "description": "Docker endpoint type (docker only)"
                },
                "docker_socket_path": {
                    "type": "string",
                    "description": "Docker Unix socket path (docker unix mode only)"
                },
                "k8s_kubeconfig_path": {
                    "type": "string",
                    "description": "Kubeconfig file path (k8s only)"
                },
                "k8s_api_server": {
                    "type": "string",
                    "description": "Kubernetes API Server URL (k8s token mode only)"
                },
                "k8s_bearer_token": {
                    "type": "string",
                    "description": "Kubernetes Bearer Token (k8s token mode only)"
                },
                "mongo_uri": {
                    "type": "string",
                    "description": "MongoDB connection URI (optional)"
                },
                "reason": {
                    "type": "string",
                    "description": "Purpose of creating this connection (shown on approval card)"
                }
            },
            "required": ["name", "type"]
        })
    }

    fn format_title(&self, arguments: &str) -> String {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let name = args.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
        let typ = args.get("type").and_then(|v| v.as_str()).unwrap_or("").trim();
        if name.is_empty() {
            "Create connection".to_string()
        } else {
            format!("Create {} connection `{}`", typ, name)
        }
    }

    async fn execute(&self, ctx: &ToolCtx, arguments: &str) -> ToolResult {
        if ctx.cancel.is_cancelled() {
            return ToolResult::err("任务已取消");
        }
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));

        let mut cfg = ServerConfig::default();
        cfg.name = args.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        cfg.conn_type = args
            .get("type")
            .and_then(|v| v.as_str())
            .unwrap_or("ssh")
            .trim()
            .to_ascii_lowercase();
        cfg.host = args.get("host").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        cfg.port = args.get("port").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
        cfg.username = args.get("username").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        cfg.auth_type = args
            .get("auth_type")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        cfg.password = args.get("password").and_then(|v| v.as_str()).unwrap_or("").to_string();
        cfg.private_key = args
            .get("private_key")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        cfg.passphrase = args.get("passphrase").and_then(|v| v.as_str()).unwrap_or("").to_string();
        cfg.remark = args.get("remark").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();

        let db = args.get("database").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        match cfg.normalized_type() {
            "mysql" => cfg.database = db,
            "postgres" => cfg.postgres_database = db,
            "mongo" => cfg.mongo_database = db,
            _ => {}
        }

        cfg.sqlite_path = args.get("sqlite_path").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        cfg.docker_endpoint_type = args
            .get("docker_endpoint_type")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        cfg.docker_socket_path = args
            .get("docker_socket_path")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        cfg.k8s_kubeconfig_path = args
            .get("k8s_kubeconfig_path")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        cfg.k8s_api_server = args
            .get("k8s_api_server")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        cfg.k8s_bearer_token = args
            .get("k8s_bearer_token")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        cfg.mongo_uri = args.get("mongo_uri").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();

        if cfg.normalized_type() == "k8s" && !cfg.k8s_bearer_token.is_empty() {
            cfg.k8s_auth_mode = "token".to_string();
        }
        if cfg.normalized_type() == "ssh" && cfg.auth_type.is_empty() {
            cfg.auth_type = if cfg.private_key.is_empty() {
                "password".to_string()
            } else {
                "key".to_string()
            };
        }

        if let Err(e) = cfg.validate() {
            return ToolResult::err(e);
        }

        let target_display = format_target_display(&cfg);
        let auth_summary = build_auth_summary(&cfg);
        let reason = args
            .get("reason")
            .and_then(|v| v.as_str())
            .unwrap_or("保存新的连接配置")
            .trim()
            .to_string();

        if let Err(deny_err) = authorize_conn_action(
            &self.runtime,
            "conn_create",
            cfg.normalized_type(),
            &cfg.label(),
            &target_display,
            &auth_summary,
            &reason,
            &cfg.remark,
            ctx,
        )
        .await
        {
            return ToolResult::err(deny_err);
        }

        match self.conns.store.save(cfg) {
            Ok(saved) => {
                if let Some(ref app) = ctx.app {
                    let _ = app.emit("servers:changed", json!({ "id": saved.id }));
                }
                ToolResult::success(json!({
                    "created": true,
                    "connection": sanitize_server_config(&saved, false, None, false),
                }))
            }
            Err(e) => ToolResult::err(format!("保存连接失败: {}", e)),
        }
    }
}
