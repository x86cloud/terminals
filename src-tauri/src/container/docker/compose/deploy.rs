use super::service_config::build_service_container_config;
use crate::container::docker::manager::DockerClient;
use crate::container::docker::types::{
    ComposeFileSpec, DockerComposeDeployReq, DockerContainerInfo, COMPOSE_CONFIG_HASH,
    COMPOSE_NETWORK_LABEL, COMPOSE_PROJECT_LABEL, COMPOSE_SERVICE_LABEL, COMPOSE_VERSION_LABEL,
    COMPOSE_VOLUME_LABEL, TERMINAL_COMPOSE_ID_LABEL,
};
use crate::container::docker::utils::{
    compute_service_config_hash, interpolate_env, sanitize_image_name, sanitize_project_name,
    sort_services_by_dependencies, str_field,
};
use serde_json::json;
use std::collections::HashMap;

impl DockerClient {
    pub async fn up_compose_stack(&self, req: DockerComposeDeployReq) -> Result<(), String> {
        let project_name = sanitize_project_name(&req.project_name);
        if project_name.is_empty() {
            return Err("项目名称 (Project Name) 不能为空".to_string());
        }

        let interpolated = interpolate_env(&req.yaml_content, &req.env_vars);
        let mut spec: ComposeFileSpec = serde_yaml::from_str(&interpolated)
            .map_err(|e| format!("解析 Compose YAML 失败: {}", e))?;

        if spec.services.is_empty() {
            return Err("Compose YAML 中未定义任何服务 (services)".to_string());
        }

        let version = if spec.version.is_empty() {
            "2.24.0".to_string()
        } else {
            spec.version.clone()
        };

        let mut newly_created_containers: Vec<String> = Vec::new();
        let mut newly_created_networks: Vec<String> = Vec::new();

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
        let is_brand_new_project = all_existing_project_containers.is_empty();

        let res = self
            .up_compose_stack_inner(
                &req,
                &project_name,
                &version,
                &mut spec,
                &existing_by_service,
                &all_existing_project_containers,
                &name_to_id,
                &mut newly_created_containers,
                &mut newly_created_networks,
            )
            .await;

        if res.is_err() {
            for cid in newly_created_containers {
                let _ = self.control_container(&cid, "stop").await;
                let _ = self.control_container(&cid, "forceremove").await;
            }
            if is_brand_new_project {
                for nid in newly_created_networks {
                    let _ = self.remove_network(&nid).await;
                }
            }
        }

        res
    }

    #[allow(clippy::too_many_arguments)]
    async fn up_compose_stack_inner(
        &self,
        req: &DockerComposeDeployReq,
        project_name: &str,
        version: &str,
        spec: &mut ComposeFileSpec,
        existing_by_service: &HashMap<String, DockerContainerInfo>,
        all_existing_project_containers: &[DockerContainerInfo],
        name_to_id: &HashMap<String, String>,
        newly_created_containers: &mut Vec<String>,
        newly_created_networks: &mut Vec<String>,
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

            let default_net_id = self
                .ensure_network(&default_net_name, "bridge", false, default_labels, &mut existing_networks)
                .await?;
            network_map.insert("default".to_string(), default_net_id.clone());
            newly_created_networks.push(default_net_id);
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
            let n_id = self
                .ensure_network(&actual_name, driver, n_spec.attachable, labels, &mut existing_networks)
                .await?;
            network_map.insert(n_key.clone(), n_id.clone());
            newly_created_networks.push(n_id);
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

        // Remove orphan containers
        for c in all_existing_project_containers {
            let svc_name = c
                .labels
                .get(COMPOSE_SERVICE_LABEL)
                .or_else(|| c.labels.get("io.docker.compose.service"))
                .cloned()
                .unwrap_or_default();
            if !svc_name.is_empty() && !spec.services.contains_key(&svc_name) {
                let _ = self.control_container(&c.id, "stop").await;
                let _ = self.control_container(&c.id, "forceremove").await;
            }
        }

        for service_name in sorted_services {
            let mut svc = spec.services.get(&service_name).cloned().unwrap_or_default();
            svc.image = sanitize_image_name(&svc.image);
            spec.services.insert(service_name.clone(), svc.clone());

            if svc.image.is_empty() || svc.image == ":latest" || svc.image.starts_with(':') {
                return Err(format!(
                    "服务 [{}] 镜像名称格式无效 ({:?})，请检查 docker-compose.yml 中的 image 配置或关联的 .env 环境变量",
                    service_name, svc.image
                ));
            }

            let new_hash = compute_service_config_hash(&svc);
            let existing_opt = existing_by_service.get(&service_name);

            let container_name = if svc.container_name.is_empty() {
                format!("{}-{}-1", project_name, service_name)
            } else {
                svc.container_name.clone()
            };

            let mut needs_recreate = true;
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
                    if old_hash == new_hash
                        && has_same_uuid
                        && has_same_project
                        && existing.state == "running"
                    {
                        needs_recreate = false;
                    }
                }
            }

            if !needs_recreate {
                continue;
            }

            if req.force_pull || !self.has_local_image(&svc.image).await {
                self.pull_image(&svc.image)
                    .await
                    .map_err(|e| format!("拉取服务 [{}] 镜像 [{}] 失败: {}", service_name, svc.image, e))?;
            }

            if let Some(existing) = existing_opt {
                let _ = self.control_container(&existing.id, "stop").await;
                let _ = self.control_container(&existing.id, "forceremove").await;
            }

            let clean_cname = container_name.trim_start_matches('/');
            if let Some(conflict_id) = name_to_id.get(clean_cname) {
                if existing_opt.map(|e| e.id.as_str()) != Some(conflict_id.as_str()) {
                    let _ = self.control_container(conflict_id, "stop").await;
                    let _ = self.control_container(conflict_id, "forceremove").await;
                }
            }

            let (container_config, target_networks) = build_service_container_config(
                project_name,
                &service_name,
                &container_name,
                version,
                &req.id,
                &new_hash,
                &svc,
                spec,
                &network_map,
            )?;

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
                .map_err(|e| format!("创建容器 [{}] 失败: {}", container_name, e))?;

            newly_created_containers.push(created.id.clone());

            for net_attach in target_networks.iter().skip(1) {
                let ep_cfg: bollard::models::EndpointSettings = serde_json::from_value(json!({
                    "NetworkID": net_attach.network_id,
                    "Aliases": net_attach.aliases,
                    "IPAddress": net_attach.ipv4_address,
                }))
                .unwrap_or_default();
                let _ = self
                    .cli
                    .connect_network(
                        &net_attach.network_id,
                        bollard::network::ConnectNetworkOptions {
                            container: created.id.clone(),
                            endpoint_config: ep_cfg,
                        },
                    )
                    .await;
            }

            self.cli
                .start_container(
                    &created.id,
                    None::<bollard::container::StartContainerOptions<String>>,
                )
                .await
                .map_err(|e| format!("启动容器 [{}] 失败: {}", container_name, e))?;
        }

        Ok(())
    }

    async fn ensure_network(
        &self,
        net_name: &str,
        driver: &str,
        attachable: bool,
        labels: HashMap<String, String>,
        existing_networks: &mut HashMap<String, String>,
    ) -> Result<String, String> {
        if let Some(id) = existing_networks.get(net_name) {
            return Ok(id.clone());
        }
        let opts = bollard::network::CreateNetworkOptions {
            name: net_name.to_string(),
            driver: driver.to_string(),
            attachable,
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
        Ok(id)
    }

    async fn has_local_image(&self, image_name: &str) -> bool {
        self.cli.inspect_image(image_name).await.is_ok()
    }
}
