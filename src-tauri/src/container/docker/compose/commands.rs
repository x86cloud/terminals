use crate::container::docker::types::{DockerComposeDeployReq, DockerComposeStackInfo};
use crate::core::DockerComposeRecord;
use crate::AppState;
use tauri::State;
use uuid::Uuid;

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
    state: State<'_, AppState>,
    id: String,
    req: DockerComposeDeployReq,
) -> Result<(), String> {
    let cli = state.docker.get_client(&id).await?;
    cli.up_compose_stack(req).await
}

#[tauri::command]
pub async fn docker_control_compose_stack(
    state: State<'_, AppState>,
    id: String,
    project_name: String,
    action: String,
) -> Result<(), String> {
    let cli = state.docker.get_client(&id).await?;
    cli.control_compose_stack(&project_name, &action).await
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
) -> Result<(), String> {
    if let Some(rec) = state.store.get_compose_record(&id) {
        if !server_id.is_empty() {
            if let Ok(cli) = state.docker.get_client(&server_id).await {
                if !rec.project_name.is_empty() {
                    let _ = cli.control_compose_stack(&rec.project_name, "down").await;
                }
                let _ = cli.control_compose_stack(&rec.id, "down").await;
            }
        }
    }
    state.store.delete_compose_record(&id)
}

#[tauri::command]
pub async fn docker_up_compose_stack(
    state: State<'_, AppState>,
    server_id: String,
    mut record: DockerComposeRecord,
    force_pull: bool,
    recreate: bool,
) -> Result<Option<DockerComposeRecord>, String> {
    record.server_id = server_id.clone();
    if record.id.is_empty() {
        record.id = Uuid::new_v4().to_string();
    }

    let cli = state.docker.get_client(&server_id).await?;
    let req = DockerComposeDeployReq {
        id: record.id.clone(),
        project_name: record.project_name.clone(),
        yaml_content: record.yaml_content.clone(),
        env_vars: record.env_vars.clone(),
        force_pull,
        recreate,
    };

    cli.up_compose_stack(req).await?;
    let saved = state.store.save_compose_record(record)?;
    Ok(Some(saved))
}
