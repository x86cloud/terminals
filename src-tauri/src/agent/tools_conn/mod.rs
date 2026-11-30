pub mod activate;
pub mod create;
pub mod list;

pub use activate::ConnActivateTool;
pub use create::ConnCreateTool;
pub use list::ConnListTool;

use crate::core::{ServerConfig, Store};
use crate::db::mongo::MongoManager;
use crate::db::mysql::MysqlManager;
use crate::db::postgres::PostgresManager;
use crate::db::redis::RedisManager;
use crate::docker::DockerManager;
use crate::k8s::K8sManager;
use crate::ssh::SshManager;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Arc;

#[derive(Clone)]
pub struct ConnManagers {
    pub store: Arc<Store>,
    pub ssh: Arc<SshManager>,
    pub mysql: Arc<MysqlManager>,
    pub redis: Arc<RedisManager>,
    pub postgres: Arc<PostgresManager>,
    pub mongo: Arc<MongoManager>,
    pub docker: Arc<DockerManager>,
    pub k8s: Arc<K8sManager>,
}

pub(crate) fn mask_mongo_uri(uri: &str) -> String {
    let trimmed = uri.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if let Some(scheme_end) = trimmed.find("://") {
        let rest = &trimmed[scheme_end + 3..];
        if let Some(at_pos) = rest.find('@') {
            let auth = &rest[..at_pos];
            let host_part = &rest[at_pos + 1..];
            if let Some(colon_pos) = auth.find(':') {
                let user = &auth[..colon_pos];
                return format!("{}://{}:******@{}", &trimmed[..scheme_end], user, host_part);
            }
        }
    }
    trimmed.to_string()
}

pub(crate) fn format_target_display(cfg: &ServerConfig) -> String {
    let ct = cfg.normalized_type();
    match ct {
        "sqlite" => cfg.sqlite_path.clone(),
        "docker" => {
            if cfg.docker_endpoint_type == "unix"
                || (cfg.docker_endpoint_type.is_empty() && !cfg.docker_socket_path.is_empty())
            {
                format!("unix://{}", cfg.docker_socket_path)
            } else if cfg.docker_endpoint_type == "ssh" {
                let h = if cfg.docker_ssh_host.trim().is_empty() {
                    cfg.host.trim()
                } else {
                    cfg.docker_ssh_host.trim()
                };
                let u = if cfg.docker_ssh_user.trim().is_empty() {
                    cfg.username.trim()
                } else {
                    cfg.docker_ssh_user.trim()
                };
                format!("ssh://{}@{}:{}", u, h, cfg.docker_ssh_port.max(22))
            } else {
                format!("tcp://{}:{}", cfg.host, cfg.display_port())
            }
        }
        "k8s" => {
            if !cfg.k8s_api_server.trim().is_empty() {
                cfg.k8s_api_server.clone()
            } else if !cfg.k8s_kubeconfig_path.trim().is_empty() {
                format!("kubeconfig:{}", cfg.k8s_kubeconfig_path)
            } else if !cfg.k8s_context.trim().is_empty() {
                format!("context:{}", cfg.k8s_context)
            } else {
                cfg.label()
            }
        }
        "mongo" if !cfg.mongo_uri.trim().is_empty() => mask_mongo_uri(&cfg.mongo_uri),
        _ => {
            let db_suffix = match ct {
                "mysql" if !cfg.database.trim().is_empty() => format!("/{}", cfg.database.trim()),
                "postgres" if !cfg.postgres_database.trim().is_empty() => {
                    format!("/{}", cfg.postgres_database.trim())
                }
                "mongo" if !cfg.mongo_database.trim().is_empty() => {
                    format!("/{}", cfg.mongo_database.trim())
                }
                _ => String::new(),
            };
            if cfg.username.trim().is_empty() {
                format!("{}://{}:{}{}", ct, cfg.host, cfg.display_port(), db_suffix)
            } else {
                format!(
                    "{}://{}@{}:{}{}",
                    ct,
                    cfg.username.trim(),
                    cfg.host,
                    cfg.display_port(),
                    db_suffix
                )
            }
        }
    }
}

pub(crate) fn sanitize_server_config(
    cfg: &ServerConfig,
    connected: bool,
    agent_id: Option<&str>,
    agent_enabled: bool,
) -> Value {
    let ct = cfg.normalized_type();
    let has_password = !cfg.password.is_empty()
        || !cfg.postgres_ssh_password.is_empty()
        || !cfg.docker_ssh_password.is_empty()
        || !cfg.k8s_ssh_password.is_empty();
    let has_private_key = !cfg.private_key.trim().is_empty()
        || !cfg.mysql_ssh_key_data.trim().is_empty()
        || !cfg.postgres_ssh_key_data.trim().is_empty()
        || !cfg.docker_ssh_key_data.trim().is_empty()
        || !cfg.k8s_ssh_key_data.trim().is_empty();
    let has_passphrase = !cfg.passphrase.is_empty()
        || !cfg.mysql_ssh_passphrase.is_empty()
        || !cfg.postgres_ssh_passphrase.is_empty()
        || !cfg.docker_ssh_passphrase.is_empty()
        || !cfg.k8s_ssh_passphrase.is_empty();
    let has_token = !cfg.k8s_bearer_token.trim().is_empty();
    let has_kubeconfig_data = !cfg.k8s_kubeconfig_data.trim().is_empty();

    let mut obj = json!({
        "id": cfg.id,
        "name": cfg.label(),
        "type": ct,
        "groupId": cfg.group_id,
        "host": cfg.host,
        "port": cfg.display_port(),
        "username": cfg.username,
        "authType": cfg.auth_type,
        "target": format_target_display(cfg),
        "remark": cfg.remark,
        "connected": connected,
        "agentId": agent_id,
        "agentEnabled": agent_enabled,
        "credentials": {
            "hasPassword": has_password,
            "hasPrivateKey": has_private_key,
            "hasPassphrase": has_passphrase,
            "hasToken": has_token,
            "hasKubeconfigData": has_kubeconfig_data,
        },
    });

    if let Some(map) = obj.as_object_mut() {
        match ct {
            "mysql" => {
                map.insert("database".to_string(), json!(cfg.database));
                map.insert("sshTunnel".to_string(), json!(cfg.mysql_ssh_enabled));
            }
            "postgres" => {
                map.insert("database".to_string(), json!(cfg.postgres_database));
                map.insert("schema".to_string(), json!(cfg.postgres_schema));
                map.insert("sslMode".to_string(), json!(cfg.postgres_ssl_mode));
                map.insert("sshTunnel".to_string(), json!(cfg.postgres_ssh_enabled));
            }
            "redis" => {
                map.insert("redisMode".to_string(), json!(cfg.redis_mode));
                map.insert("db".to_string(), json!(cfg.db));
            }
            "mongo" => {
                map.insert("database".to_string(), json!(cfg.mongo_database));
                map.insert("authSource".to_string(), json!(cfg.mongo_auth_source));
                map.insert("uriMasked".to_string(), json!(mask_mongo_uri(&cfg.mongo_uri)));
            }
            "sqlite" => {
                map.insert("sqlitePath".to_string(), json!(cfg.sqlite_path));
            }
            "docker" => {
                map.insert("endpointType".to_string(), json!(cfg.docker_endpoint_type));
                map.insert("socketPath".to_string(), json!(cfg.docker_socket_path));
            }
            "k8s" => {
                map.insert("authMode".to_string(), json!(cfg.k8s_auth_mode));
                map.insert("context".to_string(), json!(cfg.k8s_context));
                map.insert("namespace".to_string(), json!(cfg.k8s_namespace));
                map.insert("kubeconfigPath".to_string(), json!(cfg.k8s_kubeconfig_path));
            }
            _ => {}
        }
    }

    obj
}

pub(crate) fn build_auth_summary(cfg: &ServerConfig) -> String {
    let mut parts = Vec::new();
    let ct = cfg.normalized_type();
    if !cfg.username.trim().is_empty() {
        parts.push(format!("用户: {}", cfg.username.trim()));
    }
    if !cfg.auth_type.trim().is_empty() {
        parts.push(format!("认证方式: {}", cfg.auth_type.trim()));
    }
    if !cfg.password.is_empty() {
        parts.push("密码: ****** (已提供)".to_string());
    } else if ct == "ssh" && cfg.auth_type != "key" {
        parts.push("密码: (未设置)".to_string());
    }
    if !cfg.private_key.trim().is_empty() {
        parts.push("私钥: ****** (已提供)".to_string());
    }
    if !cfg.passphrase.is_empty() {
        parts.push("私钥口令: ****** (已提供)".to_string());
    }
    if !cfg.k8s_bearer_token.trim().is_empty() {
        parts.push("Bearer Token: ****** (已提供)".to_string());
    }
    if !cfg.k8s_kubeconfig_path.trim().is_empty() {
        parts.push(format!("Kubeconfig: {}", cfg.k8s_kubeconfig_path.trim()));
    }
    if parts.is_empty() {
        "认证方式: 无密码 / 默认配置".to_string()
    } else {
        parts.join(" · ")
    }
}

pub(crate) fn extract_ids(list: Vec<Value>) -> HashSet<String> {
    list.into_iter()
        .filter_map(|v| {
            v.get("id")
                .or_else(|| v.get("serverId"))
                .and_then(|s| s.as_str())
                .map(|s| s.to_string())
        })
        .collect()
}
