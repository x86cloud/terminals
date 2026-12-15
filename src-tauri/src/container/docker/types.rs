use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use std::collections::HashMap;

fn default_true() -> bool {
    true
}

fn value_to_plain_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        _ => String::new(),
    }
}

pub(crate) fn deserialize_kv_map<'de, D>(deserializer: D) -> Result<HashMap<String, String>, D::Error>
where
    D: Deserializer<'de>,
{
    let opt: Option<Value> = Option::deserialize(deserializer)?;
    let mut map = HashMap::new();
    match opt {
        Some(Value::Object(obj)) => {
            for (k, v) in obj {
                map.insert(k, value_to_plain_string(&v));
            }
        }
        Some(Value::Array(arr)) => {
            for item in arr {
                let s = value_to_plain_string(&item);
                if s.is_empty() {
                    continue;
                }
                if let Some((k, v)) = s.split_once('=') {
                    map.insert(k.to_string(), v.to_string());
                } else {
                    map.insert(s, String::new());
                }
            }
        }
        _ => {}
    }
    Ok(map)
}

pub(crate) fn deserialize_extra_hosts<'de, D>(deserializer: D) -> Result<Vec<String>, D::Error>
where
    D: Deserializer<'de>,
{
    let opt: Option<Value> = Option::deserialize(deserializer)?;
    let mut list = Vec::new();
    match opt {
        Some(Value::Array(arr)) => {
            for item in arr {
                let s = value_to_plain_string(&item).trim().to_string();
                if s.is_empty() {
                    continue;
                }
                if !s.contains(':') && s.contains('=') {
                    if let Some((h, ip)) = s.split_once('=') {
                        list.push(format!("{}:{}", h.trim(), ip.trim()));
                        continue;
                    }
                }
                list.push(s);
            }
        }
        Some(Value::Object(obj)) => {
            for (k, v) in obj {
                let ip = value_to_plain_string(&v).trim().to_string();
                if !k.trim().is_empty() && !ip.is_empty() {
                    list.push(format!("{}:{}", k.trim(), ip));
                }
            }
        }
        _ => {}
    }
    Ok(list)
}

pub(crate) fn deserialize_string_vec<'de, D>(deserializer: D) -> Result<Vec<String>, D::Error>
where
    D: Deserializer<'de>,
{
    let opt: Option<Value> = Option::deserialize(deserializer)?;
    let mut list = Vec::new();
    match opt {
        Some(Value::Array(arr)) => {
            for item in arr {
                let s = value_to_plain_string(&item);
                if !s.is_empty() {
                    list.push(s);
                }
            }
        }
        Some(Value::String(s)) if !s.is_empty() => list.push(s),
        Some(Value::Number(n)) => list.push(n.to_string()),
        _ => {}
    }
    Ok(list)
}

pub(crate) fn deserialize_flex_string<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    let opt: Option<Value> = Option::deserialize(deserializer)?;
    Ok(opt.as_ref().map(value_to_plain_string).unwrap_or_default())
}

pub(crate) fn deserialize_flex_bool<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: Deserializer<'de>,
{
    let opt: Option<Value> = Option::deserialize(deserializer)?;
    Ok(match opt {
        Some(Value::Bool(b)) => b,
        Some(Value::Number(n)) => n.as_i64().map(|v| v != 0).unwrap_or(false),
        Some(Value::String(s)) => matches!(s.trim().to_ascii_lowercase().as_str(), "true" | "1" | "yes" | "on"),
        _ => false,
    })
}

pub(crate) fn deserialize_flex_i64<'de, D>(deserializer: D) -> Result<i64, D::Error>
where
    D: Deserializer<'de>,
{
    let opt: Option<Value> = Option::deserialize(deserializer)?;
    Ok(match opt {
        Some(Value::Number(n)) => n.as_i64().unwrap_or(0),
        Some(Value::String(s)) => s.trim().parse::<i64>().unwrap_or(0),
        _ => 0,
    })
}

pub const COMPOSE_PROJECT_LABEL: &str = "com.docker.compose.project";
pub const COMPOSE_SERVICE_LABEL: &str = "com.docker.compose.service";
pub const COMPOSE_VERSION_LABEL: &str = "com.docker.compose.version";
pub const COMPOSE_CONFIG_HASH: &str = "com.docker.compose.config-hash";
pub const COMPOSE_ONEOFF_LABEL: &str = "com.docker.compose.oneoff";
pub const COMPOSE_NUMBER_LABEL: &str = "com.docker.compose.container-number";
pub const COMPOSE_IMAGE_LABEL: &str = "com.docker.compose.image";
pub const COMPOSE_NETWORK_LABEL: &str = "com.docker.compose.network";
pub const COMPOSE_VOLUME_LABEL: &str = "com.docker.compose.volume";
pub const COMPOSE_WORKING_DIR: &str = "com.docker.compose.project.working_dir";
pub const COMPOSE_CONFIG_FILES: &str = "com.docker.compose.project.config_files";
pub const TERMINAL_COMPOSE_ID_LABEL: &str = "terminal.compose.id";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DockerOverview {
    pub connected: bool,
    pub server_version: String,
    pub api_version: String,
    pub os: String,
    pub arch: String,
    pub kernel_version: String,
    pub operating_system: String,
    pub ncpu: i64,
    pub mem_total: i64,
    pub containers_total: i64,
    pub containers_running: i64,
    pub containers_paused: i64,
    pub containers_stopped: i64,
    pub images_total: i64,
    pub compose_total: usize,
    pub volumes_total: usize,
    pub networks_total: usize,
    pub docker_root_dir: String,
    pub storage_driver: String,
    pub endpoint_type: String,
    pub endpoint_target: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DockerPortMapping {
    #[serde(skip_serializing_if = "String::is_empty")]
    pub ip: String,
    pub private_port: u16,
    #[serde(skip_serializing_if = "is_zero_u16")]
    pub public_port: u16,
    #[serde(rename = "type")]
    pub port_type: String,
}

pub fn is_zero_u16(v: &u16) -> bool {
    *v == 0
}

pub fn is_zero_i64(v: &i64) -> bool {
    *v == 0
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DockerContainerInfo {
    pub id: String,
    pub short_id: String,
    pub names: Vec<String>,
    pub name: String,
    pub image: String,
    pub image_id: String,
    pub command: String,
    pub created: i64,
    pub state: String,
    pub status: String,
    pub ports: Vec<DockerPortMapping>,
    pub port_str: String,
    pub ip_address: String,
    #[serde(skip_serializing_if = "is_zero_i64")]
    pub size_rw: i64,
    #[serde(skip_serializing_if = "is_zero_i64")]
    pub size_root_fs: i64,
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    pub labels: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DockerImageInfo {
    pub id: String,
    pub short_id: String,
    pub repo_tags: Vec<String>,
    pub repository: String,
    pub tag: String,
    pub size: i64,
    pub size_str: String,
    pub created: i64,
    pub containers: i64,
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    pub labels: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DockerVolumeInfo {
    pub name: String,
    pub driver: String,
    pub scope: String,
    pub mountpoint: String,
    pub created_at: String,
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    pub labels: HashMap<String, String>,
    #[serde(skip_serializing_if = "is_zero_i64")]
    pub size: i64,
    #[serde(skip_serializing_if = "is_zero_i64")]
    pub ref_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DockerNetworkInfo {
    pub id: String,
    pub short_id: String,
    pub name: String,
    pub driver: String,
    pub scope: String,
    pub internal: bool,
    #[serde(rename = "enableIPv6")]
    pub enable_ipv6: bool,
    pub subnet: String,
    pub gateway: String,
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    pub containers: HashMap<String, String>,
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    pub labels: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DockerCreateContainerReq {
    pub name: String,
    pub image: String,
    pub cmd: Vec<String>,
    pub env: Vec<String>,
    pub ports: Vec<String>,
    pub volumes: Vec<String>,
    pub restart_policy: String,
    pub auto_remove: bool,
    pub network_mode: String,
    pub memory_limit: i64,
    #[serde(rename = "cpuShares", alias = "cpu_shares")]
    pub cpu_shares: i64,
    pub labels: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DockerPruneReport {
    pub containers_deleted: Vec<String>,
    pub images_deleted: Vec<String>,
    pub volumes_deleted: Vec<String>,
    pub networks_deleted: Vec<String>,
    pub space_reclaimed: u64,
    pub space_reclaimed_str: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DockerComposeServiceInfo {
    pub service_name: String,
    pub container_id: String,
    pub short_id: String,
    pub container_name: String,
    pub image: String,
    pub state: String,
    pub status: String,
    pub ports: String,
    pub health: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DockerComposeStackInfo {
    #[serde(skip_serializing_if = "String::is_empty")]
    pub uuid: String,
    pub name: String,
    pub status: String,
    pub running_services: usize,
    pub total_services: usize,
    pub services: Vec<DockerComposeServiceInfo>,
    pub config_files: String,
    pub yaml_content: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DockerComposeDeployReq {
    pub id: String,
    pub project_name: String,
    pub yaml_content: String,
    pub env_vars: HashMap<String, String>,
    pub force_pull: bool,
    pub recreate: bool,
    #[serde(default = "default_true")]
    pub remove_orphans: bool,
}

impl Default for DockerComposeDeployReq {
    fn default() -> Self {
        Self {
            id: String::new(),
            project_name: String::new(),
            yaml_content: String::new(),
            env_vars: HashMap::new(),
            force_pull: false,
            recreate: false,
            remove_orphans: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub(crate) struct ComposeFileSpec {
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) version: String,
    pub(crate) services: HashMap<String, ComposeServiceSpec>,
    pub(crate) networks: HashMap<String, ComposeNetworkSpec>,
    pub(crate) volumes: HashMap<String, ComposeVolumeSpec>,
    pub(crate) configs: HashMap<String, Value>,
    pub(crate) secrets: HashMap<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub(crate) struct ComposeServiceSpec {
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) image: String,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) container_name: String,
    pub(crate) command: Option<Value>,
    pub(crate) entrypoint: Option<Value>,
    pub(crate) environment: Option<Value>,
    pub(crate) ports: Option<Value>,
    #[serde(deserialize_with = "deserialize_string_vec")]
    pub(crate) expose: Vec<String>,
    pub(crate) volumes: Option<Value>,
    pub(crate) networks: Option<Value>,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) restart: String,
    pub(crate) depends_on: Option<Value>,
    #[serde(deserialize_with = "deserialize_kv_map")]
    pub(crate) labels: HashMap<String, String>,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) working_dir: String,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) user: String,
    #[serde(deserialize_with = "deserialize_flex_bool")]
    pub(crate) privileged: bool,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) hostname: String,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) network_mode: String,
    pub(crate) dns: Option<Value>,
    #[serde(deserialize_with = "deserialize_extra_hosts")]
    pub(crate) extra_hosts: Vec<String>,
    pub(crate) healthcheck: Option<ComposeHealthCheckSpec>,
    pub(crate) shm_size: Option<Value>,
    #[serde(deserialize_with = "deserialize_string_vec")]
    pub(crate) cap_add: Vec<String>,
    #[serde(deserialize_with = "deserialize_string_vec")]
    pub(crate) cap_drop: Vec<String>,
    pub(crate) sysctls: Option<Value>,
    pub(crate) logging: Option<ComposeLoggingSpec>,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) stop_signal: String,
    pub(crate) stop_grace_period: Option<Value>,
    #[serde(deserialize_with = "deserialize_flex_bool")]
    pub(crate) tty: bool,
    #[serde(deserialize_with = "deserialize_flex_bool")]
    pub(crate) stdin_open: bool,
    pub(crate) mem_limit: Option<Value>,
    pub(crate) memswap_limit: Option<Value>,
    pub(crate) cpus: Option<Value>,
    pub(crate) deploy: Option<ComposeDeploySpec>,
    pub(crate) ulimits: Option<Value>,
    #[serde(deserialize_with = "deserialize_string_vec")]
    pub(crate) devices: Vec<String>,
    #[serde(deserialize_with = "deserialize_string_vec")]
    pub(crate) security_opt: Vec<String>,
    pub(crate) tmpfs: Option<Value>,
    #[serde(deserialize_with = "deserialize_flex_bool")]
    pub(crate) read_only: bool,
    #[serde(deserialize_with = "deserialize_flex_bool")]
    pub(crate) init: bool,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) pid: String,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) ipc: String,
    pub(crate) build: Option<Value>,
    pub(crate) env_file: Option<Value>,
    #[serde(deserialize_with = "deserialize_string_vec")]
    pub(crate) profiles: Vec<String>,
    pub(crate) configs: Option<Value>,
    pub(crate) secrets: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub(crate) struct ComposeDeploySpec {
    pub(crate) replicas: Option<Value>,
    pub(crate) resources: Option<ComposeResourcesSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub(crate) struct ComposeResourcesSpec {
    pub(crate) limits: Option<ComposeResourceValuesSpec>,
    pub(crate) reservations: Option<ComposeResourceValuesSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub(crate) struct ComposeResourceValuesSpec {
    pub(crate) cpus: Option<Value>,
    pub(crate) memory: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub(crate) struct ComposeHealthCheckSpec {
    pub(crate) test: Option<Value>,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) interval: String,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) timeout: String,
    #[serde(deserialize_with = "deserialize_flex_i64")]
    pub(crate) retries: i64,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) start_period: String,
    #[serde(deserialize_with = "deserialize_flex_bool")]
    pub(crate) disable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub(crate) struct ComposeLoggingSpec {
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) driver: String,
    #[serde(deserialize_with = "deserialize_kv_map")]
    pub(crate) options: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub(crate) struct ComposeIpamConfigSpec {
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) subnet: String,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) gateway: String,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) ip_range: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub(crate) struct ComposeIpamSpec {
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) driver: String,
    pub(crate) config: Vec<ComposeIpamConfigSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub(crate) struct ComposeNetworkSpec {
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) driver: String,
    #[serde(deserialize_with = "deserialize_kv_map")]
    pub(crate) driver_opts: HashMap<String, String>,
    #[serde(deserialize_with = "deserialize_flex_bool")]
    pub(crate) external: bool,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) name: String,
    #[serde(deserialize_with = "deserialize_kv_map")]
    pub(crate) labels: HashMap<String, String>,
    #[serde(deserialize_with = "deserialize_flex_bool")]
    pub(crate) attachable: bool,
    #[serde(deserialize_with = "deserialize_flex_bool")]
    pub(crate) internal: bool,
    pub(crate) ipam: Option<ComposeIpamSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub(crate) struct ComposeVolumeSpec {
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) driver: String,
    #[serde(deserialize_with = "deserialize_flex_bool")]
    pub(crate) external: bool,
    #[serde(deserialize_with = "deserialize_flex_string")]
    pub(crate) name: String,
    #[serde(deserialize_with = "deserialize_kv_map")]
    pub(crate) labels: HashMap<String, String>,
}

