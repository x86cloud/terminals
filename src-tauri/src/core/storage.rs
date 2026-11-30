use chrono::Local;
use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, SyncSender};
use std::sync::OnceLock;
use uuid::Uuid;

const APP_DIR_NAME: &str = "xTerminal";

pub fn base_dir() -> PathBuf {
    let base = dirs::config_dir()
        .or_else(|| dirs::home_dir().map(|h| h.join(".config")))
        .unwrap_or_else(|| PathBuf::from("."));
    base.join(APP_DIR_NAME)
}

pub fn config_dir() -> PathBuf {
    base_dir().join("config")
}

pub fn data_dir() -> PathBuf {
    base_dir().join("data")
}

pub fn logs_dir() -> PathBuf {
    base_dir().join("logs")
}

pub fn secret_key_path() -> PathBuf {
    config_dir().join("secret.key")
}

pub fn servers_path() -> PathBuf {
    config_dir().join("servers.json")
}

pub fn composes_path() -> PathBuf {
    config_dir().join("composes.json")
}

pub fn k8s_orchestrations_path() -> PathBuf {
    config_dir().join("k8s_orchestrations.json")
}

pub fn apis_path() -> PathBuf {
    config_dir().join("apis.json")
}

pub fn log_file_path() -> PathBuf {
    logs_dir().join("app.log")
}

pub fn agent_db_path() -> PathBuf {
    data_dir().join("agent_brain.db")
}

pub fn knowledge_dir() -> PathBuf {
    data_dir().join("knowledge")
}

pub fn wiki_dir() -> PathBuf {
    data_dir().join("wiki")
}

pub fn wiki_cache_db_path() -> PathBuf {
    data_dir().join("wiki_cache.db")
}

pub fn ensure_dirs() -> Result<(), String> {
    for dir in [config_dir(), data_dir(), logs_dir()] {
        fs::create_dir_all(&dir)
            .map_err(|e| format!("创建存储子目录失败 [{}]: {}", dir.display(), e))?;
    }
    Ok(())
}

pub fn write_file_atomic(path: &Path, data: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败: {}", e))?;

    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
    let tmp_path = parent.join(format!(".{}.{}.tmp", file_name, Uuid::new_v4()));

    {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)
            .map_err(|e| format!("创建临时文件失败: {}", e))?;
        if let Err(e) = file.write_all(data).and_then(|_| file.sync_all()) {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("写入临时文件失败: {}", e));
        }
    }

    fs::rename(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("原子覆盖文件失败: {}", e)
    })
}

pub fn write_json_atomic<T: Serialize + ?Sized>(path: &Path, val: &T) -> Result<(), String> {
    let bytes =
        serde_json::to_vec_pretty(val).map_err(|e| format!("序列化 JSON 失败: {}", e))?;
    write_file_atomic(path, &bytes)
}

fn log_sender() -> &'static SyncSender<String> {
    static SENDER: OnceLock<SyncSender<String>> = OnceLock::new();
    SENDER.get_or_init(|| {
        let (tx, rx) = mpsc::sync_channel::<String>(1024);
        std::thread::Builder::new()
            .name("xterminal-logger".to_string())
            .spawn(move || {
                while let Ok(line) = rx.recv() {
                    let log_path = log_file_path();
                    if let Some(parent) = log_path.parent() {
                        let _ = fs::create_dir_all(parent);
                    }
                    if let Ok(mut file) = OpenOptions::new()
                        .create(true)
                        .append(true)
                        .open(&log_path)
                    {
                        let _ = file.write_all(line.as_bytes());
                    }
                }
            })
            .ok();
        tx
    })
}

pub fn log_line(level: &str, msg: &str) {
    let now = Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
    let line = format!("[{}] [{}] {}\n", now, level, msg);
    let _ = log_sender().try_send(line);
}

pub fn log_info(msg: impl AsRef<str>) {
    log_line("INFO", msg.as_ref());
}

pub fn log_warn(msg: impl AsRef<str>) {
    log_line("WARN", msg.as_ref());
}

pub fn log_error(msg: impl AsRef<str>) {
    log_line("ERROR", msg.as_ref());
}

