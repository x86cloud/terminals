pub mod http;
pub mod tree;
pub mod ws;

pub use http::*;
pub use tree::*;
pub use ws::*;

use crate::protocol::mqtt::{read_pem_bytes, NoCertificateVerification};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{BufReader, Cursor};
use std::sync::Arc;
use tokio::sync::{mpsc, oneshot, Mutex};
use tokio_tungstenite::tungstenite::Message as WsMessage;

pub fn build_rustls_client_config(
    insecure: bool,
    ca_input: &str,
    cert_input: &str,
    key_input: &str,
) -> Result<Arc<rustls::ClientConfig>, String> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let builder = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| format!("初始化 TLS 失败: {}", e))?;

    let mut root_store = rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.iter().cloned().collect(),
    };
    let ca_bytes = read_pem_bytes(ca_input);
    if !ca_bytes.is_empty() {
        let certs = rustls_pemfile::certs(&mut BufReader::new(Cursor::new(ca_bytes)))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("解析 CA 证书失败: {}", e))?;
        for cert in certs {
            root_store
                .add(cert)
                .map_err(|e| format!("添加 CA 证书失败: {}", e))?;
        }
    }

    let cert_bytes = read_pem_bytes(cert_input);
    let key_bytes = read_pem_bytes(key_input);
    let client_auth = if !cert_bytes.is_empty() && !key_bytes.is_empty() {
        let certs = rustls_pemfile::certs(&mut BufReader::new(Cursor::new(cert_bytes)))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("解析客户端证书失败: {}", e))?;
        let key = rustls_pemfile::private_key(&mut BufReader::new(Cursor::new(key_bytes)))
            .map_err(|e| format!("读取客户端私钥失败: {}", e))?
            .ok_or_else(|| "未找到有效的客户端私钥".to_string())?;
        Some((certs, key))
    } else {
        None
    };

    let config = if insecure {
        let verifier = Arc::new(NoCertificateVerification);
        let b = builder.dangerous().with_custom_certificate_verifier(verifier);
        if let Some((certs, key)) = client_auth {
            b.with_client_auth_cert(certs, key)
                .map_err(|e| format!("设置客户端证书失败: {}", e))?
        } else {
            b.with_no_client_auth()
        }
    } else {
        let b = builder.with_root_certificates(root_store);
        if let Some((certs, key)) = client_auth {
            b.with_client_auth_cert(certs, key)
                .map_err(|e| format!("设置客户端证书失败: {}", e))?
        } else {
            b.with_no_client_auth()
        }
    };

    Ok(Arc::new(config))
}

pub(crate) struct WsConnEntry {
    pub(crate) tx: mpsc::UnboundedSender<WsMessage>,
    pub(crate) stop_tx: Mutex<Option<oneshot::Sender<()>>>,
}

impl WsConnEntry {
    pub(crate) async fn close(&self) {
        let _ = self.tx.send(WsMessage::Close(None));
        if let Some(tx) = self.stop_tx.lock().await.take() {
            let _ = tx.send(());
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ApiHeader {
    pub name: String,
    pub value: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ApiAuth {
    #[serde(rename = "type")]
    pub auth_type: String,
    pub username: String,
    pub password: String,
    pub token: String,
    pub key: String,
    pub value: String,
    pub add_to: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ApiRequest {
    pub method: String,
    pub url: String,
    pub params: Vec<ApiHeader>,
    pub headers: Vec<ApiHeader>,
    pub body_type: String,
    pub body: String,
    pub timeout_ms: i64,
    #[serde(rename = "insecureTLS", alias = "insecureTls")]
    pub insecure_tls: bool,
    pub follow_redirects: bool,
    pub auth: Option<ApiAuth>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ApiResponse {
    pub status: String,
    pub status_code: i32,
    pub proto: String,
    pub headers: HashMap<String, String>,
    pub body: String,
    pub duration_ms: i64,
    pub size: i64,
    pub content_type: String,
    pub is_base64: bool,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct WsConnectRequest {
    pub url: String,
    pub headers: Vec<ApiHeader>,
    #[serde(rename = "insecureTLS", alias = "insecureTls")]
    pub insecure_tls: bool,
    pub auth: Option<ApiAuth>,
    pub protocols: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct WsConnectResult {
    pub id: String,
    pub url: String,
    pub status: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct WsStatusEvent {
    pub status: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct WsMessageEvent {
    pub dir: String,
    pub payload: String,
    #[serde(rename = "type")]
    pub msg_type: String,
    pub ts: i64,
    pub error: String,
}
