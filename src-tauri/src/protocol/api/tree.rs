use crate::storage;
use crate::AppState;
use tauri::{AppHandle, State};

const DEFAULT_API_TREE_JSON: &str = r#"[
  {
    "id": "folder_default",
    "name": "默认分组",
    "isFolder": true,
    "createdAt": 1700000000000,
    "updatedAt": 1700000000000,
    "children": [
      {
        "id": "api_example_get",
        "name": "示例: GET 请求",
        "isFolder": false,
        "mode": "http",
        "method": "GET",
        "url": "https://httpbin.org/get",
        "params": [
          {
            "name": "test",
            "value": "123",
            "enabled": true
          }
        ],
        "headers": [],
        "bodyType": "none",
        "body": "",
        "auth": {
          "type": "none"
        },
        "timeoutMs": 30000,
        "insecureTLS": false,
        "followRedirects": true,
        "createdAt": 1700000000000,
        "updatedAt": 1700000000000
      }
    ]
  }
]"#;

#[tauri::command]
pub async fn load_api_tree(state: State<'_, AppState>) -> Result<String, String> {
    let _guard = state.mqtt_api.api_tree_lock.lock().await;
    let file_path = storage::apis_path();
    match tokio::fs::read(&file_path).await {
        Ok(data) if !data.is_empty() => Ok(String::from_utf8_lossy(&data).to_string()),
        Ok(_) => {
            let fp = file_path.clone();
            let _ = tokio::task::spawn_blocking(move || {
                storage::write_file_atomic(&fp, DEFAULT_API_TREE_JSON.as_bytes())
            })
            .await;
            Ok(DEFAULT_API_TREE_JSON.to_string())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let fp = file_path.clone();
            let _ = tokio::task::spawn_blocking(move || {
                storage::write_file_atomic(&fp, DEFAULT_API_TREE_JSON.as_bytes())
            })
            .await;
            Ok(DEFAULT_API_TREE_JSON.to_string())
        }
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub async fn save_api_tree(state: State<'_, AppState>, content: String) -> Result<(), String> {
    let _guard = state.mqtt_api.api_tree_lock.lock().await;
    let file_path = storage::apis_path();
    tokio::task::spawn_blocking(move || storage::write_file_atomic(&file_path, content.as_bytes()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn choose_import_api_file(_app: AppHandle) -> Result<String, String> {
    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .set_title("选择要导入的 API 接口 JSON 文件")
            .add_filter("JSON", &["json"])
            .pick_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(file_path) = picked else {
        return Ok(String::new());
    };
    tokio::fs::read_to_string(&file_path)
        .await
        .map_err(|e| format!("读取文件失败: {}", e))
}

#[tauri::command]
pub async fn choose_export_api_file(
    _app: AppHandle,
    content: String,
    default_name: String,
) -> Result<String, String> {
    let file_name = if default_name.trim().is_empty() {
        "apis_backup.json".to_string()
    } else {
        default_name
    };
    let picked = tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title("导出 API 接口数据")
            .set_file_name(&file_name)
            .add_filter("JSON", &["json"])
            .save_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(file_path) = picked else {
        return Ok(String::new());
    };
    let fp = file_path.clone();
    tokio::task::spawn_blocking(move || storage::write_file_atomic(&fp, content.as_bytes()))
        .await
        .map_err(|e| e.to_string())??;
    Ok(file_path.to_string_lossy().to_string())
}
