use crate::core::{emit_conn_disconnected, next_conn_token, ServerConfig};
use crate::db::mysql::types::{
    is_mysql_disconnect_error, quote_ident, MysqlConnEx, MysqlSessionInfo,
};
use crate::tunnel::SshTunnel;
use mysql_async::prelude::*;
use mysql_async::{OptsBuilder, Pool, PoolConstraints, PoolOpts, SslOpts};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tokio::sync::RwLock;

pub struct MysqlManager {
    pub(crate) conns: RwLock<HashMap<String, Arc<MysqlConnEx>>>,
}

impl Default for MysqlManager {
    fn default() -> Self {
        Self::new()
    }
}

fn is_same_mysql_config(a: &ServerConfig, b: &ServerConfig) -> bool {
    a.host == b.host
        && a.display_port() == b.display_port()
        && a.username == b.username
        && a.password == b.password
        && a.database == b.database
        && a.mysql_tls == b.mysql_tls
        && a.mysql_ssl_enabled == b.mysql_ssl_enabled
        && a.mysql_max_open_conns == b.mysql_max_open_conns
        && a.mysql_max_idle_conns == b.mysql_max_idle_conns
        && a.mysql_conn_max_lifetime == b.mysql_conn_max_lifetime
        && a.mysql_ssh_enabled == b.mysql_ssh_enabled
        && a.mysql_ssh_host == b.mysql_ssh_host
        && a.mysql_ssh_host_port == b.mysql_ssh_host_port
        && a.mysql_ssh_user == b.mysql_ssh_user
        && a.mysql_ssh_auth_type == b.mysql_ssh_auth_type
        && a.mysql_ssh_password == b.mysql_ssh_password
        && a.mysql_ssh_key_path == b.mysql_ssh_key_path
        && a.mysql_ssh_key_data == b.mysql_ssh_key_data
        && a.mysql_ssh_passphrase == b.mysql_ssh_passphrase
        && a.mysql_ssh_proxy_local_port == b.mysql_ssh_proxy_local_port
}

pub type MysqlTunnelHook = (AppHandle, String, u64, Arc<AtomicBool>);

pub async fn build_mysql_pool_and_tunnel(
    cfg: &ServerConfig,
    tunnel_hook: Option<MysqlTunnelHook>,
) -> Result<(Pool, Option<SshTunnel>), String> {
    let mut target_host = cfg.host.trim().to_string();
    let mut target_port = cfg.display_port() as u16;
    let mut tunnel = None;

    if cfg.mysql_ssh_enabled && !cfg.mysql_ssh_host.trim().is_empty() {
        let ssh_host = cfg.mysql_ssh_host.trim();
        let ssh_port = if cfg.mysql_ssh_host_port > 0 {
            cfg.mysql_ssh_host_port as u16
        } else {
            22
        };
        let ssh_user = if cfg.mysql_ssh_user.trim().is_empty() {
            cfg.username.trim()
        } else {
            cfg.mysql_ssh_user.trim()
        };

        let explicit_auth = cfg.mysql_ssh_auth_type.trim().to_lowercase();
        let (auth_type, ssh_key) = if explicit_auth == "key" || explicit_auth == "privatekey" {
            if !cfg.mysql_ssh_key_data.trim().is_empty() {
                ("key", cfg.mysql_ssh_key_data.as_str())
            } else if !cfg.mysql_ssh_key_path.trim().is_empty() {
                ("key", cfg.mysql_ssh_key_path.as_str())
            } else {
                ("key", cfg.private_key.as_str())
            }
        } else if explicit_auth == "password" {
            ("password", "")
        } else if !cfg.mysql_ssh_key_data.trim().is_empty() {
            ("key", cfg.mysql_ssh_key_data.as_str())
        } else if !cfg.mysql_ssh_key_path.trim().is_empty() {
            ("key", cfg.mysql_ssh_key_path.as_str())
        } else if !cfg.private_key.trim().is_empty() {
            ("key", cfg.private_key.as_str())
        } else {
            ("password", "")
        };

        let ssh_password = if !cfg.mysql_ssh_password.is_empty() {
            cfg.mysql_ssh_password.as_str()
        } else {
            cfg.password.as_str()
        };
        let ssh_passphrase = if !cfg.mysql_ssh_passphrase.is_empty() {
            cfg.mysql_ssh_passphrase.as_str()
        } else {
            cfg.passphrase.as_str()
        };

        let on_dc = tunnel_hook.map(|(app, sid, token, dc_flag)| {
            let cb: crate::ssh::tunnel::TunnelDisconnectCallback = Box::new(move |dc| {
                tauri::async_runtime::spawn(async move {
                    if dc_flag.swap(true, Ordering::SeqCst) {
                        return;
                    }
                    if let Some(state) = app.try_state::<crate::AppState>() {
                        if state.mysql.evict_if_token(&sid, token).await {
                            emit_conn_disconnected(
                                &app,
                                "mysql",
                                &sid,
                                dc.code,
                                &dc.reason,
                                false,
                            )
                            .await;
                        }
                    }
                });
            });
            cb
        });
        let tun = SshTunnel::start_tcp_forward_with_disconnect(
            ssh_host,
            ssh_port,
            ssh_user,
            auth_type,
            ssh_password,
            ssh_key,
            ssh_passphrase,
            &target_host,
            target_port,
            on_dc,
        )
        .await?;
        target_host = "127.0.0.1".to_string();
        target_port = tun.local_port;
        tunnel = Some(tun);
    }

    let max_conns = if cfg.mysql_max_open_conns > 0 {
        cfg.mysql_max_open_conns as usize
    } else {
        15
    };
    let min_conns = if cfg.mysql_max_idle_conns > 0 {
        (cfg.mysql_max_idle_conns as usize).min(max_conns)
    } else {
        5usize.min(max_conns)
    };

    let mut builder = OptsBuilder::default()
        .ip_or_hostname(target_host)
        .tcp_port(target_port)
        .tcp_keepalive(Some(15_000u32))
        .user(if cfg.username.trim().is_empty() {
            None
        } else {
            Some(cfg.username.clone())
        })
        .pass(if cfg.password.is_empty() {
            None
        } else {
            Some(cfg.password.clone())
        })
        .db_name(if cfg.database.trim().is_empty() {
            None
        } else {
            Some(cfg.database.trim().to_string())
        });

    let tls_str = cfg.mysql_tls.trim().to_lowercase();
    let use_ssl = cfg.mysql_ssl_enabled
        || (!tls_str.is_empty() && tls_str != "false" && tls_str != "disable" && tls_str != "none");
    if use_ssl {
        let accept_invalid = tls_str == "skip-verify" || tls_str == "preferred" || tls_str.is_empty();
        let ssl_opts = if accept_invalid {
            SslOpts::default().with_danger_accept_invalid_certs(true)
        } else {
            SslOpts::default()
        };
        builder = builder.ssl_opts(Some(ssl_opts));
    }

    let mut pool_opts = PoolOpts::default();
    if let Some(constraints) = PoolConstraints::new(min_conns, max_conns) {
        pool_opts = pool_opts.with_constraints(constraints);
    }
    if cfg.mysql_conn_max_lifetime > 0 {
        pool_opts = pool_opts.with_abs_conn_ttl(Some(Duration::from_secs(
            cfg.mysql_conn_max_lifetime as u64,
        )));
    }
    builder = builder.pool_opts(pool_opts);

    let pool = Pool::new(builder);
    Ok((pool, tunnel))
}

impl MysqlManager {
    pub fn new() -> Self {
        Self {
            conns: RwLock::new(HashMap::new()),
        }
    }

    pub async fn open(&self, id: &str, cfg: ServerConfig) -> Result<(), String> {
        self.open_with_app(id, cfg, None).await
    }

    pub async fn open_with_app(
        &self,
        id: &str,
        cfg: ServerConfig,
        app: Option<AppHandle>,
    ) -> Result<(), String> {
        let existing = {
            let guard = self.conns.read().await;
            guard.get(id).cloned()
        };

        if let Some(old) = existing {
            if is_same_mysql_config(&old.cfg, &cfg) {
                let ping_res = tokio::time::timeout(Duration::from_secs(2), async {
                    let mut conn = old.pool.get_conn().await.map_err(|e| e.to_string())?;
                    conn.ping().await.map_err(|e| e.to_string())
                })
                .await;
                if matches!(ping_res, Ok(Ok(()))) {
                    return Ok(());
                }
            }
        }

        let conn_token = next_conn_token();
        let dc_flag = Arc::new(AtomicBool::new(false));
        let hook = app
            .as_ref()
            .map(|a| (a.clone(), id.to_string(), conn_token, dc_flag.clone()));

        let (pool, tunnel) = build_mysql_pool_and_tunnel(&cfg, hook).await?;

        let ping_res = tokio::time::timeout(Duration::from_secs(10), async {
            let mut conn = pool.get_conn().await.map_err(|e| e.to_string())?;
            conn.ping().await.map_err(|e| e.to_string())
        })
        .await;

        match ping_res {
            Ok(Ok(())) => {}
            Ok(Err(e)) => {
                dc_flag.store(true, Ordering::SeqCst);
                let _ = pool.disconnect().await;
                return Err(format!("连接 MySQL 失败: {}", e));
            }
            Err(_) => {
                dc_flag.store(true, Ordering::SeqCst);
                let _ = pool.disconnect().await;
                return Err("连接 MySQL 超时".to_string());
            }
        }

        let mc = Arc::new(MysqlConnEx {
            id: id.to_string(),
            pool,
            default_db: cfg.database.trim().to_string(),
            cfg,
            tunnel,
            conn_token,
            app,
            disconnected: dc_flag,
        });

        let to_close = {
            let mut guard = self.conns.write().await;
            guard.insert(id.to_string(), mc)
        };

        if let Some(old) = to_close {
            old.disconnected.store(true, Ordering::SeqCst);
            let _ = old.pool.clone().disconnect().await;
        }

        Ok(())
    }

    pub async fn test_connection(&self, cfg: ServerConfig) -> Result<Value, String> {
        let (pool, _tunnel) = build_mysql_pool_and_tunnel(&cfg, None).await?;
        let start = Instant::now();
        let res = tokio::time::timeout(Duration::from_secs(5), async {
            let mut conn = pool.get_conn().await.map_err(|e| e.to_string())?;
            conn.ping().await.map_err(|e| e.to_string())
        })
        .await;
        let _ = pool.disconnect().await;

        match res {
            Ok(Ok(())) => Ok(json!({
                "connected": true,
                "pingMs": start.elapsed().as_millis() as i64,
            })),
            Ok(Err(e)) => Err(format!("连接 MySQL 失败: {}", e)),
            Err(_) => Err("连接 MySQL 超时".to_string()),
        }
    }

    pub(crate) async fn get(&self, id: &str) -> Result<Arc<MysqlConnEx>, String> {
        let guard = self.conns.read().await;
        guard
            .get(id)
            .cloned()
            .ok_or_else(|| "MySQL 连接不存在或已断开，请重新连接".to_string())
    }

    pub async fn evict_if_token(&self, id: &str, token: u64) -> bool {
        let matches = self
            .conns
            .read()
            .await
            .get(id)
            .map(|c| c.conn_token == token)
            .unwrap_or(false);
        if !matches {
            return false;
        }
        self.close(id).await;
        true
    }

    pub(crate) async fn handle_op_error(&self, mc: &MysqlConnEx, err: &mysql_async::Error) {
        if !is_mysql_disconnect_error(err) {
            return;
        }
        let Some(app) = mc.app.clone() else {
            return;
        };
        if mc.disconnected.swap(true, Ordering::SeqCst) {
            return;
        }
        let id = mc.id.clone();
        let token = mc.conn_token;
        let reason = err.to_string();
        if self.evict_if_token(&id, token).await {
            emit_conn_disconnected(&app, "mysql", &id, "transport_error", &reason, false).await;
        }
    }

    pub async fn close(&self, id: &str) {
        let removed = {
            let mut guard = self.conns.write().await;
            guard.remove(id)
        };
        if let Some(c) = removed {
            c.disconnected.store(true, Ordering::SeqCst);
            let _ = c.pool.clone().disconnect().await;
        }
    }

    pub async fn close_all(&self) {
        let all = {
            let mut guard = self.conns.write().await;
            std::mem::take(&mut *guard)
        };
        for (_, c) in all {
            c.disconnected.store(true, Ordering::SeqCst);
            let _ = c.pool.clone().disconnect().await;
        }
    }

    pub async fn list_connections(&self) -> Vec<Value> {
        let guard = self.conns.read().await;
        guard
            .iter()
            .map(|(id, mc)| {
                json!({
                    "id": id,
                    "name": mc.cfg.name,
                    "host": mc.cfg.host,
                    "port": mc.cfg.port,
                    "database": mc.default_db,
                    "user": mc.cfg.username,
                })
            })
            .collect()
    }

    pub async fn list_sessions(&self) -> Vec<(MysqlSessionInfo, String)> {
        let guard = self.conns.read().await;
        let mut list = Vec::with_capacity(guard.len());
        for (id, mc) in guard.iter() {
            list.push((
                MysqlSessionInfo {
                    id: id.clone(),
                    server_id: id.clone(),
                    title: mc.cfg.label(),
                    host: mc.cfg.host.clone(),
                    port: mc.cfg.display_port(),
                    database: mc.default_db.clone(),
                    connected: true,
                },
                mc.cfg.username.clone(),
            ));
        }
        list.sort_by(|a, b| a.0.title.cmp(&b.0.title).then_with(|| a.0.id.cmp(&b.0.id)));
        list
    }

    pub async fn resolve_id(&self, id_or_name: &str) -> Result<String, String> {
        let guard = self.conns.read().await;
        let trimmed = id_or_name.trim();
        if !trimmed.is_empty() {
            if guard.contains_key(trimmed) {
                return Ok(trimmed.to_string());
            }
            for (id, mc) in guard.iter() {
                if mc.cfg.name.eq_ignore_ascii_case(trimmed)
                    || mc.cfg.host.eq_ignore_ascii_case(trimmed)
                    || id.eq_ignore_ascii_case(trimmed)
                {
                    return Ok(id.clone());
                }
            }
        }
        if guard.len() == 1 {
            if let Some(id) = guard.keys().next() {
                return Ok(id.clone());
            }
        }
        if guard.is_empty() {
            return Err("当前暂无已连通的 MySQL 数据库连接，请先在 MySQL 界面中连接数据库".to_string());
        }
        Err(format!(
            "存在多个活跃的 MySQL 连接，请指定明确的 server_id (当前活跃连接数: {})",
            guard.len()
        ))
    }

    pub(crate) async fn get_conn_with_db(
        &self,
        id: &str,
        db_name: &str,
    ) -> Result<(Arc<MysqlConnEx>, mysql_async::Conn), String> {
        let mc = self.get(id).await?;
        let mut conn = match mc.pool.get_conn().await {
            Ok(c) => c,
            Err(e) => {
                self.handle_op_error(&mc, &e).await;
                return Err(format!("获取 MySQL 连接失败: {}", e));
            }
        };

        let trimmed_db = db_name.trim();
        if !trimmed_db.is_empty() {
            if let Err(e) = conn.query_drop(format!("USE {}", quote_ident(trimmed_db))).await {
                self.handle_op_error(&mc, &e).await;
                return Err(format!("切换数据库失败: {}", e));
            }
        }
        Ok((mc, conn))
    }
}
