use serde_json::json;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Emitter, Manager};

use crate::core::storage;
use crate::AppState;

static NEXT_CONN_TOKEN: AtomicU64 = AtomicU64::new(1);

pub fn next_conn_token() -> u64 {
    NEXT_CONN_TOKEN.fetch_add(1, Ordering::SeqCst)
}

/// Unified disconnect broadcaster for long-lived non-SSH connections
/// (mysql, postgres, redis, mongo, docker-over-ssh, mqtt).
/// Automatically removes sub-agent registration when applicable and broadcasts `conn:disconnected`.
pub async fn emit_conn_disconnected(
    app: &AppHandle,
    kind: &str,
    id: &str,
    code: &str,
    reason: &str,
    auto_reconnecting: bool,
) {
    storage::log_warn(format!(
        "检测到连接断开 [{}:{}] code={}, reason={}",
        kind, id, code, reason
    ));

    if kind != "mqtt" {
        if let Some(state) = app.try_state::<AppState>() {
            state.agent.on_proto_disconnected(app, kind, id).await;
            state
                .agent
                .emit_subagents_sync(app, &state.conn_managers())
                .await;
        }
    }

    let _ = app.emit(
        "conn:disconnected",
        json!({
            "kind": kind,
            "id": id,
            "code": code,
            "reason": reason,
            "autoReconnecting": auto_reconnecting,
        }),
    );
}

pub fn emit_conn_reconnected(app: &AppHandle, kind: &str, id: &str) {
    storage::log_info(format!("连接已自动恢复 [{}:{}]", kind, id));
    let _ = app.emit(
        "conn:reconnected",
        json!({
            "kind": kind,
            "id": id,
        }),
    );
}
