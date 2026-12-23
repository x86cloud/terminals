use crate::container::k8s::types::K8sOverview;
use crate::container::k8s::utils::{extract_k8s_error, is_node_ready, resolve_k8s_auth, str_at};
use crate::core::ServerConfig;
use crate::tunnel::SshTunnel;
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, AUTHORIZATION, CONTENT_TYPE};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{Mutex, RwLock};

#[derive(Clone)]
pub struct K8sClient {
    pub cfg: ServerConfig,
    pub http: reqwest::Client,
    pub base_url: String,
    pub target_info: String,
    pub bearer_token: String,
    pub insecure: bool,
    pub default_namespace: String,
    pub(crate) ws_tls_connector: Option<tokio_tungstenite::Connector>,
    pub(crate) ws_tunnel_addr: Option<std::net::SocketAddr>,
    pub(crate) ssh_tunnel: Option<Arc<Mutex<SshTunnel>>>,
}

impl K8sClient {
    pub async fn connect(cfg: ServerConfig) -> Result<Self, String> {
        let auth = resolve_k8s_auth(&cfg)?;
        let target_info = auth.api_server.trim_end_matches('/').to_string();
        let mut base_url = target_info.clone();
        let mut ssh_tunnel_holder = None;
        let mut ws_tunnel_addr = None;
        let insecure = auth.insecure;

        let mut builder = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .danger_accept_invalid_certs(insecure);

        if cfg.k8s_ssh_enabled && !cfg.k8s_ssh_host.trim().is_empty() {
            let parsed_url = url::Url::parse(&base_url)
                .map_err(|e| format!("解析 API Server URL 失败: {}", e))?;
            let remote_host = parsed_url
                .host_str()
                .ok_or_else(|| "API Server URL 缺少主机名".to_string())?
                .to_string();
            let remote_host_bare = remote_host
                .trim_start_matches('[')
                .trim_end_matches(']')
                .to_string();
            let remote_port = parsed_url.port_or_known_default().unwrap_or(6443);

            let ssh_port = if cfg.k8s_ssh_port > 0 {
                cfg.k8s_ssh_port as u16
            } else {
                22
            };
            let ssh_key = if !cfg.k8s_ssh_key_data.trim().is_empty() {
                cfg.k8s_ssh_key_data.clone()
            } else {
                cfg.k8s_ssh_key_path.clone()
            };

            let tunnel = SshTunnel::start_tcp_forward_with_disconnect(
                &cfg.k8s_ssh_host,
                ssh_port,
                &cfg.k8s_ssh_user,
                &cfg.k8s_ssh_auth_type,
                &cfg.k8s_ssh_password,
                &ssh_key,
                &cfg.k8s_ssh_passphrase,
                &remote_host_bare,
                remote_port,
                None,
            )
            .await?;

            if remote_host_bare.parse::<std::net::IpAddr>().is_ok() {
                // Hyper bypasses custom resolvers for IP literals, so route via local tunnel address.
                base_url = format!("{}://{}", parsed_url.scheme(), tunnel.local_addr);
                ws_tunnel_addr = None;
            } else {
                // Keep original host in URL so TLS SNI and certificate hostname verification stay intact,
                // while routing TCP traffic through the local SSH tunnel address.
                let local_socket_addr: std::net::SocketAddr = tunnel
                    .local_addr
                    .parse()
                    .map_err(|e| format!("解析 SSH 隧道本地地址失败 ({}): {}", tunnel.local_addr, e))?;
                base_url = format!("{}://{}:{}", parsed_url.scheme(), remote_host, remote_port);
                builder = builder.resolve(&remote_host_bare, local_socket_addr);
                ws_tunnel_addr = Some(local_socket_addr);
            }
            ssh_tunnel_holder = Some(Arc::new(Mutex::new(tunnel)));
        }

        if !insecure && !auth.ca_pem.is_empty() {
            let mut reader = std::io::BufReader::new(auth.ca_pem.as_slice());
            let mut added = 0usize;
            for cert_res in rustls_pemfile::certs(&mut reader) {
                let cert_der =
                    cert_res.map_err(|e| format!("解析 Kubernetes CA 证书失败: {}", e))?;
                let req_cert = reqwest::Certificate::from_der(cert_der.as_ref())
                    .map_err(|e| format!("加载 Kubernetes CA 证书失败: {}", e))?;
                builder = builder.add_root_certificate(req_cert);
                added += 1;
            }
            if added == 0 {
                let cert = reqwest::Certificate::from_pem(&auth.ca_pem)
                    .map_err(|e| format!("解析 Kubernetes CA 证书失败: {}", e))?;
                builder = builder.add_root_certificate(cert);
            }
        }

        if !auth.cert_pem.is_empty() && !auth.key_pem.is_empty() {
            let mut combined = auth.cert_pem.clone();
            if !combined.ends_with(b"\n") {
                combined.push(b'\n');
            }
            combined.extend_from_slice(&auth.key_pem);
            let identity = reqwest::Identity::from_pem(&combined)
                .map_err(|e| format!("加载 Kubernetes 客户端证书/私钥失败: {}", e))?;
            builder = builder.identity(identity);
        }

        let mut default_headers = HeaderMap::new();
        default_headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
        if !auth.bearer_token.is_empty() {
            if let Ok(hv) = HeaderValue::from_str(&format!("Bearer {}", auth.bearer_token)) {
                default_headers.insert(AUTHORIZATION, hv);
            }
        }
        builder = builder.default_headers(default_headers);

        let http = builder
            .build()
            .map_err(|e| format!("初始化 Kubernetes HTTP 客户端失败: {}", e))?;

        let ws_tls_connector =
            build_k8s_ws_tls_connector(insecure, &auth.ca_pem, &auth.cert_pem, &auth.key_pem);

        Ok(Self {
            cfg,
            http,
            base_url,
            target_info,
            bearer_token: auth.bearer_token,
            insecure,
            default_namespace: auth.namespace,
            ws_tls_connector,
            ws_tunnel_addr,
            ssh_tunnel: ssh_tunnel_holder,
        })
    }

    pub async fn close(&self) {
        if let Some(t) = &self.ssh_tunnel {
            let mut guard = t.lock().await;
            guard.close();
        }
    }

    pub(crate) async fn get_json(&self, path: &str) -> Result<Value, String> {
        let url = format!("{}{}", self.base_url, path);
        let resp = self
            .http
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("请求 Kubernetes API ({}) 失败: {}", path, e))?;
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(extract_k8s_error(status.as_u16(), &text));
        }
        serde_json::from_str(&text).map_err(|e| format!("解析响应 JSON 失败: {}", e))
    }

    pub(crate) async fn delete_path(&self, path: &str) -> Result<(u16, String), String> {
        let url = format!("{}{}", self.base_url, path);
        let resp = self
            .http
            .delete(&url)
            .header(CONTENT_TYPE, "application/json")
            .body(r#"{"propagationPolicy":"Background"}"#)
            .send()
            .await
            .map_err(|e| format!("DELETE 请求失败 ({}): {}", path, e))?;
        let code = resp.status().as_u16();
        let text = resp.text().await.unwrap_or_default();
        Ok((code, text))
    }

    pub async fn ping(&self) -> Result<(), String> {
        let _ = self
            .get_json("/version")
            .await
            .map_err(|e| format!("无法连接 Kubernetes API Server ({}): {}", self.target_info, e))?;
        Ok(())
    }

    pub async fn get_overview(&self) -> Result<K8sOverview, String> {
        let (ver_res, nodes_res, ns_res, pods_res, deploy_res, svc_res) = tokio::join!(
            self.get_json("/version"),
            self.get_json("/api/v1/nodes"),
            self.get_json("/api/v1/namespaces"),
            self.get_json("/api/v1/pods"),
            self.get_json("/apis/apps/v1/deployments"),
            self.get_json("/api/v1/services"),
        );

        let mut errors = Vec::new();
        let mut success_count = 0usize;

        let ver = match ver_res {
            Ok(v) => {
                success_count += 1;
                v
            }
            Err(e) => {
                errors.push(format!("version: {}", e));
                Value::Null
            }
        };
        let git_version = str_at(&ver, &["gitVersion"]).unwrap_or_else(|| "Unknown".to_string());
        let platform = str_at(&ver, &["platform"]).unwrap_or_else(|| "Unknown".to_string());

        let nodes_v = match nodes_res {
            Ok(v) => {
                success_count += 1;
                v
            }
            Err(e) => {
                errors.push(format!("nodes: {}", e));
                Value::Null
            }
        };
        let mut nodes_total = 0usize;
        let mut nodes_ready = 0usize;
        if let Some(items) = nodes_v.get("items").and_then(|x| x.as_array()) {
            nodes_total = items.len();
            for n in items {
                if is_node_ready(n) {
                    nodes_ready += 1;
                }
            }
        }

        let ns_total = match ns_res {
            Ok(v) => {
                success_count += 1;
                v.get("items")
                    .and_then(|x| x.as_array())
                    .map(|a| a.len())
                    .unwrap_or(0)
            }
            Err(e) => {
                errors.push(format!("namespaces: {}", e));
                0
            }
        };

        let pods_v = match pods_res {
            Ok(v) => {
                success_count += 1;
                v
            }
            Err(e) => {
                errors.push(format!("pods: {}", e));
                Value::Null
            }
        };
        let mut pods_total = 0usize;
        let mut pods_running = 0usize;
        if let Some(items) = pods_v.get("items").and_then(|x| x.as_array()) {
            pods_total = items.len();
            for p in items {
                if str_at(p, &["status", "phase"]).as_deref() == Some("Running") {
                    pods_running += 1;
                }
            }
        }

        let deployments_total = match deploy_res {
            Ok(v) => {
                success_count += 1;
                v.get("items")
                    .and_then(|x| x.as_array())
                    .map(|a| a.len())
                    .unwrap_or(0)
            }
            Err(e) => {
                errors.push(format!("deployments: {}", e));
                0
            }
        };

        let services_total = match svc_res {
            Ok(v) => {
                success_count += 1;
                v.get("items")
                    .and_then(|x| x.as_array())
                    .map(|a| a.len())
                    .unwrap_or(0)
            }
            Err(e) => {
                errors.push(format!("services: {}", e));
                0
            }
        };

        if success_count == 0 {
            return Err(format!("获取集群概览失败: {}", errors.join("; ")));
        }

        Ok(K8sOverview {
            connected: true,
            api_server: self.target_info.clone(),
            git_version,
            platform,
            nodes_total,
            nodes_ready,
            namespaces_total: ns_total,
            pods_total,
            pods_running,
            deployments_total,
            services_total,
            errors,
        })
    }
}

fn k8s_cfg_changed(a: &ServerConfig, b: &ServerConfig) -> bool {
    a.host != b.host
        || a.port != b.port
        || a.password != b.password
        || a.k8s_auth_mode != b.k8s_auth_mode
        || a.k8s_kubeconfig_data != b.k8s_kubeconfig_data
        || a.k8s_kubeconfig_path != b.k8s_kubeconfig_path
        || a.k8s_context != b.k8s_context
        || a.k8s_api_server != b.k8s_api_server
        || a.k8s_auth_type != b.k8s_auth_type
        || a.k8s_bearer_token != b.k8s_bearer_token
        || a.k8s_ca_data != b.k8s_ca_data
        || a.k8s_cert_data != b.k8s_cert_data
        || a.k8s_key_data != b.k8s_key_data
        || a.k8s_insecure_skip_tls != b.k8s_insecure_skip_tls
        || a.k8s_namespace != b.k8s_namespace
        || a.k8s_ssh_enabled != b.k8s_ssh_enabled
        || a.k8s_ssh_host != b.k8s_ssh_host
        || a.k8s_ssh_port != b.k8s_ssh_port
        || a.k8s_ssh_user != b.k8s_ssh_user
        || a.k8s_ssh_auth_type != b.k8s_ssh_auth_type
        || a.k8s_ssh_password != b.k8s_ssh_password
        || a.k8s_ssh_key_path != b.k8s_ssh_key_path
        || a.k8s_ssh_key_data != b.k8s_ssh_key_data
        || a.k8s_ssh_passphrase != b.k8s_ssh_passphrase
}

pub struct K8sManager {
    pub(crate) clients: RwLock<HashMap<String, K8sClient>>,
    pub(crate) configs: RwLock<HashMap<String, ServerConfig>>,
    pub(crate) exec_sessions: Arc<RwLock<HashMap<String, Arc<crate::container::k8s::exec::K8sExecSession>>>>,
    pub(crate) connect_locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
}

impl Default for K8sManager {
    fn default() -> Self {
        Self::new()
    }
}

impl K8sManager {
    pub fn new() -> Self {
        Self {
            clients: RwLock::new(HashMap::new()),
            configs: RwLock::new(HashMap::new()),
            exec_sessions: Arc::new(RwLock::new(HashMap::new())),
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

    pub async fn connect(&self, cfg: ServerConfig) -> Result<K8sClient, String> {
        let id = cfg.id.clone();
        let lock = self.acquire_connect_lock(&id).await;
        let _guard = lock.lock().await;

        let changed = self
            .configs
            .read()
            .await
            .get(&id)
            .map(|old_cfg| k8s_cfg_changed(old_cfg, &cfg))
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

        let cli = K8sClient::connect(cfg.clone()).await?;
        if let Err(e) = cli.ping().await {
            cli.close().await;
            return Err(e);
        }
        self.configs.write().await.insert(id.clone(), cfg);
        if let Some(old) = self.clients.write().await.insert(id, cli.clone()) {
            old.close().await;
        }
        Ok(cli)
    }

    pub async fn get_client(&self, server_id: &str) -> Result<K8sClient, String> {
        self.clients
            .read()
            .await
            .get(server_id)
            .cloned()
            .ok_or_else(|| format!("Kubernetes 未连接或连接已断开: {}", server_id))
    }

    pub async fn disconnect(&self, server_id: &str) -> Result<(), String> {
        self.configs.write().await.remove(server_id);
        let sessions_to_close: Vec<Arc<crate::container::k8s::exec::K8sExecSession>> = {
            let mut guard = self.exec_sessions.write().await;
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, s)| s.server_id == server_id)
                .map(|(k, _)| k.clone())
                .collect();
            keys.into_iter().filter_map(|k| guard.remove(&k)).collect()
        };
        for s in sessions_to_close {
            s.close();
        }
        if let Some(cli) = self.clients.write().await.remove(server_id) {
            cli.close().await;
        }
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
                "auth_mode": cfg.k8s_auth_mode,
                "context": cfg.k8s_context,
                "target": cli.target_info,
                "namespace": cfg.k8s_namespace,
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
                        || cfg.k8s_context.eq_ignore_ascii_case(trimmed)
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
            return Err(
                "当前暂无已连接的 Kubernetes 集群，请先在界面中连接 Kubernetes 集群".to_string(),
            );
        }
        Err(format!(
            "存在多个活跃的 Kubernetes 连接，请指定明确的 server_id (当前活跃连接数: {})",
            clients.len()
        ))
    }

    pub async fn close_all(&self) {
        let sessions: Vec<Arc<crate::container::k8s::exec::K8sExecSession>> = {
            let mut guard = self.exec_sessions.write().await;
            guard.drain().map(|(_, s)| s).collect()
        };
        for s in sessions {
            s.close();
        }
        let clients: Vec<K8sClient> = {
            let mut guard = self.clients.write().await;
            guard.drain().map(|(_, c)| c).collect()
        };
        for c in clients {
            c.close().await;
        }
        self.configs.write().await.clear();
        self.connect_locks
            .lock()
            .await
            .retain(|_, v| Arc::strong_count(v) > 1);
    }
}

#[derive(Debug)]
struct K8sNoCertVerifier;

impl rustls::client::danger::ServerCertVerifier for K8sNoCertVerifier {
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

fn build_k8s_ws_tls_connector(
    insecure: bool,
    ca_pem: &[u8],
    cert_pem: &[u8],
    key_pem: &[u8],
) -> Option<tokio_tungstenite::Connector> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut root_store = rustls::RootCertStore::empty();
    root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());

    if !ca_pem.is_empty() {
        let mut reader = std::io::BufReader::new(ca_pem);
        for cert in rustls_pemfile::certs(&mut reader).flatten() {
            let _ = root_store.add(cert);
        }
    }

    let client_auth = if !cert_pem.is_empty() && !key_pem.is_empty() {
        let mut cr = std::io::BufReader::new(cert_pem);
        let certs: Vec<rustls::pki_types::CertificateDer<'static>> =
            rustls_pemfile::certs(&mut cr).flatten().collect();
        let mut kr = std::io::BufReader::new(key_pem);
        let key = rustls_pemfile::private_key(&mut kr).ok().flatten();
        match (certs.is_empty(), key) {
            (false, Some(k)) => Some((certs, k)),
            _ => None,
        }
    } else {
        None
    };

    let builder = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .ok()?;

    let cfg = if insecure {
        let b = builder
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(K8sNoCertVerifier));
        match client_auth {
            Some((certs, key)) => b.with_client_auth_cert(certs, key).ok()?,
            None => b.with_no_client_auth(),
        }
    } else {
        let b = builder.with_root_certificates(root_store);
        match client_auth {
            Some((certs, key)) => b.with_client_auth_cert(certs, key).ok()?,
            None => b.with_no_client_auth(),
        }
    };

    Some(tokio_tungstenite::Connector::Rustls(Arc::new(cfg)))
}

