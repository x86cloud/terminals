use crate::agent::orchestrator::{self, ChatSendRequest, ChatSendResult};
use crate::agent::runtime::{AgentStatusInfo, ConversationDetail};
use crate::agent::store::AgentSessionRecord;
use crate::agent::tools_conn;
use crate::agent::types::{ApprovalDecision, SubAgentInfo};
use crate::AppState;
use serde_json::Value;
use tauri::{AppHandle, State};

#[tauri::command]
pub async fn agent_get_status(state: State<'_, AppState>) -> Result<AgentStatusInfo, String> {
    Ok(state.agent.status())
}

#[tauri::command]
pub async fn agent_chat_send(
    app: AppHandle,
    state: State<'_, AppState>,
    req: ChatSendRequest,
) -> Result<ChatSendResult, String> {
    let conns = tools_conn::ConnManagers {
        store: state.store.clone(),
        ssh: state.ssh.clone(),
        mysql: state.mysql.clone(),
        redis: state.redis.clone(),
        postgres: state.postgres.clone(),
        mongo: state.mongo.clone(),
        docker: state.docker.clone(),
        k8s: state.k8s.clone(),
    };
    orchestrator::start_chat_run(
        app,
        state.agent.clone(),
        state.ssh.clone(),
        state.mysql.clone(),
        state.wiki.clone(),
        conns,
        req,
    )
    .await
}

#[tauri::command]
pub async fn agent_stop(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<(), String> {
    state.agent.stop_conversation(&conversation_id);
    Ok(())
}

#[tauri::command]
pub async fn agent_approval_respond(
    state: State<'_, AppState>,
    approval_id: String,
    decision: ApprovalDecision,
) -> Result<(), String> {
    state.agent.respond_approval(&approval_id, decision)
}

#[tauri::command]
pub async fn agent_ask_user_respond(
    state: State<'_, AppState>,
    ask_id: String,
    answers: Value,
) -> Result<(), String> {
    state.agent.respond_ask_user(&ask_id, answers)
}

#[tauri::command]
pub async fn agent_list_subagents(state: State<'_, AppState>) -> Result<Vec<SubAgentInfo>, String> {
    Ok(state.agent.list_subagents(&state.conn_managers()).await)
}

#[tauri::command]
pub async fn agent_set_subagent_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    agent_id: String,
    enabled: bool,
) -> Result<Vec<SubAgentInfo>, String> {
    state
        .agent
        .set_subagent_enabled(&app, &state.conn_managers(), &agent_id, enabled)
        .await
}

#[tauri::command]
pub async fn agent_list_conversations(
    state: State<'_, AppState>,
) -> Result<Vec<AgentSessionRecord>, String> {
    let store = state.agent.require_store()?;
    tokio::task::spawn_blocking(move || store.list_sessions())
        .await
        .map_err(|e| format!("查询会话列表失败: {}", e))?
}

#[tauri::command]
pub async fn agent_get_conversation(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<ConversationDetail, String> {
    let store = state.agent.require_store()?;
    tokio::task::spawn_blocking(move || {
        let session = store
            .get_session(&conversation_id)?
            .ok_or_else(|| "对话不存在或已删除".to_string())?;
        let messages = store.list_messages(&conversation_id)?;
        Ok(ConversationDetail { session, messages })
    })
    .await
    .map_err(|e| format!("读取会话详情失败: {}", e))?
}

#[tauri::command]
pub async fn agent_rename_conversation(
    state: State<'_, AppState>,
    conversation_id: String,
    title: String,
) -> Result<(), String> {
    let store = state.agent.require_store()?;
    tokio::task::spawn_blocking(move || store.rename_session(&conversation_id, &title))
        .await
        .map_err(|e| format!("重命名对话失败: {}", e))?
}

#[tauri::command]
pub async fn agent_delete_conversation(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<(), String> {
    state.agent.stop_conversation(&conversation_id);
    state.agent.clear_conversation_state(&conversation_id).await;
    let store = state.agent.require_store()?;
    tokio::task::spawn_blocking(move || store.delete_session(&conversation_id))
        .await
        .map_err(|e| format!("删除对话失败: {}", e))?
}

#[tauri::command]
pub async fn agent_update_conversation_workspace(
    state: State<'_, AppState>,
    conversation_id: String,
    workspace_dir: String,
) -> Result<(), String> {
    let store = state.agent.require_store()?;
    tokio::task::spawn_blocking(move || {
        store.update_session_prefs(
            &conversation_id,
            None,
            None,
            None,
            None,
            Some(workspace_dir),
        )
    })
    .await
    .map_err(|e| format!("更新会话工作目录失败: {}", e))?
}
