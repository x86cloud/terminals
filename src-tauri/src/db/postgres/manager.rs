use crate::core::{emit_conn_disconnected, next_conn_token, ServerConfig};
use crate::db::postgres::tls::build_rustls_connector;
use crate::tunnel::SshTunnel;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tokio::sync::{Mutex, RwLock};
use tokio_postgres::{Client, Config, NoTls};

pub(crate) type PgSessionHook = (AppHandle, String, u64, Arc<AtomicBool>);

pub(crate) struct PgServerEntry {
    pub(crate) cfg: ServerConfig,
    pub(crate) hook: Option<PgSessionHook>,
    pub(crate) tunnel: Mutex<Option<SshTunnel>>,
    pub(crate) clients: RwLock<HashMap<String, Arc<Client>>>,
    pub(crate) connect_lock: Mutex<()>,
}

pub struct PostgresManager {
    entries: RwLock<HashMap<String, Arc<PgServerEntry>>>,
}

impl Default for PostgresManager {
    fn default() -> Self {
        Self::new()
    }
}

async fn open_pg_ssh_tunnel(
    cfg: &ServerConfig,
    target_host: &str,
    target_port: u16,
    hook: Option<PgSessionHook>,
) -> Result<SshTunnel, String> {
    let ssh_host = cfg.postgres_ssh_host.trim();
    let ssh_port = if cfg.postgres_ssh_host_port > 0 {
        cfg.postgres_ssh_host_port as u16
    } else {
        22
    };
    let ssh_user = if cfg.postgres_ssh_user.trim().is_empty() {
        cfg.username.trim()
    } else {
        cfg.postgres_ssh_user.trim()
    };
    let ssh_pass = if !cfg.postgres_ssh_password.is_empty() {
        cfg.postgres_ssh_password.as_str()
    } else {
        cfg.password.as_str()
    };
    let ssh_passphrase = if !cfg.postgres_ssh_passphrase.is_empty() {
        cfg.postgres_ssh_passphrase.as_str()
    } else {
        cfg.passphrase.as_str()
    };
    let (auth_type, ssh_key) = if !cfg.postgres_ssh_key_data.trim().is_empty() {
        ("key", cfg.postgres_ssh_key_data.as_str())
    } else if !cfg.postgres_ssh_key_path.trim().is_empty() {
        ("key", cfg.postgres_ssh_key_path.as_str())
    } else if cfg.postgres_ssh_auth_type == "key" && !cfg.private_key.trim().is_empty() {
        ("key", cfg.private_key.as_str())
    } else {
        ("password", "")
    };

    let on_dc = hook.map(|(app, sid, token, dc_flag)| {
        let cb: crate::ssh::tunnel::TunnelDisconnectCallback = Box::new(move |dc| {
            tauri::async_runtime::spawn(async move {
                if dc_flag.swap(true, Ordering::SeqCst) {
                    return;
                }
                if let Some(state) = app.try_state::<crate::AppState>() {
                    if state.postgres.evict_if_token(&sid, token).await {
                        emit_conn_disconnected(&app, "postgres", &sid, dc.code, &dc.reason, false)
                            .await;
                    }
                }
            });
        });
        cb
    });

    SshTunnel::start_tcp_forward_with_disconnect(
        ssh_host,
        ssh_port,
        ssh_user,
        auth_type,
        ssh_pass,
        ssh_key,
        ssh_passphrase,
        target_host,
        target_port,
        on_dc,
    )
    .await
}

fn spawn_pg_connection<T>(connection: T, hook: Option<PgSessionHook>)
where
    T: std::future::Future<Output = Result<(), tokio_postgres::Error>> + Send + 'static,
{
    tokio::spawn(async move {
        let res = connection.await;
        if let Some((app, sid, token, dc_flag)) = hook {
            if dc_flag.swap(true, Ordering::SeqCst) {
                return;
            }
            if let Some(state) = app.try_state::<crate::AppState>() {
                if state.postgres.evict_if_token(&sid, token).await {
                    let reason = match res {
                        Ok(()) => "PostgreSQL connection closed".to_string(),
                        Err(e) => e.to_string(),
                    };
                    emit_conn_disconnected(
                        &app,
                        "postgres",
                        &sid,
                        "transport_error",
                        &reason,
                        false,
                    )
                    .await;
                }
            }
        }
    });
}

async fn connect_pg_client(
    cfg: &ServerConfig,
    target_host: &str,
    target_port: u16,
    db_name: &str,
    hook: Option<PgSessionHook>,
) -> Result<Client, String> {
    let resolved_db = if !db_name.trim().is_empty() {
        db_name.trim()
    } else if !cfg.postgres_database.trim().is_empty() {
        cfg.postgres_database.trim()
    } else {
        "postgres"
    };

    let conn_timeout = if cfg.postgres_connect_timeout > 0 {
        cfg.postgres_connect_timeout as u64
    } else {
        10
    };

    let mut pg_cfg = Config::new();
    pg_cfg.host(target_host);
    pg_cfg.port(target_port);
    pg_cfg.user(cfg.username.trim());
    if !cfg.password.is_empty() {
        pg_cfg.password(&cfg.password);
    }
    pg_cfg.dbname(resolved_db);
    pg_cfg.connect_timeout(Duration::from_secs(conn_timeout));
    pg_cfg.keepalives(true);
    pg_cfg.keepalives_idle(Duration::from_secs(15));
    if !cfg.postgres_schema.trim().is_empty() {
        pg_cfg.options(&format!("-c search_path={}", cfg.postgres_schema.trim()));
    }

    let ssl_mode = cfg.postgres_ssl_mode.trim().to_lowercase();
    let effective_mode = if ssl_mode.is_empty() {
        if cfg.use_tls {
            "require"
        } else {
            "disable"
        }
    } else {
        ssl_mode.as_str()
    };

    let timeout_dur = Duration::from_secs(conn_timeout);
    match effective_mode {
        "disable" | "false" | "none" => {
            let (client, connection) = tokio::time::timeout(timeout_dur, pg_cfg.connect(NoTls))
                .await
                .map_err(|_| "连接 PostgreSQL 超时".to_string())?
                .map_err(|e| format!("连接 PostgreSQL 失败: {}", e))?;
            spawn_pg_connection(connection, hook);
            Ok(client)
        }
        "verify-ca" | "verify-full" => {
            let tls = build_rustls_connector(true);
            let (client, connection) = tokio::time::timeout(timeout_dur, pg_cfg.connect(tls))
                .await
                .map_err(|_| "连接 PostgreSQL 超时".to_string())?
                .map_err(|e| format!("连接 PostgreSQL (TLS) 失败: {}", e))?;
            spawn_pg_connection(connection, hook);
            Ok(client)
        }
        "prefer" => {
            let tls = build_rustls_connector(false);
            match tokio::time::timeout(timeout_dur, pg_cfg.connect(tls)).await {
                Ok(Ok((client, connection))) => {
                    spawn_pg_connection(connection, hook);
                    Ok(client)
                }
                _ => {
                    let (client, connection) =
                        tokio::time::timeout(timeout_dur, pg_cfg.connect(NoTls))
                            .await
                            .map_err(|_| "连接 PostgreSQL 超时".to_string())?
                            .map_err(|e| format!("连接 PostgreSQL 失败: {}", e))?;
                    spawn_pg_connection(connection, hook);
                    Ok(client)
                }
            }
        }
        _ => {
            let tls = build_rustls_connector(false);
            let (client, connection) = tokio::time::timeout(timeout_dur, pg_cfg.connect(tls))
                .await
                .map_err(|_| "连接 PostgreSQL 超时".to_string())?
                .map_err(|e| format!("连接 PostgreSQL (TLS) 失败: {}", e))?;
            spawn_pg_connection(connection, hook);
            Ok(client)
        }
    }
}

impl PostgresManager {
    pub fn new() -> Self {
        Self {
            entries: RwLock::new(HashMap::new()),
        }
    }

    pub async fn evict_if_token(&self, server_id: &str, token: u64) -> bool {
        let matches = self
            .entries
            .read()
            .await
            .get(server_id)
            .and_then(|e| e.hook.as_ref().map(|(_, _, t, _)| *t == token))
            .unwrap_or(false);
        if !matches {
            return false;
        }
        self.close(server_id).await;
        true
    }

    pub async fn default_schema(&self, server_id: &str) -> String {
        let guard = self.entries.read().await;
        guard
            .get(server_id)
            .map(|e| {
                let s = e.cfg.postgres_schema.trim();
                if s.is_empty() {
                    "public".to_string()
                } else {
                    s.to_string()
                }
            })
            .unwrap_or_else(|| "public".to_string())
    }

    pub async fn get_client(&self, server_id: &str, db_name: &str) -> Result<Arc<Client>, String> {
        self.client_for(server_id, db_name, true).await
    }

    // Reuse open databases. A catalog lookup must not pin one connection per searched database.
    pub(crate) async fn client_for(
        &self,
        server_id: &str,
        db_name: &str,
        retain: bool,
    ) -> Result<Arc<Client>, String> {
        let entry = {
            let guard = self.entries.read().await;
            guard
                .get(server_id)
                .cloned()
                .ok_or_else(|| format!("服务器配置未加载或已断开: {}", server_id))?
        };

        let resolved_db = if !db_name.trim().is_empty() {
            db_name.trim().to_string()
        } else if !entry.cfg.postgres_database.trim().is_empty() {
            entry.cfg.postgres_database.trim().to_string()
        } else {
            "postgres".to_string()
        };

        if let Some(client) = entry.clients.read().await.get(&resolved_db).cloned() {
            if !client.is_closed() {
                return Ok(client);
            }
        }

        let _lock = entry.connect_lock.lock().await;
        let existing = entry.clients.read().await.get(&resolved_db).cloned();
        if let Some(client) = existing {
            if !client.is_closed() {
                return Ok(client);
            }
            entry.clients.write().await.remove(&resolved_db);
        }

        let mut host = entry.cfg.host.trim().to_string();
        let mut port = if entry.cfg.port > 0 {
            entry.cfg.port as u16
        } else {
            5432
        };

        if entry.cfg.postgres_ssh_enabled && !entry.cfg.postgres_ssh_host.trim().is_empty() {
            let mut tun_guard = entry.tunnel.lock().await;
            if let Some(tun) = tun_guard.as_ref() {
                host = "127.0.0.1".to_string();
                port = tun.local_port;
            } else {
                let tun = open_pg_ssh_tunnel(&entry.cfg, &host, port, entry.hook.clone())
                    .await
                    .map_err(|e| format!("建立 SSH 隧道失败: {}", e))?;
                host = "127.0.0.1".to_string();
                port = tun.local_port;
                *tun_guard = Some(tun);
            }
        }

        let client = connect_pg_client(
            &entry.cfg,
            &host,
            port,
            &resolved_db,
            if retain { entry.hook.clone() } else { None },
        )
        .await?;
        let arc_client = Arc::new(client);
        if !retain {
            return Ok(arc_client);
        }
        entry
            .clients
            .write()
            .await
            .insert(resolved_db, arc_client.clone());
        Ok(arc_client)
    }

    pub async fn test_connection(&self, cfg: ServerConfig) -> Result<Value, String> {
        let mut host = cfg.host.trim().to_string();
        if host.is_empty() {
            return Err("主机地址不能为空".to_string());
        }
        let mut port = if cfg.port > 0 {
            cfg.port as u16
        } else {
            5432
        };

        let mut _tun = None;
        if cfg.postgres_ssh_enabled && !cfg.postgres_ssh_host.trim().is_empty() {
            let t = open_pg_ssh_tunnel(&cfg, &host, port, None)
                .await
                .map_err(|e| format!("建立 SSH 隧道失败: {}", e))?;
            host = "127.0.0.1".to_string();
            port = t.local_port;
            _tun = Some(t);
        }

        let db_name = if cfg.postgres_database.trim().is_empty() {
            "postgres"
        } else {
            cfg.postgres_database.trim()
        };

        let start = Instant::now();
        let client = connect_pg_client(&cfg, &host, port, db_name, None).await?;
        client
            .simple_query("SELECT 1")
            .await
            .map_err(|e| format!("连接 PostgreSQL 失败: {}", e))?;
        let latency = start.elapsed().as_millis() as i64;

        Ok(json!({
            "connected": true,
            "pingMs": latency,
        }))
    }

    pub async fn connect_ex(&self, cfg: ServerConfig) -> Result<bool, String> {
        self.connect_ex_with_app(cfg, None).await
    }

    pub async fn connect_ex_with_app(
        &self,
        cfg: ServerConfig,
        app: Option<AppHandle>,
    ) -> Result<bool, String> {
        let id = cfg.id.clone();
        self.close(&id).await;
        let db_name = if cfg.postgres_database.trim().is_empty() {
            "postgres".to_string()
        } else {
            cfg.postgres_database.trim().to_string()
        };
        let hook = app.map(|app_h| {
            let token = next_conn_token();
            let flag = Arc::new(AtomicBool::new(false));
            (app_h, id.clone(), token, flag)
        });
        let entry = Arc::new(PgServerEntry {
            cfg,
            hook,
            tunnel: Mutex::new(None),
            clients: RwLock::new(HashMap::new()),
            connect_lock: Mutex::new(()),
        });
        self.entries.write().await.insert(id.clone(), entry);
        if let Err(e) = self.get_client(&id, &db_name).await {
            self.close(&id).await;
            return Err(e);
        }
        Ok(true)
    }

    pub async fn close(&self, server_id: &str) {
        if let Some(entry) = self.entries.write().await.remove(server_id) {
            if let Some((_, _, _, flag)) = &entry.hook {
                flag.store(true, Ordering::SeqCst);
            }
            entry.clients.write().await.clear();
            *entry.tunnel.lock().await = None;
        }
    }

    pub async fn close_all(&self) {
        let all = std::mem::take(&mut *self.entries.write().await);
        for (_, entry) in all {
            if let Some((_, _, _, flag)) = &entry.hook {
                flag.store(true, Ordering::SeqCst);
            }
            entry.clients.write().await.clear();
            *entry.tunnel.lock().await = None;
        }
    }

    pub async fn list_connections(&self) -> Vec<Value> {
        let guard = self.entries.read().await;
        guard
            .values()
            .map(|e| {
                json!({
                    "id": e.cfg.id,
                    "name": e.cfg.name,
                    "host": e.cfg.host,
                    "port": e.cfg.port,
                    "database": e.cfg.postgres_database,
                    "user": e.cfg.username,
                })
            })
            .collect()
    }

    pub async fn resolve_id(&self, id_or_name: &str) -> Result<String, String> {
        let guard = self.entries.read().await;
        let trimmed = id_or_name.trim();
        if !trimmed.is_empty() {
            if guard.contains_key(trimmed) {
                return Ok(trimmed.to_string());
            }
            for e in guard.values() {
                if e.cfg.name.eq_ignore_ascii_case(trimmed)
                    || e.cfg.host.eq_ignore_ascii_case(trimmed)
                    || e.cfg.id.eq_ignore_ascii_case(trimmed)
                {
                    return Ok(e.cfg.id.clone());
                }
            }
        }
        if guard.len() == 1 {
            if let Some(id) = guard.keys().next() {
                return Ok(id.clone());
            }
        }
        if guard.is_empty() {
            return Err(
                "当前暂无已连通的 PostgreSQL 数据库连接，请先在 PostgreSQL 界面中连接数据库"
                    .to_string(),
            );
        }
        Err(format!(
            "存在多个活跃的 PostgreSQL 连接，请指定明确的 server_id (当前活跃连接数: {})",
            guard.len()
        ))
    }
}
