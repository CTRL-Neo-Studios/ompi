mod artifacts;
mod commands;
#[cfg(feature = "e2e")]
pub mod e2e;
mod frame;
mod history;
mod host;
#[cfg(test)]
mod host_tests;
mod omp;
mod ompcfg;
mod overlays;
mod perf;
mod sessions;
mod watch;

use host::Host;
use std::sync::Arc;
use std::time::Duration;
use tauri::Manager;
use tauri_plugin_decorum::WebviewWindowExt;

/// The webview renders model output, and the app has one page: it may never navigate away from
/// its own address. Links open in the user's browser instead (`app/plugins/links.client.ts`).
/// The app's address comes from config, not the webview, which has none before its first load.
fn navigation_guard<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("navigation-guard")
        .on_navigation(|webview, url| {
            let dev = if tauri::is_dev() { webview.config().build.dev_url.clone() } else { None };
            let allowed = is_app_url(url, dev.as_ref());
            if !allowed {
                log::warn!("blocked navigation to a {} URL", url.scheme());
            }
            allowed
        })
        .build()
}

/// The bundled app is served as `tauri://localhost` (macOS, Linux) or `http(s)://tauri.localhost`
/// (Windows); a dev build loads the dev server.
fn is_app_url(url: &tauri::Url, dev: Option<&tauri::Url>) -> bool {
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        "http" | "https" => url.host_str() == Some("tauri.localhost") || dev.is_some_and(|d| d.origin() == url.origin()),
        _ => false,
    }
}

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
        .plugin(navigation_guard())
        .manage(host.clone())
        .manage(commands::Runs::default())
        .manage(commands::Watching::default())
        .invoke_handler(tauri::generate_handler![
            commands::omp_info,
            commands::omp_redetect,
            commands::omp_candidates,
            commands::omp_choose,
            commands::omp_models,
            commands::omp_usage,
            commands::omp_stats,
            commands::omp_history,
            commands::session_artifacts,
            commands::artifact_read,
            commands::artifact_history,
            commands::artifact_version,
            commands::artifact_save,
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
            commands::session_page,
            commands::plan_save,
            commands::scope_set,
            commands::workspace_rules_set,
            commands::omp_config_list,
            commands::omp_config_set,
            commands::omp_config_reset,
            commands::omp_config_options,
            commands::mcp_servers,
            commands::mcp_save,
            commands::mcp_test,
            perf::perf_config,
            perf::perf_report,
            perf::perf_exit,
            perf::perf_resize,
        ]);
    let app = builder
        .setup(move |app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(tauri_plugin_log::Builder::default().level(log::LevelFilter::Info).build())?;
            }
            if let Ok(data) = app.path().app_data_dir() {
                overlays::sweep_stale_runs(&data);
                omp::use_choice_file(data.join("omp.json"));
            }
            // Resolve omp and the login-shell environment off the UI thread, then watch its
            // session store. If omp is missing, `omp_redetect` starts the watcher later.
            let watch_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                match omp::get().await {
                    Ok(omp) => commands::watch_sessions(&watch_handle, &omp.info.agent_dir),
                    Err(e) => log::error!("omp discovery failed: {e}"),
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

#[cfg(test)]
mod tests {
    use super::is_app_url;
    use tauri::Url;

    #[test]
    fn navigation_stays_in_the_app() {
        let u = |s: &str| Url::parse(s).unwrap();
        let dev = u("http://localhost:3000");
        assert!(is_app_url(&u("tauri://localhost/"), None));
        assert!(is_app_url(&u("http://tauri.localhost/index.html"), None));
        assert!(is_app_url(&u("http://localhost:3000/?e2e=x"), Some(&dev)));
        assert!(!is_app_url(&u("http://localhost:3000/"), None), "the dev server only counts in a dev build");
        assert!(!is_app_url(&u("http://localhost:8080/"), Some(&dev)));
        assert!(!is_app_url(&u("https://example.com/"), Some(&dev)));
        assert!(!is_app_url(&u("tauri://evil/"), None));
        assert!(!is_app_url(&u("file:///etc/passwd"), None));
    }
}
