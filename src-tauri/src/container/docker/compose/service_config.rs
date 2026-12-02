use crate::container::docker::types::{
    ComposeFileSpec, ComposeServiceSpec, COMPOSE_CONFIG_FILES, COMPOSE_CONFIG_HASH,
    COMPOSE_IMAGE_LABEL, COMPOSE_NUMBER_LABEL, COMPOSE_ONEOFF_LABEL, COMPOSE_PROJECT_LABEL,
    COMPOSE_SERVICE_LABEL, COMPOSE_VERSION_LABEL, TERMINAL_COMPOSE_ID_LABEL,
};
use crate::container::docker::utils::{
    parse_compose_duration_ns, parse_compose_env, parse_compose_ports, parse_compose_volumes,
    parse_shm_size, parse_string_slice_or_string, resolve_service_networks, val_to_str,
    ServiceNetworkAttachment,
};
use serde_json::{json, Value};
use std::collections::HashMap;

#[allow(clippy::too_many_arguments)]
pub(super) fn build_service_container_config(
    project_name: &str,
    service_name: &str,
    container_name: &str,
    version: &str,
    req_id: &str,
    new_hash: &str,
    svc: &ComposeServiceSpec,
    spec: &ComposeFileSpec,
    network_map: &HashMap<String, String>,
) -> Result<(bollard::container::Config<String>, Vec<ServiceNetworkAttachment>), String> {
    let (port_bindings, mut exposed_ports) = parse_compose_ports(&svc.ports)?;
    for exp in &svc.expose {
        let key = if exp.contains('/') {
            exp.clone()
        } else {
            format!("{}/tcp", exp)
        };
        exposed_ports.insert(key, json!({}));
    }

    let env_list = parse_compose_env(&svc.environment);
    let (mounts, binds) = parse_compose_volumes(project_name, &svc.volumes, &spec.volumes);

    let cmd = parse_string_slice_or_string(&svc.command);
    let entrypoint = parse_string_slice_or_string(&svc.entrypoint);

    let mut labels = HashMap::new();
    labels.insert(COMPOSE_PROJECT_LABEL.to_string(), project_name.to_string());
    labels.insert(COMPOSE_SERVICE_LABEL.to_string(), service_name.to_string());
    labels.insert(COMPOSE_VERSION_LABEL.to_string(), version.to_string());
    labels.insert(COMPOSE_NUMBER_LABEL.to_string(), "1".to_string());
    labels.insert(COMPOSE_ONEOFF_LABEL.to_string(), "False".to_string());
    labels.insert(COMPOSE_IMAGE_LABEL.to_string(), svc.image.clone());
    labels.insert(COMPOSE_CONFIG_HASH.to_string(), new_hash.to_string());
    labels.insert(
        COMPOSE_CONFIG_FILES.to_string(),
        "docker-compose.yml".to_string(),
    );
    if !req_id.is_empty() {
        labels.insert(TERMINAL_COMPOSE_ID_LABEL.to_string(), req_id.to_string());
    }
    for (k, v) in &svc.labels {
        labels.insert(k.clone(), v.clone());
    }

    let restart_policy = match svc.restart.to_lowercase().as_str() {
        "always" => json!({"Name": "always"}),
        "unless-stopped" => json!({"Name": "unless-stopped"}),
        "on-failure" => json!({"Name": "on-failure", "MaximumRetryCount": 5}),
        _ => json!({"Name": "no"}),
    };

    let dns_list = parse_string_slice_or_string(&svc.dns);
    let shm_bytes = parse_shm_size(&svc.shm_size);

    let net_mode = svc.network_mode.trim();
    let has_explicit_network_mode = !net_mode.is_empty();
    let skip_port_bindings = net_mode.eq_ignore_ascii_case("host")
        || net_mode.eq_ignore_ascii_case("none")
        || net_mode.starts_with("container:")
        || net_mode.starts_with("service:");

    let mut host_cfg = json!({
        "Binds": binds,
        "Mounts": mounts,
        "RestartPolicy": restart_policy,
        "Privileged": svc.privileged,
    });
    if !skip_port_bindings {
        host_cfg["PortBindings"] = json!(port_bindings);
    }
    if !svc.cap_add.is_empty() {
        host_cfg["CapAdd"] = json!(svc.cap_add);
    }
    if !svc.cap_drop.is_empty() {
        host_cfg["CapDrop"] = json!(svc.cap_drop);
    }
    if !svc.extra_hosts.is_empty() {
        host_cfg["ExtraHosts"] = json!(svc.extra_hosts);
    }
    if !dns_list.is_empty() {
        host_cfg["Dns"] = json!(dns_list);
    }
    if shm_bytes > 0 {
        host_cfg["ShmSize"] = json!(shm_bytes);
    }
    if let Some(logging) = &svc.logging {
        if !logging.driver.is_empty() {
            host_cfg["LogConfig"] = json!({
                "Type": logging.driver,
                "Config": logging.options,
            });
        }
    }
    if has_explicit_network_mode {
        host_cfg["NetworkMode"] = json!(net_mode);
    }
    if let Some(sysctls_val) = &svc.sysctls {
        let mut sysctl_map: HashMap<String, String> = HashMap::new();
        match sysctls_val {
            Value::Object(m) => {
                for (k, v) in m {
                    sysctl_map.insert(k.clone(), val_to_str(Some(v)));
                }
            }
            Value::Array(arr) => {
                for item in arr {
                    if let Some(s) = item.as_str() {
                        if let Some((k, v)) = s.split_once('=') {
                            sysctl_map.insert(k.trim().to_string(), v.trim().to_string());
                        }
                    }
                }
            }
            _ => {}
        }
        if !sysctl_map.is_empty() {
            host_cfg["Sysctls"] = json!(sysctl_map);
        }
    }

    // When `network_mode` is set (e.g. host/none/bridge/container:...), Docker manages the network
    // namespace exclusively and must NOT attach compose bridge networks in NetworkingConfig.
    let target_networks = if has_explicit_network_mode {
        Vec::new()
    } else {
        let mut nets =
            resolve_service_networks(project_name, service_name, &svc.networks, network_map);
        if nets.is_empty() {
            if let Some(def_net) = network_map.get("default") {
                nets.push(ServiceNetworkAttachment {
                    network_id: def_net.clone(),
                    aliases: vec![service_name.to_string(), container_name.to_string()],
                    ipv4_address: String::new(),
                });
            }
        }
        nets
    };

    let mut cfg_json = json!({
        "Image": svc.image,
        "Env": env_list,
        "Labels": labels,
        "Tty": svc.tty,
        "OpenStdin": svc.stdin_open,
        "HostConfig": host_cfg,
    });
    if !skip_port_bindings && !exposed_ports.is_empty() {
        cfg_json["ExposedPorts"] = json!(exposed_ports);
    }
    if !cmd.is_empty() {
        cfg_json["Cmd"] = json!(cmd);
    }
    if !entrypoint.is_empty() {
        cfg_json["Entrypoint"] = json!(entrypoint);
    }
    if !svc.working_dir.is_empty() {
        cfg_json["WorkingDir"] = json!(svc.working_dir);
    }
    if !svc.user.is_empty() {
        cfg_json["User"] = json!(svc.user);
    }
    if !svc.hostname.is_empty() {
        cfg_json["Hostname"] = json!(svc.hostname);
    }
    if !svc.stop_signal.is_empty() {
        cfg_json["StopSignal"] = json!(svc.stop_signal);
    }
    if let Some(grace_val) = &svc.stop_grace_period {
        let s = val_to_str(Some(grace_val));
        if let Some(ns) = parse_compose_duration_ns(&s) {
            cfg_json["StopTimeout"] = json!(ns / 1_000_000_000);
        }
    }
    if let Some(hc) = &svc.healthcheck {
        if hc.disable {
            cfg_json["Healthcheck"] = json!({ "Test": ["NONE"] });
        } else {
            let test_vec = parse_string_slice_or_string(&hc.test);
            if !test_vec.is_empty() {
                let mut hc_obj = serde_json::Map::new();
                hc_obj.insert("Test".to_string(), json!(test_vec));
                if let Some(ns) = parse_compose_duration_ns(&hc.interval) {
                    hc_obj.insert("Interval".to_string(), json!(ns));
                }
                if let Some(ns) = parse_compose_duration_ns(&hc.timeout) {
                    hc_obj.insert("Timeout".to_string(), json!(ns));
                }
                if let Some(ns) = parse_compose_duration_ns(&hc.start_period) {
                    hc_obj.insert("StartPeriod".to_string(), json!(ns));
                }
                if hc.retries > 0 {
                    hc_obj.insert("Retries".to_string(), json!(hc.retries));
                }
                cfg_json["Healthcheck"] = Value::Object(hc_obj);
            }
        }
    }

    if let Some(primary) = target_networks.first() {
        let mut ep = json!({
            "NetworkID": primary.network_id,
            "Aliases": primary.aliases,
        });
        if !primary.ipv4_address.is_empty() {
            ep["IPAddress"] = json!(primary.ipv4_address);
        }
        let mut endpoints = serde_json::Map::new();
        endpoints.insert(primary.network_id.clone(), ep);
        cfg_json["NetworkingConfig"] = json!({
            "EndpointsConfig": endpoints,
        });
    }

    let container_config: bollard::container::Config<String> = serde_json::from_value(cfg_json)
        .map_err(|e| format!("构建容器 [{}] 配置失败: {}", container_name, e))?;
    Ok((container_config, target_networks))
}
