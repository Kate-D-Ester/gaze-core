#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#[cfg(target_os = "macos")]
mod activity;
mod sdk;
use tauri_plugin_opener::OpenerExt;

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
    hub: sdk::Hub,
    overlay: AtomicBool,
    sharing: AtomicBool,
    sequence: AtomicU64,
}
#[tauri::command]
async fn frame_delay() {
    tokio::time::sleep(std::time::Duration::from_millis(32)).await;
}
#[tauri::command]
fn sdk_access(
    window: WebviewWindow,
    enabled: bool,
    state: tauri::State<Runtime>,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("Access denied".into());
    }
    if enabled {
        return state.hub.enable();
    }
    let enabled_before = state.hub.enabled();
    state.hub.disable();
    if enabled_before && !state.has_consumer() && !window.is_visible().unwrap_or(true) {
        let _ = window.emit("pause-camera", ());
    }
    Ok(String::new())
}
impl Runtime {
    fn has_consumer(&self) -> bool {
        self.overlay.load(Ordering::Relaxed)
            || self.sharing.load(Ordering::Relaxed)
            || self.hub.enabled()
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
    quality: f64,
    timestamp: f64,
) -> Result<Option<[f64; 2]>, String> {
    if window.label() != "main" {
        return Err("Access denied".into());
    }
    if !state.has_consumer() {
        return Ok(None);
    }
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("No display")?;
    let origin = monitor.position();
    let bounds = monitor.size();
    let pos = window.inner_position().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let point = point.filter(|p| p.iter().all(|n| n.is_finite() && (0.0..=1.0).contains(n)));
    let pixel = point.map(|[x, y]| {
        [
            pos.x as f64 + x * size.width as f64,
            pos.y as f64 + y * size.height as f64,
        ]
    });
    let normalized = pixel.map(|[x, y]| {
        [
            (x - origin.x as f64) / bounds.width as f64,
            (y - origin.y as f64) / bounds.height as f64,
        ]
    });
    let valid = normalized.is_some_and(|p| p.iter().all(|v| (0.0..=1.0).contains(v)));
    let sample = json!({
        "type": "gaze",
        "version": 1,
        "sequence": state.sequence.fetch_add(1, Ordering::Relaxed),
        "timestampMs": timestamp,
        "valid": valid,
        "normalized": normalized.filter(|_| valid),
        "desktopPixels": pixel.filter(|_| valid),
        "display": monitor.name(),
        "quality": quality
    });
    state.hub.send(&sample.to_string());
    if state.overlay.load(Ordering::Relaxed) {
        if let Some(overlay) = window.get_webview_window("overlay") {
            if overlay.outer_position().ok() != Some(*origin) {
                let _ = overlay.set_position(*origin);
            }
            if overlay.inner_size().ok() != Some(*bounds) {
                let _ = overlay.set_size(*bounds);
            }
            let _ = overlay.emit("sample", sample);
        }
    }
    Ok(normalized.filter(|_| valid))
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
        if let Some(monitor) = w.current_monitor()? {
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
            open_device,
            tracking_activity,
            frame_delay,
            desktop_bubble,
            set_sharing,
            sdk_access,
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
                            state.hub.disable();
                            let _ = w.emit("pause-camera", ());
                        }
                        "bubble" => {
                            let enabled = bubble.is_checked().unwrap_or(false);
                            if !enabled
                                && !w.is_visible().unwrap_or(true)
                                && !state.hub.enabled()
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
