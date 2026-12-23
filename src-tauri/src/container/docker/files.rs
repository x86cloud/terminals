use crate::container::docker::manager::DockerClient;
use crate::container::files::{
    build_ustar_single_file, extract_first_ustar_file, join_container_path,
    normalize_container_path, parse_ls_output, shell_quote, split_parent_and_name,
    ContainerDirListing, MAX_CONTAINER_EDIT_BYTES, MAX_CONTAINER_TRANSFER_BYTES,
};
use crate::AppState;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use futures_util::StreamExt;
use std::time::Duration;
use tauri::State;
use tokio::io::AsyncWriteExt;

async fn exec_once(
    docker_cli: &DockerClient,
    container_id: &str,
    cmd_str: &str,
    timeout: Duration,
) -> Result<(String, String, i64), String> {
    let created = docker_cli
        .cli
        .create_exec(
            container_id,
            bollard::exec::CreateExecOptions {
                attach_stdout: Some(true),
                attach_stderr: Some(true),
                tty: Some(false),
                cmd: Some(vec![
                    "sh".to_string(),
                    "-c".to_string(),
                    cmd_str.to_string(),
                ]),
                ..Default::default()
            },
        )
        .await
        .map_err(|e| format!("创建容器命令失败: {}", e))?;

    let started = docker_cli
        .cli
        .start_exec(&created.id, None)
        .await
        .map_err(|e| format!("执行容器命令失败: {}", e))?;

    let mut stdout_buf = Vec::new();
    let mut stderr_buf = Vec::new();
    let mut stream_err: Option<String> = None;
    const MAX_OUT: usize = 8 * 1024 * 1024;

    if let bollard::exec::StartExecResults::Attached { mut output, .. } = started {
        let read_fut = async {
            while let Some(item) = output.next().await {
                match item {
                    Ok(bollard::container::LogOutput::StdOut { message }) => {
                        if stdout_buf.len() < MAX_OUT {
                            let rem = MAX_OUT - stdout_buf.len();
                            stdout_buf.extend_from_slice(&message[..message.len().min(rem)]);
                        }
                    }
                    Ok(bollard::container::LogOutput::StdErr { message }) => {
                        if stderr_buf.len() < MAX_OUT {
                            let rem = MAX_OUT - stderr_buf.len();
                            stderr_buf.extend_from_slice(&message[..message.len().min(rem)]);
                        }
                    }
                    Ok(_) => {}
                    Err(e) => {
                        stream_err = Some(e.to_string());
                        break;
                    }
                }
            }
        };
        if tokio::time::timeout(timeout, read_fut).await.is_err() {
            return Err(format!(
                "容器命令执行超时 ({}s)，远端执行结果未知，请先复核状态后再重试",
                timeout.as_secs()
            ));
        }
    }

    if let Some(err) = stream_err {
        return Err(format!(
            "读取容器命令输出流失败 ({})，远端执行结果可能不完整",
            err
        ));
    }

    let info = docker_cli
        .cli
        .inspect_exec(&created.id)
        .await
        .map_err(|e| format!("获取容器命令退出状态失败: {}", e))?;
    if info.running == Some(true) {
        return Err("容器命令仍在运行，退出状态未知".to_string());
    }
    let exit_code = info
        .exit_code
        .ok_or_else(|| "容器命令未返回退出码，执行结果未知".to_string())?;

    Ok((
        String::from_utf8_lossy(&stdout_buf).to_string(),
        String::from_utf8_lossy(&stderr_buf).to_string(),
        exit_code,
    ))
}

async fn download_container_file_bytes(
    docker_cli: &DockerClient,
    container_id: &str,
    path: &str,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    let opts = bollard::container::DownloadFromContainerOptions {
        path: path.to_string(),
    };
    let mut stream = docker_cli.cli.download_from_container(container_id, Some(opts));
    let mut tar_buf = Vec::new();
    // Allow tar overhead (+ 64 KB) over payload limit
    let tar_cap = max_bytes.saturating_add(64 * 1024);
    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("读取容器文件失败: {}", e))?;
        if tar_buf.len().saturating_add(chunk.len()) > tar_cap {
            return Err(format!(
                "文件超过限制 ({} MB)，请改用其他方式传输",
                max_bytes / (1024 * 1024)
            ));
        }
        tar_buf.extend_from_slice(&chunk);
    }
    extract_first_ustar_file(&tar_buf)
}

async fn upload_container_file_bytes(
    docker_cli: &DockerClient,
    container_id: &str,
    remote_path: &str,
    data: &[u8],
) -> Result<(), String> {
    let (parent_dir, file_name) = split_parent_and_name(remote_path)?;
    let tar_bytes = build_ustar_single_file(&file_name, data)?;
    let opts = bollard::container::UploadToContainerOptions {
        path: parent_dir,
        ..Default::default()
    };
    docker_cli
        .cli
        .upload_to_container(container_id, Some(opts), bytes::Bytes::from(tar_bytes))
        .await
        .map_err(|e| format!("上传文件到容器失败: {}", e))
}

#[tauri::command]
pub async fn docker_list_container_files(
    state: State<'_, AppState>,
    id: String,
    container_id: String,
    path: String,
) -> Result<ContainerDirListing, String> {
    let cli = state.docker.get_client(&id).await?;
    let norm = normalize_container_path(&path);
    let q = shell_quote(&norm);
    // Try GNU ls --full-time first, then standard POSIX/BusyBox ls -la
    let cmd = format!(
        "LC_ALL=C ls -la --full-time {q} 2>/dev/null || LC_ALL=C ls -la {q}",
        q = q
    );
    let (stdout, stderr, code) = exec_once(&cli, &container_id, &cmd, Duration::from_secs(15)).await?;
    if code != 0 && stdout.trim().is_empty() {
        return Err(if stderr.trim().is_empty() {
            format!("列出目录失败 (exit {})", code)
        } else {
            stderr.trim().to_string()
        });
    }
    let entries = parse_ls_output(&norm, &stdout);
    Ok(ContainerDirListing {
        path: norm,
        entries,
    })
}

#[tauri::command]
pub async fn docker_read_container_file(
    state: State<'_, AppState>,
    id: String,
    container_id: String,
    path: String,
) -> Result<String, String> {
    let cli = state.docker.get_client(&id).await?;
    let norm = normalize_container_path(&path);
    let raw = download_container_file_bytes(&cli, &container_id, &norm, MAX_CONTAINER_EDIT_BYTES).await?;
    if raw.len() > MAX_CONTAINER_EDIT_BYTES {
        return Err("文件超过 5 MB 在线编辑限制，请下载后在本地查看".to_string());
    }
    if raw.iter().take(8192).any(|&b| b == 0) {
        return Err("二进制文件不支持在线编辑，请下载查看".to_string());
    }
    Ok(String::from_utf8_lossy(&raw).to_string())
}

#[tauri::command]
pub async fn docker_write_container_file(
    state: State<'_, AppState>,
    id: String,
    container_id: String,
    path: String,
    content: String,
) -> Result<(), String> {
    if content.len() > MAX_CONTAINER_EDIT_BYTES {
        return Err("保存内容超过 5 MB 限制".to_string());
    }
    let cli = state.docker.get_client(&id).await?;
    let norm = normalize_container_path(&path);
    upload_container_file_bytes(&cli, &container_id, &norm, content.as_bytes()).await
}

#[tauri::command]
pub async fn docker_upload_container_files(
    state: State<'_, AppState>,
    id: String,
    container_id: String,
    remote_dir: String,
) -> Result<usize, String> {
    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .set_title("选择要上传到容器的文件")
            .pick_files()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(paths) = picked else {
        return Ok(0);
    };
    let cli = state.docker.get_client(&id).await?;
    let dir_norm = normalize_container_path(&remote_dir);
    let mut uploaded = 0usize;
    for local_path in paths {
        let meta = tokio::fs::metadata(&local_path)
            .await
            .map_err(|e| format!("读取本地文件信息失败: {}", e))?;
        if meta.len() as usize > MAX_CONTAINER_TRANSFER_BYTES {
            return Err(format!(
                "文件 {} 超过 {} MB 传输上限",
                local_path.display(),
                MAX_CONTAINER_TRANSFER_BYTES / (1024 * 1024)
            ));
        }
        let name = local_path
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or_else(|| "无法解析本地文件名".to_string())?;
        let data = tokio::fs::read(&local_path)
            .await
            .map_err(|e| format!("读取本地文件失败: {}", e))?;
        let remote_path = join_container_path(&dir_norm, name);
        upload_container_file_bytes(&cli, &container_id, &remote_path, &data).await?;
        uploaded += 1;
    }
    Ok(uploaded)
}

#[tauri::command]
pub async fn docker_upload_container_data(
    state: State<'_, AppState>,
    id: String,
    container_id: String,
    remote_path: String,
    data_base64: String,
) -> Result<(), String> {
    let bytes = BASE64
        .decode(data_base64.trim())
        .map_err(|e| format!("解码上传数据失败: {}", e))?;
    if bytes.len() > MAX_CONTAINER_TRANSFER_BYTES {
        return Err(format!(
            "文件超过 {} MB 传输上限",
            MAX_CONTAINER_TRANSFER_BYTES / (1024 * 1024)
        ));
    }
    let cli = state.docker.get_client(&id).await?;
    let norm = normalize_container_path(&remote_path);
    upload_container_file_bytes(&cli, &container_id, &norm, &bytes).await
}

#[tauri::command]
pub async fn docker_download_container_file(
    state: State<'_, AppState>,
    id: String,
    container_id: String,
    remote_path: String,
) -> Result<String, String> {
    let norm = normalize_container_path(&remote_path);
    let (_, file_name) = split_parent_and_name(&norm)?;
    let picked = tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title("保存容器文件到本地")
            .set_file_name(&file_name)
            .save_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(save_path) = picked else {
        return Ok(String::new());
    };

    let cli = state.docker.get_client(&id).await?;
    let raw = download_container_file_bytes(&cli, &container_id, &norm, MAX_CONTAINER_TRANSFER_BYTES).await?;
    let mut f = tokio::fs::File::create(&save_path)
        .await
        .map_err(|e| format!("创建本地文件失败: {}", e))?;
    f.write_all(&raw)
        .await
        .map_err(|e| format!("写入本地文件失败: {}", e))?;
    f.flush().await.map_err(|e| e.to_string())?;
    Ok(save_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn docker_mkdir_container(
    state: State<'_, AppState>,
    id: String,
    container_id: String,
    path: String,
) -> Result<(), String> {
    let cli = state.docker.get_client(&id).await?;
    let norm = normalize_container_path(&path);
    let cmd = format!("mkdir -p {}", shell_quote(&norm));
    let (_, stderr, code) = exec_once(&cli, &container_id, &cmd, Duration::from_secs(10)).await?;
    if code != 0 {
        return Err(if stderr.trim().is_empty() {
            format!("创建目录失败 (exit {})", code)
        } else {
            stderr.trim().to_string()
        });
    }
    Ok(())
}

#[tauri::command]
pub async fn docker_create_container_file(
    state: State<'_, AppState>,
    id: String,
    container_id: String,
    path: String,
    overwrite: Option<bool>,
) -> Result<(), String> {
    let cli = state.docker.get_client(&id).await?;
    let norm = normalize_container_path(&path);
    if !overwrite.unwrap_or(false) {
        let q = shell_quote(&norm);
        let check_cmd = format!(
            "if [ -e {q} ] || [ -L {q} ]; then echo '__EXISTS__'; else echo '__MISSING__'; fi",
            q = q
        );
        let (stdout, stderr, code) =
            exec_once(&cli, &container_id, &check_cmd, Duration::from_secs(10)).await?;
        if code != 0 {
            return Err(if stderr.trim().is_empty() {
                format!("检查目标文件是否存在失败 (exit {})", code)
            } else {
                format!("检查目标文件是否存在失败: {}", stderr.trim())
            });
        }
        if stdout.trim() == "__EXISTS__" {
            return Err(format!("目标文件已存在，已拒绝覆盖: {}", norm));
        }
    }
    upload_container_file_bytes(&cli, &container_id, &norm, &[]).await
}

#[tauri::command]
pub async fn docker_rename_container_path(
    state: State<'_, AppState>,
    id: String,
    container_id: String,
    old_path: String,
    new_path: String,
) -> Result<(), String> {
    let cli = state.docker.get_client(&id).await?;
    let old_norm = normalize_container_path(&old_path);
    let new_norm = normalize_container_path(&new_path);
    if old_norm == new_norm {
        return Ok(());
    }
    let q_old = shell_quote(&old_norm);
    let q_new = shell_quote(&new_norm);
    let cmd = format!(
        "if [ -e {q_new} ] || [ -L {q_new} ]; then echo '__DEST_EXISTS__' >&2; exit 17; fi; \
         mv -n -- {q_old} {q_new} && \
         if [ -e {q_old} ] || [ -L {q_old} ]; then echo '__DEST_EXISTS__' >&2; exit 17; fi",
        q_old = q_old,
        q_new = q_new
    );
    let (_, stderr, code) = exec_once(&cli, &container_id, &cmd, Duration::from_secs(10)).await?;
    if code == 17 || stderr.contains("__DEST_EXISTS__") {
        return Err(format!("目标路径已存在，已拒绝覆盖: {}", new_norm));
    }
    if code != 0 {
        return Err(if stderr.trim().is_empty() {
            format!("重命名失败 (exit {})", code)
        } else {
            stderr.trim().to_string()
        });
    }
    Ok(())
}

#[tauri::command]
pub async fn docker_remove_container_paths(
    state: State<'_, AppState>,
    id: String,
    container_id: String,
    paths: Vec<String>,
) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    let mut quoted = Vec::with_capacity(paths.len());
    for p in paths {
        let norm = normalize_container_path(&p);
        if norm == "/" {
            return Err("禁止删除容器根目录".to_string());
        }
        quoted.push(shell_quote(&norm));
    }
    let cli = state.docker.get_client(&id).await?;
    let cmd = format!("rm -rf {}", quoted.join(" "));
    let (_, stderr, code) = exec_once(&cli, &container_id, &cmd, Duration::from_secs(15)).await?;
    if code != 0 {
        return Err(if stderr.trim().is_empty() {
            format!("删除失败 (exit {})", code)
        } else {
            stderr.trim().to_string()
        });
    }
    Ok(())
}
