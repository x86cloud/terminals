use super::service_config::{build_service_container_config, collect_compose_warnings};
use crate::container::docker::manager::DockerClient;
use crate::container::docker::types::{
    ComposeFileSpec, ComposeNetworkSpec, DockerComposeDeployReq, DockerContainerInfo,
    COMPOSE_CONFIG_HASH, COMPOSE_NETWORK_LABEL, COMPOSE_PROJECT_LABEL, COMPOSE_SERVICE_LABEL,
    COMPOSE_VERSION_LABEL, COMPOSE_VOLUME_LABEL, TERMINAL_COMPOSE_ID_LABEL,
};
use crate::container::docker::utils::{
    compute_service_config_hash, parse_compose_yaml_with_env, parse_service_dependencies,
    sanitize_image_name, sanitize_project_name, sort_services_by_dependencies, str_field,
    ServiceDependency,
};
use serde_json::json;
use std::collections::{HashMap, HashSet};
use tauri::{AppHandle, Emitter};

struct ReplacedContainerBackup {
    id: String,
    original_name: String,
    was_running: bool,
    renamed: bool,
}

enum ServicePlanItem {
    KeepRunning {
        service_name: String,
        container_id: String,
        dependencies: Vec<ServiceDependency>,
    },
    StartExisting {
        service_name: String,
        container_id: String,
        container_name: String,
        dependencies: Vec<ServiceDependency>,
    },
    Recreate {
        service_name: String,
        container_name: String,
        existing: Option<DockerContainerInfo>,
        container_config: bollard::container::Config<String>,
        target_networks: Vec<crate::container::docker::utils::ServiceNetworkAttachment>,
        dependencies: Vec<ServiceDependency>,
    },
}

fn emit_compose_progress(
    app: Option<&AppHandle>,
    server_id: &str,
    project_name: &str,
    stage: &str,
    service: &str,
    message: &str,
    warnings: Option<&[String]>,
) {
    let Some(app_handle) = app else {
        return;
    };
    let mut payload = json!({
        "serverId": server_id,
        "projectName": project_name,
        "stage": stage,
        "service": service,
        "message": message,
    });
    if let Some(w) = warnings {
        payload["warnings"] = json!(w);
    }
    let _ = app_handle.emit("docker:compose-progress", payload);
}

impl DockerClient {
    pub async fn up_compose_stack(&self, req: DockerComposeDeployReq) -> Result<(), String> {
        let _ = self.up_compose_stack_with_app(req, None, "").await?;
        Ok(())
    }

    pub async fn up_compose_stack_with_app(
        &self,
        req: DockerComposeDeployReq,
        app: Option<&AppHandle>,
        server_id: &str,
    ) -> Result<Vec<String>, String> {
        let project_name = sanitize_project_name(&req.project_name);
        if project_name.is_empty() {
            return Err("项目名称 (Project Name) 不能为空".to_string());
        }

        emit_compose_progress(app, server_id, &project_name, "validating", "", "正在解析并校验 Compose YAML...", None);

        let mut spec: ComposeFileSpec = parse_compose_yaml_with_env(&req.yaml_content, &req.env_vars, true)?;

        if spec.services.is_empty() {
            return Err("Compose YAML 中未定义任何服务 (services)".to_string());
        }

        let warnings = collect_compose_warnings(&spec);

        let version = if spec.version.is_empty() {
            "2.24.0".to_string()
        } else {
            spec.version.clone()
        };

        let mut newly_created_containers: Vec<String> = Vec::new();
        let mut newly_created_networks: Vec<String> = Vec::new();
        let mut replaced_backups: Vec<ReplacedContainerBackup> = Vec::new();

        let existing_containers = self.list_containers(true).await.unwrap_or_default();
        let mut name_to_id: HashMap<String, String> = HashMap::new();
        let mut existing_by_service: HashMap<String, DockerContainerInfo> = HashMap::new();
        let mut all_existing_project_containers: Vec<DockerContainerInfo> = Vec::new();

        for c in existing_containers {
            let clean_name = c.name.trim_start_matches('/').to_string();
            if !clean_name.is_empty() {
                name_to_id.insert(clean_name, c.id.clone());
            }
            for n in &c.names {
                let cn = n.trim_start_matches('/').to_string();
                if !cn.is_empty() {
                    name_to_id.insert(cn, c.id.clone());
                }
            }

            let is_match = (!req.id.is_empty()
                && c.labels.get(TERMINAL_COMPOSE_ID_LABEL) == Some(&req.id))
                || c.labels.get(COMPOSE_PROJECT_LABEL) == Some(&project_name)
                || c.labels.get("io.docker.compose.project") == Some(&project_name);
            if is_match {
                let svc_name = c
                    .labels
                    .get(COMPOSE_SERVICE_LABEL)
                    .or_else(|| c.labels.get("io.docker.compose.service"))
                    .cloned()
                    .unwrap_or_default();
                if !svc_name.is_empty() {
                    existing_by_service.insert(svc_name, c.clone());
                }
                all_existing_project_containers.push(c);
            }
        }

        let res = self
            .up_compose_stack_inner(
                &req,
                app,
                server_id,
                &project_name,
                &version,
                &mut spec,
                &existing_by_service,
                &all_existing_project_containers,
                &name_to_id,
                &mut newly_created_containers,
                &mut newly_created_networks,
                &mut replaced_backups,
            )
            .await;

        if let Err(err) = res {
            emit_compose_progress(app, server_id, &project_name, "rollback", "", "部署异常，正在安全回滚旧容器...", None);
            for cid in newly_created_containers {
                let _ = self.control_container(&cid, "stop").await;
                let _ = self.control_container(&cid, "forceremove").await;
            }
            for backup in replaced_backups.into_iter().rev() {
                if backup.renamed && !backup.original_name.is_empty() {
                    let _ = self
                        .cli
                        .rename_container(
                            &backup.id,
                            bollard::container::RenameContainerOptions {
                                name: backup.original_name.as_str(),
                            },
                        )
                        .await;
                }
                if backup.was_running {
                    let _ = self
                        .cli
                        .start_container(
                            &backup.id,
                            None::<bollard::container::StartContainerOptions<String>>,
                        )
                        .await;
                }
            }
            for nid in newly_created_networks {
                let _ = self.remove_network(&nid).await;
            }
            return Err(err);
        } else {
            for backup in replaced_backups {
                let _ = self.control_container(&backup.id, "forceremove").await;
            }
            emit_compose_progress(
                app,
                server_id,
                &project_name,
                "done",
                "",
                "Compose 项目部署完成",
                Some(&warnings),
            );
        }

        Ok(warnings)
    }

    #[allow(clippy::too_many_arguments)]
    async fn up_compose_stack_inner(
        &self,
        req: &DockerComposeDeployReq,
        app: Option<&AppHandle>,
        server_id: &str,
        project_name: &str,
        version: &str,
        spec: &mut ComposeFileSpec,
        existing_by_service: &HashMap<String, DockerContainerInfo>,
        all_existing_project_containers: &[DockerContainerInfo],
        name_to_id: &HashMap<String, String>,
        newly_created_containers: &mut Vec<String>,
        newly_created_networks: &mut Vec<String>,
        replaced_backups: &mut Vec<ReplacedContainerBackup>,
    ) -> Result<(), String> {
        let mut network_map: HashMap<String, String> = HashMap::new();
        let mut existing_networks: HashMap<String, String> = self
            .list_networks()
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|n| (n.name, n.id))
            .collect();

        // Only create `{project}_default` network if at least one service uses default compose networking
        let needs_default_network = spec.services.values().any(|svc| {
            svc.network_mode.trim().is_empty()
                && svc
                    .networks
                    .as_ref()
                    .map(|v| {
                        v.is_null()
                            || v.as_array().map(|a| a.is_empty()).unwrap_or(false)
                            || v.as_object().map(|o| o.is_empty()).unwrap_or(false)
                    })
                    .unwrap_or(true)
        });
        if needs_default_network {
            let default_net_name = format!("{}_default", project_name);
            let mut default_labels = HashMap::new();
            default_labels.insert(COMPOSE_PROJECT_LABEL.to_string(), project_name.to_string());
            default_labels.insert(COMPOSE_NETWORK_LABEL.to_string(), "default".to_string());
            default_labels.insert(COMPOSE_VERSION_LABEL.to_string(), version.to_string());
            default_labels.insert(TERMINAL_COMPOSE_ID_LABEL.to_string(), req.id.clone());

            let default_spec = ComposeNetworkSpec::default();
            let (default_net_id, created_now) = self
                .ensure_network(&default_net_name, "bridge", false, &default_spec, default_labels, &mut existing_networks)
                .await?;
            network_map.insert("default".to_string(), default_net_id.clone());
            if created_now {
                newly_created_networks.push(default_net_id);
            }
        }

        // Custom networks
        for (n_key, n_spec) in &spec.networks {
            if n_spec.external {
                let actual_name = if n_spec.name.is_empty() {
                    n_key.clone()
                } else {
                    n_spec.name.clone()
                };
                network_map.insert(n_key.clone(), actual_name);
                continue;
            }
            let actual_name = if n_spec.name.is_empty() {
                format!("{}_{}", project_name, n_key)
            } else {
                n_spec.name.clone()
            };
            let driver = if n_spec.driver.is_empty() {
                "bridge"
            } else {
                &n_spec.driver
            };
            let mut labels = HashMap::new();
            labels.insert(COMPOSE_PROJECT_LABEL.to_string(), project_name.to_string());
            labels.insert(COMPOSE_NETWORK_LABEL.to_string(), n_key.clone());
            labels.insert(COMPOSE_VERSION_LABEL.to_string(), version.to_string());
            labels.insert(TERMINAL_COMPOSE_ID_LABEL.to_string(), req.id.clone());
            for (k, v) in &n_spec.labels {
                labels.insert(k.clone(), v.clone());
            }
            let (n_id, created_now) = self
                .ensure_network(&actual_name, driver, n_spec.attachable, n_spec, labels, &mut existing_networks)
                .await?;
            network_map.insert(n_key.clone(), n_id.clone());
            if created_now {
                newly_created_networks.push(n_id);
            }
        }

        // Volumes
        for (v_key, v_spec) in &spec.volumes {
            if v_spec.external {
                continue;
            }
            let actual_vol_name = if v_spec.name.is_empty() {
                format!("{}_{}", project_name, v_key)
            } else {
                v_spec.name.clone()
            };
            let driver = if v_spec.driver.is_empty() {
                "local".to_string()
            } else {
                v_spec.driver.clone()
            };
            let mut labels = HashMap::new();
            labels.insert(COMPOSE_PROJECT_LABEL.to_string(), project_name.to_string());
            labels.insert(COMPOSE_VOLUME_LABEL.to_string(), v_key.clone());
            labels.insert(COMPOSE_VERSION_LABEL.to_string(), version.to_string());
            labels.insert(TERMINAL_COMPOSE_ID_LABEL.to_string(), req.id.clone());
            for (k, v) in &v_spec.labels {
                labels.insert(k.clone(), v.clone());
            }
            let _ = self.create_volume(actual_vol_name, driver, labels).await;
        }

        // Topological sort
        let sorted_services = sort_services_by_dependencies(&spec.services)?;

        // Phase 1: Preflight validate, pull images, check container name conflicts, and build configs
        // BEFORE stopping or mutating any existing containers.
        let mut plan_items: Vec<ServicePlanItem> = Vec::with_capacity(sorted_services.len());
        let mut seen_target_names: HashSet<String> = HashSet::new();
        for service_name in &sorted_services {
            let mut svc = spec.services.get(service_name).cloned().unwrap_or_default();
            svc.image = sanitize_image_name(&svc.image);
            spec.services.insert(service_name.clone(), svc.clone());

            if svc.image.is_empty() && svc.build.is_some() {
                return Err(format!(
                    "服务 [{}] 仅配置了 build 而未指定 image，当前远程 Compose 引擎不支持直接构建镜像",
                    service_name
                ));
            }
            if svc.image.is_empty() || svc.image == ":latest" || svc.image.starts_with(':') {
                return Err(format!(
                    "服务 [{}] 镜像名称格式无效 ({:?})，请检查 docker-compose.yml 中的 image 配置或关联的 .env 环境变量",
                    service_name, svc.image
                ));
            }

            let deps = parse_service_dependencies(&svc.depends_on);
            let new_hash = compute_service_config_hash(&svc);
            let existing_opt = existing_by_service.get(service_name);

            let container_name = if svc.container_name.is_empty() {
                format!("{}-{}-1", project_name, service_name)
            } else {
                svc.container_name.clone()
            };

            let clean_cname = container_name.trim_start_matches('/').to_string();
            if !seen_target_names.insert(clean_cname.clone()) {
                return Err(format!(
                    "Compose 配置中存在重复的容器名称 [{}]（服务 [{}]）",
                    clean_cname, service_name
                ));
            }

            let mut config_matches = false;
            if let Some(existing) = existing_opt {
                if !req.recreate && !req.force_pull {
                    let old_hash = existing
                        .labels
                        .get(COMPOSE_CONFIG_HASH)
                        .map(|s| s.as_str())
                        .unwrap_or("");
                    let has_same_uuid = req.id.is_empty()
                        || existing.labels.get(TERMINAL_COMPOSE_ID_LABEL) == Some(&req.id);
                    let has_same_project = existing
                        .labels
                        .get(COMPOSE_PROJECT_LABEL)
                        .map(|s| s.as_str())
                        == Some(project_name);
                    if old_hash == new_hash && has_same_uuid && has_same_project {
                        config_matches = true;
                    }
                }
            }

            if config_matches {
                if let Some(existing) = existing_opt {
                    if existing.state == "running" {
                        plan_items.push(ServicePlanItem::KeepRunning {
                            service_name: service_name.clone(),
                            container_id: existing.id.clone(),
                            dependencies: deps,
                        });
                    } else {
                        plan_items.push(ServicePlanItem::StartExisting {
                            service_name: service_name.clone(),
                            container_id: existing.id.clone(),
                            container_name,
                            dependencies: deps,
                        });
                    }
                    continue;
                }
            }

            if let Some(conflict_id) = name_to_id.get(&clean_cname) {
                if existing_opt.map(|e| e.id.as_str()) != Some(conflict_id.as_str()) {
                    return Err(format!(
                        "容器名称 [{}] 已被其他容器 (ID: {}) 占用，请修改 container_name 或先手动清理冲突容器",
                        clean_cname,
                        &conflict_id[..conflict_id.len().min(12)]
                    ));
                }
            }

            if req.force_pull || !self.has_local_image(&svc.image).await {
                emit_compose_progress(
                    app,
                    server_id,
                    project_name,
                    "pulling",
                    service_name,
                    &format!("正在拉取服务 [{}] 镜像: {}", service_name, svc.image),
                    None,
                );
                self.pull_image(&svc.image)
                    .await
                    .map_err(|e| format!("拉取服务 [{}] 镜像 [{}] 失败: {}", service_name, svc.image, e))?;
            }

            let (container_config, target_networks) = build_service_container_config(
                project_name,
                service_name,
                &container_name,
                version,
                &req.id,
                &new_hash,
                &svc,
                spec,
                &network_map,
            )?;

            plan_items.push(ServicePlanItem::Recreate {
                service_name: service_name.clone(),
                container_name,
                existing: existing_opt.cloned(),
                container_config,
                target_networks,
                dependencies: deps,
            });
        }

        // Phase 2: Execute service plan in dependency order (waiting for healthy/completed conditions)
        let mut service_runtime_ids: HashMap<String, String> = HashMap::new();
        for plan in plan_items {
            match plan {
                ServicePlanItem::KeepRunning {
                    service_name,
                    container_id,
                    dependencies,
                } => {
                    self.wait_for_dependencies(app, server_id, project_name, &service_name, &dependencies, &service_runtime_ids)
                        .await?;
                    service_runtime_ids.insert(service_name, container_id);
                }
                ServicePlanItem::StartExisting {
                    service_name,
                    container_id,
                    container_name,
                    dependencies,
                } => {
                    self.wait_for_dependencies(app, server_id, project_name, &service_name, &dependencies, &service_runtime_ids)
                        .await?;
                    emit_compose_progress(
                        app,
                        server_id,
                        project_name,
                        "starting",
                        &service_name,
                        &format!("配置未变更，正在启动已存在容器 [{}]...", container_name),
                        None,
                    );
                    self.control_container(&container_id, "start")
                        .await
                        .map_err(|e| format!("启动已停止服务 [{}] 容器 [{}] 失败: {}", service_name, container_name, e))?;
                    service_runtime_ids.insert(service_name, container_id);
                }
                ServicePlanItem::Recreate {
                    service_name,
                    container_name,
                    existing,
                    container_config,
                    target_networks,
                    dependencies,
                } => {
                    self.wait_for_dependencies(app, server_id, project_name, &service_name, &dependencies, &service_runtime_ids)
                        .await?;

                    if let Some(existing) = existing {
                        let was_running = existing.state == "running";
                        let orig_name = existing.name.trim_start_matches('/').to_string();
                        let short = if existing.short_id.is_empty() {
                            &existing.id[..existing.id.len().min(8)]
                        } else {
                            existing.short_id.as_str()
                        };
                        let backup_name = format!(
                            "{}_xterminal_old_{}",
                            container_name.trim_start_matches('/'),
                            short
                        );

                        if was_running {
                            self.control_container(&existing.id, "stop")
                                .await
                                .map_err(|e| format!("停止旧容器 [{}] 失败: {}", orig_name, e))?;
                        }

                        let mut backup = ReplacedContainerBackup {
                            id: existing.id.clone(),
                            original_name: orig_name,
                            was_running,
                            renamed: false,
                        };
                        if self
                            .cli
                            .rename_container(
                                &existing.id,
                                bollard::container::RenameContainerOptions {
                                    name: backup_name.as_str(),
                                },
                            )
                            .await
                            .is_ok()
                        {
                            backup.renamed = true;
                        } else {
                            replaced_backups.push(backup);
                            return Err(format!(
                                "备份重命名旧容器 [{}] 失败，已中止更新",
                                container_name
                            ));
                        }
                        replaced_backups.push(backup);
                    }

                    emit_compose_progress(
                        app,
                        server_id,
                        project_name,
                        "starting",
                        &service_name,
                        &format!("正在创建并启动服务 [{}] 容器 [{}]...", service_name, container_name),
                        None,
                    );

                    let created = self
                        .cli
                        .create_container(
                            Some(bollard::container::CreateContainerOptions {
                                name: container_name.as_str(),
                                platform: None,
                            }),
                            container_config,
                        )
                        .await
                        .map_err(|e| format!("创建服务 [{}] 容器 [{}] 失败: {}", service_name, container_name, e))?;

                    newly_created_containers.push(created.id.clone());

                    for net_attach in target_networks.iter().skip(1) {
                        let mut ep_json = json!({
                            "Aliases": net_attach.aliases,
                        });
                        if !net_attach.ipv4_address.is_empty() {
                            ep_json["IPAMConfig"] = json!({
                                "IPv4Address": net_attach.ipv4_address,
                            });
                        }
                        let ep_cfg: bollard::models::EndpointSettings =
                            serde_json::from_value(ep_json).unwrap_or_default();
                        self.cli
                            .connect_network(
                                &net_attach.network_id,
                                bollard::network::ConnectNetworkOptions {
                                    container: created.id.clone(),
                                    endpoint_config: ep_cfg,
                                },
                            )
                            .await
                            .map_err(|e| {
                                format!(
                                    "将容器 [{}] 接入网络 [{}] 失败: {}",
                                    container_name, net_attach.network_id, e
                                )
                            })?;
                    }

                    self.cli
                        .start_container(
                            &created.id,
                            None::<bollard::container::StartContainerOptions<String>>,
                        )
                        .await
                        .map_err(|e| format!("启动服务 [{}] 容器 [{}] 失败: {}", service_name, container_name, e))?;

                    service_runtime_ids.insert(service_name, created.id);
                }
            }
        }

        // Remove orphan containers only if requested and safe (don't delete containers owned by a different managed stack UUID)
        if req.remove_orphans {
            for c in all_existing_project_containers {
                let svc_name = c
                    .labels
                    .get(COMPOSE_SERVICE_LABEL)
                    .or_else(|| c.labels.get("io.docker.compose.service"))
                    .cloned()
                    .unwrap_or_default();
                let owned_by_other_uuid = !req.id.is_empty()
                    && c.labels
                        .get(TERMINAL_COMPOSE_ID_LABEL)
                        .map(|u| !u.is_empty() && u != &req.id)
                        .unwrap_or(false);
                if !owned_by_other_uuid && !svc_name.is_empty() && !spec.services.contains_key(&svc_name) {
                    let _ = self.control_container(&c.id, "stop").await;
                    let _ = self.control_container(&c.id, "forceremove").await;
                }
            }
        }

        Ok(())
    }

    async fn wait_for_dependencies(
        &self,
        app: Option<&AppHandle>,
        server_id: &str,
        project_name: &str,
        service_name: &str,
        deps: &[ServiceDependency],
        service_runtime_ids: &HashMap<String, String>,
    ) -> Result<(), String> {
        for dep in deps {
            let cond = dep.condition.as_str();
            if cond != "service_healthy" && cond != "service_completed_successfully" {
                continue;
            }
            let Some(dep_id) = service_runtime_ids.get(&dep.name) else {
                continue;
            };
            emit_compose_progress(
                app,
                server_id,
                project_name,
                "waiting",
                service_name,
                &format!("等待依赖服务 [{}] 满足条件 ({})...", dep.name, cond),
                None,
            );
            let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(90);
            loop {
                let info = self
                    .cli
                    .inspect_container(dep_id, None)
                    .await
                    .map_err(|e| format!("检查依赖服务 [{}] 状态失败: {}", dep.name, e))?;
                let state = info.state.unwrap_or_default();
                let status_str = state
                    .status
                    .map(|s| s.to_string().to_lowercase())
                    .unwrap_or_default();
                if cond == "service_healthy" {
                    let health = state
                        .health
                        .and_then(|h| h.status)
                        .map(|s| s.to_string().to_lowercase())
                        .unwrap_or_default();
                    if health == "healthy" {
                        break;
                    }
                    if health == "unhealthy" {
                        return Err(format!("依赖服务 [{}] 健康检查失败 (unhealthy)", dep.name));
                    }
                    if status_str == "exited" || status_str == "dead" {
                        return Err(format!("依赖服务 [{}] 在就绪前已退出 ({})", dep.name, status_str));
                    }
                } else if cond == "service_completed_successfully" && status_str == "exited" {
                    let code = state.exit_code.unwrap_or(-1);
                    if code == 0 {
                        break;
                    }
                    return Err(format!(
                        "依赖服务 [{}] 异常退出 (ExitCode: {})",
                        dep.name, code
                    ));
                }
                if tokio::time::Instant::now() >= deadline {
                    return Err(format!(
                        "等待依赖服务 [{}] ({}) 超时（90s）",
                        dep.name, cond
                    ));
                }
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            }
        }
        Ok(())
    }

    async fn ensure_network(
        &self,
        net_name: &str,
        driver: &str,
        attachable: bool,
        net_spec: &ComposeNetworkSpec,
        labels: HashMap<String, String>,
        existing_networks: &mut HashMap<String, String>,
    ) -> Result<(String, bool), String> {
        if let Some(id) = existing_networks.get(net_name) {
            return Ok((id.clone(), false));
        }
        let ipam = net_spec.ipam.as_ref().map(|ip| bollard::models::Ipam {
            driver: if ip.driver.is_empty() {
                None
            } else {
                Some(ip.driver.clone())
            },
            config: Some(
                ip.config
                    .iter()
                    .map(|c| bollard::models::IpamConfig {
                        subnet: if c.subnet.is_empty() { None } else { Some(c.subnet.clone()) },
                        gateway: if c.gateway.is_empty() { None } else { Some(c.gateway.clone()) },
                        ip_range: if c.ip_range.is_empty() { None } else { Some(c.ip_range.clone()) },
                        ..Default::default()
                    })
                    .collect(),
            ),
            options: None,
        });
        let opts = bollard::network::CreateNetworkOptions {
            name: net_name.to_string(),
            driver: driver.to_string(),
            attachable,
            internal: net_spec.internal,
            options: net_spec.driver_opts.clone(),
            ipam: ipam.unwrap_or_default(),
            labels,
            ..Default::default()
        };
        let resp = self
            .cli
            .create_network(opts)
            .await
            .map_err(|e| e.to_string())?;
        let v = serde_json::to_value(&resp).unwrap_or_default();
        let id = str_field(&v, &["Id", "id"]);
        if !id.is_empty() {
            existing_networks.insert(net_name.to_string(), id.clone());
        }
        Ok((id, true))
    }

    async fn has_local_image(&self, image_name: &str) -> bool {
        self.cli.inspect_image(image_name).await.is_ok()
    }
}
