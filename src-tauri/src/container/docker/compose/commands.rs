use crate::container::docker::types::{DockerComposeDeployReq, DockerComposeStackInfo};
use crate::container::docker::utils::{
    parse_compose_yaml_with_env, sanitize_project_name, sort_services_by_dependencies,
};
use crate::core::DockerComposeRecord;
use crate::AppState;
use tauri::{AppHandle, State};
use uuid::Uuid;

fn resolve_service_order_for_project(
    state: &AppState,
    server_id: &str,
    project_name: &str,
) -> Option<Vec<String>> {
    let clean_proj = sanitize_project_name(project_name);
    let rec = state
        .store
        .list_compose_records(server_id)
        .into_iter()
        .find(|r| r.id == project_name || sanitize_project_name(&r.project_name) == clean_proj)?;
    let spec = parse_compose_yaml_with_env(&rec.yaml_content, &rec.env_vars, false).ok()?;
    sort_services_by_dependencies(&spec.services).ok()
}

#[tauri::command]
pub async fn docker_list_compose_stacks(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<DockerComposeStackInfo>, String> {
    let cli = state.docker.get_client(&id).await?;
    cli.list_compose_stacks().await
}

#[tauri::command]
pub async fn docker_get_compose_stack(
    state: State<'_, AppState>,
    id: String,
    project_name: String,
) -> Result<Option<DockerComposeStackInfo>, String> {
    let cli = state.docker.get_client(&id).await?;
    cli.get_compose_stack(&project_name).await
}

#[tauri::command]
pub async fn docker_deploy_compose_stack(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    req: DockerComposeDeployReq,
) -> Result<(), String> {
    let lock = state
        .docker
        .acquire_compose_lock(&id, &sanitize_project_name(&req.project_name))
        .await;
    let _guard = lock.lock().await;
    let cli = state.docker.get_client(&id).await?;
    let _ = cli.up_compose_stack_with_app(req, Some(&app), &id).await?;
    Ok(())
}

#[tauri::command]
pub async fn docker_control_compose_stack(
    state: State<'_, AppState>,
    id: String,
    project_name: String,
    action: String,
    remove_volumes: Option<bool>,
) -> Result<(), String> {
    let lock_key = sanitize_project_name(&project_name);
    let lock = state
        .docker
        .acquire_compose_lock(&id, if lock_key.is_empty() { &project_name } else { &lock_key })
        .await;
    let _guard = lock.lock().await;
    let cli = state.docker.get_client(&id).await?;
    let order = resolve_service_order_for_project(&state, &id, &project_name);
    cli.control_compose_stack_with_options(
        &project_name,
        &action,
        order.as_deref(),
        remove_volumes.unwrap_or(false),
    )
    .await
}

#[tauri::command]
pub async fn docker_get_compose_stack_logs(
    state: State<'_, AppState>,
    id: String,
    project_name: String,
    tail: i64,
) -> Result<String, String> {
    let cli = state.docker.get_client(&id).await?;
    cli.get_compose_stack_logs(&project_name, tail).await
}

#[tauri::command]
pub async fn docker_list_compose_records(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Vec<DockerComposeRecord>, String> {
    Ok(state.store.list_compose_records(&server_id))
}

#[tauri::command]
pub async fn docker_get_compose_record(
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<DockerComposeRecord>, String> {
    Ok(state.store.get_compose_record(&id))
}

#[tauri::command]
pub async fn docker_save_compose_record(
    state: State<'_, AppState>,
    record: DockerComposeRecord,
) -> Result<Option<DockerComposeRecord>, String> {
    let saved = state.store.save_compose_record(record)?;
    Ok(Some(saved))
}

#[tauri::command]
pub async fn docker_delete_compose_record(
    state: State<'_, AppState>,
    server_id: String,
    id: String,
    remove_volumes: Option<bool>,
) -> Result<(), String> {
    let rec_opt = state.store.get_compose_record(&id);
    if let Some(rec) = rec_opt {
        let lock_key = if rec.project_name.is_empty() {
            rec.id.clone()
        } else {
            sanitize_project_name(&rec.project_name)
        };
        let lock = state.docker.acquire_compose_lock(&server_id, &lock_key).await;
        let _guard = lock.lock().await;

        if !server_id.is_empty() {
            if let Ok(cli) = state.docker.get_client(&server_id).await {
                let order = resolve_service_order_for_project(&state, &server_id, &rec.project_name);
                let del_vols = remove_volumes.unwrap_or(false);
                if !rec.project_name.is_empty() {
                    cli.control_compose_stack_with_options(
                        &rec.project_name,
                        "down",
                        order.as_deref(),
                        del_vols,
                    )
                    .await?;
                }
                cli.control_compose_stack_with_options(&rec.id, "down", order.as_deref(), del_vols)
                    .await?;
            }
        }
    }
    state.store.delete_compose_record(&id)
}

#[tauri::command]
pub async fn docker_up_compose_stack(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    mut record: DockerComposeRecord,
    force_pull: bool,
    recreate: bool,
    remove_orphans: Option<bool>,
) -> Result<Option<DockerComposeRecord>, String> {
    record.server_id = server_id.clone();
    if record.id.is_empty() {
        record.id = Uuid::new_v4().to_string();
    }

    let lock = state
        .docker
        .acquire_compose_lock(&server_id, &sanitize_project_name(&record.project_name))
        .await;
    let _guard = lock.lock().await;

    let cli = state.docker.get_client(&server_id).await?;
    let req = DockerComposeDeployReq {
        id: record.id.clone(),
        project_name: record.project_name.clone(),
        yaml_content: record.yaml_content.clone(),
        env_vars: record.env_vars.clone(),
        force_pull,
        recreate,
        remove_orphans: remove_orphans.unwrap_or(true),
    };

    let _ = cli
        .up_compose_stack_with_app(req, Some(&app), &server_id)
        .await?;
    let saved = state.store.save_compose_record(record)?;
    Ok(Some(saved))
}
