pub mod ai;
pub mod commands;
mod deploy;
mod service_config;

pub use ai::*;
pub use commands::*;

use chrono::{TimeZone, Utc};
use crate::container::docker::manager::DockerClient;
use crate::container::docker::types::{
    DockerComposeServiceInfo, DockerComposeStackInfo, DockerContainerInfo, COMPOSE_CONFIG_FILES,
    COMPOSE_PROJECT_LABEL, COMPOSE_SERVICE_LABEL, COMPOSE_WORKING_DIR, TERMINAL_COMPOSE_ID_LABEL,
};
use crate::container::docker::utils::sanitize_project_name;
use std::collections::HashMap;

fn extract_health_status(status: &str) -> String {
    if status.contains("(healthy)") {
        "healthy".to_string()
    } else if status.contains("(unhealthy)") {
        "unhealthy".to_string()
    } else if status.contains("(health: starting)") {
        "starting".to_string()
    } else {
        String::new()
    }
}

fn matches_compose_project(
    labels: &HashMap<String, String>,
    project_name: &str,
    clean_proj: &str,
) -> bool {
    (!clean_proj.is_empty()
        && (labels.get(COMPOSE_PROJECT_LABEL).map(|s| s.as_str()) == Some(clean_proj)
            || labels.get("io.docker.compose.project").map(|s| s.as_str()) == Some(clean_proj)))
        || (!project_name.is_empty()
            && labels.get(TERMINAL_COMPOSE_ID_LABEL).map(|s| s.as_str()) == Some(project_name))
}

fn sort_matched_containers_by_service_order(
    matched: &mut [DockerContainerInfo],
    service_order: Option<&[String]>,
    reverse: bool,
) {
    let Some(order) = service_order else {
        if reverse {
            matched.reverse();
        }
        return;
    };
    let pos_map: HashMap<&str, usize> = order
        .iter()
        .enumerate()
        .map(|(idx, name)| (name.as_str(), idx))
        .collect();
    matched.sort_by_key(|c| {
        let svc = c
            .labels
            .get(COMPOSE_SERVICE_LABEL)
            .or_else(|| c.labels.get("io.docker.compose.service"))
            .map(|s| s.as_str())
            .unwrap_or("");
        let rank = pos_map.get(svc).copied().unwrap_or(usize::MAX);
        if reverse {
            usize::MAX - rank
        } else {
            rank
        }
    });
}

impl DockerClient {
    pub async fn list_compose_stacks(&self) -> Result<Vec<DockerComposeStackInfo>, String> {
        let containers = self.list_containers(true).await?;
        let mut project_map: HashMap<String, DockerComposeStackInfo> = HashMap::new();

        for c in containers {
            let project = c
                .labels
                .get(COMPOSE_PROJECT_LABEL)
                .or_else(|| c.labels.get("io.docker.compose.project"))
                .cloned()
                .unwrap_or_default();
            if project.is_empty() {
                continue;
            }

            let service_name = c
                .labels
                .get(COMPOSE_SERVICE_LABEL)
                .or_else(|| c.labels.get("io.docker.compose.service"))
                .cloned()
                .unwrap_or_else(|| c.name.clone());

            let svc_info = DockerComposeServiceInfo {
                service_name,
                container_id: c.id.clone(),
                short_id: c.short_id.clone(),
                container_name: c.name.clone(),
                image: c.image.clone(),
                state: c.state.clone(),
                health: extract_health_status(&c.status),
                status: c.status.clone(),
                ports: c.port_str.clone(),
            };

            let compose_uuid = c
                .labels
                .get(TERMINAL_COMPOSE_ID_LABEL)
                .cloned()
                .unwrap_or_default();

            if let Some(stack) = project_map.get_mut(&project) {
                if stack.uuid.is_empty() && !compose_uuid.is_empty() {
                    stack.uuid = compose_uuid;
                }
                stack.services.push(svc_info);
            } else {
                let cfg_files = c
                    .labels
                    .get(COMPOSE_CONFIG_FILES)
                    .or_else(|| c.labels.get(COMPOSE_WORKING_DIR))
                    .cloned()
                    .unwrap_or_default();
                let created_at = Utc
                    .timestamp_opt(c.created, 0)
                    .single()
                    .map(|dt| dt.format("%Y-%m-%d %H:%M:%S").to_string())
                    .unwrap_or_default();

                project_map.insert(
                    project.clone(),
                    DockerComposeStackInfo {
                        uuid: compose_uuid,
                        name: project,
                        status: String::new(),
                        running_services: 0,
                        total_services: 0,
                        services: vec![svc_info],
                        config_files: cfg_files,
                        yaml_content: String::new(),
                        created_at,
                    },
                );
            }
        }

        let mut res: Vec<DockerComposeStackInfo> = project_map
            .into_values()
            .map(|mut stack| {
                let total = stack.services.len();
                let running = stack
                    .services
                    .iter()
                    .filter(|s| s.state == "running")
                    .count();
                stack.total_services = total;
                stack.running_services = running;
                stack.status = if running == total && total > 0 {
                    "running".to_string()
                } else if running > 0 {
                    "partially_running".to_string()
                } else {
                    "stopped".to_string()
                };
                stack
                    .services
                    .sort_by(|a, b| a.service_name.cmp(&b.service_name));
                stack
            })
            .collect();

        res.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(res)
    }

    pub async fn get_compose_stack(
        &self,
        project_name: &str,
    ) -> Result<Option<DockerComposeStackInfo>, String> {
        let stacks = self.list_compose_stacks().await?;
        Ok(stacks.into_iter().find(|s| s.name == project_name))
    }

    pub async fn control_compose_stack(
        &self,
        project_name: &str,
        action: &str,
    ) -> Result<(), String> {
        self.control_compose_stack_with_options(project_name, action, None, false)
            .await
    }

    pub async fn control_compose_stack_with_options(
        &self,
        project_name: &str,
        action: &str,
        service_order: Option<&[String]>,
        remove_volumes: bool,
    ) -> Result<(), String> {
        let clean_proj = sanitize_project_name(project_name);
        if clean_proj.is_empty() && project_name.trim().is_empty() {
            return Err("项目名称不能为空".to_string());
        }

        let all_containers = self.list_containers(true).await?;
        let mut matched: Vec<DockerContainerInfo> = all_containers
            .into_iter()
            .filter(|c| matches_compose_project(&c.labels, project_name, &clean_proj))
            .collect();

        let mut errs: Vec<String> = Vec::new();
        match action.to_lowercase().as_str() {
            "start" => {
                sort_matched_containers_by_service_order(&mut matched, service_order, false);
                for c in matched {
                    if c.state != "running" {
                        if let Err(e) = self.control_container(&c.id, "start").await {
                            errs.push(format!("启动 [{}] 失败: {}", c.name, e));
                        }
                    }
                }
            }
            "stop" => {
                sort_matched_containers_by_service_order(&mut matched, service_order, true);
                for c in matched {
                    if c.state == "running" {
                        if let Err(e) = self.control_container(&c.id, "stop").await {
                            errs.push(format!("停止 [{}] 失败: {}", c.name, e));
                        }
                    }
                }
            }
            "restart" => {
                sort_matched_containers_by_service_order(&mut matched, service_order, false);
                for c in matched {
                    if let Err(e) = self.control_container(&c.id, "restart").await {
                        errs.push(format!("重启 [{}] 失败: {}", c.name, e));
                    }
                }
            }
            "down" | "remove" => {
                sort_matched_containers_by_service_order(&mut matched, service_order, true);
                for c in matched {
                    if c.state == "running" {
                        if let Err(e) = self.control_container(&c.id, "stop").await {
                            errs.push(format!("停止 [{}] 失败: {}", c.name, e));
                        }
                    }
                    if let Err(e) = self.control_container(&c.id, "forceremove").await {
                        errs.push(format!("删除 [{}] 失败: {}", c.name, e));
                    }
                }
                match self.list_networks().await {
                    Ok(nets) => {
                        for n in nets {
                            if matches_compose_project(&n.labels, project_name, &clean_proj) {
                                if let Err(e) = self.remove_network(&n.id).await {
                                    errs.push(format!("移除网络 [{}] 失败: {}", n.name, e));
                                }
                            }
                        }
                    }
                    Err(e) => errs.push(format!("列出网络失败: {}", e)),
                }
                if remove_volumes {
                    match self.list_volumes().await {
                        Ok(vols) => {
                            for v in vols {
                                if matches_compose_project(&v.labels, project_name, &clean_proj) {
                                    if let Err(e) = self.remove_volume(&v.name, false).await {
                                        errs.push(format!("移除数据卷 [{}] 失败: {}", v.name, e));
                                    }
                                }
                            }
                        }
                        Err(e) => errs.push(format!("列出数据卷失败: {}", e)),
                    }
                }
            }
            other => return Err(format!("不支持的 Compose 操作: {}", other)),
        }

        if !errs.is_empty() {
            return Err(errs.join("；"));
        }
        Ok(())
    }

    pub async fn get_compose_stack_logs(
        &self,
        project_name: &str,
        tail: i64,
    ) -> Result<String, String> {
        let tail_val = if tail <= 0 { 200 } else { tail };
        let clean_proj = sanitize_project_name(project_name);
        let all_containers = self.list_containers(true).await?;
        let matched: Vec<DockerContainerInfo> = all_containers
            .into_iter()
            .filter(|c| matches_compose_project(&c.labels, project_name, &clean_proj))
            .collect();

        if matched.is_empty() {
            return Ok("该项目当前没有任何容器".to_string());
        }

        let per_container_tail = (tail_val / (matched.len() as i64)) + 20;
        let mut entries: Vec<(String, String)> = Vec::new();
        for c in matched {
            let svc_name = c
                .labels
                .get(COMPOSE_SERVICE_LABEL)
                .or_else(|| c.labels.get("io.docker.compose.service"))
                .cloned()
                .unwrap_or_else(|| c.name.clone());
            if let Ok(logs) = self.get_container_logs(&c.id, per_container_tail, true).await {
                for line in logs.lines() {
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    // Docker timestamp prefix is RFC3339 followed by a space
                    let (ts_key, msg) = match trimmed.split_once(' ') {
                        Some((ts, rest)) if ts.len() >= 20 && ts.contains('T') => (ts.to_string(), rest),
                        _ => (String::new(), trimmed),
                    };
                    entries.push((ts_key.clone(), format!("[{}] {} {}", svc_name, ts_key, msg).trim_end().to_string()));
                }
            }
        }
        entries.sort_by(|a, b| a.0.cmp(&b.0));
        let mut combined = String::new();
        for (_, line) in entries {
            combined.push_str(&line);
            combined.push('\n');
        }
        Ok(combined)
    }
}
