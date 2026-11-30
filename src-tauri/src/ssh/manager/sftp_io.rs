use super::SshManager;
use crate::ssh::tunnel::exec_ssh_command;
use crate::ssh::types::{join_remote, normalize_remote, parent_remote, shell_quote};
use russh::ChannelMsg;
use russh_sftp::client::SftpSession;
use std::path::Path;
use std::time::Duration;
use tauri::AppHandle;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::watch;

const MAX_READ_FILE_BYTES: usize = 10 * 1024 * 1024;

impl SshManager {
    pub async fn upload_file_direct(
        &self,
        app: Option<&AppHandle>,
        session_id: &str,
        local_path: &str,
        remote_path: &str,
    ) -> Result<(), String> {
        let data = tokio::fs::read(local_path)
            .await
            .map_err(|e| format!("读取本地文件失败 [{}]: {}", local_path, e))?;
        self.write_file_content(app, session_id, remote_path, &data)
            .await
    }

    pub async fn download_file_direct(
        &self,
        session_id: &str,
        remote_path: &str,
        local_path: &str,
    ) -> Result<(), String> {
        let session = self.get_session(session_id).await?;
        let target = session.resolve_remote_path(remote_path);
        if let Some(parent) = Path::new(local_path).parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| format!("创建本地目录失败: {}", e))?;
        }

        if let Ok(sftp) = session.sftp_conn().await {
            if let Ok(mut src) = sftp.open(&target).await {
                let mut dst = tokio::fs::File::create(local_path)
                    .await
                    .map_err(|e| format!("创建本地文件失败 [{}]: {}", local_path, e))?;
                let mut buf = vec![0u8; 256 * 1024];
                loop {
                    let n = src
                        .read(&mut buf)
                        .await
                        .map_err(|e| format!("读取远程文件失败: {}", e))?;
                    if n == 0 {
                        break;
                    }
                    dst.write_all(&buf[..n])
                        .await
                        .map_err(|e| format!("写入本地文件失败: {}", e))?;
                }
                let _ = dst.flush().await;
                return Ok(());
            } else {
                session.invalidate_sftp().await;
            }
        }

        let data = self.read_file_content(session_id, remote_path).await?;
        tokio::fs::write(local_path, &data)
            .await
            .map_err(|e| format!("写入本地文件失败 [{}]: {}", local_path, e))
    }

    pub async fn read_file_content(
        &self,
        session_id: &str,
        remote_path: &str,
    ) -> Result<Vec<u8>, String> {
        let session = self.get_session(session_id).await?;
        let target = session.resolve_remote_path(remote_path);

        if let Ok(sftp) = session.sftp_conn().await {
            if let Ok(meta) = sftp.metadata(&target).await {
                if let Some(sz) = meta.size {
                    if sz as usize > MAX_READ_FILE_BYTES {
                        return Err(format!(
                            "文件过大 ({:.1} MB)，超过在线读取上限 10 MB，请使用下载功能",
                            sz as f64 / (1024.0 * 1024.0)
                        ));
                    }
                }
            }
            if let Ok(mut f) = sftp.open(&target).await {
                let mut buf = Vec::new();
                let mut take = (&mut f).take((MAX_READ_FILE_BYTES + 1) as u64);
                if take.read_to_end(&mut buf).await.is_ok() {
                    if buf.len() > MAX_READ_FILE_BYTES {
                        return Err("文件内容超过 10 MB 上限，请使用下载功能".to_string());
                    }
                    return Ok(buf);
                }
            } else {
                session.invalidate_sftp().await;
            }
        }

        let cmd = format!("cat {}", shell_quote(&target));
        let (out, code) = exec_ssh_command(&session.handle, &cmd).await?;
        if code != 0 && out.is_empty() {
            return Err(format!("读取远程文件失败 (exit {})", code));
        }
        if out.len() > MAX_READ_FILE_BYTES {
            return Err("文件内容超过 10 MB 上限，请使用下载功能".to_string());
        }
        Ok(out.into_bytes())
    }

    pub async fn write_file_content(
        &self,
        app: Option<&AppHandle>,
        session_id: &str,
        remote_path: &str,
        data: &[u8],
    ) -> Result<(), String> {
        let session = self.get_session(session_id).await?;
        let target = session.resolve_remote_path(remote_path);
        let target_dir = parent_remote(&target);

        if let Ok(sftp) = session.sftp_conn().await {
            let _ = mkdir_all_remote(&sftp, &target_dir).await;
            if let Ok(mut f) = sftp.create(&target).await {
                f.write_all(data)
                    .await
                    .map_err(|e| format!("写入远程文件内容失败: {}", e))?;
                let _ = f.flush().await;
                let _ = f.shutdown().await;
                if let Some(a) = app {
                    self.notify_dir_changed(a, session_id, &target_dir);
                }
                return Ok(());
            } else {
                session.invalidate_sftp().await;
            }
        }

        // Fallback via SSH exec stdin streaming (no shell-quote nesting, no ARG_MAX limit)
        let _ = session
            .exec_combined(&format!("mkdir -p {}", shell_quote(&target_dir)))
            .await;
        let mut channel = session
            .handle
            .channel_open_session()
            .await
            .map_err(|e| format!("打开写入通道失败: {}", e))?;
        let cmd = format!("cat > {}", shell_quote(&target));
        channel
            .exec(true, cmd)
            .await
            .map_err(|e| format!("执行写入命令失败: {}", e))?;
        for chunk in data.chunks(32 * 1024) {
            channel
                .data(chunk)
                .await
                .map_err(|e| format!("发送文件内容失败: {}", e))?;
        }
        channel
            .eof()
            .await
            .map_err(|e| format!("结束写入流失败: {}", e))?;

        let mut exit_code = 0u32;
        let _ = tokio::time::timeout(Duration::from_secs(30), async {
            while let Some(msg) = channel.wait().await {
                match msg {
                    ChannelMsg::ExitStatus { exit_status } => exit_code = exit_status,
                    ChannelMsg::Close => break,
                    _ => {}
                }
            }
        })
        .await;
        if exit_code != 0 {
            return Err(format!("写入远程文件失败 (exit {})", exit_code));
        }

        if let Some(a) = app {
            self.notify_dir_changed(a, session_id, &target_dir);
        }
        Ok(())
    }
}

pub async fn mkdir_all_remote(sftp: &SftpSession, dir: &str) -> Result<(), String> {
    let norm = normalize_remote(dir);
    if norm.is_empty() || norm == "/" || norm == "." {
        return Ok(());
    }
    if let Ok(meta) = sftp.metadata(&norm).await {
        if meta.is_dir() {
            return Ok(());
        }
        return Err(format!("{} 已存在且不是目录", norm));
    }
    let parent = parent_remote(&norm);
    if parent != norm && parent != "/" {
        Box::pin(mkdir_all_remote(sftp, &parent)).await?;
    }
    if let Err(e) = sftp.create_dir(&norm).await {
        if let Ok(meta) = sftp.metadata(&norm).await {
            if meta.is_dir() {
                return Ok(());
            }
        }
        return Err(format!("创建目录 {} 失败: {}", norm, e));
    }
    Ok(())
}

pub async fn remove_remote_recursive(sftp: &SftpSession, target: &str) -> Result<(), String> {
    let meta = sftp
        .symlink_metadata(target)
        .await
        .map_err(|e| format!("获取路径信息失败 [{}]: {}", target, e))?;
    if meta.is_dir() && !meta.is_symlink() {
        let entries = sftp
            .read_dir(target)
            .await
            .map_err(|e| format!("读取目录失败 [{}]: {}", target, e))?;
        for entry in entries {
            let name = entry.file_name();
            if name == "." || name == ".." {
                continue;
            }
            let child = join_remote(target, &name);
            Box::pin(remove_remote_recursive(sftp, &child)).await?;
        }
        sftp.remove_dir(target)
            .await
            .map_err(|e| format!("删除目录失败 [{}]: {}", target, e))
    } else {
        sftp.remove_file(target)
            .await
            .map_err(|e| format!("删除文件失败 [{}]: {}", target, e))
    }
}

async fn copy_with_cancel<R, W>(
    ssh_mgr: &SshManager,
    app: &AppHandle,
    transfer_id: &str,
    cancel_rx: &mut watch::Receiver<bool>,
    src: &mut R,
    dst: &mut W,
) -> Result<(), String>
where
    R: tokio::io::AsyncRead + Unpin,
    W: tokio::io::AsyncWrite + Unpin,
{
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        if *cancel_rx.borrow() {
            return Err("已取消".to_string());
        }
        let n = tokio::select! {
            _ = cancel_rx.changed() => {
                if *cancel_rx.borrow() {
                    return Err("已取消".to_string());
                }
                0
            }
            res = src.read(&mut buf) => res.map_err(|e| format!("读取失败: {}", e))?,
        };
        if n == 0 {
            break;
        }
        dst.write_all(&buf[..n])
            .await
            .map_err(|e| format!("写入失败: {}", e))?;
        ssh_mgr.add_transfer_progress(app, transfer_id, n as i64);
    }
    Ok(())
}

pub async fn upload_single_file(
    ssh_mgr: &SshManager,
    app: &AppHandle,
    transfer_id: &str,
    cancel_rx: &mut watch::Receiver<bool>,
    sftp: &SftpSession,
    local_path: &Path,
    remote_path: &str,
) -> Result<(), String> {
    if *cancel_rx.borrow() {
        return Err("已取消".to_string());
    }
    mkdir_all_remote(sftp, &parent_remote(remote_path)).await?;
    let mut src = tokio::fs::File::open(local_path)
        .await
        .map_err(|e| format!("打开本地文件失败 [{}]: {}", local_path.display(), e))?;
    let mut dst = sftp
        .create(remote_path)
        .await
        .map_err(|e| format!("创建远程文件 {} 失败: {}", remote_path, e))?;
    copy_with_cancel(ssh_mgr, app, transfer_id, cancel_rx, &mut src, &mut dst).await?;
    let _ = dst.flush().await;
    let _ = dst.shutdown().await;
    Ok(())
}

pub async fn upload_tree_recursive(
    ssh_mgr: &SshManager,
    app: &AppHandle,
    transfer_id: &str,
    cancel_rx: &mut watch::Receiver<bool>,
    sftp: &SftpSession,
    local_dir: &Path,
    remote_dir: &str,
) -> Result<(), String> {
    if *cancel_rx.borrow() {
        return Err("已取消".to_string());
    }
    mkdir_all_remote(sftp, remote_dir).await?;
    let mut rd = tokio::fs::read_dir(local_dir)
        .await
        .map_err(|e| format!("读取本地目录失败 [{}]: {}", local_dir.display(), e))?;

    while let Some(entry) = rd.next_entry().await.map_err(|e| e.to_string())? {
        if *cancel_rx.borrow() {
            return Err("已取消".to_string());
        }
        let file_type = entry.file_type().await.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        let child_remote = join_remote(remote_dir, &name);
        let child_local = entry.path();
        if file_type.is_dir() {
            Box::pin(upload_tree_recursive(
                ssh_mgr, app, transfer_id, cancel_rx, sftp, &child_local, &child_remote,
            ))
            .await?;
        } else if file_type.is_file() {
            upload_single_file(
                ssh_mgr, app, transfer_id, cancel_rx, sftp, &child_local, &child_remote,
            )
            .await?;
        }
    }
    Ok(())
}

pub async fn remote_tree_size(sftp: &SftpSession, root: &str) -> i64 {
    let mut total = 0i64;
    if let Ok(entries) = sftp.read_dir(root).await {
        for entry in entries {
            let name = entry.file_name();
            if name == "." || name == ".." {
                continue;
            }
            let child = join_remote(root, &name);
            let ft = entry.file_type();
            if ft.is_dir() {
                total += Box::pin(remote_tree_size(sftp, &child)).await;
            } else if ft.is_file() {
                total += entry.metadata().size.unwrap_or(0) as i64;
            }
        }
    }
    total
}

pub async fn download_single_file(
    ssh_mgr: &SshManager,
    app: &AppHandle,
    transfer_id: &str,
    cancel_rx: &mut watch::Receiver<bool>,
    sftp: &SftpSession,
    remote_path: &str,
    local_path: &Path,
) -> Result<(), String> {
    if *cancel_rx.borrow() {
        return Err("已取消".to_string());
    }
    if let Some(parent) = local_path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| format!("创建本地目录失败: {}", e))?;
    }
    let mut src = sftp
        .open(remote_path)
        .await
        .map_err(|e| format!("打开远程文件 {} 失败: {}", remote_path, e))?;
    let mut dst = tokio::fs::File::create(local_path)
        .await
        .map_err(|e| format!("创建本地文件失败 [{}]: {}", local_path.display(), e))?;
    copy_with_cancel(ssh_mgr, app, transfer_id, cancel_rx, &mut src, &mut dst).await?;
    let _ = dst.flush().await;
    Ok(())
}

pub async fn download_tree_recursive(
    ssh_mgr: &SshManager,
    app: &AppHandle,
    transfer_id: &str,
    cancel_rx: &mut watch::Receiver<bool>,
    sftp: &SftpSession,
    remote_dir: &str,
    local_dir: &Path,
) -> Result<(), String> {
    if *cancel_rx.borrow() {
        return Err("已取消".to_string());
    }
    tokio::fs::create_dir_all(local_dir)
        .await
        .map_err(|e| format!("创建本地目录失败: {}", e))?;
    let entries = sftp
        .read_dir(remote_dir)
        .await
        .map_err(|e| format!("读取远程目录失败 [{}]: {}", remote_dir, e))?;

    for entry in entries {
        if *cancel_rx.borrow() {
            return Err("已取消".to_string());
        }
        let name = entry.file_name();
        if name == "." || name == ".." || name.contains('/') || name.contains('\\') {
            continue;
        }
        let child_remote = join_remote(remote_dir, &name);
        let child_local = local_dir.join(&name);
        let ft = entry.file_type();
        if ft.is_dir() {
            Box::pin(download_tree_recursive(
                ssh_mgr, app, transfer_id, cancel_rx, sftp, &child_remote, &child_local,
            ))
            .await?;
        } else if ft.is_file() {
            download_single_file(
                ssh_mgr, app, transfer_id, cancel_rx, sftp, &child_remote, &child_local,
            )
            .await?;
        }
    }
    Ok(())
}
