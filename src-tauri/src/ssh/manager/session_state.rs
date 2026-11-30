use crate::core::ServerConfig;
use crate::ssh::tunnel::{
    exec_ssh_command, exec_ssh_command_cancellable, SshClientHandler, SshTransportDisconnect,
};
use crate::ssh::types::{join_remote, normalize_remote, SessionInfo};
use russh::client;
use russh_sftp::client::SftpSession;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tokio::sync::{mpsc, Mutex as TokioMutex, Notify};

pub const STATUS_RUNNING: &str = "running";
pub const STATUS_DONE: &str = "done";
pub const STATUS_ERROR: &str = "error";
pub const STATUS_CANCELED: &str = "canceled";
pub(super) const MAX_TERMINAL_BUFFER: usize = 512 * 1024;

pub enum ShellCmd {
    Data(Vec<u8>),
    Resize(u32, u32),
    Close,
}

pub struct TerminalBufferState {
    pub buffer: VecDeque<u8>,
    pub attached: bool,
}

pub struct SshSession {
    pub id: String,
    pub cfg: ServerConfig,
    pub handle: Arc<client::Handle<SshClientHandler>>,
    pub home_dir: String,
    pub os_info: String,
    pub shell_tx: mpsc::UnboundedSender<ShellCmd>,
    pub disconnect_tx: mpsc::UnboundedSender<SshTransportDisconnect>,
    pub sftp_cache: TokioMutex<Option<Arc<SftpSession>>>,
    pub closed: AtomicBool,
    pub user_closed: AtomicBool,
    pub buf_state: Arc<StdMutex<TerminalBufferState>>,
}

impl SshSession {
    pub fn info(&self) -> SessionInfo {
        SessionInfo {
            id: self.id.clone(),
            server_id: self.cfg.id.clone(),
            title: self.cfg.label(),
            host: self.cfg.host.clone(),
            port: self.cfg.display_port(),
            username: self.cfg.username.clone(),
            connected: !self.is_closed(),
            home_dir: self.home_dir.clone(),
            os_info: self.os_info.clone(),
        }
    }

    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::SeqCst)
    }

    pub fn is_user_closed(&self) -> bool {
        self.user_closed.load(Ordering::SeqCst)
    }

    pub fn mark_user_closed(&self) {
        self.user_closed.store(true, Ordering::SeqCst);
    }

    pub fn mark_closed(&self) -> bool {
        !self.closed.swap(true, Ordering::SeqCst)
    }

    pub fn notify_disconnect(&self, code: &'static str, reason: String) {
        if !self.is_user_closed() {
            let _ = self
                .disconnect_tx
                .send(SshTransportDisconnect { code, reason });
        }
    }

    pub async fn close(&self) {
        self.mark_user_closed();
        if self.mark_closed() {
            let _ = self.shell_tx.send(ShellCmd::Close);
            let mut sftp_guard = self.sftp_cache.lock().await;
            if let Some(sftp) = sftp_guard.take() {
                let _ = sftp.close().await;
            }
            if let Ok(mut b) = self.buf_state.lock() {
                b.buffer.clear();
            }
            let _ = self
                .handle
                .disconnect(russh::Disconnect::ByApplication, "User disconnected", "en")
                .await;
        }
    }

    pub async fn open_new_sftp(&self) -> Result<SftpSession, String> {
        if self.is_closed() {
            return Err("会话已断开".to_string());
        }
        if self.handle.is_closed() {
            self.notify_disconnect("transport_error", "SSH transport closed".to_string());
            return Err("会话已断开，请重新连接".to_string());
        }
        let channel = self.handle.channel_open_session().await.map_err(|e| {
            let msg = format!("打开 SFTP 会话通道失败: {}", e);
            if self.handle.is_closed() {
                self.notify_disconnect("transport_error", e.to_string());
            }
            msg
        })?;
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|e| {
                let msg = format!("请求 SFTP 子系统失败: {}", e);
                if self.handle.is_closed() {
                    self.notify_disconnect("transport_error", e.to_string());
                }
                msg
            })?;
        SftpSession::new(channel.into_stream()).await.map_err(|e| {
            let msg = format!("初始化 SFTP 会话失败: {}", e);
            if self.handle.is_closed() {
                self.notify_disconnect("transport_error", e.to_string());
            }
            msg
        })
    }

    pub async fn sftp_conn(&self) -> Result<Arc<SftpSession>, String> {
        if self.is_closed() {
            return Err("会话已断开".to_string());
        }
        if self.handle.is_closed() {
            self.notify_disconnect("transport_error", "SSH transport closed".to_string());
            return Err("会话已断开，请重新连接".to_string());
        }
        let mut guard = self.sftp_cache.lock().await;
        if let Some(existing) = guard.as_ref() {
            return Ok(existing.clone());
        }
        let session = Arc::new(self.open_new_sftp().await?);
        *guard = Some(session.clone());
        Ok(session)
    }

    pub async fn invalidate_sftp(&self) {
        let mut guard = self.sftp_cache.lock().await;
        *guard = None;
    }

    pub fn resolve_remote_path(&self, remote_path: &str) -> String {
        let target = normalize_remote(remote_path);
        if target.starts_with('~') && !self.home_dir.is_empty() {
            let suffix = target.trim_start_matches('~').trim_start_matches('/');
            if suffix.is_empty() {
                return normalize_remote(&self.home_dir);
            }
            return normalize_remote(&join_remote(&self.home_dir, suffix));
        }
        target
    }

    pub async fn exec_combined(&self, cmd: &str) -> Result<String, String> {
        if self.is_closed() {
            return Err("会话已断开".to_string());
        }
        if self.handle.is_closed() {
            self.notify_disconnect("transport_error", "SSH transport closed".to_string());
            return Err("会话已断开，请重新连接".to_string());
        }
        let safe_cmd = format!("exec 0</dev/null; {}", cmd);
        let fut = exec_ssh_command(&self.handle, &safe_cmd);
        match tokio::time::timeout(Duration::from_secs(60), fut).await {
            Ok(Ok((out, exit_code))) => {
                if exit_code != 0 && out.trim().is_empty() {
                    return Err(format!("远程命令退出码: {}", exit_code));
                }
                Ok(out)
            }
            Ok(Err(e)) => {
                if self.handle.is_closed() {
                    self.notify_disconnect("transport_error", e.clone());
                }
                Err(e)
            }
            Err(_) => Err(format!(
                "命令执行超时 (超过 60 秒上限)，已终止在服务器上运行: {}",
                cmd
            )),
        }
    }

    pub async fn exec_with_timeout(
        &self,
        cmd: &str,
        timeout: Duration,
        cancel_flag: &AtomicBool,
        cancel_notify: &Notify,
    ) -> Result<(String, String, i32), String> {
        if self.is_closed() {
            return Err("会话已断开".to_string());
        }
        if self.handle.is_closed() {
            self.notify_disconnect("transport_error", "SSH transport closed".to_string());
            return Err("会话已断开，请重新连接".to_string());
        }
        let safe_cmd = format!("exec 0</dev/null; {}", cmd);
        match exec_ssh_command_cancellable(
            &self.handle,
            &safe_cmd,
            timeout,
            cancel_flag,
            cancel_notify,
        )
        .await
        {
            Ok(res) => Ok(res),
            Err(e) => {
                if self.handle.is_closed() {
                    self.notify_disconnect("transport_error", e.clone());
                }
                Err(e)
            }
        }
    }
}
