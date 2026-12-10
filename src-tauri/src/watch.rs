//! Keeps the session index current: watches omp's session store and reports which session
//! files appeared, changed or went away, so sessions created or renamed in the omp TUI show up
//! in ompi without a manual refresh.

use crate::sessions::{self, SessionMeta};
use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;

/// Changes are collected this long before they are reported: a streaming session appends to
/// its file many times a second, and each report rereads the file's head.
const SETTLE: Duration = Duration::from_millis(400);

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionsChanged {
    pub upserted: Vec<SessionMeta>,
    pub removed: Vec<String>,
}

pub type Sink = Arc<dyn Fn(SessionsChanged) + Send + Sync>;

/// Watch `agent_dir`'s session store until the returned watcher is dropped.
pub fn start(agent_dir: &str, sink: Sink) -> Result<notify::RecommendedWatcher, String> {
    let root = sessions::root(agent_dir);
    std::fs::create_dir_all(&root).map_err(|e| format!("{}: {e}", root.display()))?;
    let real = root.canonicalize().map_err(|e| format!("{}: {e}", root.display()))?;
    let (tx, rx) = mpsc::unbounded_channel::<PathBuf>();
    // The OS reports resolved paths (`/private/var/…` for `/var/…`); the list and omp name files
    // under the store's own path, so the reports are put back under it to match them.
    let (watched, own) = (real.clone(), root.clone());
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(ev) = res {
            for p in ev.paths {
                let _ = tx.send(p.strip_prefix(&watched).map_or(p.clone(), |rest| own.join(rest)));
            }
        }
    })
    .map_err(|e| format!("session watcher: {e}"))?;
    watcher.watch(&real, RecursiveMode::Recursive).map_err(|e| format!("session watcher: {e}"))?;
    tauri::async_runtime::spawn(report(root, rx, sink));
    Ok(watcher)
}

async fn report(root: PathBuf, mut rx: mpsc::UnboundedReceiver<PathBuf>, sink: Sink) {
    while let Some(first) = rx.recv().await {
        let mut paths = BTreeSet::from([first]);
        let deadline = tokio::time::Instant::now() + SETTLE;
        while let Ok(Some(p)) = tokio::time::timeout_at(deadline, rx.recv()).await {
            paths.insert(p);
        }
        let root = root.clone();
        let changed = tokio::task::spawn_blocking(move || changes(&root, paths)).await.unwrap_or_default();
        if !changed.upserted.is_empty() || !changed.removed.is_empty() {
            sink(changed);
        }
    }
}

/// What the touched paths mean for the index. Only `.jsonl` files directly inside a project
/// folder are sessions; subagent files and artifact folders below them are not.
pub fn changes(root: &Path, paths: impl IntoIterator<Item = PathBuf>) -> SessionsChanged {
    let mut out = SessionsChanged::default();
    for p in paths {
        if p.extension().is_none_or(|e| e != "jsonl") || p.parent().and_then(Path::parent) != Some(root) {
            continue;
        }
        match sessions::read_meta(&p) {
            Some(meta) if meta.title.is_some() => out.upserted.push(meta),
            // Gone, or not readable yet (omp writes the header with its first entry).
            None if !p.exists() => out.removed.push(p.to_string_lossy().into_owned()),
            // Nothing asked in it yet: not listed until something is (`sessions::list`).
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_session_files_in_project_folders_count() {
        let dir = std::env::temp_dir().join(format!("ompi-watch-{}", std::process::id()));
        let project = dir.join("proj");
        std::fs::create_dir_all(project.join("s1")).unwrap();
        let header = "{\"type\":\"session\",\"id\":\"s1\",\"timestamp\":\"t\",\"cwd\":\"/p\"}\n{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"hi\"}}";
        std::fs::write(project.join("s1.jsonl"), format!("{header}\n")).unwrap();
        std::fs::write(project.join("s1/sub.jsonl"), format!("{header}\n")).unwrap();
        std::fs::write(project.join("empty.jsonl"), "").unwrap();
        let root = dir.canonicalize().unwrap();
        let p = root.join("proj");
        let c = changes(&root, [p.join("s1.jsonl"), p.join("s1/sub.jsonl"), p.join("notes.txt"), p.join("gone.jsonl"), p.join("empty.jsonl")]);
        assert_eq!(c.upserted.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["s1"]);
        assert_eq!(c.removed, [p.join("gone.jsonl").to_string_lossy().into_owned()]);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

#[cfg(test)]
mod live_tests {
    use super::*;

    #[test]
    fn reports_a_new_session_file() {
        let dir = std::env::temp_dir().join(format!("ompi-watch-live-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("sessions/proj")).unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let sink: Sink = Arc::new(move |c| {
            let _ = tx.send(c);
        });
        let _w = start(dir.to_str().unwrap(), sink).unwrap();
        std::thread::sleep(Duration::from_millis(300));
        let header = r#"{"type":"session","id":"n1","timestamp":"t","cwd":"/p"}"#;
        let ask = r#"{"type":"message","message":{"role":"user","content":"hi"}}"#;
        std::fs::write(dir.join("sessions/proj/n1.jsonl"), format!("{header}\n{ask}\n")).unwrap();
        let c = rx.recv_timeout(Duration::from_secs(5)).expect("a report");
        assert_eq!(c.upserted[0].id, "n1");
        // Under the store's path as given, not as the OS resolves it (`/private/var/…` on macOS).
        assert!(c.upserted[0].file.starts_with(dir.to_str().unwrap()), "{}", c.upserted[0].file);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
