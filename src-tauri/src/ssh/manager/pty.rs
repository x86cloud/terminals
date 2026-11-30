use super::session_state::{ShellCmd, SshSession, TerminalBufferState, MAX_TERMINAL_BUFFER};
use super::SshManager;
use crate::ssh::tunnel::SshTransportDisconnect;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use russh::ChannelMsg;
use serde_json::json;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::mpsc;

pub(super) fn spawn_shell_io_loop(
    app: AppHandle,
    session_id: String,
    session: Arc<SshSession>,
    buf_state: Arc<StdMutex<TerminalBufferState>>,
    mut channel: russh::Channel<russh::client::Msg>,
    mut shell_rx: mpsc::UnboundedReceiver<ShellCmd>,
    mut disconnect_rx: mpsc::UnboundedReceiver<SshTransportDisconnect>,
) {
    tokio::spawn(async move {
        let mut disconnect_info: Option<SshTransportDisconnect> = None;
        let mut received_clean_shell_end = false;

        loop {
            tokio::select! {
                cmd_opt = shell_rx.recv() => {
                    match cmd_opt {
                        Some(ShellCmd::Data(data)) => {
                            if let Err(e) = channel.data(&data[..]).await {
                                disconnect_info = Some(SshTransportDisconnect {
                                    code: "transport_error",
                                    reason: e.to_string(),
                                });
                                break;
                            }
                        }
                        Some(ShellCmd::Resize(c, r)) => {
                            let _ = channel.window_change(c, r, 0, 0).await;
                        }
                        Some(ShellCmd::Close) | None => {
                            let _ = channel.close().await;
                            break;
                        }
                    }
                }
                dc_opt = disconnect_rx.recv() => {
                    if let Some(dc) = dc_opt {
                        disconnect_info = Some(dc);
                        break;
                    }
                }
                msg_opt = channel.wait() => {
                    match msg_opt {
                        Some(ChannelMsg::Data { ref data }) => {
                            emit_or_buffer_terminal_data(
                                &app,
                                &session_id,
                                &buf_state,
                                data,
                            );
                        }
                        Some(ChannelMsg::ExtendedData { ref data, ext }) => {
                            if ext == 1 {
                                emit_or_buffer_terminal_data(
                                    &app,
                                    &session_id,
                                    &buf_state,
                                    data,
                                );
                            }
                        }
                        Some(ChannelMsg::ExitStatus { .. }) | Some(ChannelMsg::Eof) => {
                            received_clean_shell_end = true;
                        }
                        Some(ChannelMsg::Close) | None => {
                            break;
                        }
                        _ => {}
                    }
                }
            }
        }

        if disconnect_info.is_none() {
            if let Ok(dc) = disconnect_rx.try_recv() {
                disconnect_info = Some(dc);
            } else if !session.is_user_closed()
                && (!received_clean_shell_end || session.handle.is_closed())
            {
                if let Ok(Some(dc)) =
                    tokio::time::timeout(Duration::from_millis(60), disconnect_rx.recv()).await
                {
                    disconnect_info = Some(dc);
                }
            }
        }

        session.mark_closed();
        session.invalidate_sftp().await;
        if let Some(app_state) = app.try_state::<crate::AppState>() {
            app_state.ssh.evict_dead_session(&session).await;
            if !session.is_user_closed() {
                app_state
                    .agent
                    .on_ssh_disconnected(&app, &session_id)
                    .await;
                app_state
                    .agent
                    .emit_subagents_sync(&app, &app_state.conn_managers())
                    .await;
            }
        }
        let _ = app.emit(
            &format!("session:closed:{}", session_id),
            json!({
                "sessionId": session_id,
                "reason": "remote shell exited",
            }),
        );

        if !session.is_user_closed() {
            let payload = if let Some(dc) = disconnect_info {
                json!({
                    "sessionId": session_id,
                    "code": dc.code,
                    "reason": dc.reason,
                    "normalExit": false,
                })
            } else if !received_clean_shell_end || session.handle.is_closed() {
                json!({
                    "sessionId": session_id,
                    "code": "transport_error",
                    "reason": "",
                    "normalExit": false,
                })
            } else {
                json!({
                    "sessionId": session_id,
                    "code": "shell_exit",
                    "reason": "",
                    "normalExit": true,
                })
            };
            let _ = app.emit("ssh:disconnected", payload);
        }
    });
}

impl SshManager {
    pub async fn send_input(&self, session_id: &str, data: &str) -> Result<(), String> {
        let s = self.get_session(session_id).await?;
        if s.handle.is_closed() {
            s.notify_disconnect("transport_error", "SSH transport closed".to_string());
            return Err("会话已断开，请重新连接".to_string());
        }
        s.shell_tx
            .send(ShellCmd::Data(data.as_bytes().to_vec()))
            .map_err(|_| {
                s.notify_disconnect("transport_error", "Terminal channel closed".to_string());
                "终端未就绪或已关闭".to_string()
            })
    }

    pub async fn resize_terminal(
        &self,
        session_id: &str,
        cols: u32,
        rows: u32,
    ) -> Result<(), String> {
        let s = self.get_session(session_id).await?;
        if s.handle.is_closed() {
            s.notify_disconnect("transport_error", "SSH transport closed".to_string());
            return Err("会话已断开，请重新连接".to_string());
        }
        s.shell_tx
            .send(ShellCmd::Resize(cols, rows))
            .map_err(|_| {
                s.notify_disconnect("transport_error", "Terminal channel closed".to_string());
                "终端未就绪或已关闭".to_string()
            })
    }

    pub async fn attach_terminal(
        &self,
        app: &AppHandle,
        session_id: &str,
        cols: u32,
        rows: u32,
    ) -> Result<(), String> {
        let s = self.get_session(session_id).await?;
        if cols > 0 && rows > 0 {
            let _ = s.shell_tx.send(ShellCmd::Resize(cols, rows));
        }
        let payload_opt = {
            let mut guard = s.buf_state.lock().map_err(|e| e.to_string())?;
            guard.attached = true;
            if !guard.buffer.is_empty() {
                let slice = guard.buffer.make_contiguous();
                Some(BASE64.encode(slice))
            } else {
                None
            }
        };
        if let Some(payload) = payload_opt {
            let _ = app.emit(&format!("terminal:data:{}", s.id), payload);
        }
        Ok(())
    }

    pub async fn exec_command(&self, session_id: &str, cmd: &str) -> Result<String, String> {
        let session = self.get_session(session_id).await?;
        session.exec_combined(cmd).await
    }
}

pub fn emit_or_buffer_terminal_data(
    app: &AppHandle,
    session_id: &str,
    buf_state: &Arc<StdMutex<TerminalBufferState>>,
    data: &[u8],
) {
    if data.is_empty() {
        return;
    }
    let attached = if let Ok(mut guard) = buf_state.lock() {
        if data.len() >= MAX_TERMINAL_BUFFER {
            guard.buffer.clear();
            guard
                .buffer
                .extend(&data[data.len() - MAX_TERMINAL_BUFFER..]);
        } else {
            let new_len = guard.buffer.len() + data.len();
            if new_len > MAX_TERMINAL_BUFFER {
                let excess = new_len - MAX_TERMINAL_BUFFER;
                guard.buffer.drain(..excess);
            }
            guard.buffer.extend(data);
        }
        guard.attached
    } else {
        true
    };

    if attached {
        let payload = BASE64.encode(data);
        let _ = app.emit(&format!("terminal:data:{}", session_id), payload);
    }
}
