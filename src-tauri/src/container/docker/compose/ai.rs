use crate::agent::model::{stream_chat_turn, ChatMessage};
use crate::container::docker::manager::DockerClient;
use crate::container::docker::types::ComposeFileSpec;
use crate::container::docker::utils::{interpolate_env, sanitize_project_name};
use crate::AppState;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{BTreeMap, HashMap};
use tauri::{AppHandle, Emitter, State};

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DockerAiGenerateComposeReq {
    pub request_id: String,
    pub server_id: String,
    pub prompt: String,
    pub selected_images: Vec<String>,
    pub selected_networks: Vec<String>,
    pub selected_volumes: Vec<String>,
    pub mode: String, // "create" | "modify"
    pub current_yaml: String,
    pub current_project_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerAiComposeResult {
    pub project_name: String,
    pub yaml_content: String,
}

fn is_sensitive_env_key(key: &str) -> bool {
    let upper = key.to_ascii_uppercase();
    ["PASS", "SECRET", "TOKEN", "KEY", "PWD", "AUTH", "CREDENTIAL", "PRIVATE"]
        .iter()
        .any(|kw| upper.contains(kw))
}

async fn inspect_images_context(cli: &DockerClient, images: &[String]) -> String {
    if images.is_empty() {
        return "（用户未指定本地镜像，请根据需求描述选择合适的官方常用镜像）".to_string();
    }

    let mut lines = Vec::new();
    for img in images.iter().take(10) {
        let trimmed = img.trim();
        if trimmed.is_empty() {
            continue;
        }
        match cli.cli.inspect_image(trimmed).await {
            Ok(inspect) => {
                let v = serde_json::to_value(&inspect).unwrap_or_default();
                let cfg = v.get("Config").or_else(|| v.get("config"));
                let mut details = Vec::new();

                if let Some(cfg_obj) = cfg {
                    if let Some(ports_map) = cfg_obj
                        .get("ExposedPorts")
                        .or_else(|| cfg_obj.get("exposed_ports"))
                        .and_then(|x| x.as_object())
                    {
                        let mut ports: Vec<&str> = ports_map.keys().map(|s| s.as_str()).collect();
                        ports.sort_unstable();
                        if !ports.is_empty() {
                            details.push(format!("ExposedPorts=[{}]", ports.join(", ")));
                        }
                    }

                    if let Some(vols_map) = cfg_obj
                        .get("Volumes")
                        .or_else(|| cfg_obj.get("volumes"))
                        .and_then(|x| x.as_object())
                    {
                        let mut vols: Vec<&str> = vols_map.keys().map(|s| s.as_str()).collect();
                        vols.sort_unstable();
                        if !vols.is_empty() {
                            details.push(format!("Volumes=[{}]", vols.join(", ")));
                        }
                    }

                    if let Some(wd) = cfg_obj
                        .get("WorkingDir")
                        .or_else(|| cfg_obj.get("working_dir"))
                        .and_then(|x| x.as_str())
                        .filter(|s| !s.trim().is_empty())
                    {
                        details.push(format!("WorkingDir={}", wd));
                    }

                    if let Some(ep) = cfg_obj
                        .get("Entrypoint")
                        .or_else(|| cfg_obj.get("entrypoint"))
                        .and_then(|x| x.as_array())
                    {
                        let parts: Vec<&str> = ep.iter().filter_map(|x| x.as_str()).collect();
                        if !parts.is_empty() {
                            details.push(format!("Entrypoint={:?}", parts));
                        }
                    }

                    if let Some(cmd) = cfg_obj
                        .get("Cmd")
                        .or_else(|| cfg_obj.get("cmd"))
                        .and_then(|x| x.as_array())
                    {
                        let parts: Vec<&str> = cmd.iter().filter_map(|x| x.as_str()).collect();
                        if !parts.is_empty() {
                            details.push(format!("Cmd={:?}", parts));
                        }
                    }

                    if let Some(env_arr) = cfg_obj
                        .get("Env")
                        .or_else(|| cfg_obj.get("env"))
                        .and_then(|x| x.as_array())
                    {
                        let mut envs = Vec::new();
                        for item in env_arr.iter().take(25) {
                            if let Some(raw_env) = item.as_str() {
                                if let Some((k, val)) = raw_env.split_once('=') {
                                    if k == "PATH" {
                                        continue;
                                    }
                                    if is_sensitive_env_key(k) {
                                        envs.push(format!("{}=<redacted>", k));
                                    } else {
                                        envs.push(format!("{}={}", k, val));
                                    }
                                } else {
                                    envs.push(raw_env.to_string());
                                }
                            }
                        }
                        if !envs.is_empty() {
                            details.push(format!("Env=[{}]", envs.join(", ")));
                        }
                    }
                }

                if details.is_empty() {
                    lines.push(format!("- `{}`（暂无额外镜像元数据）", trimmed));
                } else {
                    lines.push(format!("- `{}`: {}", trimmed, details.join(" | ")));
                }
            }
            Err(_) => {
                lines.push(format!("- `{}`（未能 Inspect 元数据）", trimmed));
            }
        }
    }
    if lines.is_empty() {
        "（无有效选中镜像）".to_string()
    } else {
        lines.join("\n")
    }
}

async fn collect_docker_context(cli: &DockerClient, req: &DockerAiGenerateComposeReq) -> String {
    let images_section = inspect_images_context(cli, &req.selected_images).await;

    let networks_section = if req.selected_networks.is_empty() {
        "（未选择外部已有网络；如需自定义隔离网络可按常规 Compose network 定义）".to_string()
    } else {
        let all_nets = cli.list_networks().await.unwrap_or_default();
        let mut lines = Vec::new();
        for net_name in &req.selected_networks {
            if let Some(info) = all_nets.iter().find(|n| &n.name == net_name) {
                lines.push(format!(
                    "- `{}` (driver={}, subnet={}, internal={}, external=true)",
                    info.name,
                    info.driver,
                    if info.subnet.is_empty() { "-" } else { &info.subnet },
                    info.internal
                ));
            } else {
                lines.push(format!("- `{}` (external=true)", net_name));
            }
        }
        lines.join("\n")
    };

    let volumes_section = if req.selected_volumes.is_empty() {
        "（未选择已有数据卷；如需持久化请定义命名数据卷）".to_string()
    } else {
        let all_vols = cli.list_volumes().await.unwrap_or_default();
        let mut lines = Vec::new();
        for vol_name in &req.selected_volumes {
            if let Some(info) = all_vols.iter().find(|v| &v.name == vol_name) {
                lines.push(format!(
                    "- `{}` (driver={}, external=true)",
                    info.name, info.driver
                ));
            } else {
                lines.push(format!("- `{}` (external=true)", vol_name));
            }
        }
        lines.join("\n")
    };

    let mut occupied: BTreeMap<u16, String> = BTreeMap::new();
    if let Ok(containers) = cli.list_containers(true).await {
        for c in containers {
            for p in c.ports {
                if p.public_port > 0 {
                    occupied
                        .entry(p.public_port)
                        .or_insert_with(|| format!("{} ({})", c.name, c.state));
                }
            }
        }
    }
    let ports_section = if occupied.is_empty() {
        "（宿主机当前无已占用的公开容器端口）".to_string()
    } else {
        occupied
            .into_iter()
            .take(50)
            .map(|(port, owner)| format!("{}/{}", port, owner))
            .collect::<Vec<_>>()
            .join(", ")
    };

    format!(
        "【选中的本地镜像及 Inspect 元数据】\n{}\n\n\
        【选中的已有网络（需作为 external: true 引用）】\n{}\n\n\
        【选中的已有数据卷（需作为 external: true 引用）】\n{}\n\n\
        【宿主机已被容器占用的公开端口（请避开这些端口）】\n{}",
        images_section, networks_section, volumes_section, ports_section
    )
}

fn parse_ai_compose_output(raw: &str, streaming: bool) -> (Option<String>, String) {
    let mut s = raw.trim().to_string();
    if s.is_empty() {
        return (None, String::new());
    }

    if s.starts_with("```") {
        if let Some(nl) = s.find('\n') {
            s = s[nl + 1..].to_string();
        } else {
            return (None, String::new());
        }
    }

    if !streaming {
        let trimmed_end = s.trim_end();
        if let Some(stripped) = trimmed_end.strip_suffix("```") {
            s = stripped.trim_end().to_string();
        }
    } else if s.trim_end().ends_with("```") {
        if let Some(stripped) = s.trim_end().strip_suffix("```") {
            s = stripped.trim_end().to_string();
        }
    }

    let mut proj_name: Option<String> = None;
    let first_line_end = s.find('\n');
    let first_line = match first_line_end {
        Some(idx) => s[..idx].trim(),
        None => s.trim(),
    };

    let lower_first = first_line.to_ascii_lowercase();
    if streaming
        && first_line_end.is_none()
        && (lower_first.starts_with("# project") || "# project_name:".starts_with(&lower_first))
    {
        return (None, String::new());
    }

    if let Some(rest) = lower_first
        .strip_prefix("# project_name:")
        .or_else(|| lower_first.strip_prefix("#project_name:"))
    {
        let clean = sanitize_project_name(rest.trim());
        if !clean.is_empty() {
            proj_name = Some(clean);
        }
        if let Some(idx) = first_line_end {
            s = s[idx + 1..]
                .trim_start_matches('\r')
                .trim_start_matches('\n')
                .to_string();
        } else {
            s.clear();
        }
    }

    (proj_name, s.trim_start_matches(['\r', '\n']).to_string())
}

fn derive_fallback_project_name(yaml: &str, current: &str) -> String {
    if let Ok(spec) =
        serde_yaml::from_str::<ComposeFileSpec>(&interpolate_env(yaml, &HashMap::new()))
    {
        if let Some((svc_name, _)) = spec.services.iter().next() {
            let clean = sanitize_project_name(svc_name);
            if !clean.is_empty() {
                return clean;
            }
        }
    }
    let cur_clean = sanitize_project_name(current);
    if !cur_clean.is_empty() {
        cur_clean
    } else {
        "ai-compose".to_string()
    }
}

#[tauri::command]
pub async fn docker_ai_generate_compose(
    app: AppHandle,
    state: State<'_, AppState>,
    req: DockerAiGenerateComposeReq,
) -> Result<DockerAiComposeResult, String> {
    if req.prompt.trim().is_empty() && req.selected_images.is_empty() {
        return Err("请至少选择一个本地镜像或输入需求描述".to_string());
    }
    if req.request_id.trim().is_empty() {
        return Err("requestId 不能为空".to_string());
    }

    let (mut profile, _) = state.agent.resolve_model_by_id(None)?;
    profile.temperature = profile.temperature.min(0.3);

    let cli = state.docker.get_client(&req.server_id).await?;
    let docker_ctx = collect_docker_context(&cli, &req).await;

    let is_modify = req.mode == "modify" && !req.current_yaml.trim().is_empty();

    let system_prompt = format!(
        "你是 Docker Compose 编排专家，请根据宿主机实时 Docker 上下文与用户需求生成可直接在本客户端部署的 `docker-compose.yml`。\n\n\
        【严格输出格式与引擎兼容性规范】\n\
        1. {}直接输出纯 YAML 内容，严禁使用 ```yaml 代码块包裹，严禁附带任何前置或后置解释说明文字。\n\
        2. 顶层仅支持 `services`（必填）、`networks`、`volumes`；**严禁**输出 `version:`、`build:` 或 Swarm `deploy:` 字段（本客户端直接使用本地或可拉取的 `image` 运行容器，每个服务必须明确填写 `image`）。\n\
        3. 每个 service 仅可使用以下受支持字段：`image`（优先严格使用用户选中的本地镜像标签）、`container_name`、`command`、`entrypoint`、`environment`、`ports`、`expose`、`volumes`、`networks`、`restart`、`depends_on`、`labels`、`working_dir`、`user`、`privileged`、`hostname`、`network_mode`、`dns`、`extra_hosts`、`healthcheck`、`shm_size`、`cap_add`、`cap_drop`、`sysctls`、`logging`、`stop_signal`、`tty`、`stdin_open`。\n\
        4. 若用户选中了「已有网络」，必须在顶层 `networks:` 下以 `external: true` 声明，并在对应 service 的 `networks:` 中挂载引用。\n\
        5. 若用户选中了「已有数据卷」，必须在顶层 `volumes:` 下以 `external: true` 声明，并在对应 service 的 `volumes:` 中挂载引用；若是新增持久化数据，请定义命名卷并在顶层 `volumes:` 中声明。\n\
        6. 对外映射端口、数据库密码与关键可调参数请使用 `${{VAR_NAME:-default}}` 语法参数化（不要把真实明文弱口令硬编码死），且默认宿主机端口必须避开「宿主机已被容器占用的公开端口」。\n\
        7. 结合选中镜像 Inspect 提取出的 `ExposedPorts`、`Volumes` 挂载路径与 `Env` 变量名来配置端口、数据卷与环境变量，确保自定义/私有镜像开箱即用。",
        if !is_modify {
            "第一行**必须**输出项目名称注释 `# project_name: <小写英文-数字-中划线>`（如 `# project_name: redis-nginx-stack`），从第二行开始"
        } else {
            ""
        }
    );

    let user_prompt = if is_modify {
        format!(
            "{}\n\n【当前项目名称】\n{}\n\n【当前 Compose YAML】\n{}\n\n【用户的修改需求】\n{}\n\n请基于当前 Compose YAML 按需求完成增量修改，输出完整的更新后 YAML。",
            docker_ctx,
            if req.current_project_name.trim().is_empty() {
                "my-compose"
            } else {
                req.current_project_name.trim()
            },
            req.current_yaml,
            if req.prompt.trim().is_empty() {
                "请结合新选择的镜像/网络/数据卷资源优化完善当前 Compose 配置。"
            } else {
                req.prompt.trim()
            }
        )
    } else {
        format!(
            "{}\n\n【用户的编排需求】\n{}\n\n请按规范生成第一行 `# project_name: ...` 及完整的 `docker-compose.yml`。",
            docker_ctx,
            if req.prompt.trim().is_empty() {
                "请根据所选本地镜像与资源自动编排可直接启动运行的 Docker Compose 配置，暴露必要端口并配置持久化与健康检查。"
            } else {
                req.prompt.trim()
            }
        )
    };

    let cancel_key = format!("compose_ai:{}", req.request_id);
    let cancel = state.agent.register_conv_cancel(&cancel_key);
    let messages = vec![
        ChatMessage::system(system_prompt),
        ChatMessage::user(user_prompt),
    ];

    let mut in_think_tag = false;
    let mut acc = String::new();
    let mut last_emitted_yaml = String::new();
    let req_id_for_emit = req.request_id.clone();
    let app_for_emit = app.clone();

    let stream_res = stream_chat_turn(
        &profile,
        &messages,
        &[],
        &cancel,
        &mut in_think_tag,
        |chunk| {
            acc.push_str(chunk);
            let (proj_opt, partial_yaml) = parse_ai_compose_output(&acc, true);
            if !partial_yaml.is_empty() && partial_yaml != last_emitted_yaml {
                last_emitted_yaml = partial_yaml.clone();
                let _ = app_for_emit.emit(
                    "docker:ai-compose-stream",
                    json!({
                        "requestId": req_id_for_emit,
                        "projectName": proj_opt,
                        "yaml": partial_yaml,
                        "done": false,
                    }),
                );
            }
        },
        |_reasoning| {},
    )
    .await;

    state.agent.clear_conv_cancel(&cancel_key, "");
    let turn_out = stream_res?;

    let raw_final = if turn_out.content.trim().is_empty() {
        acc
    } else {
        turn_out.content
    };
    let (proj_opt, yaml) = parse_ai_compose_output(&raw_final, false);
    if yaml.trim().is_empty() {
        return Err("AI 未返回有效的 Compose YAML 内容".to_string());
    }

    let interpolated = interpolate_env(&yaml, &HashMap::new());
    let spec: ComposeFileSpec = serde_yaml::from_str(&interpolated)
        .map_err(|e| format!("AI 生成的 YAML 解析失败（仍已保留在编辑器中以便微调）: {}", e))?;
    if spec.services.is_empty() {
        return Err("AI 生成的 YAML 中未包含任何 services 定义".to_string());
    }

    let project_name = proj_opt
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| derive_fallback_project_name(&yaml, &req.current_project_name));

    let _ = app.emit(
        "docker:ai-compose-stream",
        json!({
            "requestId": req.request_id,
            "projectName": project_name,
            "yaml": yaml,
            "done": true,
        }),
    );

    Ok(DockerAiComposeResult {
        project_name,
        yaml_content: yaml,
    })
}

#[tauri::command]
pub async fn docker_ai_cancel_compose(
    state: State<'_, AppState>,
    request_id: String,
) -> Result<(), String> {
    state
        .agent
        .stop_conversation(&format!("compose_ai:{}", request_id));
    Ok(())
}
