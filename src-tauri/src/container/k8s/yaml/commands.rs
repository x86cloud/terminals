use crate::container::k8s::types::{K8sApplyResult, K8sDeleteResult};
use crate::container::k8s::utils::parse_yaml_resource_summaries;
use crate::core::K8sOrchestrationRecord;
use crate::AppState;
use tauri::State;

#[tauri::command]
pub async fn k8s_get_resource_yaml(
    state: State<'_, AppState>,
    id: String,
    kind: String,
    namespace: String,
    name: String,
) -> Result<String, String> {
    let cli = state.k8s.get_client(&id).await?;
    cli.get_resource_yaml(&kind, &namespace, &name).await
}

#[tauri::command]
pub async fn k8s_apply_yaml(
    state: State<'_, AppState>,
    id: String,
    yaml_content: String,
) -> Result<Vec<K8sApplyResult>, String> {
    let cli = state.k8s.get_client(&id).await?;
    cli.apply_yaml(&yaml_content).await
}

#[tauri::command]
pub async fn k8s_delete_yaml(
    state: State<'_, AppState>,
    id: String,
    yaml_content: String,
) -> Result<Vec<K8sDeleteResult>, String> {
    let cli = state.k8s.get_client(&id).await?;
    cli.delete_yaml(&yaml_content).await
}

#[tauri::command]
pub async fn k8s_list_orchestration_records(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Vec<K8sOrchestrationRecord>, String> {
    Ok(state.store.list_k8s_orchestration_records(&server_id))
}

#[tauri::command]
pub async fn k8s_get_orchestration_record(
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<K8sOrchestrationRecord>, String> {
    Ok(state.store.get_k8s_orchestration_record(&id))
}

#[tauri::command]
pub async fn k8s_apply_orchestration(
    state: State<'_, AppState>,
    server_id: String,
    mut record: K8sOrchestrationRecord,
) -> Result<Vec<K8sApplyResult>, String> {
    let cli = state
        .k8s
        .get_client(&server_id)
        .await
        .map_err(|e| format!("无法连接至集群: {}", e))?;

    let results = cli
        .apply_yaml(&record.yaml_content)
        .await
        .map_err(|e| format!("部署失败: {}", e))?;

    let has_success = results
        .iter()
        .any(|r| r.action == "created" || r.action == "configured");

    if !has_success && !results.is_empty() {
        return Err("所有资源均应用失败，拒绝保存到本地配置".to_string());
    }

    let (res_list, res_summary) = parse_yaml_resource_summaries(&record.yaml_content);
    record.server_id = server_id;
    record.status = "deployed".to_string();
    record.resources = res_list.clone();
    record.resources_summary = res_summary;
    if record.namespace.is_empty() || record.namespace == "default" {
        if let Some(found) = res_list.iter().find(|r| !r.namespace.is_empty()) {
            record.namespace = found.namespace.clone();
        }
    }
    if record.namespace.is_empty() {
        record.namespace = "default".to_string();
    }

    state
        .store
        .save_k8s_orchestration_record(record)
        .map_err(|e| format!("集群部署成功但本地记录保存失败: {}", e))?;

    Ok(results)
}

#[tauri::command]
pub async fn k8s_offline_orchestration(
    state: State<'_, AppState>,
    server_id: String,
    record_id: String,
    delete_local_file: bool,
) -> Result<Vec<K8sDeleteResult>, String> {
    let mut rec = state
        .store
        .get_k8s_orchestration_record(&record_id)
        .ok_or_else(|| "未找到编排记录".to_string())?;

    let cli = state
        .k8s
        .get_client(&server_id)
        .await
        .map_err(|e| format!("无法连接至集群: {}", e))?;

    let results = cli
        .delete_yaml(&rec.yaml_content)
        .await
        .map_err(|e| format!("下线资源失败: {}", e))?;

    let failed: Vec<&K8sDeleteResult> = results.iter().filter(|r| r.action == "failed").collect();
    let succeeded_count = results
        .iter()
        .filter(|r| r.action == "deleted" || r.action == "not_found")
        .count();

    if !failed.is_empty() {
        let details = failed
            .iter()
            .map(|r| {
                let target = if r.namespace.is_empty() {
                    format!("{}/{}", r.kind, r.name)
                } else {
                    format!("{}/{}/{}", r.namespace, r.kind, r.name)
                };
                format!("{}: {}", target, r.message)
            })
            .collect::<Vec<_>>()
            .join("; ");
        if succeeded_count > 0 {
            rec.status = "partial".to_string();
            let _ = state.store.save_k8s_orchestration_record(rec);
            return Err(format!("部分资源下线失败，已保留本地编排记录: {}", details));
        }
        return Err(format!("下线资源失败，已保留本地编排记录: {}", details));
    }

    if delete_local_file {
        state
            .store
            .delete_k8s_orchestration_record(&record_id)
            .map_err(|e| format!("集群资源已下线但本地记录删除失败: {}", e))?;
    } else {
        rec.status = "not_deployed".to_string();
        state
            .store
            .save_k8s_orchestration_record(rec)
            .map_err(|e| format!("集群资源已下线但本地记录更新失败: {}", e))?;
    }

    Ok(results)
}

#[tauri::command]
pub async fn k8s_delete_orchestration_record_only(
    state: State<'_, AppState>,
    record_id: String,
) -> Result<(), String> {
    state.store.delete_k8s_orchestration_record(&record_id)
}
