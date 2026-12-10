//! What catches failures nothing else does (plans/W26-error-handling.md §3.2): the page's
//! heartbeat and what the host does when it stops, the reload after the web view's process ends,
//! the log the page writes to, and panics.

use parking_lot::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// How long the page may go without a beat, while the window is in front, before the host asks.
/// The page beats every 2 s (`app/plugins/errors.client.ts`).
const SILENT_FOR: Duration = Duration::from_secs(10);
/// The web view's process ending twice within this is not reloaded again without asking.
const CRASH_AGAIN: Duration = Duration::from_secs(30);
/// The log file, in the app's log folder, and the most of it kept.
pub const LOG_NAME: &str = "ompi";
pub const LOG_MAX_BYTES: u128 = 2_000_000;

#[derive(Default)]
pub struct Alive(Mutex<Beat>);

#[derive(Default)]
struct Beat {
    /// The page's last beat: none until it has loaded, and none again while it reloads.
    last: Option<Instant>,
    /// The window was in front at the last check. A window behind others may have its timers
    /// slowed, so the clock starts again when it comes to the front.
    front: bool,
    /// The user is being asked; no second dialog until they answer.
    asking: bool,
    /// When the host last reloaded the page because its process ended.
    crashed: Option<Instant>,
}

#[tauri::command]
pub fn heartbeat(alive: tauri::State<'_, Alive>) {
    alive.0.lock().last = Some(Instant::now());
}

/// An error the page writes to the log: one the user needn't see, or one nothing caught.
#[tauri::command]
pub fn log_error(message: String) {
    let cut = message.char_indices().nth(8000).map_or(message.as_str(), |(i, _)| &message[..i]);
    log::error!(target: "page", "{cut}");
}

#[derive(serde::Serialize)]
pub struct LogFile {
    path: String,
    /// The last lines, for "Copy details".
    tail: String,
}

#[tauri::command]
pub fn ompi_log(app: AppHandle) -> Result<LogFile, String> {
    let path = app.path().app_log_dir().map_err(|e| e.to_string())?.join(format!("{LOG_NAME}.log"));
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let lines: Vec<&str> = text.lines().collect();
    let tail = lines[lines.len().saturating_sub(200)..].join("\n");
    Ok(LogFile { path: path.to_string_lossy().into_owned(), tail })
}

/// The error reading one of ompi's stores, when its file is there but can't be read: the store
/// plugin would start it empty and its next save would write over the file (W26.D7).
#[tauri::command]
pub fn store_unreadable(app: AppHandle, name: String) -> Option<String> {
    if name.contains(['/', '\\']) || name.starts_with('.') {
        return Some(format!("{name} isn't a store's name"));
    }
    unreadable(&app.path().app_data_dir().ok()?.join(&name))
}

/// Why the JSON file at `path` can't be read; none when it reads or isn't there.
fn unreadable(path: &std::path::Path) -> Option<String> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return None,
        Err(e) => return Some(format!("{}: {e}", path.display())),
    };
    serde_json::from_slice::<serde_json::Value>(&bytes).err().map(|e| format!("{}: {e}", path.display()))
}

/// Panics go to the log as well as stderr; a built app has no terminal.
pub fn log_panics() {
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log::error!("panic: {info}");
        before(info);
    }));
}

/// Watch the page's beat. A page silent for `SILENT_FOR` while the window is in front is frozen:
/// the host asks whether to reload it. Sessions keep running across a reload and are reattached.
pub fn watch<R: Runtime>(app: AppHandle<R>) {
    tauri::async_runtime::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(2));
        loop {
            tick.tick().await;
            let Some(main) = app.get_webview_window("main") else { continue };
            let front = main.is_focused().unwrap_or(false) && !main.is_minimized().unwrap_or(true);
            let silent = with_beat(&app, |b| {
                if front && !b.front {
                    b.last = b.last.map(|_| Instant::now());
                }
                b.front = front;
                let silent = front && !b.asking && b.last.is_some_and(|t| t.elapsed() > SILENT_FOR);
                b.asking |= silent;
                silent
            });
            if silent {
                log::error!("the page hasn't answered for {} s", SILENT_FOR.as_secs());
                ask_reload(&app, main, "ompi's window has stopped responding.");
            }
        }
    });
}

/// The web view's process ended (out of memory, or killed): reload the page. A second end soon
/// after is asked about instead, so a page that keeps ending doesn't reload in a loop.
pub fn crashed<R: Runtime>(app: &AppHandle<R>) {
    let Some(main) = app.get_webview_window("main") else { return };
    let again = with_beat(app, |b| {
        let again = b.crashed.is_some_and(|t| t.elapsed() < CRASH_AGAIN);
        b.crashed = Some(Instant::now());
        again
    });
    if again {
        ask_reload(app, main, "ompi's window stopped again.");
    } else {
        reload(app, &main);
    }
}

fn ask_reload<R: Runtime>(app: &AppHandle<R>, main: WebviewWindow<R>, what: &str) {
    with_beat(app, |b| b.asking = true);
    let handle = app.clone();
    app.dialog()
        .message(format!("{what} Reload it? Your sessions keep running."))
        .title("ompi isn't responding")
        .kind(MessageDialogKind::Warning)
        .parent(&main)
        .buttons(MessageDialogButtons::OkCancelCustom("Reload".into(), "Wait".into()))
        .show(move |yes| {
            if yes {
                reload(&handle, &main);
            } else {
                // Wait: ask again after another stretch of silence.
                with_beat(&handle, |b| b.last = b.last.map(|_| Instant::now()));
            }
            with_beat(&handle, |b| b.asking = false);
        });
}

fn reload<R: Runtime>(app: &AppHandle<R>, main: &WebviewWindow<R>) {
    log::warn!("reloading the page");
    // The page that loads beats again; until then it isn't watched.
    with_beat(app, |b| b.last = None);
    if let Err(e) = main.reload() {
        log::error!("couldn't reload the page: {e}");
    }
}

fn with_beat<R: Runtime, T>(app: &AppHandle<R>, f: impl FnOnce(&mut Beat) -> T) -> T {
    let alive = app.state::<Alive>();
    let mut b = alive.0.lock();
    f(&mut b)
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_store_file_reads_or_says_why() {
        let dir = std::env::temp_dir().join(format!("ompi-nets-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (good, bad) = (dir.join("good.json"), dir.join("bad.json"));
        std::fs::write(&good, r#"{"tabs":[]}"#).unwrap();
        std::fs::write(&bad, "{broken").unwrap();
        assert_eq!(super::unreadable(&good), None);
        assert_eq!(super::unreadable(&dir.join("missing.json")), None, "a store not written yet is fine");
        assert!(super::unreadable(&bad).is_some_and(|e| e.contains("bad.json")));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
