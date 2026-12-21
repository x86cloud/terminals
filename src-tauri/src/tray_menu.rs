//! Windows uses a small, undecorated WebView for the tray menu. Keep the native
//! menu attached until the frontend has registered its click and keyboard handlers.
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    menu::Menu, AppHandle, Manager, PhysicalPosition, PhysicalRect, PhysicalSize, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
};

pub const LABEL: &str = "tray-menu";
const WIDTH: f64 = 206.0;
const HEIGHT: f64 = 110.0;

struct Popup {
    ready: AtomicBool,
    native_menu: Menu<tauri::Wry>,
}

pub fn prepare(app: &AppHandle, native_menu: Menu<tauri::Wry>) {
    app.manage(Popup {
        ready: AtomicBool::new(false),
        native_menu,
    });
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let result = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("tray.html".into()))
            .title("xTerminal")
            .inner_size(WIDTH, HEIGHT)
            .decorations(false)
            .shadow(false)
            .transparent(true)
            .resizable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .visible(false)
            .focused(false)
            .disable_drag_drop_handler()
            .build();
        if let Err(err) = result {
            crate::storage::log_warn(format!("托盘菜单初始化失败，保留系统菜单: {err}"));
        }
    });
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Ready,
    Dismiss,
    Show,
    Quit,
}

#[tauri::command]
pub async fn tray_menu_action(window: WebviewWindow, action: Action) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Invalid tray menu window".into());
    }
    let app = window.app_handle();
    match action {
        Action::Ready => {
            let tray = app.tray_by_id("main").ok_or("Tray not available")?;
            tray.set_menu(None::<Menu<tauri::Wry>>)
                .map_err(|e| e.to_string())?;
            app.state::<Popup>().ready.store(true, Ordering::Release);
        }
        Action::Dismiss => window.hide().map_err(|e| e.to_string())?,
        Action::Show => {
            let _ = window.hide();
            crate::restore_main_window(app);
        }
        Action::Quit => {
            let _ = window.hide();
            crate::system::app::close_active_connections_and_exit(app.clone()).await;
        }
    }
    Ok(())
}

pub fn open(app: &AppHandle, point: PhysicalPosition<f64>) {
    let Some(popup) = app.try_state::<Popup>() else {
        return;
    };
    if !popup.ready.load(Ordering::Acquire) {
        return;
    }
    if let Err(err) = show(app, point) {
        crate::storage::log_warn(format!("托盘菜单不可用，恢复系统菜单: {err}"));
        if let Some(tray) = app.tray_by_id("main") {
            if tray.set_menu(Some(popup.native_menu.clone())).is_ok() {
                popup.ready.store(false, Ordering::Release);
            }
        }
    }
}

fn show(app: &AppHandle, point: PhysicalPosition<f64>) -> tauri::Result<()> {
    let window = app
        .get_webview_window(LABEL)
        .ok_or(tauri::Error::WindowNotFound)?;
    let monitor = app
        .monitor_from_point(point.x, point.y)?
        .ok_or(tauri::Error::WindowNotFound)?;
    let (pos, size) = placement(point, monitor.work_area(), monitor.scale_factor());
    window.set_position(pos)?;
    window.set_size(size)?;
    window.show()?;
    window.set_focus()
}

// The tray click and monitor work area are in physical pixels, including on
// displays to the left of the primary monitor. The work area excludes the taskbar.
fn placement(
    point: PhysicalPosition<f64>,
    area: &PhysicalRect<i32, u32>,
    scale: f64,
) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
    let width = (WIDTH * scale).round() as i32;
    let height = (HEIGHT * scale).round() as i32;
    let left = area.position.x;
    let top = area.position.y;
    let right = left + area.size.width as i32;
    let bottom = top + area.size.height as i32;
    let x = point.x.round() as i32 - width / 2;
    let y = point.y.round() as i32;
    let y = if y - height >= top { y - height } else { y };
    (
        PhysicalPosition::new(
            x.min(right - width).max(left),
            y.min(bottom - height).max(top),
        ),
        PhysicalSize::new(width as u32, height as u32),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn anchors_to_work_area_at_different_scales() {
        let area = PhysicalRect {
            position: PhysicalPosition::new(-1920, 40),
            size: PhysicalSize::new(1920, 1000),
        };
        let (pos, size) = placement(PhysicalPosition::new(-12., 1070.), &area, 1.5);
        assert_eq!(size, PhysicalSize::new(309, 165));
        assert_eq!(pos, PhysicalPosition::new(-309, 875));
        let (pos, _) = placement(PhysicalPosition::new(-1910., 10.), &area, 1.);
        assert_eq!(pos, PhysicalPosition::new(-1920, 40));
        let (pos, _) = placement(PhysicalPosition::new(-400., 850.), &area, 1.);
        assert_eq!(pos, PhysicalPosition::new(-503, 740));
    }
}
