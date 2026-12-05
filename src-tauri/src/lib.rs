mod artifacts;
mod commands;
#[cfg(feature = "e2e")]
pub mod e2e;
mod frame;
mod host;
#[cfg(test)]
mod host_tests;
mod omp;
mod overlays;
mod sessions;
mod watch;

use host::Host;
use std::sync::Arc;
use std::time::Duration;
use tauri::{Emitter, Manager};
use tauri_plugin_decorum::WebviewWindowExt;

pub fn run() {
    let host = Arc::new(Host::default());
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_decorum::init())
        .manage(host.clone())
        .manage(commands::Runs::default())
        .invoke_handler(tauri::generate_handler![
            commands::omp_info,
            commands::omp_models,
            commands::omp_usage,
            commands::omp_stats,
            commands::session_artifacts,
            commands::artifact_read,
            commands::session_list,
            commands::session_open,
            commands::session_attach,
            commands::session_detach,
            commands::session_status,
            commands::session_live,
            commands::session_send,
            commands::session_visible,
            commands::session_request,
            commands::session_refresh_file,
            commands::session_close,
            commands::session_delete,
            commands::plan_read,
            commands::plan_save,
            commands::scope_set,
            commands::workspace_rules_set,
        ]);
    let app = builder
        .setup(move |app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(tauri_plugin_log::Builder::default().level(log::LevelFilter::Info).build())?;
            }
            if let Ok(data) = app.path().app_data_dir() {
                overlays::sweep_stale_runs(&data);
            }
            // Resolve omp and the login-shell environment once, off the UI thread.
            // Then watch its session store, for as long as the app runs.
            let watch_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let omp = match omp::get().await {
                    Ok(o) => o,
                    Err(e) => return log::error!("omp discovery failed: {e}"),
                };
                let sink: watch::Sink = Arc::new(move |c| {
                    let _ = watch_handle.emit("omp:sessions", c);
                });
                match watch::start(&omp.info.agent_dir, sink) {
                    Ok(_watcher) => std::future::pending::<()>().await,
                    Err(e) => log::error!("{e}"),
                }
            });
            let reaper_host = host.clone();
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let mut tick = tokio::time::interval(Duration::from_secs(60));
                loop {
                    tick.tick().await;
                    reaper_host.reap_idle(&handle).await;
                }
            });

            // Overlay titlebar with inset traffic lights; `titleBarStyle` is set in tauri.conf.json.
            let main = app.get_webview_window("main").expect("main window");
            main.create_overlay_titlebar()?;
            #[cfg(target_os = "macos")]
            main.set_traffic_lights_inset(12.0, 16.0)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|handle, event| {
        // Close every omp stdin so sessions shut down cleanly before the app exits.
        if let tauri::RunEvent::ExitRequested { .. } = event {
            let host = handle.state::<Arc<Host>>().inner().clone();
            tauri::async_runtime::block_on(host.close_all());
        }
    });
}
