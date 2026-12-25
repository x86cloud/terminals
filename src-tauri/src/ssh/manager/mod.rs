pub mod pty;
pub mod session_state;
pub mod sftp_io;
pub mod transfers;

pub use pty::*;
pub use session_state::*;
pub use sftp_io::*;
pub use transfers::*;

use crate::core::ServerConfig;
use crate::ssh::tunnel::{connect_russh_session, exec_ssh_command, SshClientHandler, SshTransportDisconnect};
use crate::ssh::types::{shell_quote, SessionInfo};
use russh::client;
use russh_sftp::client::SftpSession;
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tauri::AppHandle;
use tokio::sync::{mpsc, Mutex as TokioMutex, RwLock};
use uuid::Uuid;

pub struct SshManager {
    pub sessions: RwLock<HashMap<String, Arc<SshSession>>>,
    disconnected_meta: RwLock<HashMap<String, (ServerConfig, String)>>,
    pub transfers: StdMutex<TransferInner>,
    pub drop_uploads: TokioMutex<HashMap<String, Arc<DropUploadSession>>>,
}

impl Default for SshManager {
    fn default() -> Self {
        Self::new()
    }
}

impl SshManager {
    pub fn new() -> Self {
        Self {
            sessions: RwLock::new(HashMap::new()),
            disconnected_meta: RwLock::new(HashMap::new()),
            transfers: StdMutex::new(TransferInner {
                items: HashMap::new(),
                order: Vec::new(),
                cancels: HashMap::new(),
                last_emit: HashMap::new(),
            }),
            drop_uploads: TokioMutex::new(HashMap::new()),
        }
    }

    pub async fn get_session(&self, id: &str) -> Result<Arc<SshSession>, String> {
        let guard = self.sessions.read().await;
        let s = guard
            .get(id)
            .cloned()
            .ok_or_else(|| format!("会话不存在: {}", id))?;
        if s.is_closed() {
            return Err("会话已断开，请重新连接".to_string());
        }
        Ok(s)
    }

    pub async fn get_session_cfg(&self, id: &str) -> Result<ServerConfig, String> {
        if let Some(cfg) = self.sessions.read().await.get(id).map(|s| s.cfg.clone()) {
            return Ok(cfg);
        }
        if let Some((cfg, _)) = self.disconnected_meta.read().await.get(id) {
            return Ok(cfg.clone());
        }
        Err(format!("会话不存在: {}", id))
    }

    pub async fn list_sessions(&self) -> Vec<SessionInfo> {
        let guard = self.sessions.read().await;
        guard.values().map(|s| s.info()).collect()
    }

    pub async fn remove_session(&self, id: &str) {
        let removed = {
            let mut guard = self.sessions.write().await;
            guard.remove(id)
        };
        self.disconnected_meta.write().await.remove(id);
        self.cancel_transfers_for_session(id);
        self.cleanup_stale_drop_uploads(id).await;
        if let Some(s) = removed {
            s.close().await;
        }
    }

    pub(super) async fn evict_dead_session(&self, session: &Arc<SshSession>) {
        let removed = {
            let mut guard = self.sessions.write().await;
            match guard.get(&session.id) {
                Some(existing) if Arc::ptr_eq(existing, session) => guard.remove(&session.id),
                _ => None,
            }
        };
        if let Some(evicted) = removed {
            if !evicted.is_user_closed() {
                self.disconnected_meta
                    .write()
                    .await
                    .insert(evicted.id.clone(), (evicted.cfg.clone(), evicted.home_dir.clone()));
            }
            self.cancel_transfers_for_session(&session.id);
            self.cleanup_stale_drop_uploads(&session.id).await;
        }
    }

    pub async fn close_all(&self) {
        let all_ids: Vec<String> = {
            let guard = self.sessions.read().await;
            guard.keys().cloned().collect()
        };
        for id in &all_ids {
            self.cancel_transfers_for_session(id);
        }
        let stale_uploads: Vec<Arc<DropUploadSession>> = {
            let mut guard = self.drop_uploads.lock().await;
            guard.drain().map(|(_, v)| v).collect()
        };
        for up in stale_uploads {
            self.cancel_transfer(&up.id);
            let mut inner = up.inner.lock().await;
            if let Some(mut f) = inner.current_file.take() {
                let _ = tokio::io::AsyncWriteExt::shutdown(&mut f.file).await;
            }
            let _ = inner.sftp.close().await;
        }
        self.disconnected_meta.write().await.clear();
        let all: Vec<Arc<SshSession>> = {
            let mut guard = self.sessions.write().await;
            guard.drain().map(|(_, v)| v).collect()
        };
        for s in all {
            s.close().await;
        }
    }

    async fn open_sftp_with_handle(
        handle: &client::Handle<SshClientHandler>,
    ) -> Result<SftpSession, String> {
        let channel = handle
            .channel_open_session()
            .await
            .map_err(|e| format!("打开 SFTP 会话通道失败: {}", e))?;
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|e| format!("请求 SFTP 子系统失败: {}", e))?;
        SftpSession::new(channel.into_stream())
            .await
            .map_err(|e| format!("初始化 SFTP 会话失败: {}", e))
    }

    async fn establish_session(
        &self,
        app: AppHandle,
        session_id: String,
        cfg: ServerConfig,
        cols: u32,
        rows: u32,
        fallback_home: Option<String>,
    ) -> Result<SessionInfo, String> {
        cfg.validate()?;
        let port = cfg.display_port() as u16;
        let (disconnect_tx, disconnect_rx) = mpsc::unbounded_channel::<SshTransportDisconnect>();
        let handle = Arc::new(
            connect_russh_session(
                &cfg.host,
                port,
                &cfg.username,
                &cfg.auth_type,
                &cfg.password,
                &cfg.private_key,
                &cfg.passphrase,
                15,
                disconnect_tx.clone(),
            )
            .await?,
        );

        let cols = if cols == 0 { 120 } else { cols };
        let rows = if rows == 0 { 32 } else { rows };

        let shell_channel = handle
            .channel_open_session()
            .await
            .map_err(|e| format!("创建 shell 会话失败: {}", e))?;

        shell_channel
            .request_pty(false, "xterm-256color", cols, rows, 0, 0, &[])
            .await
            .map_err(|e| format!("申请 PTY 失败: {}", e))?;

        shell_channel
            .request_shell(false)
            .await
            .map_err(|e| format!("启动远程 shell 失败: {}", e))?;

        let (shell_tx, shell_rx) = mpsc::unbounded_channel::<ShellCmd>();
        let buf_state = Arc::new(StdMutex::new(TerminalBufferState {
            buffer: VecDeque::new(),
            attached: false,
        }));

        let fallback = fallback_home.unwrap_or_else(|| "/".to_string());
        let (detected_home, initial_sftp) = match Self::open_sftp_with_handle(&handle).await {
            Ok(sftp) => {
                let home = sftp
                    .canonicalize(".")
                    .await
                    .unwrap_or_else(|_| fallback.clone());
                (home, Some(Arc::new(sftp)))
            }
            Err(_) => {
                let home = if let Ok((out, 0)) = exec_ssh_command(&handle, "pwd").await {
                    let trimmed = out.trim();
                    if !trimmed.is_empty() {
                        trimmed.to_string()
                    } else {
                        fallback.clone()
                    }
                } else {
                    fallback.clone()
                };
                (home, None)
            }
        };

        let session = Arc::new(SshSession {
            id: session_id.clone(),
            cfg,
            handle,
            home_dir: if detected_home.is_empty() {
                "/".to_string()
            } else {
                detected_home
            },
            os_info: String::new(),
            shell_tx,
            disconnect_tx,
            sftp_cache: TokioMutex::new(initial_sftp),
            closed: AtomicBool::new(false),
            user_closed: AtomicBool::new(false),
            buf_state: buf_state.clone(),
        });

        {
            let mut guard = self.sessions.write().await;
            guard.insert(session_id.clone(), session.clone());
        }

        pty::spawn_shell_io_loop(
            app,
            session_id,
            session.clone(),
            buf_state,
            shell_channel,
            shell_rx,
            disconnect_rx,
        );

        Ok(session.info())
    }

    pub async fn connect(
        &self,
        app: AppHandle,
        cfg: ServerConfig,
        cols: u32,
        rows: u32,
    ) -> Result<SessionInfo, String> {
        let session_id = Uuid::new_v4().to_string();
        self.establish_session(app, session_id, cfg, cols, rows, None)
            .await
    }

    pub async fn reconnect(
        &self,
        app: AppHandle,
        session_id: &str,
        cfg: ServerConfig,
        cols: u32,
        rows: u32,
    ) -> Result<SessionInfo, String> {
        let old_session = {
            let guard = self.sessions.read().await;
            guard.get(session_id).cloned()
        };
        let fallback_home = if let Some(home) = old_session.as_ref().map(|s| s.home_dir.clone()) {
            Some(home)
        } else {
            self.disconnected_meta
                .read()
                .await
                .get(session_id)
                .map(|(_, home)| home.clone())
        };
        self.cancel_transfers_for_session(session_id);
        self.cleanup_stale_drop_uploads(session_id).await;
        if let Some(old) = old_session {
            old.close().await;
        }
        let info = self
            .establish_session(app, session_id.to_string(), cfg, cols, rows, fallback_home)
            .await?;
        self.disconnected_meta.write().await.remove(session_id);
        Ok(info)
    }

    pub async fn check_connection(&self, session_id: &str) -> Result<bool, String> {
        let session = {
            let guard = self.sessions.read().await;
            guard.get(session_id).cloned()
        };
        let Some(session) = session else {
            return Ok(false);
        };
        if session.is_closed() {
            return Ok(false);
        }
        if session.handle.is_closed() {
            session.notify_disconnect("transport_error", "SSH transport closed".to_string());
            return Ok(false);
        }
        match tokio::time::timeout(
            Duration::from_secs(3),
            session.handle.channel_open_session(),
        )
        .await
        {
            Ok(Ok(ch)) => {
                let _ = ch.close().await;
                Ok(true)
            }
            Ok(Err(e)) => {
                session.notify_disconnect("transport_error", e.to_string());
                Ok(false)
            }
            Err(_) => {
                session.notify_disconnect(
                    "keepalive_timeout",
                    "Connection health check timed out".to_string(),
                );
                Ok(false)
            }
        }
    }
}

pub async fn query_remote_space(session: &SshSession, remote_dir: &str) -> (u64, u64, bool) {
    let target = if remote_dir.trim().is_empty() {
        "."
    } else {
        remote_dir
    };
    let cmd = format!(
        "LC_ALL=C df -Pk {} 2>/dev/null || LC_ALL=C df -Pk / 2>/dev/null",
        shell_quote(target)
    );
    if let Ok(out) = session.exec_combined(&cmd).await {
        for line in out.lines().skip(1) {
            let fields: Vec<&str> = line.split_whitespace().collect();
            if fields.len() >= 4 {
                if let (Ok(total_kb), Ok(avail_kb)) =
                    (fields[1].parse::<u64>(), fields[3].parse::<u64>())
                {
                    if total_kb > 0 {
                        return (avail_kb * 1024, total_kb * 1024, true);
                    }
                }
            }
        }
    }
    (0, 0, false)
}

pub fn calc_local_paths_stats(paths: &[String]) -> Result<(i64, usize, usize), String> {
    let mut total_size = 0i64;
    let mut file_count = 0usize;
    let mut folder_count = 0usize;

    fn visit_dir(
        dir: &Path,
        total_size: &mut i64,
        file_count: &mut usize,
        folder_count: &mut usize,
    ) -> Result<(), String> {
        let rd = std::fs::read_dir(dir)
            .map_err(|e| format!("读取本地目录失败 [{}]: {}", dir.display(), e))?;
        for entry in rd {
            let entry = entry.map_err(|e| e.to_string())?;
            let meta = entry.metadata().map_err(|e| e.to_string())?;
            if meta.is_dir() {
                *folder_count += 1;
                visit_dir(&entry.path(), total_size, file_count, folder_count)?;
            } else if meta.is_file() {
                *total_size += meta.len() as i64;
                *file_count += 1;
            }
        }
        Ok(())
    }

    for p in paths {
        let path = Path::new(p);
        let meta =
            std::fs::metadata(path).map_err(|e| format!("读取本地路径失败 [{}]: {}", p, e))?;
        if meta.is_dir() {
            folder_count += 1;
            visit_dir(path, &mut total_size, &mut file_count, &mut folder_count)?;
        } else {
            total_size += meta.len() as i64;
            file_count += 1;
        }
    }

    Ok((total_size, file_count, folder_count))
}
