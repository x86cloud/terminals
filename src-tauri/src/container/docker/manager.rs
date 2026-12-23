use crate::container::docker::types::{DockerOverview, DockerPruneReport};
use crate::container::docker::utils::{format_bytes, i64_field, str_field, str_vec_field};
use crate::core::{emit_conn_disconnected, next_conn_token, ServerConfig};
use crate::tunnel::SshTunnel;
use bollard::Docker;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tokio::sync::{Mutex, RwLock};
use tokio_util::sync::CancellationToken;

#[derive(Clone)]
pub struct DockerClient {
    pub cfg: ServerConfig,
    pub cli: Docker,
    pub target_info: String,
    pub endpoint_type: String,
    pub(crate) conn_token: u64,
    pub(crate) ssh_tunnel: Option<Arc<Mutex<SshTunnel>>>,
    pub(crate) tls_bridge_cancel: Option<CancellationToken>,
}

impl DockerClient {
    pub async fn connect(cfg: ServerConfig) -> Result<Self, String> {
        Self::connect_with_app(cfg, None).await
    }

    pub async fn connect_with_app(cfg: ServerConfig, app: Option<AppHandle>) -> Result<Self, String> {
        let conn_token = next_conn_token();
        let mut ep_type = cfg.docker_endpoint_type.trim().to_lowercase();
        if ep_type.is_empty() {
            if !cfg.docker_socket_path.trim().is_empty() {
                ep_type = "unix".to_string();
            } else if !cfg.docker_ssh_host.trim().is_empty() {
                ep_type = "ssh".to_string();
            } else if !cfg.host.trim().is_empty() {
                ep_type = "tcp".to_string();
            } else {
                ep_type = "unix".to_string();
            }
        }

        let mut ssh_tunnel_holder = None;
        let mut tls_bridge_cancel = None;
        let target_info: String;

        let cli = match ep_type.as_str() {
            "unix" => {
                let mut socket_path = cfg.docker_socket_path.trim().to_string();
                if socket_path.is_empty() {
                    if cfg!(target_os = "windows") {
                        socket_path = "//./pipe/docker_engine".to_string();
                    } else {
                        socket_path = "/var/run/docker.sock".to_string();
                    }
                }
                target_info = socket_path.clone();

                let is_default_sock = socket_path == "/var/run/docker.sock"
                    || socket_path == "//./pipe/docker_engine"
                    || socket_path == "npipe:////./pipe/docker_engine"
                    || socket_path == "unix:///var/run/docker.sock";

                if is_default_sock {
                    Docker::connect_with_local_defaults()
                        .or_else(|_| {
                            Docker::connect_with_socket(
                                &socket_path,
                                120,
                                bollard::API_DEFAULT_VERSION,
                            )
                        })
                        .map_err(|e| format!("初始化本地 Docker 客户端失败: {}", e))?
                } else {
                    Docker::connect_with_socket(&socket_path, 120, bollard::API_DEFAULT_VERSION)
                        .or_else(|_| Docker::connect_with_local_defaults())
                        .map_err(|e| format!("连接 Docker Socket ({}) 失败: {}", socket_path, e))?
                }
            }
            "tcp" | "http" | "https" => {
                let (clean_host, port, use_tls) = parse_docker_tcp_target(&cfg, &ep_type);
                if use_tls {
                    target_info = format!("https://{}:{}", clean_host, port);
                    let tls_cfg = build_docker_tls_config(&cfg).await?;
                    let (local_addr, cancel_token) =
                        spawn_docker_tls_bridge(clean_host, port, tls_cfg).await?;
                    tls_bridge_cancel = Some(cancel_token);
                    let local_url = format!("http://{}", local_addr);
                    Docker::connect_with_http(&local_url, 120, bollard::API_DEFAULT_VERSION)
                        .map_err(|e| format!("连接 Docker HTTPS ({}) 失败: {}", target_info, e))?
                } else {
                    target_info = format!("{}:{}", clean_host, port);
                    let url = format!("http://{}:{}", clean_host, port);
                    Docker::connect_with_http(&url, 120, bollard::API_DEFAULT_VERSION)
                        .map_err(|e| format!("连接 Docker HTTP ({}) 失败: {}", url, e))?
                }
            }
            "ssh" => {
                let ssh_host = if cfg.docker_ssh_host.trim().is_empty() {
                    cfg.host.trim().to_string()
                } else {
                    cfg.docker_ssh_host.trim().to_string()
                };
                let ssh_port = if cfg.docker_ssh_port > 0 {
                    cfg.docker_ssh_port as u16
                } else if cfg.port > 0 {
                    cfg.port as u16
                } else {
                    22
                };
                let ssh_user = if !cfg.docker_ssh_user.trim().is_empty() {
                    cfg.docker_ssh_user.trim().to_string()
                } else if !cfg.username.trim().is_empty() {
                    cfg.username.trim().to_string()
                } else {
                    "root".to_string()
                };
                let auth_type = if !cfg.docker_ssh_auth_type.trim().is_empty() {
                    cfg.docker_ssh_auth_type.trim().to_string()
                } else if !cfg.auth_type.trim().is_empty() {
                    cfg.auth_type.trim().to_string()
                } else {
                    "password".to_string()
                };
                let password = if !cfg.docker_ssh_password.is_empty() {
                    cfg.docker_ssh_password.clone()
                } else {
                    cfg.password.clone()
                };
                let key_str = if !cfg.docker_ssh_key_data.trim().is_empty() {
                    cfg.docker_ssh_key_data.clone()
                } else if !cfg.docker_ssh_key_path.trim().is_empty() {
                    cfg.docker_ssh_key_path.clone()
                } else {
                    cfg.private_key.clone()
                };
                let passphrase = if !cfg.docker_ssh_passphrase.is_empty() {
                    cfg.docker_ssh_passphrase.clone()
                } else {
                    cfg.passphrase.clone()
                };
                let remote_socket = if cfg.docker_socket_path.trim().is_empty() {
                    "/var/run/docker.sock".to_string()
                } else {
                    cfg.docker_socket_path.trim().to_string()
                };

                let sid_clone = cfg.id.clone();
                let on_dc = app.map(|app_handle| {
                    let cb: crate::ssh::tunnel::TunnelDisconnectCallback = Box::new(move |dc| {
                        tauri::async_runtime::spawn(async move {
                            if let Some(state) = app_handle.try_state::<crate::AppState>() {
                                if state.docker.evict_if_token(&sid_clone, conn_token).await {
                                    emit_conn_disconnected(
                                        &app_handle,
                                        "docker",
                                        &sid_clone,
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

                let tunnel = SshTunnel::start_docker_forward_with_disconnect(
                    &ssh_host,
                    ssh_port,
                    &ssh_user,
                    &auth_type,
                    &password,
                    &key_str,
                    &passphrase,
                    &remote_socket,
                    on_dc,
                )
                .await?;

                let local_url = format!("http://{}", tunnel.local_addr);
                target_info = format!(
                    "ssh://{}@{}:{} -> {}",
                    ssh_user, ssh_host, ssh_port, remote_socket
                );
                ssh_tunnel_holder = Some(Arc::new(Mutex::new(tunnel)));

                Docker::connect_with_http(&local_url, 120, bollard::API_DEFAULT_VERSION)
                    .map_err(|e| format!("初始化 SSH 隧道 Docker 客户端失败: {}", e))?
            }
            other => {
                return Err(format!("不支持的 Docker 端点类型: {}", other));
            }
        };

        let client = Self {
            cfg,
            cli,
            target_info,
            endpoint_type: ep_type,
            conn_token,
            ssh_tunnel: ssh_tunnel_holder,
            tls_bridge_cancel,
        };

        let ping_res = tokio::time::timeout(Duration::from_secs(10), client.cli.ping()).await;
        match ping_res {
            Ok(Ok(_)) => Ok(client),
            Ok(Err(e)) => {
                client.close().await;
                Err(format!("Docker Ping 失败: {}", e))
            }
            Err(_) => {
                client.close().await;
                Err("Docker Ping 超时".to_string())
            }
        }
    }

    pub async fn close(&self) {
        if let Some(t) = &self.ssh_tunnel {
            let mut guard = t.lock().await;
            guard.close();
        }
        if let Some(cancel) = &self.tls_bridge_cancel {
            cancel.cancel();
        }
    }

    pub async fn ping(&self) -> Result<String, String> {
        self.cli
            .ping()
            .await
            .map_err(|e| format!("Docker Ping 失败: {}", e))?;
        if let Ok(ver) = self.cli.version().await {
            let v = serde_json::to_value(&ver).unwrap_or_default();
            if let Some(api_v) = v
                .get("ApiVersion")
                .or_else(|| v.get("apiVersion"))
                .and_then(|x| x.as_str())
            {
                if !api_v.is_empty() {
                    return Ok(api_v.to_string());
                }
            }
        }
        Ok("1.45".to_string())
    }

    pub async fn get_overview(&self) -> Result<DockerOverview, String> {
        let info = self
            .cli
            .info()
            .await
            .map_err(|e| format!("获取 Docker 守护进程信息失败: {}", e))?;
        let ver = self
            .cli
            .version()
            .await
            .map_err(|e| format!("获取 Docker 版本失败: {}", e))?;

        let info_v = serde_json::to_value(&info).unwrap_or_default();
        let ver_v = serde_json::to_value(&ver).unwrap_or_default();

        let volumes_total = self
            .list_volumes()
            .await
            .map(|v| v.len())
            .unwrap_or(0);
        let networks_total = self
            .list_networks()
            .await
            .map(|n| n.len())
            .unwrap_or(0);
        let compose_total = self
            .list_compose_stacks()
            .await
            .map(|s| s.len())
            .unwrap_or(0);

        Ok(DockerOverview {
            connected: true,
            server_version: str_field(&ver_v, &["Version", "version"]),
            api_version: str_field(&ver_v, &["ApiVersion", "apiVersion"]),
            os: str_field(&ver_v, &["Os", "os"]),
            arch: str_field(&ver_v, &["Arch", "arch"]),
            kernel_version: str_field(&ver_v, &["KernelVersion", "kernelVersion"]),
            operating_system: str_field(&info_v, &["OperatingSystem", "operatingSystem"]),
            ncpu: i64_field(&info_v, &["NCPU", "ncpu"]),
            mem_total: i64_field(&info_v, &["MemTotal", "memTotal"]),
            containers_total: i64_field(&info_v, &["Containers", "containers"]),
            containers_running: i64_field(&info_v, &["ContainersRunning", "containersRunning"]),
            containers_paused: i64_field(&info_v, &["ContainersPaused", "containersPaused"]),
            containers_stopped: i64_field(&info_v, &["ContainersStopped", "containersStopped"]),
            images_total: i64_field(&info_v, &["Images", "images"]),
            compose_total,
            volumes_total,
            networks_total,
            docker_root_dir: str_field(&info_v, &["DockerRootDir", "dockerRootDir"]),
            storage_driver: str_field(&info_v, &["Driver", "driver"]),
            endpoint_type: self.endpoint_type.clone(),
            endpoint_target: self.target_info.clone(),
        })
    }

    pub async fn system_prune(
        &self,
        prune_containers: bool,
        prune_images: bool,
        prune_volumes: bool,
        prune_networks: bool,
    ) -> Result<DockerPruneReport, String> {
        let mut report = DockerPruneReport::default();

        if prune_containers {
            if let Ok(c_rep) = self
                .cli
                .prune_containers(None::<bollard::container::PruneContainersOptions<String>>)
                .await
            {
                let v = serde_json::to_value(&c_rep).unwrap_or_default();
                report.containers_deleted = str_vec_field(&v, &["ContainersDeleted", "containersDeleted"]);
                report.space_reclaimed += i64_field(&v, &["SpaceReclaimed", "spaceReclaimed"]).max(0) as u64;
            }
        }

        if prune_images {
            if let Ok(i_rep) = self
                .cli
                .prune_images(None::<bollard::image::PruneImagesOptions<String>>)
                .await
            {
                let v = serde_json::to_value(&i_rep).unwrap_or_default();
                if let Some(arr) = v
                    .get("ImagesDeleted")
                    .or_else(|| v.get("imagesDeleted"))
                    .and_then(|x| x.as_array())
                {
                    for item in arr {
                        let deleted = str_field(item, &["Deleted", "deleted"]);
                        let untagged = str_field(item, &["Untagged", "untagged"]);
                        if !deleted.is_empty() {
                            report.images_deleted.push(deleted);
                        } else if !untagged.is_empty() {
                            report.images_deleted.push(untagged);
                        }
                    }
                }
                report.space_reclaimed += i64_field(&v, &["SpaceReclaimed", "spaceReclaimed"]).max(0) as u64;
            }
        }

        if prune_volumes {
            if let Ok(v_rep) = self
                .cli
                .prune_volumes(None::<bollard::volume::PruneVolumesOptions<String>>)
                .await
            {
                let v = serde_json::to_value(&v_rep).unwrap_or_default();
                report.volumes_deleted = str_vec_field(&v, &["VolumesDeleted", "volumesDeleted"]);
                report.space_reclaimed += i64_field(&v, &["SpaceReclaimed", "spaceReclaimed"]).max(0) as u64;
            }
        }

        if prune_networks {
            if let Ok(n_rep) = self
                .cli
                .prune_networks(None::<bollard::network::PruneNetworksOptions<String>>)
                .await
            {
                let v = serde_json::to_value(&n_rep).unwrap_or_default();
                report.networks_deleted = str_vec_field(&v, &["NetworksDeleted", "networksDeleted"]);
            }
        }

        report.space_reclaimed_str = format_bytes(report.space_reclaimed as i64);
        Ok(report)
    }
}

fn docker_cfg_changed(a: &ServerConfig, b: &ServerConfig) -> bool {
    a.host != b.host
        || a.port != b.port
        || a.username != b.username
        || a.auth_type != b.auth_type
        || a.password != b.password
        || a.private_key != b.private_key
        || a.passphrase != b.passphrase
        || a.docker_endpoint_type != b.docker_endpoint_type
        || a.docker_socket_path != b.docker_socket_path
        || a.docker_tls_enabled != b.docker_tls_enabled
        || a.docker_tls_insecure != b.docker_tls_insecure
        || a.docker_tls_ca_cert != b.docker_tls_ca_cert
        || a.docker_tls_client_cert != b.docker_tls_client_cert
        || a.docker_tls_client_key != b.docker_tls_client_key
        || a.docker_ssh_host != b.docker_ssh_host
        || a.docker_ssh_port != b.docker_ssh_port
        || a.docker_ssh_user != b.docker_ssh_user
        || a.docker_ssh_auth_type != b.docker_ssh_auth_type
        || a.docker_ssh_password != b.docker_ssh_password
        || a.docker_ssh_key_path != b.docker_ssh_key_path
        || a.docker_ssh_key_data != b.docker_ssh_key_data
        || a.docker_ssh_passphrase != b.docker_ssh_passphrase
}

pub struct DockerManager {
    pub(crate) clients: RwLock<HashMap<String, DockerClient>>,
    pub(crate) configs: RwLock<HashMap<String, ServerConfig>>,
    pub(crate) exec_sessions: Arc<RwLock<HashMap<String, Arc<crate::container::docker::exec::DockerExecSession>>>>,
    pub(crate) log_streams: Arc<RwLock<HashMap<String, (String, tokio::task::AbortHandle)>>>,
    pub(crate) compose_locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    pub(crate) connect_locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
}

impl Default for DockerManager {
    fn default() -> Self {
        Self::new()
    }
}

impl DockerManager {
    pub fn new() -> Self {
        Self {
            clients: RwLock::new(HashMap::new()),
            configs: RwLock::new(HashMap::new()),
            exec_sessions: Arc::new(RwLock::new(HashMap::new())),
            log_streams: Arc::new(RwLock::new(HashMap::new())),
            compose_locks: Mutex::new(HashMap::new()),
            connect_locks: Mutex::new(HashMap::new()),
        }
    }

    async fn acquire_connect_lock(&self, id: &str) -> Arc<Mutex<()>> {
        let mut guard = self.connect_locks.lock().await;
        if guard.len() > 64 {
            guard.retain(|_, v| Arc::strong_count(v) > 1);
        }
        guard
            .entry(id.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }

    pub async fn acquire_compose_lock(&self, server_id: &str, project_key: &str) -> Arc<Mutex<()>> {
        let key = format!("{}::{}", server_id, project_key.trim().to_lowercase());
        let mut guard = self.compose_locks.lock().await;
        if guard.len() > 64 {
            guard.retain(|_, v| Arc::strong_count(v) > 1);
        }
        guard
            .entry(key)
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }

    pub async fn connect(&self, cfg: ServerConfig) -> Result<DockerClient, String> {
        self.connect_with_app(cfg, None).await
    }

    pub async fn connect_with_app(
        &self,
        cfg: ServerConfig,
        app: Option<AppHandle>,
    ) -> Result<DockerClient, String> {
        let id = cfg.id.clone();
        let lock = self.acquire_connect_lock(&id).await;
        let _guard = lock.lock().await;

        let changed = self
            .configs
            .read()
            .await
            .get(&id)
            .map(|old_cfg| docker_cfg_changed(old_cfg, &cfg))
            .unwrap_or(false);

        if let Some(existing) = self.clients.read().await.get(&id).cloned() {
            if !changed && existing.ping().await.is_ok() {
                self.configs.write().await.insert(id, cfg);
                return Ok(existing);
            }
            if let Some(old) = self.clients.write().await.remove(&id) {
                old.close().await;
            }
        }
        let client = DockerClient::connect_with_app(cfg.clone(), app).await?;
        self.configs.write().await.insert(id.clone(), cfg);
        if let Some(old) = self.clients.write().await.insert(id, client.clone()) {
            old.close().await;
        }
        Ok(client)
    }

    pub async fn evict_if_token(&self, server_id: &str, token: u64) -> bool {
        let matches = self
            .clients
            .read()
            .await
            .get(server_id)
            .map(|c| c.conn_token == token)
            .unwrap_or(false);
        if !matches {
            return false;
        }
        let _ = self.disconnect(server_id).await;
        true
    }

    pub async fn get_client(&self, server_id: &str) -> Result<DockerClient, String> {
        self.clients
            .read()
            .await
            .get(server_id)
            .cloned()
            .ok_or_else(|| format!("Docker 未连接或连接已断开: {}", server_id))
    }

    pub async fn disconnect(&self, server_id: &str) -> Result<(), String> {
        self.configs.write().await.remove(server_id);
        {
            let mut guard = self.log_streams.write().await;
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, (sid, _))| sid == server_id)
                .map(|(k, _)| k.clone())
                .collect();
            for k in keys {
                if let Some((_, handle)) = guard.remove(&k) {
                    handle.abort();
                }
            }
        }
        let matching_execs: Vec<Arc<crate::container::docker::exec::DockerExecSession>> = {
            let mut guard = self.exec_sessions.write().await;
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, s)| s.server_id == server_id)
                .map(|(k, _)| k.clone())
                .collect();
            keys.into_iter().filter_map(|k| guard.remove(&k)).collect()
        };
        for s in matching_execs {
            s.close().await;
        }
        if let Some(cli) = self.clients.write().await.remove(server_id) {
            cli.close().await;
        }
        let prefix = format!("{}::", server_id);
        self.compose_locks
            .lock()
            .await
            .retain(|k, v| !(k.starts_with(&prefix) && Arc::strong_count(v) == 1));
        {
            let mut locks = self.connect_locks.lock().await;
            if let Some(l) = locks.get(server_id) {
                if Arc::strong_count(l) == 1 {
                    locks.remove(server_id);
                }
            }
        }
        Ok(())
    }

    pub async fn list_connections(&self) -> Vec<Value> {
        let clients = self.clients.read().await;
        let configs = self.configs.read().await;
        let mut list = Vec::with_capacity(clients.len());
        for (id, cli) in clients.iter() {
            let cfg = configs.get(id).cloned().unwrap_or_default();
            list.push(json!({
                "id": id,
                "name": cfg.name,
                "endpoint_type": cfg.docker_endpoint_type,
                "target": cli.target_info,
                "host": cfg.host,
                "port": cfg.port,
            }));
        }
        list
    }

    pub async fn resolve_id(&self, id_or_name: &str) -> Result<String, String> {
        let clients = self.clients.read().await;
        let configs = self.configs.read().await;
        let trimmed = id_or_name.trim();
        if !trimmed.is_empty() {
            if clients.contains_key(trimmed) {
                return Ok(trimmed.to_string());
            }
            for id in clients.keys() {
                if let Some(cfg) = configs.get(id) {
                    if cfg.name.eq_ignore_ascii_case(trimmed)
                        || cfg.host.eq_ignore_ascii_case(trimmed)
                        || id.eq_ignore_ascii_case(trimmed)
                    {
                        return Ok(id.clone());
                    }
                }
            }
        }
        if clients.len() == 1 {
            if let Some(id) = clients.keys().next() {
                return Ok(id.clone());
            }
        }
        if clients.is_empty() {
            return Err("当前暂无已连接的 Docker 实例，请先在界面中连接 Docker 实例".to_string());
        }
        Err(format!(
            "存在多个活跃的 Docker 连接，请指定明确的 server_id (当前活跃连接数: {})",
            clients.len()
        ))
    }

    pub async fn close_all(&self) {
        {
            let mut guard = self.log_streams.write().await;
            for (_, (_, handle)) in guard.drain() {
                handle.abort();
            }
        }
        let sessions: Vec<Arc<crate::container::docker::exec::DockerExecSession>> = {
            let mut guard = self.exec_sessions.write().await;
            guard.drain().map(|(_, s)| s).collect()
        };
        for s in sessions {
            s.close().await;
        }
        let clients: Vec<DockerClient> = {
            let mut guard = self.clients.write().await;
            guard.drain().map(|(_, c)| c).collect()
        };
        for c in clients {
            c.close().await;
        }
        self.configs.write().await.clear();
        self.compose_locks
            .lock()
            .await
            .retain(|_, v| Arc::strong_count(v) > 1);
        self.connect_locks
            .lock()
            .await
            .retain(|_, v| Arc::strong_count(v) > 1);
    }
}

fn parse_docker_tcp_target(cfg: &ServerConfig, ep_type: &str) -> (String, u16, bool) {
    let raw = cfg.host.trim();
    let (has_https, without_scheme) = if let Some(rest) = raw.strip_prefix("https://") {
        (true, rest)
    } else if let Some(rest) = raw.strip_prefix("http://") {
        (false, rest)
    } else if let Some(rest) = raw.strip_prefix("tcp://") {
        (false, rest)
    } else {
        (false, raw)
    };
    let host_port = without_scheme.split('/').next().unwrap_or("").trim();
    let use_tls = cfg.docker_tls_enabled || ep_type == "https" || has_https;

    let (parsed_host, parsed_port) = if host_port.starts_with('[') {
        if let Some(end_bracket) = host_port.find(']') {
            let h = &host_port[1..end_bracket];
            let p = host_port[end_bracket + 1..]
                .strip_prefix(':')
                .and_then(|s| s.parse::<u16>().ok());
            (h.to_string(), p)
        } else {
            (host_port.to_string(), None)
        }
    } else if let Some((h, p_str)) = host_port.rsplit_once(':') {
        if let Ok(p) = p_str.parse::<u16>() {
            (h.to_string(), Some(p))
        } else {
            (host_port.to_string(), None)
        }
    } else {
        (host_port.to_string(), None)
    };

    let clean_host = if parsed_host.is_empty() {
        "127.0.0.1".to_string()
    } else {
        parsed_host
    };
    let port = if cfg.port > 0 {
        cfg.port as u16
    } else if let Some(p) = parsed_port {
        p
    } else if use_tls {
        2376
    } else {
        2375
    };
    (clean_host, port, use_tls)
}

async fn read_pem_input(val: &str, label: &str) -> Result<Vec<u8>, String> {
    let trimmed = val.trim();
    if trimmed.contains("-----BEGIN") {
        return Ok(trimmed.as_bytes().to_vec());
    }
    tokio::fs::read(trimmed)
        .await
        .map_err(|e| format!("读取 Docker {} ({}) 失败: {}", label, trimmed, e))
}

#[derive(Debug)]
struct DockerNoCertVerifier;

impl rustls::client::danger::ServerCertVerifier for DockerNoCertVerifier {
    fn verify_server_cert(
        &self,
        _end_entity: &rustls::pki_types::CertificateDer<'_>,
        _intermediates: &[rustls::pki_types::CertificateDer<'_>],
        _server_name: &rustls::pki_types::ServerName<'_>,
        _ocsp_response: &[u8],
        _now: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &rustls::pki_types::CertificateDer<'_>,
        _dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &rustls::pki_types::CertificateDer<'_>,
        _dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        rustls::crypto::ring::default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}

async fn build_docker_tls_config(cfg: &ServerConfig) -> Result<Arc<rustls::ClientConfig>, String> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut root_store = rustls::RootCertStore::empty();
    root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());

    if !cfg.docker_tls_ca_cert.trim().is_empty() {
        let ca_bytes = read_pem_input(&cfg.docker_tls_ca_cert, "CA 证书").await?;
        let mut reader = std::io::BufReader::new(ca_bytes.as_slice());
        for cert in rustls_pemfile::certs(&mut reader) {
            let cert = cert.map_err(|e| format!("解析 Docker CA 证书失败: {}", e))?;
            root_store
                .add(cert)
                .map_err(|e| format!("加载 Docker CA 证书失败: {}", e))?;
        }
    }

    let builder = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| format!("初始化 TLS 协议版本失败: {}", e))?;

    let client_auth_certs_key = if !cfg.docker_tls_client_cert.trim().is_empty()
        && !cfg.docker_tls_client_key.trim().is_empty()
    {
        let cert_bytes = read_pem_input(&cfg.docker_tls_client_cert, "客户端证书").await?;
        let key_bytes = read_pem_input(&cfg.docker_tls_client_key, "客户端私钥").await?;
        let mut cert_reader = std::io::BufReader::new(cert_bytes.as_slice());
        let certs: Vec<rustls::pki_types::CertificateDer<'static>> =
            rustls_pemfile::certs(&mut cert_reader)
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析 Docker 客户端证书失败: {}", e))?;
        let mut key_reader = std::io::BufReader::new(key_bytes.as_slice());
        let key = rustls_pemfile::private_key(&mut key_reader)
            .map_err(|e| format!("解析 Docker 客户端私钥失败: {}", e))?
            .ok_or_else(|| "Docker 客户端私钥文件为空或格式不支持".to_string())?;
        Some((certs, key))
    } else {
        None
    };

    let mut tls_cfg = if cfg.docker_tls_insecure {
        let b = builder
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(DockerNoCertVerifier));
        match client_auth_certs_key {
            Some((certs, key)) => b
                .with_client_auth_cert(certs, key)
                .map_err(|e| format!("配置 Docker mTLS 证书失败: {}", e))?,
            None => b.with_no_client_auth(),
        }
    } else {
        let b = builder.with_root_certificates(root_store);
        match client_auth_certs_key {
            Some((certs, key)) => b
                .with_client_auth_cert(certs, key)
                .map_err(|e| format!("配置 Docker mTLS 证书失败: {}", e))?,
            None => b.with_no_client_auth(),
        }
    };
    tls_cfg.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(Arc::new(tls_cfg))
}

async fn spawn_docker_tls_bridge(
    remote_host: String,
    remote_port: u16,
    tls_cfg: Arc<rustls::ClientConfig>,
) -> Result<(std::net::SocketAddr, CancellationToken), String> {
    let server_name = rustls::pki_types::ServerName::try_from(remote_host.clone())
        .map_err(|e| format!("无效的 Docker TLS 主机名 ({}): {}", remote_host, e))?;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("绑定本地 Docker TLS 代理端口失败: {}", e))?;
    let local_addr = listener
        .local_addr()
        .map_err(|e| format!("获取本地 Docker TLS 代理地址失败: {}", e))?;
    let connector = tokio_rustls::TlsConnector::from(tls_cfg);
    let cancel = CancellationToken::new();
    let loop_cancel = cancel.clone();

    tokio::spawn(async move {
        loop {
            let accept_res = tokio::select! {
                _ = loop_cancel.cancelled() => break,
                res = listener.accept() => res,
            };
            let Ok((mut inbound, _)) = accept_res else {
                break;
            };
            let conn = connector.clone();
            let host = remote_host.clone();
            let sname = server_name.clone();
            let conn_cancel = loop_cancel.child_token();
            tokio::spawn(async move {
                let tcp_res = tokio::select! {
                    _ = conn_cancel.cancelled() => return,
                    res = tokio::time::timeout(
                        Duration::from_secs(10),
                        tokio::net::TcpStream::connect((host.as_str(), remote_port)),
                    ) => res,
                };
                let Ok(Ok(tcp)) = tcp_res else {
                    return;
                };
                let _ = tcp.set_nodelay(true);
                let tls_res = tokio::select! {
                    _ = conn_cancel.cancelled() => return,
                    res = tokio::time::timeout(Duration::from_secs(10), conn.connect(sname, tcp)) => res,
                };
                let Ok(Ok(mut tls_stream)) = tls_res else {
                    return;
                };
                tokio::select! {
                    _ = conn_cancel.cancelled() => {}
                    _ = tokio::time::timeout(
                        Duration::from_secs(600),
                        tokio::io::copy_bidirectional(&mut inbound, &mut tls_stream),
                    ) => {}
                }
            });
        }
    });

    Ok((local_addr, cancel))
}

