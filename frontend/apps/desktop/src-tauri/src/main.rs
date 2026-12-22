#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#[cfg(target_os = "macos")]
mod activity;
mod display;
use display::DisplayGeometry;
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
fn open_camera_settings(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Access denied".into());
    }
    let url = if cfg!(target_os = "macos") {
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera"
    } else if cfg!(target_os = "windows") {
        "ms-settings:privacy-webcam"
    } else {
        return Err("Open camera settings manually".into());
    };
    window
        .opener()
        .open_url(url, None::<&str>)
        .map_err(|_| "Could not open camera settings".to_string())
}

#[tauri::command]
fn open_dashboard(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Access denied".into());
    }
    let site = option_env!("VITE_SITE_URL").unwrap_or("http://localhost:4078");
    let url = format!("{}/dashboard", site.trim_end_matches('/'));
    window
        .opener()
        .open_url(url, None::<&str>)
        .map_err(|_| "Could not open your browser".to_string())
}

#[tauri::command]
fn open_device(window: WebviewWindow, code: String) -> Result<(), String> {
    if window.label() != "main"
        || code.len() != 8
        || !code
            .bytes()
            .all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit())
    {
        return Err("Invalid sign-in code".into());
    }
    let site = option_env!("VITE_SITE_URL").unwrap_or("http://localhost:4078");
    let url = format!("{}/device?user_code={code}", site.trim_end_matches('/'));
    window
        .opener()
        .open_url(url, None::<&str>)
        .map_err(|_| "Could not open your browser".to_string())
}

use serde_json::json;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

#[tauri::command]
fn tracking_activity(window: WebviewWindow, running: bool) {
    if window.label() != "main" {
        return;
    }
    #[cfg(target_os = "macos")]
    let _ = window.run_on_main_thread(move || activity::set_running(running));
    #[cfg(not(target_os = "macos"))]
    let _ = running;
}

#[derive(Default)]
struct Runtime {
    geometry: std::sync::Mutex<Option<DisplayGeometry>>,
    overlay: AtomicBool,
    sharing: AtomicBool,
    sequence: AtomicU64,
}
#[tauri::command]
async fn frame_delay() {
    tokio::time::sleep(std::time::Duration::from_millis(32)).await;
}
#[tauri::command]
fn capture_display(window: WebviewWindow, state: tauri::State<Runtime>) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Access denied".into());
    }
    let display = DisplayGeometry::capture(&window);
    *state.geometry.lock().map_err(|_| "Display unavailable")? = display.as_ref().ok().copied();
    let display = display?;
    if let Some(overlay) = window.get_webview_window("overlay") {
        display.place(&overlay).map_err(|e| e.to_string())?;
    }
    Ok(())
}
impl Runtime {
    fn has_consumer(&self) -> bool {
        self.overlay.load(Ordering::Relaxed) || self.sharing.load(Ordering::Relaxed)
    }
}
#[tauri::command]
fn set_sharing(window: WebviewWindow, state: tauri::State<Runtime>, enabled: bool) {
    if window.label() != "main" {
        return;
    }
    let was_sharing = state.sharing.swap(enabled, Ordering::Relaxed);
    if was_sharing && !enabled && !state.has_consumer() && !window.is_visible().unwrap_or(true) {
        let _ = window.emit("pause-camera", ());
    }
}
#[tauri::command]
fn publish(
    window: WebviewWindow,
    state: tauri::State<Runtime>,
    point: Option<[f64; 2]>,
    timestamp: f64,
    motion: Option<serde_json::Value>,
    size: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("Access denied".into());
    }
    if !state.has_consumer() {
        return Ok(serde_json::Value::Null);
    }
    let geometry = *state.geometry.lock().map_err(|_| "Display unavailable")?;
    let (normalized, pixel) = geometry
        .zip(point)
        .and_then(|(geometry, point)| geometry.map(point))
        .unzip();
    if state.overlay.load(Ordering::Relaxed) {
        if let Some(overlay) = window.get_webview_window("overlay") {
            let _ = overlay.emit(
                "sample",
                json!({
                    "valid":normalized.is_some(),"normalized":normalized,"timestampMs":timestamp,
                    "motion":motion,"size":size,"sequence":state.sequence.fetch_add(1,Ordering::Relaxed)
                }),
            );
        }
    }
    Ok(json!({"point":normalized,"desktopPixels":pixel}))
}
fn show(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

#[tauri::command]
async fn desktop_bubble(window: WebviewWindow, enabled: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Access denied".into());
    }
    let item = window.state::<tauri::menu::CheckMenuItem<tauri::Wry>>();
    set_overlay(&window, enabled).map_err(|_| "Unable to change the desktop bubble")?;
    item.set_checked(enabled)
        .map_err(|_| "Unable to sync tray menu".into())
}
fn set_overlay(w: &WebviewWindow, enabled: bool) -> tauri::Result<()> {
    let state = w.state::<Runtime>();
    if enabled && state.overlay.load(Ordering::Relaxed) {
        return Ok(());
    }
    if !enabled {
        state.overlay.store(false, Ordering::Relaxed);
        if let Some(overlay) = w.get_webview_window("overlay") {
            overlay.destroy()?;
        }
        return Ok(());
    }
    let overlay = WebviewWindowBuilder::new(
        w.app_handle(),
        "overlay",
        WebviewUrl::App("overlay.html".into()),
    )
    .visible(false)
    .transparent(true)
    .focusable(false)
    .decorations(false)
    .always_on_top(true)
    .visible_on_all_workspaces(true)
    .skip_taskbar(true)
    .build()?;
    let result = (|| {
        overlay.set_ignore_cursor_events(true)?;
        let geometry = *state.geometry.lock().unwrap();
        if let Some(display) = geometry {
            display.place(&overlay)?;
        } else if let Some(monitor) = w.current_monitor()? {
            overlay.set_position(*monitor.position())?;
            overlay.set_size(*monitor.size())?;
        }
        overlay.show()
    })();
    if result.is_err() {
        let _ = overlay.destroy();
    }
    state.overlay.store(result.is_ok(), Ordering::Relaxed);
    result
}
#[tauri::command]
async fn smoke_overlay(window: WebviewWindow) -> Result<(), String> {
    if !cfg!(debug_assertions) || window.label() != "main" {
        return Err("not available".into());
    }
    set_overlay(&window, true).map_err(|e| e.to_string())
}
#[tauri::command]
fn smoke_report(value: String) {
    if cfg!(debug_assertions) {
        println!("SMOKE {value}")
    }
}
fn main() {
    tauri::Builder::default()
        .manage(Runtime::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            open_camera_settings,
            open_dashboard,
            open_device,
            tracking_activity,
            frame_delay,
            desktop_bubble,
            set_sharing,
            capture_display,
            publish,
            smoke_report,
            smoke_overlay
        ])
        .on_window_event(|w, e| {
            if w.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    let _ = w.hide();
                    let state = w.state::<Runtime>();
                    if !state.has_consumer() {
                        let _ = w.emit("pause-camera", ());
                    }
                }
            }
        })
        .setup(|app| {
            let mut items = vec![];
            for (id, text) in [
                ("open", "Open GazeCore"),
                ("sdk", "App controls"),
                ("pause", "Stop camera"),
                ("quit", "Quit"),
            ] {
                items.push(MenuItem::with_id(app, id, text, true, None::<&str>)?);
            }
            let menu = Menu::new(app)?;
            let bubble = tauri::menu::CheckMenuItem::with_id(
                app,
                "bubble",
                "Desktop gaze bubble",
                true,
                false,
                None::<&str>,
            )?;
            app.manage(bubble.clone());
            menu.append(&bubble)?;
            for item in &items {
                menu.append(item)?;
            }
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .on_menu_event(move |app, event| {
                    let Some(w) = app.get_webview_window("main") else {
                        return;
                    };
                    let state = app.state::<Runtime>();
                    match event.id.as_ref() {
                        "quit" => app.exit(0),
                        "open" => show(&w),
                        "sdk" => {
                            show(&w);
                            let _ = w.emit("manage-sdk", ());
                        }
                        "pause" => {
                            let _ = w.emit("pause-camera", ());
                        }
                        "bubble" => {
                            let enabled = bubble.is_checked().unwrap_or(false);
                            if !enabled
                                && !w.is_visible().unwrap_or(true)
                                && !state.sharing.load(Ordering::Relaxed)
                            {
                                let _ = w.emit("pause-camera", ());
                            }
                            if set_overlay(&w, enabled).is_err() {
                                let _ = bubble.set_checked(false);
                                let _ = w.emit("overlay-error", ());
                            }
                            let _ = w.emit("bubble-state", state.overlay.load(Ordering::Relaxed));
                        }
                        _ => {}
                    }
                })
                .build(app)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("GazeCore startup failed")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                if let Some(window) = _app.get_webview_window("main") {
                    show(&window);
                }
            }
        })
}
