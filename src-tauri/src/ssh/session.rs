use crate::core::ServerConfig;
use crate::ssh::tunnel::connect_russh;
use crate::ssh::types::SessionInfo;
use crate::storage;
use crate::AppState;
use serde_json::json;
use std::time::Instant;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub async fn list_sessions(state: State<'_, AppState>) -> Result<Vec<SessionInfo>, String> {
    Ok(state.ssh.list_sessions().await)
}

#[tauri::command]
pub async fn ssh_connect(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    cols: u32,
    rows: u32,
) -> Result<SessionInfo, String> {
    let cfg = state
        .store
        .get(&server_id)
        .ok_or_else(|| "服务器配置不存在".to_string())?;
    storage::log_info(format!(
        "正在发起 SSH 连接: ServerID={}, 主机={}:{}, 用户={}",
        cfg.id,
        cfg.host,
        cfg.display_port(),
        cfg.username
    ));
    let info = state.ssh.connect(app.clone(), cfg, cols, rows).await?;
    storage::log_info(format!("SSH 连接成功: SessionID={}", info.id));
    state
        .agent
        .emit_subagents_sync(&app, &state.ssh, &state.mysql, &state.docker)
        .await;
    Ok(info)
}

#[tauri::command]
pub async fn ssh_connect_with_config(
    app: AppHandle,
    state: State<'_, AppState>,
    cfg: ServerConfig,
    cols: u32,
    rows: u32,
) -> Result<SessionInfo, String> {
    storage::log_info(format!(
        "使用临时配置发起 SSH 连接: 主机={}:{}, 用户={}",
        cfg.host,
        cfg.display_port(),
        cfg.username
    ));
    let info = state.ssh.connect(app.clone(), cfg, cols, rows).await?;
    state
        .agent
        .emit_subagents_sync(&app, &state.ssh, &state.mysql, &state.docker)
        .await;
    Ok(info)
}

#[tauri::command]
pub async fn ssh_test_connection(cfg: ServerConfig) -> Result<serde_json::Value, String> {
    cfg.validate()?;
    let port = cfg.display_port() as u16;
    let start = Instant::now();
    let session = connect_russh(
        &cfg.host,
        port,
        &cfg.username,
        &cfg.auth_type,
        &cfg.password,
        &cfg.private_key,
        &cfg.passphrase,
        8,
    )
    .await?;
    let latency = start.elapsed().as_millis() as i64;
    let _ = session
        .disconnect(russh::Disconnect::ByApplication, "Test complete", "en")
        .await;
    Ok(json!({
        "connected": true,
        "pingMs": latency,
    }))
}

#[tauri::command]
pub async fn ssh_disconnect(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
) -> Result<(), String> {
    storage::log_info(format!("断开 SSH 会话: SessionID={}", session_id));
    state.ssh.remove_session(&session_id).await;
    state.agent.on_ssh_disconnected(&app, &session_id).await;
    state
        .agent
        .emit_subagents_sync(&app, &state.ssh, &state.mysql, &state.docker)
        .await;
    let _ = app.emit("session:closed", &session_id);
    Ok(())
}

#[tauri::command]
pub async fn ssh_reconnect(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    cols: u32,
    rows: u32,
) -> Result<SessionInfo, String> {
    let old_cfg = state.ssh.get_session_cfg(&session_id).await?;
    // 若用户已在服务器列表中修改过配置（如密码/密钥/端口），重连时自动同步最新配置
    let cfg = state
        .store
        .get(&old_cfg.id)
        .unwrap_or(old_cfg);
    storage::log_info(format!(
        "发起 SSH 原地重连: SessionID={}, 主机={}:{}, 用户={}",
        session_id,
        cfg.host,
        cfg.display_port(),
        cfg.username
    ));
    let info = state
        .ssh
        .reconnect(app.clone(), &session_id, cfg, cols, rows)
        .await?;
    storage::log_info(format!("SSH 原地重连成功: SessionID={}", info.id));
    state
        .agent
        .emit_subagents_sync(&app, &state.ssh, &state.mysql, &state.docker)
        .await;
    Ok(info)
}

#[tauri::command]
pub async fn ssh_check_connection(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<bool, String> {
    state.ssh.check_connection(&session_id).await
}

#[tauri::command]
pub async fn ssh_send_input(
    state: State<'_, AppState>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    state.ssh.send_input(&session_id, &data).await
}

#[tauri::command]
pub async fn ssh_resize_terminal(
    state: State<'_, AppState>,
    session_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    state.ssh.resize_terminal(&session_id, cols, rows).await
}

#[tauri::command]
pub async fn ssh_terminal_attach(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    state
        .ssh
        .attach_terminal(&app, &session_id, cols, rows)
        .await
}

