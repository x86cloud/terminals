use crate::container::files::{
    join_container_path, normalize_container_path, parse_ls_output, shell_quote,
    split_parent_and_name, ContainerDirListing, MAX_CONTAINER_EDIT_BYTES,
};
use crate::container::k8s::manager::K8sClient;
use crate::AppState;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use std::time::Duration;
use tauri::State;
use tokio::io::AsyncWriteExt;

// K8s Pod transport uses Base64 over WebSocket exec; keep single transfer capped at 10 MB
const MAX_K8S_TRANSFER_BYTES: usize = 10 * 1024 * 1024;

async fn read_pod_file_bytes(
    cli: &K8sClient,
    namespace: &str,
    pod_name: &str,
    container: &str,
    remote_path: &str,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    let q = shell_quote(remote_path);
    let cmd = format!(
        "if [ ! -f {q} ]; then echo '__NOT_REGULAR__' >&2; exit 2; fi; \
         SZ=$(wc -c < {q} 2>/dev/null || echo 0); \
         if [ \"$SZ\" -gt {max} ]; then echo '__TOO_LARGE__' >&2; exit 3; fi; \
         base64 {q} | tr -d '\\r\\n'",
        q = q,
        max = max_bytes
    );
    let (stdout, stderr, code) = cli
        .exec_command_non_interactive(
            namespace,
            pod_name,
            container,
            &cmd,
            Duration::from_secs(30),
        )
        .await?;
    if code != 0 {
        if stderr.contains("__NOT_REGULAR__") {
            return Err("目标不是常规文件或不存在".to_string());
        }
        if stderr.contains("__TOO_LARGE__") {
            return Err(format!(
                "文件超过限制 ({} MB)",
                max_bytes / (1024 * 1024)
            ));
        }
        return Err(if stderr.trim().is_empty() {
            format!("读取 Pod 文件失败 (exit {})", code)
        } else {
            stderr.trim().to_string()
        });
    }
    let clean: String = stdout.chars().filter(|c| !c.is_whitespace()).collect();
    BASE64
        .decode(clean.as_bytes())
        .map_err(|e| format!("解码 Pod 文件 Base64 失败: {}", e))
}

async fn write_pod_file_bytes(
    cli: &K8sClient,
    namespace: &str,
    pod_name: &str,
    container: &str,
    remote_path: &str,
    data: &[u8],
) -> Result<(), String> {
    if data.len() > MAX_K8S_TRANSFER_BYTES {
        return Err(format!(
            "文件超过 {} MB Pod Exec 传输上限",
            MAX_K8S_TRANSFER_BYTES / (1024 * 1024)
        ));
    }
    let b64 = BASE64.encode(data);
    let b64_bytes = b64.as_bytes();
    let (parent_dir, file_name) = split_parent_and_name(remote_path)?;
    let tmp_name = format!(".{}.xterminal-tmp-{}", file_name, uuid::Uuid::new_v4().simple());
    let tmp_path = join_container_path(&parent_dir, &tmp_name);
    let q = shell_quote(remote_path);
    let q_parent = shell_quote(&parent_dir);
    let q_tmp = shell_quote(&tmp_path);
    let script = format!(
        "set -e; mkdir -p {q_parent}; trap 'rm -f {q_tmp}' EXIT; \
         head -c {len} | base64 -d > {q_tmp}; \
         if [ -f {q} ]; then chmod --reference={q} {q_tmp} 2>/dev/null || true; fi; \
         mv -f {q_tmp} {q}; trap - EXIT",
        q_parent = q_parent,
        q_tmp = q_tmp,
        len = b64_bytes.len(),
        q = q
    );
    let (_, stderr, code) = cli
        .run_exec_with_stdin(
            namespace,
            pod_name,
            container,
            &["sh", "-c", &script],
            b64_bytes,
            Duration::from_secs(45),
        )
        .await?;
    if code != 0 {
        return Err(if stderr.trim().is_empty() {
            format!("写入 Pod 文件失败 (exit {})", code)
        } else {
            stderr.trim().to_string()
        });
    }
    Ok(())
}

#[tauri::command]
pub async fn k8s_list_container_files(
    state: State<'_, AppState>,
    id: String,
    namespace: String,
    pod_name: String,
    container: String,
    path: String,
) -> Result<ContainerDirListing, String> {
    let cli = state.k8s.get_client(&id).await?;
    let norm = normalize_container_path(&path);
    let q = shell_quote(&norm);
    let cmd = format!(
        "LC_ALL=C ls -la --full-time {q} 2>/dev/null || LC_ALL=C ls -la {q}",
        q = q
    );
    let (stdout, stderr, code) = cli
        .exec_command_non_interactive(
            &namespace,
            &pod_name,
            &container,
            &cmd,
            Duration::from_secs(15),
        )
        .await?;
    if code != 0 && stdout.trim().is_empty() {
        return Err(if stderr.trim().is_empty() {
            format!("列出 Pod 目录失败 (exit {})", code)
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
pub async fn k8s_read_container_file(
    state: State<'_, AppState>,
    id: String,
    namespace: String,
    pod_name: String,
    container: String,
    path: String,
) -> Result<String, String> {
    let cli = state.k8s.get_client(&id).await?;
    let norm = normalize_container_path(&path);
    let raw = read_pod_file_bytes(
        &cli,
        &namespace,
        &pod_name,
        &container,
        &norm,
        MAX_CONTAINER_EDIT_BYTES,
    )
    .await?;
    if raw.iter().take(8192).any(|&b| b == 0) {
        return Err("二进制文件不支持在线编辑，请下载查看".to_string());
    }
    Ok(String::from_utf8_lossy(&raw).to_string())
}

#[tauri::command]
pub async fn k8s_write_container_file(
    state: State<'_, AppState>,
    id: String,
    namespace: String,
    pod_name: String,
    container: String,
    path: String,
    content: String,
) -> Result<(), String> {
    if content.len() > MAX_CONTAINER_EDIT_BYTES {
        return Err("保存内容超过 5 MB 限制".to_string());
    }
    let cli = state.k8s.get_client(&id).await?;
    let norm = normalize_container_path(&path);
    write_pod_file_bytes(&cli, &namespace, &pod_name, &container, &norm, content.as_bytes()).await
}

#[tauri::command]
pub async fn k8s_upload_container_files(
    state: State<'_, AppState>,
    id: String,
    namespace: String,
    pod_name: String,
    container: String,
    remote_dir: String,
) -> Result<usize, String> {
    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .set_title("选择要上传到 Pod 的文件")
            .pick_files()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(paths) = picked else {
        return Ok(0);
    };
    let cli = state.k8s.get_client(&id).await?;
    let dir_norm = normalize_container_path(&remote_dir);
    let mut uploaded = 0usize;
    for local_path in paths {
        let meta = tokio::fs::metadata(&local_path)
            .await
            .map_err(|e| format!("读取本地文件信息失败: {}", e))?;
        if meta.len() as usize > MAX_K8S_TRANSFER_BYTES {
            return Err(format!(
                "文件 {} 超过 {} MB Pod Exec 传输上限",
                local_path.display(),
                MAX_K8S_TRANSFER_BYTES / (1024 * 1024)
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
        write_pod_file_bytes(&cli, &namespace, &pod_name, &container, &remote_path, &data).await?;
        uploaded += 1;
    }
    Ok(uploaded)
}

#[tauri::command]
pub async fn k8s_upload_container_data(
    state: State<'_, AppState>,
    id: String,
    namespace: String,
    pod_name: String,
    container: String,
    remote_path: String,
    data_base64: String,
) -> Result<(), String> {
    let trimmed_b64 = data_base64.trim();
    let max_b64_len = (MAX_K8S_TRANSFER_BYTES.saturating_mul(4) / 3).saturating_add(1024);
    if trimmed_b64.len() > max_b64_len {
        return Err(format!(
            "文件超过 {} MB Pod Exec 传输上限",
            MAX_K8S_TRANSFER_BYTES / (1024 * 1024)
        ));
    }
    let bytes = BASE64
        .decode(trimmed_b64)
        .map_err(|e| format!("解码上传数据失败: {}", e))?;
    if bytes.len() > MAX_K8S_TRANSFER_BYTES {
        return Err(format!(
            "文件超过 {} MB Pod Exec 传输上限",
            MAX_K8S_TRANSFER_BYTES / (1024 * 1024)
        ));
    }
    let cli = state.k8s.get_client(&id).await?;
    let norm = normalize_container_path(&remote_path);
    write_pod_file_bytes(&cli, &namespace, &pod_name, &container, &norm, &bytes).await
}

#[tauri::command]
pub async fn k8s_download_container_file(
    state: State<'_, AppState>,
    id: String,
    namespace: String,
    pod_name: String,
    container: String,
    remote_path: String,
) -> Result<String, String> {
    let norm = normalize_container_path(&remote_path);
    let (_, file_name) = split_parent_and_name(&norm)?;
    let picked = tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title("保存 Pod 文件到本地")
            .set_file_name(&file_name)
            .save_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(save_path) = picked else {
        return Ok(String::new());
    };

    let cli = state.k8s.get_client(&id).await?;
    let raw = read_pod_file_bytes(
        &cli,
        &namespace,
        &pod_name,
        &container,
        &norm,
        MAX_K8S_TRANSFER_BYTES,
    )
    .await?;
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
pub async fn k8s_mkdir_container(
    state: State<'_, AppState>,
    id: String,
    namespace: String,
    pod_name: String,
    container: String,
    path: String,
) -> Result<(), String> {
    let cli = state.k8s.get_client(&id).await?;
    let norm = normalize_container_path(&path);
    let cmd = format!("mkdir -p {}", shell_quote(&norm));
    let (_, stderr, code) = cli
        .exec_command_non_interactive(
            &namespace,
            &pod_name,
            &container,
            &cmd,
            Duration::from_secs(10),
        )
        .await?;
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
pub async fn k8s_create_container_file(
    state: State<'_, AppState>,
    id: String,
    namespace: String,
    pod_name: String,
    container: String,
    path: String,
) -> Result<(), String> {
    let cli = state.k8s.get_client(&id).await?;
    let norm = normalize_container_path(&path);
    let (parent_dir, _) = split_parent_and_name(&norm)?;
    let cmd = format!(
        "mkdir -p {} && : > {}",
        shell_quote(&parent_dir),
        shell_quote(&norm)
    );
    let (_, stderr, code) = cli
        .exec_command_non_interactive(
            &namespace,
            &pod_name,
            &container,
            &cmd,
            Duration::from_secs(10),
        )
        .await?;
    if code != 0 {
        return Err(if stderr.trim().is_empty() {
            format!("创建文件失败 (exit {})", code)
        } else {
            stderr.trim().to_string()
        });
    }
    Ok(())
}

#[tauri::command]
pub async fn k8s_rename_container_path(
    state: State<'_, AppState>,
    id: String,
    namespace: String,
    pod_name: String,
    container: String,
    old_path: String,
    new_path: String,
) -> Result<(), String> {
    let cli = state.k8s.get_client(&id).await?;
    let old_norm = normalize_container_path(&old_path);
    let new_norm = normalize_container_path(&new_path);
    let cmd = format!("mv {} {}", shell_quote(&old_norm), shell_quote(&new_norm));
    let (_, stderr, code) = cli
        .exec_command_non_interactive(
            &namespace,
            &pod_name,
            &container,
            &cmd,
            Duration::from_secs(10),
        )
        .await?;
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
pub async fn k8s_remove_container_paths(
    state: State<'_, AppState>,
    id: String,
    namespace: String,
    pod_name: String,
    container: String,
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
    let cli = state.k8s.get_client(&id).await?;
    let cmd = format!("rm -rf {}", quoted.join(" "));
    let (_, stderr, code) = cli
        .exec_command_non_interactive(
            &namespace,
            &pod_name,
            &container,
            &cmd,
            Duration::from_secs(15),
        )
        .await?;
    if code != 0 {
        return Err(if stderr.trim().is_empty() {
            format!("删除失败 (exit {})", code)
        } else {
            stderr.trim().to_string()
        });
    }
    Ok(())
}
