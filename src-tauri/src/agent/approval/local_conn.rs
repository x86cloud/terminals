use super::gate::{authorize_guarded_action, GuardedAction};
use super::RiskLevel;
use crate::agent::tool::ToolCtx;
use crate::agent::AgentRuntime;

fn build_write_preview(content: &str) -> (String, bool) {
    const MAX_LINES: usize = 20;
    const MAX_CHARS: usize = 2000;
    let mut lines = Vec::new();
    let mut total_lines = 0usize;
    for line in content.lines() {
        total_lines += 1;
        if lines.len() < MAX_LINES {
            lines.push(line);
        }
    }
    let mut preview = lines.join("\n");
    let mut truncated = total_lines > MAX_LINES;
    if preview.chars().count() > MAX_CHARS {
        preview = preview.chars().take(MAX_CHARS).collect();
        truncated = true;
    }
    (preview, truncated)
}

/// Authorization gate for `local_write`.
pub async fn authorize_local_write(
    runtime: &AgentRuntime,
    workspace_root: &str,
    rel_path: &str,
    write_mode: &str,
    existed: bool,
    content: &str,
    reason: &str,
    ctx: &ToolCtx,
) -> Result<(), String> {
    if rel_path.split(['/', '\\']).any(|seg| seg == ".git") {
        return Err("安全策略禁止写入 .git 目录".to_string());
    }
    let bytes = content.len();
    let (preview, preview_truncated) = build_write_preview(content);
    authorize_guarded_action(
        runtime,
        None,
        "",
        "",
        ctx,
        GuardedAction {
            kind: "local_write",
            action_label: "本地写入",
            risk: RiskLevel::Modify,
            session_key: "__local__",
            prefix: workspace_root,
            cmd_display: "",
            file_path: rel_path,
            preview: Some(&preview),
            reason,
            verifier_reason: None,
            allow_verifier: false,
            allow_whitelist: true,
            can_always_allow: true,
            write_mode: Some(write_mode),
            existed: Some(existed),
            bytes: Some(bytes),
            preview_truncated: Some(preview_truncated),
            deny_error: "用户拒绝写入该本地文件".to_string(),
        },
    )
    .await
}

/// Authorization gate for `wiki_write` and `wiki_ingest_raw`.
pub async fn authorize_wiki_write(
    runtime: &AgentRuntime,
    action_kind: &'static str,
    vault_root: &str,
    rel_path: &str,
    write_mode: &str,
    existed: bool,
    content: &str,
    reason: &str,
    ctx: &ToolCtx,
) -> Result<(), String> {
    let bytes = content.len();
    let (preview, preview_truncated) = build_write_preview(content);
    let session_key = format!("wiki:{}", vault_root.trim().replace('\\', "/"));
    let prefix = format!("{}:{}", action_kind, rel_path);
    let cmd_display = format!("{} ({}) {}", action_kind, write_mode, rel_path);
    let deny_error = if action_kind == "wiki_ingest_raw" {
        "用户拒绝归档该原始资料到 Wiki".to_string()
    } else {
        "用户拒绝写入该 Wiki 页面".to_string()
    };
    authorize_guarded_action(
        runtime,
        None,
        "",
        "",
        ctx,
        GuardedAction {
            kind: action_kind,
            action_label: "Wiki 写入",
            risk: RiskLevel::Modify,
            session_key: &session_key,
            prefix: &prefix,
            cmd_display: &cmd_display,
            file_path: rel_path,
            preview: Some(&preview),
            reason,
            verifier_reason: None,
            allow_verifier: false,
            allow_whitelist: false,
            can_always_allow: false,
            write_mode: Some(write_mode),
            existed: Some(existed),
            bytes: Some(bytes),
            preview_truncated: Some(preview_truncated),
            deny_error,
        },
    )
    .await
}

/// Authorization gate for `conn_create` and `conn_activate`.
pub async fn authorize_conn_action(
    runtime: &AgentRuntime,
    action_kind: &str,
    conn_type: &str,
    conn_name: &str,
    target_display: &str,
    auth_summary: &str,
    reason: &str,
    extra_note: &str,
    ctx: &ToolCtx,
) -> Result<(), String> {
    let conn_upper = conn_type.to_uppercase();
    let preview = if extra_note.is_empty() {
        auth_summary.to_string()
    } else {
        format!("{}\n{}", auth_summary, extra_note)
    };
    authorize_guarded_action(
        runtime,
        None,
        "",
        "",
        ctx,
        GuardedAction {
            kind: action_kind,
            action_label: "连接操作",
            risk: RiskLevel::Modify,
            session_key: "__conn__",
            prefix: action_kind,
            cmd_display: target_display,
            file_path: conn_name,
            preview: Some(&preview),
            reason,
            verifier_reason: None,
            allow_verifier: false,
            allow_whitelist: false,
            can_always_allow: false,
            write_mode: Some(&conn_upper),
            existed: None,
            bytes: None,
            preview_truncated: None,
            deny_error: "用户拒绝执行该连接操作".to_string(),
        },
    )
    .await
}
