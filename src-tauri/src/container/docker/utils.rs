use crate::container::docker::types::{ComposeFileSpec, ComposeServiceSpec, ComposeVolumeSpec};
use regex::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::sync::OnceLock;

pub(crate) fn str_field(v: &Value, keys: &[&str]) -> String {
    for k in keys {
        if let Some(s) = v.get(*k).and_then(|x| x.as_str()) {
            return s.to_string();
        }
    }
    String::new()
}

pub(crate) fn i64_field(v: &Value, keys: &[&str]) -> i64 {
    for k in keys {
        if let Some(n) = v.get(*k).and_then(|x| x.as_i64()) {
            return n;
        }
    }
    0
}

pub(crate) fn bool_field(v: &Value, keys: &[&str]) -> bool {
    for k in keys {
        if let Some(b) = v.get(*k).and_then(|x| x.as_bool()) {
            return b;
        }
    }
    false
}

pub(crate) fn str_map_field(v: &Value, keys: &[&str]) -> HashMap<String, String> {
    for k in keys {
        if let Some(obj) = v.get(*k).and_then(|x| x.as_object()) {
            let mut map = HashMap::new();
            for (mk, mv) in obj {
                if let Some(s) = mv.as_str() {
                    map.insert(mk.clone(), s.to_string());
                }
            }
            return map;
        }
    }
    HashMap::new()
}

pub(crate) fn str_vec_field(v: &Value, keys: &[&str]) -> Vec<String> {
    for k in keys {
        if let Some(arr) = v.get(*k).and_then(|x| x.as_array()) {
            return arr
                .iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect();
        }
    }
    Vec::new()
}

pub(crate) fn format_bytes(b: i64) -> String {
    const UNIT: i64 = 1024;
    if b < UNIT {
        return format!("{} B", b);
    }
    let mut div = UNIT;
    let mut exp = 0usize;
    let mut n = b / UNIT;
    let units = ['K', 'M', 'G', 'T', 'P', 'E'];
    while n >= UNIT && exp + 1 < units.len() {
        div *= UNIT;
        exp += 1;
        n /= UNIT;
    }
    format!("{:.2} {}B", (b as f64) / (div as f64), units[exp])
}

pub(crate) fn sanitize_project_name(name: &str) -> String {
    let lower = name.trim().to_lowercase();
    lower
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect()
}

pub(crate) fn sanitize_image_name(image: &str) -> String {
    let mut img = image
        .trim()
        .trim_matches(|c| c == '"' || c == '\'' || c == '`' || c == '\r' || c == '\n' || c == '\t')
        .to_string();
    if img.ends_with(':') {
        img.pop();
        img.push_str(":latest");
    }
    if let Some(stripped) = img.strip_prefix('/') {
        img = stripped.to_string();
    }
    img
}

fn canonicalize_json(val: Value) -> Value {
    match val {
        Value::Object(map) => {
            let mut sorted = BTreeMap::new();
            for (k, v) in map {
                sorted.insert(k, canonicalize_json(v));
            }
            let mut out = serde_json::Map::new();
            for (k, v) in sorted {
                out.insert(k, v);
            }
            Value::Object(out)
        }
        Value::Array(arr) => Value::Array(arr.into_iter().map(canonicalize_json).collect()),
        other => other,
    }
}

fn write_canonical_json(val: &Value, buf: &mut Vec<u8>) {
    match val {
        Value::Null => buf.extend_from_slice(b"null"),
        Value::Bool(true) => buf.extend_from_slice(b"true"),
        Value::Bool(false) => buf.extend_from_slice(b"false"),
        Value::Number(n) => {
            if let Ok(s) = serde_json::to_vec(n) {
                buf.extend_from_slice(&s);
            }
        }
        Value::String(s) => {
            if let Ok(bytes) = serde_json::to_vec(s) {
                buf.extend_from_slice(&bytes);
            }
        }
        Value::Array(arr) => {
            buf.push(b'[');
            for (idx, item) in arr.iter().enumerate() {
                if idx > 0 {
                    buf.push(b',');
                }
                write_canonical_json(item, buf);
            }
            buf.push(b']');
        }
        Value::Object(map) => {
            let mut sorted: BTreeMap<&str, &Value> = BTreeMap::new();
            for (k, v) in map {
                sorted.insert(k.as_str(), v);
            }
            buf.push(b'{');
            for (idx, (k, v)) in sorted.into_iter().enumerate() {
                if idx > 0 {
                    buf.push(b',');
                }
                if let Ok(k_bytes) = serde_json::to_vec(k) {
                    buf.extend_from_slice(&k_bytes);
                }
                buf.push(b':');
                write_canonical_json(v, buf);
            }
            buf.push(b'}');
        }
    }
}

pub(crate) fn compute_service_config_hash(svc: &ComposeServiceSpec) -> String {
    let val = serde_json::to_value(svc).map(canonicalize_json).unwrap_or(Value::Null);
    let mut bytes = Vec::with_capacity(512);
    write_canonical_json(&val, &mut bytes);
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    hex::encode(hasher.finalize())
}

fn env_braced_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"\$\{([a-zA-Z_][a-zA-Z0-9_]*)(?:(:[-?+]|[-?+])([^}]*))?\}")
            .expect("valid braced env regex")
    })
}

fn env_simple_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\$([a-zA-Z_][a-zA-Z0-9_]*)").expect("valid simple env regex"))
}

fn interpolate_env_impl(
    content: &str,
    env_vars: &HashMap<String, String>,
    strict_required: bool,
) -> Result<String, String> {
    let escaped = content.replace("$$", "\x00ESCAPED_DOLLAR\x00");
    let re = env_braced_regex();

    let mut required_err: Option<String> = None;
    let step1 = re
        .replace_all(&escaped, |caps: &regex::Captures| {
            let var_name = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            let op = caps.get(2).map(|m| m.as_str()).unwrap_or("");
            let operand = caps.get(3).map(|m| m.as_str()).unwrap_or("");
            let val_opt = env_vars.get(var_name);

            match op {
                ":-" => match val_opt {
                    Some(v) if !v.is_empty() => v.clone(),
                    _ => operand.to_string(),
                },
                "-" => match val_opt {
                    Some(v) => v.clone(),
                    None => operand.to_string(),
                },
                ":?" => match val_opt {
                    Some(v) if !v.is_empty() => v.clone(),
                    _ => {
                        if strict_required && required_err.is_none() {
                            let detail = if operand.trim().is_empty() {
                                "变量未设置或为空".to_string()
                            } else {
                                operand.to_string()
                            };
                            required_err = Some(format!(
                                "必填环境变量 [{}] 缺失或为空: {}",
                                var_name, detail
                            ));
                        }
                        String::new()
                    }
                },
                "?" => match val_opt {
                    Some(v) => v.clone(),
                    None => {
                        if strict_required && required_err.is_none() {
                            let detail = if operand.trim().is_empty() {
                                "变量未设置".to_string()
                            } else {
                                operand.to_string()
                            };
                            required_err = Some(format!(
                                "必填环境变量 [{}] 未设置: {}",
                                var_name, detail
                            ));
                        }
                        String::new()
                    }
                },
                ":+" => match val_opt {
                    Some(v) if !v.is_empty() => operand.to_string(),
                    _ => String::new(),
                },
                "+" => match val_opt {
                    Some(_) => operand.to_string(),
                    None => String::new(),
                },
                _ => val_opt.cloned().unwrap_or_default(),
            }
        })
        .to_string();

    if let Some(err) = required_err {
        return Err(err);
    }

    let re_simple = env_simple_regex();
    let step2 = re_simple
        .replace_all(&step1, |caps: &regex::Captures| {
            let var_name = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            env_vars.get(var_name).cloned().unwrap_or_default()
        })
        .to_string();

    Ok(step2.replace("\x00ESCAPED_DOLLAR\x00", "$"))
}

fn expand_yaml_merges(val: serde_yaml::Value) -> serde_yaml::Value {
    match val {
        serde_yaml::Value::Mapping(map) => {
            let mut merged_entries: Vec<(serde_yaml::Value, serde_yaml::Value)> = Vec::new();
            let mut own_entries: Vec<(serde_yaml::Value, serde_yaml::Value)> = Vec::new();
            let mut merge_val: Option<serde_yaml::Value> = None;

            for (k, v) in map {
                if k.as_str() == Some("<<") {
                    merge_val = Some(expand_yaml_merges(v));
                } else {
                    own_entries.push((k, expand_yaml_merges(v)));
                }
            }

            if let Some(mv) = merge_val {
                match mv {
                    serde_yaml::Value::Mapping(m) => {
                        for (mk, mv_item) in m {
                            merged_entries.push((mk, mv_item));
                        }
                    }
                    serde_yaml::Value::Sequence(seq) => {
                        // In YAML 1.1 merge sequences (`<<: [*a, *b]`), earlier maps override later maps.
                        for item in seq {
                            if let serde_yaml::Value::Mapping(m) = item {
                                for (mk, mv_item) in m {
                                    if !merged_entries.iter().any(|(ek, _)| ek == &mk) {
                                        merged_entries.push((mk, mv_item));
                                    }
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }

            let mut out = serde_yaml::Mapping::new();
            for (k, v) in merged_entries {
                out.insert(k, v);
            }
            for (k, v) in own_entries {
                out.insert(k, v);
            }
            serde_yaml::Value::Mapping(out)
        }
        serde_yaml::Value::Sequence(seq) => {
            serde_yaml::Value::Sequence(seq.into_iter().map(expand_yaml_merges).collect())
        }
        other => other,
    }
}

fn interpolate_yaml_ast(
    val: serde_yaml::Value,
    env_vars: &HashMap<String, String>,
    strict_required: bool,
) -> Result<serde_yaml::Value, String> {
    match val {
        serde_yaml::Value::String(s) => {
            let resolved = interpolate_env_impl(&s, env_vars, strict_required)?;
            Ok(serde_yaml::Value::String(resolved))
        }
        serde_yaml::Value::Sequence(seq) => {
            let mut out = Vec::with_capacity(seq.len());
            for item in seq {
                out.push(interpolate_yaml_ast(item, env_vars, strict_required)?);
            }
            Ok(serde_yaml::Value::Sequence(out))
        }
        serde_yaml::Value::Mapping(map) => {
            let mut out = serde_yaml::Mapping::new();
            for (k, v) in map {
                let rk = match k {
                    serde_yaml::Value::String(ks) => {
                        serde_yaml::Value::String(interpolate_env_impl(&ks, env_vars, strict_required)?)
                    }
                    other => other,
                };
                let rv = interpolate_yaml_ast(v, env_vars, strict_required)?;
                out.insert(rk, rv);
            }
            Ok(serde_yaml::Value::Mapping(out))
        }
        other => Ok(other),
    }
}

pub(crate) fn parse_compose_yaml_with_env(
    yaml_content: &str,
    env_vars: &HashMap<String, String>,
    strict_required: bool,
) -> Result<ComposeFileSpec, String> {
    let raw_val: serde_yaml::Value =
        serde_yaml::from_str(yaml_content).map_err(|e| format!("解析 Compose YAML 失败: {}", e))?;
    let merged = expand_yaml_merges(raw_val);
    let interpolated = interpolate_yaml_ast(merged, env_vars, strict_required)?;
    serde_yaml::from_value::<ComposeFileSpec>(interpolated)
        .map_err(|e| format!("解析 Compose YAML 结构失败: {}", e))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ServiceDependency {
    pub(crate) name: String,
    pub(crate) condition: String,
}

pub(crate) fn parse_service_dependencies(input: &Option<Value>) -> Vec<ServiceDependency> {
    let mut deps = Vec::new();
    match input {
        Some(Value::Array(arr)) => {
            for item in arr {
                if let Some(s) = item.as_str() {
                    if !s.trim().is_empty() {
                        deps.push(ServiceDependency {
                            name: s.trim().to_string(),
                            condition: "service_started".to_string(),
                        });
                    }
                }
            }
        }
        Some(Value::Object(map)) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            for k in keys {
                let cond = map
                    .get(k)
                    .and_then(|v| v.as_object())
                    .and_then(|o| o.get("condition"))
                    .and_then(|c| c.as_str())
                    .unwrap_or("service_started")
                    .to_string();
                deps.push(ServiceDependency {
                    name: k.clone(),
                    condition: cond,
                });
            }
        }
        _ => {}
    }
    deps
}

pub(crate) fn sort_services_by_dependencies(
    services: &HashMap<String, ComposeServiceSpec>,
) -> Result<Vec<String>, String> {
    let mut result = Vec::new();
    let mut visited = HashMap::new();
    let mut temp = HashMap::new();

    fn visit(
        name: &str,
        services: &HashMap<String, ComposeServiceSpec>,
        visited: &mut HashMap<String, bool>,
        temp: &mut HashMap<String, bool>,
        result: &mut Vec<String>,
    ) -> Result<(), String> {
        if temp.get(name).copied().unwrap_or(false) {
            return Err(format!("检测到循环依赖: {}", name));
        }
        if visited.get(name).copied().unwrap_or(false) {
            return Ok(());
        }
        temp.insert(name.to_string(), true);

        if let Some(svc) = services.get(name) {
            let deps = parse_string_slice_or_map(&svc.depends_on);
            for dep in deps {
                if services.contains_key(&dep) {
                    visit(&dep, services, visited, temp, result)?;
                }
            }
        }

        temp.insert(name.to_string(), false);
        visited.insert(name.to_string(), true);
        result.push(name.to_string());
        Ok(())
    }

    let mut names: Vec<String> = services.keys().cloned().collect();
    names.sort();
    for name in names {
        if !visited.get(&name).copied().unwrap_or(false) {
            visit(&name, services, &mut visited, &mut temp, &mut result)?;
        }
    }
    Ok(result)
}

fn split_port_spec_tokens(spec: &str) -> Result<(&str, &str, &str), String> {
    let trimmed = spec.trim();
    if let Some(rest) = trimmed.strip_prefix('[') {
        if let Some(close_idx) = rest.find(']') {
            let host_ip = &rest[..close_idx];
            let after = rest[close_idx + 1..].strip_prefix(':').unwrap_or(&rest[close_idx + 1..]);
            if after.is_empty() {
                return Err(format!("无效端口映射格式: {}", spec));
            }
            if let Some((hp, cp)) = after.split_once(':') {
                return Ok((host_ip, hp, cp));
            }
            return Ok((host_ip, "", after));
        }
        return Err(format!("无效 IPv6 端口映射格式: {}", spec));
    }

    let parts: Vec<&str> = trimmed.split(':').collect();
    match parts.len() {
        1 => Ok(("", "", parts[0])),
        2 => Ok(("", parts[0], parts[1])),
        3 => Ok((parts[0], parts[1], parts[2])),
        _ => Err(format!("无效端口映射格式: {}", spec)),
    }
}

fn parse_port_range(raw: &str) -> Result<(u16, u16), String> {
    if raw.is_empty() {
        return Err("端口不能为空".to_string());
    }
    if let Some((s, e)) = raw.split_once('-') {
        let start = s
            .trim()
            .parse::<u16>()
            .map_err(|_| format!("无效端口范围: {}", raw))?;
        let end = e
            .trim()
            .parse::<u16>()
            .map_err(|_| format!("无效端口范围: {}", raw))?;
        if end < start {
            return Err(format!("无效端口范围（起始大于结束）: {}", raw));
        }
        Ok((start, end))
    } else {
        let p = raw
            .trim()
            .parse::<u16>()
            .map_err(|_| format!("无效端口号: {}", raw))?;
        Ok((p, p))
    }
}

fn push_port_binding(
    host_ip: &str,
    host_port: &str,
    container_port_proto: &str,
    port_map: &mut serde_json::Map<String, Value>,
    exposed_ports: &mut serde_json::Map<String, Value>,
) -> Result<(), String> {
    let mut container_port_str = container_port_proto.trim();
    let mut proto = "tcp";
    if let Some((cp, pr)) = container_port_str.split_once('/') {
        container_port_str = cp.trim();
        if !pr.trim().is_empty() {
            proto = pr.trim();
        }
    }
    let (c_start, c_end) = parse_port_range(container_port_str)?;
    let count = (c_end - c_start) as usize + 1;

    let hp_clean = host_port.trim();
    let h_ports: Vec<String> = if hp_clean.is_empty() {
        vec![String::new(); count]
    } else {
        let (h_start, h_end) = parse_port_range(hp_clean)?;
        let h_count = (h_end - h_start) as usize + 1;
        if h_count != count {
            return Err(format!(
                "宿主机端口范围 ({}) 与容器端口范围 ({}) 数量不匹配",
                hp_clean, container_port_str
            ));
        }
        (h_start..=h_end).map(|p| p.to_string()).collect()
    };

    for (idx, cp_num) in (c_start..=c_end).enumerate() {
        let key = format!("{}/{}", cp_num, proto);
        exposed_ports.insert(key.clone(), json!({}));
        let entry = port_map
            .entry(key)
            .or_insert_with(|| Value::Array(Vec::new()));
        if let Some(arr) = entry.as_array_mut() {
            arr.push(json!({
                "HostIp": host_ip.trim(),
                "HostPort": h_ports[idx],
            }));
        }
    }
    Ok(())
}

pub(crate) fn parse_port_strings(
    port_str_list: &[String],
) -> Result<(serde_json::Map<String, Value>, serde_json::Map<String, Value>), String> {
    let mut port_map = serde_json::Map::new();
    let mut exposed_ports = serde_json::Map::new();

    for p in port_str_list {
        let trimmed = p.trim();
        if trimmed.is_empty() {
            continue;
        }
        let (host_ip, host_port, container_port_proto) = split_port_spec_tokens(trimmed)?;
        push_port_binding(
            host_ip,
            host_port,
            container_port_proto,
            &mut port_map,
            &mut exposed_ports,
        )?;
    }

    Ok((port_map, exposed_ports))
}

pub(crate) fn parse_compose_ports(
    ports: &Option<Value>,
) -> Result<(serde_json::Map<String, Value>, serde_json::Map<String, Value>), String> {
    let mut port_map = serde_json::Map::new();
    let mut exposed_ports = serde_json::Map::new();
    if let Some(Value::Array(arr)) = ports {
        for item in arr {
            match item {
                Value::String(s) => {
                    let trimmed = s.trim();
                    if !trimmed.is_empty() {
                        let (host_ip, host_port, cp) = split_port_spec_tokens(trimmed)?;
                        push_port_binding(host_ip, host_port, cp, &mut port_map, &mut exposed_ports)?;
                    }
                }
                Value::Number(n) => {
                    let s = n.to_string();
                    push_port_binding("", "", &s, &mut port_map, &mut exposed_ports)?;
                }
                Value::Object(m) => {
                    let target = val_to_str(m.get("target"));
                    let published = val_to_str(m.get("published"));
                    let host_ip = val_to_str(m.get("host_ip"));
                    let proto = m
                        .get("protocol")
                        .and_then(|x| x.as_str())
                        .unwrap_or("tcp");
                    if !target.is_empty() {
                        let cp = if target.contains('/') {
                            target
                        } else {
                            format!("{}/{}", target, proto)
                        };
                        push_port_binding(&host_ip, &published, &cp, &mut port_map, &mut exposed_ports)?;
                    }
                }
                _ => {}
            }
        }
    }
    Ok((port_map, exposed_ports))
}

pub(crate) fn val_to_str(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}

pub(crate) fn parse_compose_env(env: &Option<Value>) -> Vec<String> {
    let mut list = Vec::new();
    match env {
        Some(Value::Array(arr)) => {
            for item in arr {
                if let Some(s) = item.as_str() {
                    if !s.is_empty() {
                        list.push(s.to_string());
                    }
                }
            }
        }
        Some(Value::Object(map)) => {
            for (k, v) in map {
                list.push(format!("{}={}", k, val_to_str(Some(v))));
            }
        }
        _ => {}
    }
    list
}

pub(crate) fn parse_compose_volumes(
    project_name: &str,
    vols: &Option<Value>,
    top_volumes: &HashMap<String, ComposeVolumeSpec>,
) -> Result<(serde_json::Map<String, Value>, Vec<Value>, Vec<String>), String> {
    let mut anon_volumes = serde_json::Map::new();
    let mut mounts = Vec::new();
    let mut binds = Vec::new();
    let mut vol_list = Vec::new();

    if let Some(Value::Array(arr)) = vols {
        for item in arr {
            match item {
                Value::String(s) => vol_list.push(s.clone()),
                Value::Object(m) => {
                    let m_type = val_to_str(m.get("type")).to_lowercase();
                    let source = val_to_str(m.get("source"));
                    let target = val_to_str(m.get("target"));
                    let read_only = m
                        .get("read_only")
                        .and_then(|x| x.as_bool())
                        .unwrap_or(false);
                    if target.is_empty() {
                        continue;
                    }
                    match m_type.as_str() {
                        "tmpfs" => {
                            let mut mount_obj = json!({
                                "Type": "tmpfs",
                                "Target": target,
                                "ReadOnly": read_only,
                            });
                            if let Some(size_val) = m.get("tmpfs").and_then(|t| t.get("size")) {
                                let bytes = parse_byte_size_val(Some(size_val));
                                if bytes > 0 {
                                    mount_obj["TmpfsOptions"] = json!({ "SizeBytes": bytes });
                                }
                            }
                            mounts.push(mount_obj);
                        }
                        "volume" | "" => {
                            if source.trim().is_empty() {
                                anon_volumes.insert(target, json!({}));
                            } else {
                                let actual = resolve_volume_name(project_name, &source, top_volumes);
                                mounts.push(json!({
                                    "Type": "volume",
                                    "Source": actual,
                                    "Target": target,
                                    "ReadOnly": read_only,
                                }));
                            }
                        }
                        "bind" => {
                            if source.starts_with("./") || source.starts_with("../") || source == "." || source == ".." {
                                return Err(format!(
                                    "相对路径绑定卷 [{}] 不受 Docker Engine API 直接支持，请改用绝对路径或具名卷",
                                    source
                                ));
                            }
                            mounts.push(json!({
                                "Type": "bind",
                                "Source": source,
                                "Target": target,
                                "ReadOnly": read_only,
                            }));
                        }
                        other => {
                            mounts.push(json!({
                                "Type": other,
                                "Source": source,
                                "Target": target,
                                "ReadOnly": read_only,
                            }));
                        }
                    }
                }
                _ => {}
            }
        }
    }

    for v in vol_list {
        let trimmed = v.trim();
        if trimmed.is_empty() {
            continue;
        }
        // Handle Windows drive-letter prefix like D:\data:/data:ro or D:/data:/data
        let (drive_prefix, rest) = if trimmed.len() >= 3
            && trimmed.as_bytes()[0].is_ascii_alphabetic()
            && trimmed.as_bytes()[1] == b':'
            && (trimmed.as_bytes()[2] == b'\\' || trimmed.as_bytes()[2] == b'/')
        {
            (&trimmed[..2], &trimmed[2..])
        } else {
            ("", trimmed)
        };
        let parts: Vec<&str> = rest.split(':').collect();
        if parts.len() == 1 {
            // Anonymous container volume (e.g., `- /var/lib/data`)
            anon_volumes.insert(trimmed.to_string(), json!({}));
            continue;
        }
        if parts.len() >= 2 {
            let source = format!("{}{}", drive_prefix, parts[0]);
            let target = parts[1];
            let ro = parts.len() >= 3 && parts[2].contains("ro");

            if source == "." || source == ".." || source.starts_with("./") || source.starts_with("../") {
                return Err(format!(
                    "相对路径绑定卷 [{}] 不受 Docker Engine API 直接支持，请改用绝对路径或具名卷",
                    trimmed
                ));
            }

            let is_win_drive = source.len() >= 2
                && source.as_bytes()[0].is_ascii_alphabetic()
                && source.as_bytes()[1] == b':';
            if !is_win_drive
                && !source.starts_with('/')
                && !source.starts_with('~')
                && !source.contains('\\')
            {
                let actual = resolve_volume_name(project_name, &source, top_volumes);
                mounts.push(json!({
                    "Type": "volume",
                    "Source": actual,
                    "Target": target,
                    "ReadOnly": ro,
                }));
            } else {
                binds.push(trimmed.to_string());
            }
        }
    }

    Ok((anon_volumes, mounts, binds))
}

pub(crate) fn resolve_volume_name(
    project_name: &str,
    source: &str,
    top_volumes: &HashMap<String, ComposeVolumeSpec>,
) -> String {
    if let Some(top_v) = top_volumes.get(source) {
        if top_v.external {
            if !top_v.name.is_empty() {
                return top_v.name.clone();
            }
            return source.to_string();
        }
        if !top_v.name.is_empty() {
            return top_v.name.clone();
        }
    }
    format!("{}_{}", project_name, source)
}

pub(crate) struct ServiceNetworkAttachment {
    pub(crate) network_id: String,
    pub(crate) aliases: Vec<String>,
    pub(crate) ipv4_address: String,
}

pub(crate) fn resolve_service_networks(
    project_name: &str,
    service_name: &str,
    networks: &Option<Value>,
    network_map: &HashMap<String, String>,
) -> Vec<ServiceNetworkAttachment> {
    let mut attachments = Vec::new();
    match networks {
        Some(Value::Array(arr)) => {
            for item in arr {
                if let Some(n_name) = item.as_str() {
                    let net_id = network_map
                        .get(n_name)
                        .cloned()
                        .unwrap_or_else(|| format!("{}_{}", project_name, n_name));
                    attachments.push(ServiceNetworkAttachment {
                        network_id: net_id,
                        aliases: vec![service_name.to_string()],
                        ipv4_address: String::new(),
                    });
                }
            }
        }
        Some(Value::Object(map)) => {
            for (n_name, conf) in map {
                let net_id = network_map
                    .get(n_name)
                    .cloned()
                    .unwrap_or_else(|| format!("{}_{}", project_name, n_name));
                let mut aliases = Vec::new();
                let mut ipv4 = String::new();
                if let Some(c_map) = conf.as_object() {
                    if let Some(a_list) = c_map.get("aliases").and_then(|x| x.as_array()) {
                        for a in a_list {
                            if let Some(s) = a.as_str() {
                                aliases.push(s.to_string());
                            }
                        }
                    }
                    if let Some(ip) = c_map.get("ipv4_address").and_then(|x| x.as_str()) {
                        ipv4 = ip.to_string();
                    }
                }
                if !service_name.is_empty() && !aliases.iter().any(|a| a == service_name) {
                    aliases.push(service_name.to_string());
                }
                attachments.push(ServiceNetworkAttachment {
                    network_id: net_id,
                    aliases,
                    ipv4_address: ipv4,
                });
            }
        }
        _ => {}
    }
    attachments
}

pub(crate) fn parse_byte_size_val(val: Option<&Value>) -> i64 {
    match val {
        Some(Value::Number(n)) => n.as_i64().unwrap_or(0),
        Some(Value::String(s)) => {
            let v = s.trim().to_lowercase();
            if v.ends_with("gb") || v.ends_with('g') {
                let num = v.trim_end_matches(['g', 'b']).parse::<f64>().unwrap_or(0.0);
                (num * 1024.0 * 1024.0 * 1024.0) as i64
            } else if v.ends_with("mb") || v.ends_with('m') {
                let num = v.trim_end_matches(['m', 'b']).parse::<f64>().unwrap_or(0.0);
                (num * 1024.0 * 1024.0) as i64
            } else if v.ends_with("kb") || v.ends_with('k') {
                let num = v.trim_end_matches(['k', 'b']).parse::<f64>().unwrap_or(0.0);
                (num * 1024.0) as i64
            } else {
                v.trim_end_matches('b').parse::<i64>().unwrap_or(0)
            }
        }
        _ => 0,
    }
}

pub(crate) fn parse_shm_size(val: &Option<Value>) -> i64 {
    parse_byte_size_val(val.as_ref())
}

pub(crate) fn parse_nano_cpus(val: Option<&Value>) -> i64 {
    match val {
        Some(Value::Number(n)) => n.as_f64().map(|f| (f * 1_000_000_000.0) as i64).unwrap_or(0),
        Some(Value::String(s)) => s
            .trim()
            .parse::<f64>()
            .map(|f| (f * 1_000_000_000.0) as i64)
            .unwrap_or(0),
        _ => 0,
    }
}

pub(crate) fn parse_compose_ulimits(val: &Option<Value>) -> Vec<Value> {
    let mut out = Vec::new();
    if let Some(Value::Object(map)) = val {
        for (name, spec) in map {
            match spec {
                Value::Number(n) => {
                    if let Some(limit) = n.as_i64() {
                        out.push(json!({ "Name": name, "Soft": limit, "Hard": limit }));
                    }
                }
                Value::String(s) => {
                    if let Ok(limit) = s.trim().parse::<i64>() {
                        out.push(json!({ "Name": name, "Soft": limit, "Hard": limit }));
                    }
                }
                Value::Object(m) => {
                    let soft = m.get("soft").and_then(|v| v.as_i64().or_else(|| v.as_str().and_then(|s| s.parse().ok())));
                    let hard = m.get("hard").and_then(|v| v.as_i64().or_else(|| v.as_str().and_then(|s| s.parse().ok())));
                    if let (Some(s), Some(h)) = (soft, hard) {
                        out.push(json!({ "Name": name, "Soft": s, "Hard": h }));
                    }
                }
                _ => {}
            }
        }
    }
    out
}

pub(crate) fn parse_compose_devices(devices: &[String]) -> Vec<Value> {
    let mut out = Vec::new();
    for dev in devices {
        let trimmed = dev.trim();
        if trimmed.is_empty() {
            continue;
        }
        let parts: Vec<&str> = trimmed.split(':').collect();
        let (host_path, container_path, perms) = match parts.len() {
            1 => (parts[0], parts[0], "rwm"),
            2 => (parts[0], parts[1], "rwm"),
            _ => (parts[0], parts[1], parts[2]),
        };
        out.push(json!({
            "PathOnHost": host_path,
            "PathInContainer": container_path,
            "CgroupPermissions": perms,
        }));
    }
    out
}

pub(crate) fn parse_compose_tmpfs(val: &Option<Value>) -> serde_json::Map<String, Value> {
    let mut map = serde_json::Map::new();
    let mut items = Vec::new();
    match val {
        Some(Value::String(s)) => items.push(s.as_str()),
        Some(Value::Array(arr)) => {
            for item in arr {
                if let Some(s) = item.as_str() {
                    items.push(s);
                }
            }
        }
        _ => {}
    }
    for raw in items {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some((path, opts)) = trimmed.split_once(':') {
            map.insert(path.trim().to_string(), Value::String(opts.trim().to_string()));
        } else {
            map.insert(trimmed.to_string(), Value::String(String::new()));
        }
    }
    map
}

pub(crate) fn parse_compose_healthcheck_test(input: &Option<Value>) -> Vec<String> {
    match input {
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                Vec::new()
            } else {
                vec!["CMD-SHELL".to_string(), trimmed.to_string()]
            }
        }
        Some(Value::Array(arr)) => {
            let list: Vec<String> = arr
                .iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect();
            if list.is_empty() {
                return list;
            }
            let first = list[0].as_str();
            if first == "CMD" || first == "CMD-SHELL" || first == "NONE" {
                list
            } else {
                let mut prefixed = Vec::with_capacity(list.len() + 1);
                prefixed.push("CMD".to_string());
                prefixed.extend(list);
                prefixed
            }
        }
        _ => Vec::new(),
    }
}

pub(crate) fn parse_string_slice_or_string(input: &Option<Value>) -> Vec<String> {
    match input {
        Some(Value::String(s)) => shlex::split(s)
            .unwrap_or_else(|| s.split_whitespace().map(|x| x.to_string()).collect()),
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(|x| x.as_str().map(|s| s.to_string()))
            .collect(),
        _ => Vec::new(),
    }
}

/// Parse Go/Compose duration strings (e.g., "10s", "1m30s", "500ms", "30") into nanoseconds.
pub(crate) fn parse_compose_duration_ns(raw: &str) -> Option<i64> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    if let Ok(secs) = s.parse::<i64>() {
        return Some(secs.saturating_mul(1_000_000_000));
    }
    let mut total_ns: i64 = 0;
    let mut rest = s;
    let mut matched = false;
    while !rest.is_empty() {
        let num_end = rest
            .find(|c: char| !c.is_ascii_digit() && c != '.')
            .unwrap_or(rest.len());
        if num_end == 0 {
            return None;
        }
        let num: f64 = rest[..num_end].parse().ok()?;
        rest = &rest[num_end..];
        let unit_end = rest
            .find(|c: char| c.is_ascii_digit() || c == '.')
            .unwrap_or(rest.len());
        let unit = &rest[..unit_end];
        rest = &rest[unit_end..];
        let mult: f64 = match unit {
            "" | "s" => 1_000_000_000.0,
            "ms" => 1_000_000.0,
            "us" | "µs" | "μs" => 1_000.0,
            "ns" => 1.0,
            "m" => 60.0 * 1_000_000_000.0,
            "h" => 3600.0 * 1_000_000_000.0,
            _ => return None,
        };
        total_ns = total_ns.saturating_add((num * mult) as i64);
        matched = true;
    }
    if matched { Some(total_ns) } else { None }
}

pub(crate) fn parse_string_slice_or_map(input: &Option<Value>) -> Vec<String> {
    match input {
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(|x| x.as_str().map(|s| s.to_string()))
            .collect(),
        Some(Value::Object(map)) => map.keys().cloned().collect(),
        _ => Vec::new(),
    }
}

