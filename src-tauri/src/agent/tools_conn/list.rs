use super::{extract_ids, sanitize_server_config, ConnManagers};
use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::AgentRuntime;
use async_trait::async_trait;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

pub struct ConnListTool {
    pub runtime: Arc<AgentRuntime>,
    pub conns: ConnManagers,
}

#[async_trait]
impl AgentTool for ConnListTool {
    fn name(&self) -> &str {
        "conn_list"
    }

    fn description(&self) -> &str {
        "List all saved connection configurations (covering SSH, MySQL, Redis, PostgreSQL, MongoDB, Docker, Kubernetes, SQLite, MQTT, etc.). \
        Sensitive credentials such as passwords, private keys, and tokens are strictly masked; includes live connection status and sub-agent enablement."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "type": {
                    "type": "string",
                    "description": "Optional protocol filter: ssh / mysql / redis / postgres / mongo / docker / k8s / sqlite / mqtt"
                },
                "keyword": {
                    "type": "string",
                    "description": "Optional keyword to filter by connection name, host, or remark"
                }
            }
        })
    }

    fn format_title(&self, arguments: &str) -> String {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let typ = args.get("type").and_then(|v| v.as_str()).unwrap_or("").trim();
        if typ.is_empty() {
            "Listed saved connections".to_string()
        } else {
            format!("Listed saved {} connections", typ)
        }
    }

    async fn execute(&self, _ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let filter_type = args
            .get("type")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let keyword = args
            .get("keyword")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();

        let servers = self.conns.store.list();

        let (
            ssh_sessions,
            mysql_sessions,
            redis_conns,
            pg_conns,
            mongo_conns,
            docker_conns,
            k8s_conns,
        ) = tokio::join!(
            self.conns.ssh.list_sessions(),
            self.conns.mysql.list_sessions(),
            self.conns.redis.list_connections(),
            self.conns.postgres.list_connections(),
            self.conns.mongo.list_connections(),
            self.conns.docker.list_connections(),
            self.conns.k8s.list_connections(),
        );

        let mut ssh_by_server: HashMap<String, String> = HashMap::new();
        for s in ssh_sessions {
            if s.connected {
                ssh_by_server.insert(s.server_id.clone(), s.id.clone());
            }
        }
        let mysql_ids: HashSet<String> = mysql_sessions.into_iter().map(|(m, _)| m.id).collect();
        let redis_ids = extract_ids(redis_conns);
        let pg_ids = extract_ids(pg_conns);
        let mongo_ids = extract_ids(mongo_conns);
        let docker_ids = extract_ids(docker_conns);
        let k8s_ids = extract_ids(k8s_conns);

        let mut items = Vec::new();
        for cfg in &servers {
            let ct = cfg.normalized_type();
            if !filter_type.is_empty() && ct != filter_type {
                continue;
            }
            if !keyword.is_empty() {
                let hay = format!(
                    "{} {} {} {} {}",
                    cfg.name, cfg.host, cfg.username, cfg.database, cfg.remark
                )
                .to_ascii_lowercase();
                if !hay.contains(&keyword) {
                    continue;
                }
            }

            let (connected, agent_id) = match ct {
                "ssh" => {
                    if let Some(sid) = ssh_by_server.get(&cfg.id) {
                        (true, Some(format!("ssh:{}", sid)))
                    } else {
                        (false, None)
                    }
                }
                "mysql" => {
                    let conn = mysql_ids.contains(&cfg.id);
                    (conn, conn.then(|| format!("mysql:{}", cfg.id)))
                }
                "redis" => {
                    let conn = redis_ids.contains(&cfg.id);
                    (conn, conn.then(|| format!("redis:{}", cfg.id)))
                }
                "postgres" => {
                    let conn = pg_ids.contains(&cfg.id);
                    (conn, conn.then(|| format!("postgres:{}", cfg.id)))
                }
                "mongo" => {
                    let conn = mongo_ids.contains(&cfg.id);
                    (conn, conn.then(|| format!("mongo:{}", cfg.id)))
                }
                "docker" => {
                    let conn = docker_ids.contains(&cfg.id);
                    (conn, conn.then(|| format!("docker:{}", cfg.id)))
                }
                "k8s" => {
                    let conn = k8s_ids.contains(&cfg.id);
                    (conn, conn.then(|| format!("k8s:{}", cfg.id)))
                }
                _ => (false, None),
            };
            let agent_enabled = agent_id
                .as_deref()
                .map(|aid| self.runtime.is_agent_enabled(aid))
                .unwrap_or(false);

            items.push(sanitize_server_config(
                cfg,
                connected,
                agent_id.as_deref(),
                agent_enabled,
            ));
        }

        ToolResult::success(json!({
            "count": items.len(),
            "connections": items,
        }))
    }
}
