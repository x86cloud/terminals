use crate::agent::runtime::AgentRuntime;
use crate::agent::tools_conn::ConnManagers;
use crate::agent::types::{emit_agent_event, SubAgentInfo};
use serde_json::json;
use std::collections::HashMap;
use tauri::AppHandle;

fn lookup_os_info(probed: &HashMap<String, String>, agent_id: &str, id: &str) -> String {
    probed
        .get(agent_id)
        .or_else(|| probed.get(id))
        .cloned()
        .unwrap_or_default()
}

impl AgentRuntime {
    pub fn is_agent_enabled(&self, agent_id: &str) -> bool {
        self.enabled_agents
            .read()
            .map(|g| g.contains(agent_id))
            .unwrap_or(false)
    }

    fn compute_agent_status(&self, agent_id: &str) -> String {
        let awaiting = self
            .awaiting_approval_counts
            .lock()
            .ok()
            .and_then(|g| g.get(agent_id).copied())
            .unwrap_or(0);
        if awaiting > 0 {
            return "awaiting_approval".to_string();
        }
        let running = self
            .running_agent_cancels
            .lock()
            .ok()
            .and_then(|g| g.get(agent_id).map(|v| v.len()))
            .unwrap_or(0);
        if running > 0 {
            "running".to_string()
        } else {
            "idle".to_string()
        }
    }

    pub fn set_agent_running(
        &self,
        app: Option<&AppHandle>,
        conversation_id: &str,
        run_id: &str,
        agent_id: &str,
        _running: bool,
    ) {
        let status = self.compute_agent_status(agent_id);
        emit_agent_event(
            app,
            conversation_id,
            run_id,
            None,
            agent_id,
            "subagent_status",
            json!({
                "agentId": agent_id,
                "status": status,
            }),
        );
    }

    pub fn set_agent_awaiting_approval(
        &self,
        app: Option<&AppHandle>,
        conversation_id: &str,
        run_id: &str,
        agent_id: &str,
        waiting: bool,
    ) {
        if let Ok(mut guard) = self.awaiting_approval_counts.lock() {
            let cnt = guard.entry(agent_id.to_string()).or_insert(0);
            if waiting {
                *cnt += 1;
            } else if *cnt > 0 {
                *cnt -= 1;
            }
            if *cnt == 0 {
                guard.remove(agent_id);
            }
        }
        let status = self.compute_agent_status(agent_id);
        emit_agent_event(
            app,
            conversation_id,
            run_id,
            None,
            agent_id,
            "subagent_status",
            json!({
                "agentId": agent_id,
                "status": status,
            }),
        );
    }

    pub fn set_probed_os(&self, key: &str, os_info: String) {
        if os_info.trim().is_empty() {
            return;
        }
        if let Ok(mut guard) = self.probed_os.write() {
            guard.insert(key.to_string(), os_info);
        }
    }

    pub async fn list_subagents(&self, conns: &ConnManagers) -> Vec<SubAgentInfo> {
        let (
            sessions,
            mysql_sessions,
            docker_conns,
            k8s_conns,
            redis_conns,
            pg_conns,
            mongo_conns,
        ) = tokio::join!(
            conns.ssh.list_sessions(),
            conns.mysql.list_sessions(),
            conns.docker.list_connections(),
            conns.k8s.list_connections(),
            conns.redis.list_connections(),
            conns.postgres.list_connections(),
            conns.mongo.list_connections(),
        );

        let probed_guard = self.probed_os.read().ok();
        let empty_map = HashMap::new();
        let probed_map: &HashMap<String, String> = probed_guard
            .as_deref()
            .unwrap_or(&empty_map);

        let mut out = Vec::new();
        for s in sessions {
            if !s.connected {
                continue;
            }
            let agent_id = format!("ssh:{}", s.id);
            let enabled = self.is_agent_enabled(&agent_id);
            let status = self.compute_agent_status(&agent_id);
            let os_info = if !s.os_info.trim().is_empty() {
                s.os_info
            } else {
                lookup_os_info(probed_map, &agent_id, &s.id)
            };
            out.push(SubAgentInfo {
                agent_id,
                session_id: s.id,
                kind: "ssh".to_string(),
                name: s.title,
                user: s.username,
                host: s.host,
                port: s.port,
                os_info,
                enabled,
                status,
            });
        }
        for (m, username) in mysql_sessions {
            if !m.connected {
                continue;
            }
            let agent_id = format!("mysql:{}", m.id);
            let enabled = self.is_agent_enabled(&agent_id);
            let status = self.compute_agent_status(&agent_id);
            let mut os_info = lookup_os_info(probed_map, &agent_id, &m.id);
            if !m.database.trim().is_empty() {
                if os_info.is_empty() {
                    os_info = format!("db: {}", m.database.trim());
                } else if !os_info.contains(&m.database) {
                    os_info = format!("{} · db: {}", os_info, m.database.trim());
                }
            }
            out.push(SubAgentInfo {
                agent_id,
                session_id: m.id,
                kind: "mysql".to_string(),
                name: m.title,
                user: if username.trim().is_empty() {
                    "root".to_string()
                } else {
                    username
                },
                host: m.host,
                port: m.port,
                os_info,
                enabled,
                status,
            });
        }
        for d in docker_conns {
            let id = d.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if id.is_empty() {
                continue;
            }
            let name = d
                .get("name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(&id)
                .to_string();
            let target = d.get("target").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let agent_id = format!("docker:{}", id);
            let enabled = self.is_agent_enabled(&agent_id);
            let status = self.compute_agent_status(&agent_id);
            let os_info = lookup_os_info(probed_map, &agent_id, &id);
            out.push(SubAgentInfo {
                agent_id,
                session_id: id,
                kind: "docker".to_string(),
                name,
                user: "root".to_string(),
                host: if target.is_empty() { "docker".to_string() } else { target },
                port: 0,
                os_info,
                enabled,
                status,
            });
        }
        for k in k8s_conns {
            let id = k.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if id.is_empty() {
                continue;
            }
            let name = k
                .get("name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(&id)
                .to_string();
            let target = k.get("target").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let context = k.get("context").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let ns = k.get("namespace").and_then(|v| v.as_str()).unwrap_or("default").to_string();
            let agent_id = format!("k8s:{}", id);
            let enabled = self.is_agent_enabled(&agent_id);
            let status = self.compute_agent_status(&agent_id);
            let mut os_info = lookup_os_info(probed_map, &agent_id, &id);
            if os_info.is_empty() && !ns.is_empty() {
                os_info = format!("ns: {}", ns);
            }
            out.push(SubAgentInfo {
                agent_id,
                session_id: id,
                kind: "k8s".to_string(),
                name,
                user: if context.is_empty() { ns } else { context },
                host: if target.is_empty() { "k8s".to_string() } else { target },
                port: 0,
                os_info,
                enabled,
                status,
            });
        }
        for r in redis_conns {
            let id = r.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if id.is_empty() {
                continue;
            }
            let name = r
                .get("name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(&id)
                .to_string();
            let host = r.get("host").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let port = r.get("port").and_then(|v| v.as_u64()).unwrap_or(6379) as u16;
            let user = r.get("user").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let db = r.get("db").and_then(|v| v.as_i64()).unwrap_or(0);
            let agent_id = format!("redis:{}", id);
            let enabled = self.is_agent_enabled(&agent_id);
            let status = self.compute_agent_status(&agent_id);
            let mut os_info = lookup_os_info(probed_map, &agent_id, &id);
            if os_info.is_empty() {
                os_info = format!("db{}", db);
            } else {
                os_info = format!("{} · db{}", os_info, db);
            }
            out.push(SubAgentInfo {
                agent_id,
                session_id: id,
                kind: "redis".to_string(),
                name,
                user,
                host,
                port: port as i32,
                os_info,
                enabled,
                status,
            });
        }
        for p in pg_conns {
            let id = p.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if id.is_empty() {
                continue;
            }
            let name = p
                .get("name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(&id)
                .to_string();
            let host = p.get("host").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let port = p.get("port").and_then(|v| v.as_u64()).unwrap_or(5432) as u16;
            let user = p.get("user").and_then(|v| v.as_str()).unwrap_or("postgres").to_string();
            let database = p.get("database").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let agent_id = format!("postgres:{}", id);
            let enabled = self.is_agent_enabled(&agent_id);
            let status = self.compute_agent_status(&agent_id);
            let mut os_info = lookup_os_info(probed_map, &agent_id, &id);
            if !database.trim().is_empty() {
                if os_info.is_empty() {
                    os_info = format!("db: {}", database.trim());
                } else if !os_info.contains(&database) {
                    os_info = format!("{} · db: {}", os_info, database.trim());
                }
            }
            out.push(SubAgentInfo {
                agent_id,
                session_id: id,
                kind: "postgres".to_string(),
                name,
                user,
                host,
                port: port as i32,
                os_info,
                enabled,
                status,
            });
        }
        for m in mongo_conns {
            let id = m.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if id.is_empty() {
                continue;
            }
            let name = m
                .get("name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(&id)
                .to_string();
            let host = m.get("host").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let port = m.get("port").and_then(|v| v.as_u64()).unwrap_or(27017) as u16;
            let agent_id = format!("mongo:{}", id);
            let enabled = self.is_agent_enabled(&agent_id);
            let status = self.compute_agent_status(&agent_id);
            let os_info = lookup_os_info(probed_map, &agent_id, &id);
            out.push(SubAgentInfo {
                agent_id,
                session_id: id,
                kind: "mongo".to_string(),
                name,
                user: String::new(),
                host,
                port: port as i32,
                os_info,
                enabled,
                status,
            });
        }
        out
    }

    pub async fn emit_subagents_sync(&self, app: &AppHandle, conns: &ConnManagers) {
        let list = self.list_subagents(conns).await;
        emit_agent_event(
            Some(app),
            "",
            "",
            None,
            "main",
            "subagents_sync",
            json!({ "subagents": list }),
        );
    }

    pub async fn set_subagent_enabled(
        &self,
        app: &AppHandle,
        conns: &ConnManagers,
        agent_id: &str,
        enabled: bool,
    ) -> Result<Vec<SubAgentInfo>, String> {
        if let Ok(mut guard) = self.enabled_agents.write() {
            if enabled {
                guard.insert(agent_id.to_string());
            } else {
                guard.remove(agent_id);
            }
        }
        if !enabled {
            self.cancel_agent_tasks(agent_id);
        }
        let list = self.list_subagents(conns).await;
        let status = self.compute_agent_status(agent_id);
        emit_agent_event(
            Some(app),
            "",
            "",
            None,
            agent_id,
            "subagent_status",
            json!({
                "agentId": agent_id,
                "status": status,
                "enabled": enabled,
            }),
        );
        emit_agent_event(
            Some(app),
            "",
            "",
            None,
            "main",
            "subagents_sync",
            json!({ "subagents": list }),
        );
        Ok(list)
    }

    pub async fn on_agent_disconnected(&self, app: &AppHandle, kind: &str, session_id: &str) {
        let agent_id = format!("{}:{}", kind, session_id);
        if let Ok(mut guard) = self.enabled_agents.write() {
            guard.remove(&agent_id);
        }
        self.cancel_agent_tasks(&agent_id);

        if let Ok(mut guard) = self.always_allow.write() {
            guard.retain(|(_, sid, _)| {
                sid != session_id && sid != &agent_id && !sid.starts_with(&agent_id)
            });
        }
        if let Ok(mut guard) = self.probed_os.write() {
            guard.remove(session_id);
            guard.remove(&agent_id);
        }
        {
            let mut mem_guard = self.subagent_memories.lock().await;
            mem_guard.retain(|(_, aid), _| aid != &agent_id);
        }

        emit_agent_event(
            Some(app),
            "",
            "",
            None,
            &agent_id,
            "subagent_status",
            json!({
                "agentId": agent_id,
                "status": "offline",
                "enabled": false,
            }),
        );
    }

    pub async fn on_proto_disconnected(&self, app: &AppHandle, kind: &str, session_id: &str) {
        self.on_agent_disconnected(app, kind, session_id).await;
    }

    pub async fn on_ssh_disconnected(&self, app: &AppHandle, session_id: &str) {
        self.on_agent_disconnected(app, "ssh", session_id).await;
    }

    pub async fn on_docker_disconnected(&self, app: &AppHandle, server_id: &str) {
        self.on_agent_disconnected(app, "docker", server_id).await;
    }

    pub async fn on_mysql_disconnected(&self, app: &AppHandle, server_id: &str) {
        self.on_agent_disconnected(app, "mysql", server_id).await;
    }
}
