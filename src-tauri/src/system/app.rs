use crate::core::{set_app_quitting, AppSettings, AppVersionInfo};
use crate::storage;
use crate::AppState;
use tauri::{AppHandle, Emitter, Manager, State};

#[tauri::command]
pub async fn get_app_version(app: AppHandle) -> Result<AppVersionInfo, String> {
    Ok(AppVersionInfo {
        // Preserve the exact release tag for About and copied diagnostics.
        // Update checks use the normalized SemVer in Tauri's package metadata.
        version: option_env!("XTERMINAL_RELEASE_TAG")
            .filter(|tag| !tag.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(|| format!("v{}", app.package_info().version)),
        git_commit: option_env!("GIT_COMMIT").unwrap_or_default().to_string(),
        build_date: env!("BUILD_DATE").to_string(),
        runtime: format!("Rust / Tauri {}", tauri::VERSION),
        platform: format!("{}/{}", std::env::consts::OS, std::env::consts::ARCH),
    })
}

#[tauri::command]
pub async fn open_browser(target_url: String) -> Result<(), String> {
    let trimmed = target_url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err("仅支持通过系统浏览器打开 http:// 或 https:// 协议链接".to_string());
    }
    storage::log_info(format!("调用系统浏览器打开 URL: {}", trimmed));
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", trimmed])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub async fn close_active_connections_and_exit(app: AppHandle) {
    set_app_quitting(true);
    if let Some(state) = app.try_state::<AppState>() {
        state.agent.stop_all();
        state.sqlite.close_all();
        let _ = tokio::time::timeout(std::time::Duration::from_millis(1500), async {
            tokio::join!(
                state.ssh.close_all(),
                state.docker.close_all(),
                state.k8s.close_all(),
                state.mqtt_api.close_all(),
                state.mysql.close_all(),
                state.postgres.close_all(),
                state.redis.close_all(),
                state.mongo.close_all(),
            );
        })
        .await;
    }
    app.exit(0);
}

#[tauri::command]
pub async fn hide_window(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
    Ok(())
}

#[tauri::command]
pub async fn quit_app(app: AppHandle) -> Result<(), String> {
    close_active_connections_and_exit(app).await;
    Ok(())
}

#[tauri::command]
pub async fn get_app_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    Ok(state.store.get_settings())
}

#[tauri::command]
pub async fn save_app_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    let saved = state.store.save_settings(settings)?;
    state.agent.update_settings(saved.clone());
    let _ = app.emit("settings:changed", &saved);
    Ok(saved)
}

#[tauri::command]
pub async fn open_tab_window(
    app: AppHandle,
    window_label: String,
    title: String,
    url_query: String,
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window(&window_label) {
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    let url = if url_query.starts_with('?') {
        format!("index.html{}", url_query)
    } else if url_query.starts_with("index.html") || url_query.starts_with('/') {
        url_query
    } else {
        format!("index.html?{}", url_query)
    };

    let w = width.unwrap_or(1280.0).max(720.0);
    let h = height.unwrap_or(800.0).max(480.0);

    let mut builder = tauri::WebviewWindowBuilder::new(
        &app,
        &window_label,
        tauri::WebviewUrl::App(url.into()),
    )
    .title(&title)
    .inner_size(w, h)
    .min_inner_size(720.0, 480.0)
    .decorations(false)
    .disable_drag_drop_handler();

    if let (Some(px), Some(py)) = (x, y) {
        builder = builder.position(px, py);
    } else {
        builder = builder.center();
    }

    builder
        .build()
        .map_err(|e| format!("创建独立子窗口失败: {}", e))?;
    Ok(())
}

#[tauri::command]
pub async fn focus_window(app: AppHandle, window_label: String) -> Result<bool, String> {
    if let Some(win) = app.get_webview_window(&window_label) {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        Ok(true)
    } else {
        Ok(false)
    }
}

#[tauri::command]
pub async fn close_tab_window(app: AppHandle, window_label: String) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(&window_label) {
        let _ = win.destroy();
    }
    Ok(())
}

