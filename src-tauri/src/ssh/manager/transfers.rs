use super::session_state::{STATUS_CANCELED, STATUS_DONE, STATUS_ERROR, STATUS_RUNNING};
use super::sftp_io::mkdir_all_remote;
use super::SshManager;
use crate::ssh::types::{join_remote_relative, parent_remote, Transfer};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::Utc;
use russh_sftp::client::fs::File as SftpFile;
use russh_sftp::client::SftpSession;
use serde_json::json;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;
use tokio::sync::{watch, Mutex as TokioMutex};
use uuid::Uuid;

pub struct TransferInner {
    pub items: HashMap<String, Transfer>,
    pub order: Vec<String>,
    pub cancels: HashMap<String, watch::Sender<bool>>,
    pub last_emit: HashMap<String, Instant>,
}

pub struct DropUploadFileHandle {
    pub remote_path: String,
    pub file: SftpFile,
}

pub struct DropUploadInner {
    pub sftp: SftpSession,
    pub current_file: Option<DropUploadFileHandle>,
}

pub struct DropUploadSession {
    pub id: String,
    pub session_id: String,
    pub remote_dir: String,
    pub cancel_rx: TokioMutex<watch::Receiver<bool>>,
    pub inner: TokioMutex<DropUploadInner>,
}

impl SshManager {
    pub(super) async fn cleanup_stale_drop_uploads(&self, session_id: &str) {
        let stale_uploads: Vec<Arc<DropUploadSession>> = {
            let mut guard = self.drop_uploads.lock().await;
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, v)| v.session_id == session_id)
                .map(|(k, _)| k.clone())
                .collect();
            keys.into_iter().filter_map(|k| guard.remove(&k)).collect()
        };
        for up in stale_uploads {
            self.cancel_transfer(&up.id);
            let mut inner = up.inner.lock().await;
            if let Some(mut f) = inner.current_file.take() {
                let _ = f.file.shutdown().await;
            }
            let _ = inner.sftp.close().await;
        }
    }

    pub fn cancel_transfers_for_session(&self, session_id: &str) {
        if let Ok(guard) = self.transfers.lock() {
            for (id, t) in &guard.items {
                if t.session_id == session_id && t.status == STATUS_RUNNING {
                    if let Some(tx) = guard.cancels.get(id) {
                        let _ = tx.send(true);
                    }
                }
            }
        }
    }

    pub fn create_transfer(
        &self,
        app: &AppHandle,
        session_id: &str,
        kind: &str,
        name: &str,
        local_path: &str,
        remote_path: &str,
        initial_size: i64,
    ) -> (String, watch::Receiver<bool>) {
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().timestamp_millis();
        let transfer = Transfer {
            id: id.clone(),
            session_id: session_id.to_string(),
            kind: kind.to_string(),
            direction: kind.to_string(),
            name: name.to_string(),
            local_path: local_path.to_string(),
            remote_path: remote_path.to_string(),
            size: initial_size,
            transferred: 0,
            status: STATUS_RUNNING.to_string(),
            error: String::new(),
            speed: 0,
            started_at: now,
            updated_at: now,
        };
        let (tx, rx) = watch::channel(false);
        if let Ok(mut guard) = self.transfers.lock() {
            guard.items.insert(id.clone(), transfer.clone());
            guard.order.push(id.clone());
            guard.cancels.insert(id.clone(), tx);
            guard.last_emit.insert(id.clone(), Instant::now());
        }
        let _ = app.emit("transfer:update", &transfer);
        let _ = app.emit("transfer:progress", &transfer);
        (id, rx)
    }

    pub fn set_transfer_size(&self, app: &AppHandle, id: &str, size: i64) {
        let snapshot_opt = {
            if let Ok(mut guard) = self.transfers.lock() {
                if let Some(t) = guard.items.get_mut(id) {
                    t.size = size;
                    t.updated_at = Utc::now().timestamp_millis();
                    Some(t.clone())
                } else {
                    None
                }
            } else {
                None
            }
        };
        if let Some(snapshot) = snapshot_opt {
            let _ = app.emit("transfer:update", &snapshot);
            let _ = app.emit("transfer:progress", &snapshot);
        }
    }

    pub fn add_transfer_progress(&self, app: &AppHandle, id: &str, delta: i64) {
        let snapshot_opt = {
            if let Ok(mut guard) = self.transfers.lock() {
                let should_emit = guard
                    .last_emit
                    .get(id)
                    .map(|last| last.elapsed() >= Duration::from_millis(120))
                    .unwrap_or(true);
                if let Some(t) = guard.items.get_mut(id) {
                    t.transferred += delta;
                    let now_ms = Utc::now().timestamp_millis();
                    let elapsed_ms = (now_ms - t.started_at).max(1);
                    t.speed = (t.transferred * 1000) / elapsed_ms;
                    t.updated_at = now_ms;
                    if should_emit {
                        let snap = t.clone();
                        guard.last_emit.insert(id.to_string(), Instant::now());
                        Some(snap)
                    } else {
                        None
                    }
                } else {
                    None
                }
            } else {
                None
            }
        };
        if let Some(snapshot) = snapshot_opt {
            let _ = app.emit("transfer:update", &snapshot);
            let _ = app.emit("transfer:progress", &snapshot);
        }
    }

    pub fn finish_transfer(&self, app: &AppHandle, id: &str, res: Result<(), String>) {
        let snapshot_opt = {
            if let Ok(mut guard) = self.transfers.lock() {
                guard.cancels.remove(id);
                guard.last_emit.remove(id);
                if let Some(t) = guard.items.get_mut(id) {
                    t.updated_at = Utc::now().timestamp_millis();
                    match res {
                        Ok(()) => {
                            t.status = STATUS_DONE.to_string();
                            if t.size > 0 {
                                t.transferred = t.size;
                            }
                        }
                        Err(err) if err == "已取消" => {
                            t.status = STATUS_CANCELED.to_string();
                            t.error = "已取消".to_string();
                        }
                        Err(err) => {
                            t.status = STATUS_ERROR.to_string();
                            t.error = err;
                        }
                    }
                    Some(t.clone())
                } else {
                    None
                }
            } else {
                None
            }
        };
        if let Some(snapshot) = snapshot_opt {
            let _ = app.emit("transfer:update", &snapshot);
            let _ = app.emit("transfer:progress", &snapshot);
        }
    }

    pub fn list_transfers(&self) -> Vec<Transfer> {
        if let Ok(guard) = self.transfers.lock() {
            guard
                .order
                .iter()
                .filter_map(|id| guard.items.get(id).cloned())
                .collect()
        } else {
            Vec::new()
        }
    }

    pub fn cancel_transfer(&self, id: &str) {
        if let Ok(guard) = self.transfers.lock() {
            if let Some(tx) = guard.cancels.get(id) {
                let _ = tx.send(true);
            }
        }
    }

    pub fn clear_finished_transfers(&self) {
        if let Ok(mut guard) = self.transfers.lock() {
            let mut next_order = Vec::new();
            let order_clone = guard.order.clone();
            for id in order_clone {
                let keep = guard
                    .items
                    .get(&id)
                    .map(|t| t.status == STATUS_RUNNING)
                    .unwrap_or(false);
                if keep {
                    next_order.push(id);
                } else {
                    guard.items.remove(&id);
                    guard.cancels.remove(&id);
                    guard.last_emit.remove(&id);
                }
            }
            guard.order = next_order;
        }
    }

    pub fn notify_dir_changed(&self, app: &AppHandle, session_id: &str, dir: &str) {
        let _ = app.emit(
            "sftp:changed",
            json!({
                "sessionId": session_id,
                "path": dir,
                "dir": dir,
            }),
        );
    }

    async fn get_drop_upload(&self, upload_id: &str) -> Result<Arc<DropUploadSession>, String> {
        let guard = self.drop_uploads.lock().await;
        guard
            .get(upload_id)
            .cloned()
            .ok_or_else(|| format!("上传会话不存在或已结束: {}", upload_id))
    }

    async fn check_drop_canceled(drop: &DropUploadSession) -> Result<(), String> {
        let rx = drop.cancel_rx.lock().await;
        if *rx.borrow() {
            return Err("已取消".to_string());
        }
        Ok(())
    }

    /// Starts an aggregated drop upload transfer reusing a single dedicated SFTP session.
    pub async fn begin_drop_upload(
        &self,
        app: &AppHandle,
        session_id: &str,
        remote_dir: &str,
        name: &str,
        total_size: i64,
    ) -> Result<String, String> {
        let session = self.get_session(session_id).await?;
        let remote_dir_norm = session.resolve_remote_path(remote_dir);
        let sftp = session.open_new_sftp().await?;
        if let Err(err) = mkdir_all_remote(&sftp, &remote_dir_norm).await {
            let _ = sftp.close().await;
            return Err(err);
        }

        let display_name = name.trim();
        let transfer_name = if display_name.is_empty() {
            "upload".to_string()
        } else {
            display_name.to_string()
        };
        let remote_path = join_remote_relative(&remote_dir_norm, &transfer_name)
            .unwrap_or_else(|_| remote_dir_norm.clone());

        let (tid, cancel_rx) = self.create_transfer(
            app,
            session_id,
            "upload",
            &transfer_name,
            "",
            &remote_path,
            total_size.max(0),
        );

        let drop_sess = Arc::new(DropUploadSession {
            id: tid.clone(),
            session_id: session_id.to_string(),
            remote_dir: remote_dir_norm,
            cancel_rx: TokioMutex::new(cancel_rx),
            inner: TokioMutex::new(DropUploadInner {
                sftp,
                current_file: None,
            }),
        });

        let mut guard = self.drop_uploads.lock().await;
        guard.insert(tid.clone(), drop_sess);
        Ok(tid)
    }

    /// Creates a directory (including nested empty directories) inside an active drop upload session.
    pub async fn drop_upload_mkdir(
        &self,
        upload_id: &str,
        relative_dir: &str,
    ) -> Result<(), String> {
        let drop = self.get_drop_upload(upload_id).await?;
        Self::check_drop_canceled(&drop).await?;
        let target_dir = join_remote_relative(&drop.remote_dir, relative_dir)?;
        let inner = drop.inner.lock().await;
        mkdir_all_remote(&inner.sftp, &target_dir).await
    }

    /// Streams a file chunk (supports empty 0-byte files) on the reused SFTP session.
    pub async fn drop_upload_write_chunk(
        &self,
        app: &AppHandle,
        upload_id: &str,
        relative_path: &str,
        data_base64: &str,
        is_first_chunk: bool,
        is_last_chunk: bool,
    ) -> Result<(), String> {
        let drop = self.get_drop_upload(upload_id).await?;
        Self::check_drop_canceled(&drop).await?;

        let raw = if data_base64.trim().is_empty() {
            Vec::new()
        } else {
            BASE64
                .decode(data_base64.trim())
                .map_err(|e| format!("分块数据解码失败: {}", e))?
        };

        let mut inner = drop.inner.lock().await;
        if is_first_chunk {
            if let Some(mut stale) = inner.current_file.take() {
                let _ = stale.file.flush().await;
                let _ = stale.file.shutdown().await;
            }
            let target_path = join_remote_relative(&drop.remote_dir, relative_path)?;
            if target_path == drop.remote_dir {
                return Err("非法文件路径：文件名不能为空".to_string());
            }
            let parent_dir = parent_remote(&target_path);
            mkdir_all_remote(&inner.sftp, &parent_dir).await?;
            let dst = inner
                .sftp
                .create(&target_path)
                .await
                .map_err(|e| format!("创建远程文件 {} 失败: {}", target_path, e))?;
            inner.current_file = Some(DropUploadFileHandle {
                remote_path: target_path,
                file: dst,
            });
        }

        if !raw.is_empty() {
            let handle = inner
                .current_file
                .as_mut()
                .ok_or_else(|| "文件句柄未打开，请先发送首块".to_string())?;
            handle
                .file
                .write_all(&raw)
                .await
                .map_err(|e| format!("写入远程文件 {} 失败: {}", handle.remote_path, e))?;
            self.add_transfer_progress(app, upload_id, raw.len() as i64);
        }

        if is_last_chunk {
            if let Some(mut handle) = inner.current_file.take() {
                handle
                    .file
                    .flush()
                    .await
                    .map_err(|e| format!("刷新远程文件 {} 失败: {}", handle.remote_path, e))?;
                handle
                    .file
                    .shutdown()
                    .await
                    .map_err(|e| format!("关闭远程文件 {} 失败: {}", handle.remote_path, e))?;
            }
        }

        Ok(())
    }

    /// Finalizes a drop upload session, closing SFTP resources and emitting transfer completion.
    pub async fn finish_drop_upload(
        &self,
        app: &AppHandle,
        upload_id: &str,
        error_msg: Option<String>,
    ) -> Result<(), String> {
        let drop_opt = {
            let mut guard = self.drop_uploads.lock().await;
            guard.remove(upload_id)
        };
        let Some(drop) = drop_opt else {
            return Ok(());
        };

        let canceled = *drop.cancel_rx.lock().await.borrow();
        {
            let mut inner = drop.inner.lock().await;
            if let Some(mut stale) = inner.current_file.take() {
                let _ = stale.file.flush().await;
                let _ = stale.file.shutdown().await;
            }
            let _ = inner.sftp.close().await;
        }

        let res = if canceled {
            Err("已取消".to_string())
        } else if let Some(err) = error_msg.filter(|s| !s.trim().is_empty()) {
            Err(err)
        } else {
            Ok(())
        };

        self.finish_transfer(app, upload_id, res);
        self.notify_dir_changed(app, &drop.session_id, &drop.remote_dir);
        Ok(())
    }
}
