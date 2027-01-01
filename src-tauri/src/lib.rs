mod artifacts;
mod collab;
mod commands;
mod computer;
mod drafts;
#[cfg(feature = "e2e")]
pub mod e2e;
mod frame;
mod history;
mod host;
#[cfg(test)]
mod host_tests;
mod made;
mod market;
mod memory;
mod model_context;
mod nets;
mod noproject;
mod omp;
mod omp_setup;
mod ompcfg;
mod open_in;
mod overlays;
mod ownership;
mod pages;
mod perf;
mod plugins;
mod search;
mod sessions;
mod tern;
mod terminal;
mod watch;

use host::Host;
use std::sync::Arc;
use std::time::Duration;
use tauri::Manager;
use tauri_plugin_decorum::WebviewWindowExt;

/// The webview renders model output, and the app has one page: it may never navigate away from
/// its own address. Links open in the user's browser instead (`app/plugins/links.client.ts`).
/// The app's address comes from config, not the webview, which has none before its first load.
/// An artifact page's frame may load its page, once (`Pages::admit`): the guard also runs for
/// frames and can't tell them from the window.
fn navigation_guard<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("navigation-guard")
        .on_navigation(|webview, url| {
            let dev = if tauri::is_dev() { webview.config().build.dev_url.clone() } else { None };
            let allowed = is_app_url(url, dev.as_ref()) || page_token(url).is_some_and(|t| webview.state::<Arc<pages::Pages>>().admit(t));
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

/// The token of an artifact page URL: `artifact://localhost/<token>`, or on Windows
/// `http://artifact.localhost/<token>`.
fn page_token(url: &tauri::Url) -> Option<&str> {
    let ours = match url.scheme() {
        "artifact" => url.host_str() == Some("localhost"),
        "http" | "https" => url.host_str() == Some("artifact.localhost"),
        _ => false,
    };
    ours.then(|| url.path().trim_start_matches('/'))
}

/// The artifact page frame's URL for `token`, as `page_token` reads it.
pub(crate) fn page_url(token: &str) -> String {
    if cfg!(windows) { format!("http://artifact.localhost/{token}") } else { format!("artifact://localhost/{token}") }
}

pub fn run() {
    nets::log_panics();
    let host = Arc::new(Host::default());
    let pages = Arc::new(pages::Pages::default());
    let served = pages.clone();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_decorum::init())
        .plugin(navigation_guard())
        // Artifact pages (plans/ARTIFACTS.md §4). Read off the main thread: a version can mean
        // replaying the session's transcripts.
        .register_asynchronous_uri_scheme_protocol("artifact", move |_ctx, req, responder| {
            let (pages, token) = (served.clone(), req.uri().path().trim_start_matches('/').to_owned());
            tauri::async_runtime::spawn_blocking(move || {
                let s = pages.serve(&token);
                let mut res = tauri::http::Response::builder().status(s.status);
                for (k, v) in s.headers {
                    res = res.header(k, v);
                }
                responder.respond(res.body(s.body).expect("a page response"));
            });
        })
        .manage(host.clone())
        .manage(pages.clone())
        .manage(commands::Runs::default())
        .manage(commands::Watching::default())
        .manage(nets::Alive::default())
        .manage(terminal::Terminals::default())
        .invoke_handler(tauri::generate_handler![
            nets::heartbeat,
            nets::log_error,
            nets::ompi_log,
            nets::store_unreadable,
            tern::tern_place,
            tern::tern_picture,
            tern::tern_blocks,
            computer::computer_permissions,
            computer::computer_open_pane,
            open_in::folder_editors,
            open_in::open_folder,
            terminal::terminal_open,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
            terminal::terminal_busy,
            commands::omp_info,
            commands::omp_blob,
            commands::omp_redetect,
            commands::omp_check_update,
            commands::omp_setup_plan,
            commands::omp_setup_start,
            commands::omp_setup_state,
            commands::omp_setup_stop,
            commands::collab_list,
            commands::collab_link,
            commands::omp_candidates,
            commands::omp_choose,
            commands::omp_models,
            commands::model_context,
            commands::save_model_context,
            commands::omp_usage,
            commands::omp_stats,
            commands::omp_history,
            commands::session_artifacts,
            commands::artifact_read,
            commands::artifact_preview,
            commands::artifact_folder,
            commands::artifact_moves,
            commands::artifact_organize,
            commands::artifact_history,
            commands::artifact_version,
            commands::artifact_save,
            commands::artifact_write,
            commands::artifact_comments,
            commands::artifact_comment,
            commands::artifact_page,
            commands::session_list,
            commands::session_pin,
            commands::session_search,
            commands::session_text,
            commands::storage_report,
            commands::storage_clean,
            commands::session_open,
            commands::session_access,
            commands::session_attach,
            commands::session_detach,
            commands::session_status,
            commands::session_log,
            commands::session_live,
            commands::session_send,
            commands::session_visible,
            commands::session_request,
            commands::session_refresh_file,
            commands::session_close,
            commands::session_delete,
            commands::session_versions,
            commands::plan_read,
            commands::plan_write,
            commands::session_page,
            commands::plan_save,
            commands::palette_read,
            commands::palette_write,
            commands::drafts_load,
            commands::draft_write,
            commands::draft_picture_write,
            commands::draft_picture,
            commands::drafts_bytes,
            commands::drafts_clear,
            commands::scope_set,
            commands::browser_allow,
            commands::workspace_rules_set,
            commands::omp_config_list,
            commands::omp_config_set,
            commands::dir_bytes,
            commands::folders,
            commands::clipboard_files,
            commands::memory_list,
            commands::omp_config_reset,
            commands::omp_auth_key,
            commands::omp_config_options,
            commands::mcp_servers,
            commands::mcp_save,
            commands::mcp_test,
            commands::plugin_list,
            commands::plugin_set_enabled,
            commands::plugin_features,
            commands::plugin_set_features,
            commands::plugin_settings,
            commands::plugin_set_setting,
            commands::plugin_doctor,
            commands::plugin_upgrade,
            commands::plugin_uninstall,
            commands::plugin_search,
            commands::plugin_package,
            commands::plugin_install,
            commands::marketplace_list,
            commands::marketplace_add,
            commands::marketplace_refresh,
            commands::marketplace_remove,
            commands::marketplace_upgrade,
            commands::plugin_updates,
            commands::no_project_root,
            commands::no_project_new,
            commands::missing_folders,
            commands::no_project_files,
            commands::no_project_remove,
            commands::made_root,
            commands::made_read,
            commands::made_link,
            commands::made_remove,
            commands::plugin_view_page,
            perf::perf_config,
            perf::perf_report,
            perf::perf_exit,
            perf::perf_resize,
        ]);
    // Only an installed build updates itself (`app/composables/useUpdater.ts`). A debug build
    // (`tauri dev`, the perf harness) has no app to replace, and its check at launch would put
    // a network call, and maybe a toast, into perf runs.
    #[cfg(not(debug_assertions))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    // The web view's process ended (a page that ate all memory, or killed): the page is reloaded,
    // without what was open on the stage.
    #[cfg(target_os = "macos")]
    let builder = builder.on_web_content_process_terminate(move |webview| {
        let last = pages.last().unwrap_or_else(|| "none".into());
        log::error!("the web view's process ended; last artifact page served: {last}");
        nets::crashed(webview.app_handle());
    });
    let app = builder
        .setup(move |app| {
            // In every build: a built app has no terminal, and the log is what "Copy details"
            // sends along (plans/W26-error-handling.md W26.D3).
            app.handle().plugin(
                tauri_plugin_log::Builder::default()
                    .clear_targets()
                    .targets([
                        tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                        tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir { file_name: Some(nets::LOG_NAME.into()) }),
                    ])
                    .max_file_size(nets::LOG_MAX_BYTES)
                    .level(log::LevelFilter::Info)
                    .build(),
            )?;
            nets::watch(app.handle().clone());
            if let Ok(data) = app.path().app_data_dir() {
                overlays::sweep_stale_runs(&data);
                noproject::sweep_empty(&data);
                let _ = made::root(&data);
                omp::use_choice_file(data.join("omp.json"));
            }
            // omp's pages in ompi's window (plans/W34-browser-pip.md): the socket sessions'
            // omp drives them through, as it would a Tern pane's.
            #[cfg(target_os = "macos")]
            if let Ok(data) = app.path().app_data_dir() {
                let browser = tern::mac::MacHost::new(app.handle().clone());
                app.manage(browser.clone());
                let socket = tern::socket_in(&data);
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = tern::serve(socket, browser).await {
                        log::error!("omp's browser in ompi stopped: {e}");
                    }
                });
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
            // One pass per minute, each its own task: a pass that panics is logged, and the next
            // one still runs.
            let reaper_host = host.clone();
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let mut tick = tokio::time::interval(Duration::from_secs(60));
                loop {
                    tick.tick().await;
                    let (host, handle) = (reaper_host.clone(), handle.clone());
                    if let Err(e) = tauri::async_runtime::spawn(async move { host.reap_idle(&handle).await }).await {
                        log::error!("the idle reaper failed: {e}");
                    }
                }
            });

            // Overlay titlebar with inset traffic lights; `titleBarStyle` is set in tauri.conf.json.
            let main = app.get_webview_window("main").expect("main window");
            main.create_overlay_titlebar()?;
            // Centred in the 44 px top row (plans/W58-shell.md §3.2, plans/W62 §3.1).
            #[cfg(target_os = "macos")]
            main.set_traffic_lights_inset(12.0, 15.0)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|handle, event| {
        // Close every omp stdin so sessions shut down cleanly before the app exits.
        if let tauri::RunEvent::ExitRequested { .. } = event {
            let host = handle.state::<Arc<Host>>().inner().clone();
            tauri::async_runtime::block_on(async { tokio::join!(host.close_all(), omp_setup::stop()) });
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{is_app_url, page_token, page_url};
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

    #[test]
    fn page_urls_round_trip_and_nothing_else_is_a_page() {
        let u = |s: &str| Url::parse(s).unwrap();
        assert_eq!(page_token(&u(&page_url("abc123"))), Some("abc123"));
        assert_eq!(page_token(&u("http://artifact.localhost/t1")), Some("t1"));
        assert_eq!(page_token(&u("artifact://evil/t1")), None);
        assert_eq!(page_token(&u("tauri://localhost/t1")), None);
        assert_eq!(page_token(&u("https://artifact.example.com/t1")), None);
    }
}
