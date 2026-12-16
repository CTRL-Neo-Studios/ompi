//! omp's browser in ompi's window (plans/W34-browser-pip.md). omp drives "browser
//! picture-in-pictures" in a Tern pane through Tern's browser protocol (omp's
//! `tools/browser/tern/wire.ts`): frames of a `u32` LE length and one JSON object over a Unix
//! socket, `{"hello":{}}` answered `{"welcome":{"ops":[…]}}`, then requests
//! `{"id":N,"browser":{"op":…}}` answered `{"id":N,"browser":{"ok":…}}` or `{…,"error":{"kind",
//! "message"}}`. ompi answers it, and starts each session's omp with `TERN_PANE_SOCKET` and
//! `TERN_PANE`, so omp opens its pages as web views in ompi's window, which the user sees and uses.
//!
//! This file is the protocol and the event logs; `mac.rs` is the web views.

use parking_lot::Mutex;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::{mpsc, Notify};

#[cfg(target_os = "macos")]
pub mod mac;

/// The protocol's cap on a frame (omp's `MAX_FRAME_BYTES`).
const MAX_FRAME: usize = 256 << 20;

/// A request ompi can't answer, in the protocol's words: `kind` is one of omp's
/// `PROTOCOL_ERROR_KINDS` (`invalid`, `not_found`, `unsupported`, `js`, `failed`…).
#[derive(Debug, Clone, PartialEq)]
pub struct Fail {
    pub kind: &'static str,
    pub message: String,
}
impl Fail {
    pub fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Fail { kind, message: message.into() }
    }
}
pub type Answer = Result<Value, Fail>;
pub type AnswerFuture = Pin<Box<dyn Future<Output = Answer> + Send>>;

/// What answers browser ops: the web views. `conn` is the omp connection the op came on.
pub trait Host: Send + Sync {
    fn op(&self, conn: u64, req: Value) -> AnswerFuture;
    /// That omp is gone (it ended, or closed the socket): its pages go with it.
    fn gone(&self, conn: u64);
    /// What the welcome lists: `browser`, and the optional capabilities this host has.
    fn ops(&self) -> Vec<&'static str> {
        vec!["browser"]
    }
}

async fn read_frame<R: AsyncRead + Unpin>(r: &mut R) -> std::io::Result<Option<Value>> {
    let mut len = [0u8; 4];
    match r.read_exact(&mut len).await {
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    }
    let n = u32::from_le_bytes(len) as usize;
    if n > MAX_FRAME {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "frame too large"));
    }
    let mut buf = vec![0u8; n];
    r.read_exact(&mut buf).await?;
    serde_json::from_slice(&buf).map(Some).map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))
}

fn frame(v: &Value) -> Vec<u8> {
    let body = serde_json::to_vec(v).expect("a JSON value serializes");
    let mut out = (body.len() as u32).to_le_bytes().to_vec();
    out.extend(body);
    out
}

/// The answer frame for request `id` on channel `kind`.
fn answer(id: &Value, kind: &str, a: Answer) -> Value {
    let body = match a {
        Ok(v) => json!({ "ok": v }),
        Err(f) => json!({ "error": { "kind": f.kind, "message": f.message } }),
    };
    json!({ "id": id, kind: body })
}

static CONNS: AtomicU64 = AtomicU64::new(0);

/// Serve one omp: the greeting, then each request in a task of its own (an `events` read may
/// wait), answers in any order.
pub async fn serve_conn<S: AsyncRead + AsyncWrite + Send + 'static>(stream: S, host: Arc<dyn Host>) {
    let conn = CONNS.fetch_add(1, Ordering::Relaxed) + 1;
    let (mut rd, mut wr) = tokio::io::split(stream);
    let (tx, mut rx) = mpsc::unbounded_channel::<Value>();
    let writer = tokio::spawn(async move {
        while let Some(v) = rx.recv().await {
            if wr.write_all(&frame(&v)).await.is_err() {
                break;
            }
        }
    });
    loop {
        let msg = match read_frame(&mut rd).await {
            Ok(Some(m)) => m,
            Ok(None) => break,
            Err(e) => {
                log::warn!("omp's browser connection {conn}: {e}");
                break;
            }
        };
        if msg.get("hello").is_some() {
            // No `dom` or `console`: omp reads pages with its own page kit and console script,
            // through `eval` and `scripts` (plans/W55-browser-engine.md, W55.D2).
            let _ = tx.send(json!({ "welcome": { "ops": host.ops() } }));
            continue;
        }
        let Some(id) = msg.get("id").cloned() else { continue };
        if let Some(req) = msg.get("browser").cloned() {
            let (tx, host) = (tx.clone(), host.clone());
            tokio::spawn(async move {
                let a = host.op(conn, req).await;
                let _ = tx.send(answer(&id, "browser", a));
            });
        } else if let Some(kind) = ["fork", "stencil"].into_iter().find(|k| msg.get(*k).is_some()) {
            let _ = tx.send(answer(&id, kind, Err(Fail::new("unsupported", "ompi doesn't do this"))));
        }
    }
    host.gone(conn);
    drop(tx);
    let _ = writer.await;
}

/// Listen on `path` (a stale socket file is removed first) for as long as the app runs; new
/// sessions are told about it once it listens.
#[cfg(unix)]
pub async fn serve(path: PathBuf, host: Arc<dyn Host>) -> std::io::Result<()> {
    let _ = std::fs::remove_file(&path);
    let listener = tokio::net::UnixListener::bind(&path)?;
    let _ = SOCKET.set(path);
    loop {
        let (stream, _) = listener.accept().await?;
        tokio::spawn(serve_conn(stream, host.clone()));
    }
}

/// The socket sessions are told about, once the server listens.
static SOCKET: OnceLock<PathBuf> = OnceLock::new();

/// A page's place on screen, in CSS px of the main page.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
pub struct Place {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub radius: f64,
    /// Visible edges (left, top, right, bottom) in window coordinates, independent of page scale.
    pub clip: Option<[f64; 4]>,
}

/// Show omp's page `block` at `place` (the picture-in-picture, the sidebar), or, with none, keep
/// it out of sight, still drawn.
#[tauri::command]
pub async fn tern_place(app: tauri::AppHandle, block: u64, place: Option<Place>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let host = app.state::<Arc<mac::MacHost>>().inner().clone();
        host.place(block, place).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, block, place);
        Err("omp's pages show in ompi on macOS only, for now".into())
    }
}

/// A picture of omp's page `block`, as a data URL: what stands in for it under a menu.
#[tauri::command]
pub async fn tern_picture(app: tauri::AppHandle, block: u64) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let host = app.state::<Arc<mac::MacHost>>().inner().clone();
        host.picture(block).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, block);
        Err("omp's pages show in ompi on macOS only, for now".into())
    }
}

/// omp's pages open now (`block`, `handle`), for a page that just loaded.
#[tauri::command]
pub fn tern_blocks(app: tauri::AppHandle) -> Vec<Value> {
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        app.state::<Arc<mac::MacHost>>().list()
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Vec::new()
    }
}
/// Where the socket goes: under the app's data folder, short enough for a Unix socket's
/// 104-byte limit there.
pub fn socket_in(data: &Path) -> PathBuf {
    data.join("tern.sock")
}

static PANES: AtomicU64 = AtomicU64::new(0);
static BOUND: OnceLock<Mutex<HashMap<u64, u64>>> = OnceLock::new();
fn bound() -> &'static Mutex<HashMap<u64, u64>> {
    BOUND.get_or_init(Default::default)
}

/// The variables that make a new omp open its pages in ompi, and the pane they name; `None`
/// when ompi's browser isn't serving (another platform, or it failed to start).
pub fn pane_env() -> Option<(u64, [(String, String); 2])> {
    let socket = SOCKET.get()?;
    let pane = PANES.fetch_add(1, Ordering::Relaxed) + 1;
    Some((pane, [("TERN_PANE_SOCKET".into(), socket.to_string_lossy().into_owned()), ("TERN_PANE".into(), pane.to_string())]))
}
/// `pane` is session `handle`'s omp: its pages belong to that session.
pub fn bind(pane: u64, handle: u64) {
    bound().lock().insert(pane, handle);
}
pub fn handle_of(pane: u64) -> Option<u64> {
    bound().lock().get(&pane).copied()
}

/// How many events a page keeps for omp to read; older ones are dropped and counted.
const LOG_LIMIT: usize = 2000;

#[derive(Default)]
struct Log {
    events: VecDeque<Value>,
    next: u64,
    dropped: u64,
    notify: Arc<Notify>,
}

/// Each page's events, in order, each with its `seq`; omp reads them from a cursor (`events`).
#[derive(Default)]
pub struct Logs(Mutex<HashMap<u64, Log>>);

impl Logs {
    pub fn open(&self, block: u64) {
        self.0.lock().entry(block).or_default();
    }
    pub fn close(&self, block: u64) {
        if let Some(log) = self.0.lock().remove(&block) {
            log.notify.notify_waiters();
        }
    }
    /// Add an event of `kind` with `fields` (an object) to `block`'s log.
    pub fn push(&self, block: u64, kind: &str, mut fields: Value) {
        let mut all = self.0.lock();
        let Some(log) = all.get_mut(&block) else { return };
        log.next += 1;
        if let Some(o) = fields.as_object_mut() {
            o.insert("seq".into(), json!(log.next));
            o.insert("type".into(), json!(kind));
        }
        log.events.push_back(fields);
        if log.events.len() > LOG_LIMIT {
            log.events.pop_front();
            log.dropped += 1;
        }
        log.notify.notify_waiters();
    }
    /// The events after `after`; with `wait`, waits up to it for one when there are none.
    pub async fn since(&self, block: u64, after: u64, wait: Option<Duration>) -> Answer {
        let notify = {
            let all = self.0.lock();
            let log = all.get(&block).ok_or_else(|| Fail::new("not_found", format!("no browser block {block}")))?;
            log.notify.clone()
        };
        let read = |all: &mut HashMap<u64, Log>| -> Answer {
            let log = all.get_mut(&block).ok_or_else(|| Fail::new("not_found", format!("no browser block {block}")))?;
            let events: Vec<Value> = log.events.iter().filter(|e| e["seq"].as_u64().unwrap_or(0) > after).cloned().collect();
            let dropped = std::mem::take(&mut log.dropped);
            Ok(json!({ "events": events, "next": log.next, "dropped": dropped }))
        };
        let first = read(&mut self.0.lock())?;
        let Some(wait) = wait else { return Ok(first) };
        if !first["events"].as_array().is_some_and(|e| e.is_empty()) {
            return Ok(first);
        }
        let notified = notify.notified();
        tokio::pin!(notified);
        // An event pushed between the read and here is caught by the second read.
        notified.as_mut().enable();
        let again = read(&mut self.0.lock())?;
        if !again["events"].as_array().is_some_and(|e| e.is_empty()) {
            return Ok(again);
        }
        let _ = tokio::time::timeout(wait, notified).await;
        read(&mut self.0.lock())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Echo;
    impl Host for Echo {
        fn op(&self, _conn: u64, req: Value) -> AnswerFuture {
            Box::pin(async move {
                match req["op"].as_str() {
                    Some("open") => Ok(json!({ "block": 7 })),
                    _ => Err(Fail::new("unsupported", "no")),
                }
            })
        }
        fn gone(&self, _conn: u64) {}
    }

    async fn send<W: AsyncWrite + Unpin>(w: &mut W, v: Value) {
        w.write_all(&frame(&v)).await.unwrap();
    }

    #[tokio::test]
    async fn greets_then_answers_each_kind_by_id() {
        let (ours, theirs) = tokio::io::duplex(1 << 16);
        tokio::spawn(serve_conn(theirs, Arc::new(Echo)));
        let (mut rd, mut wr) = tokio::io::split(ours);
        send(&mut wr, json!({ "hello": {} })).await;
        assert_eq!(read_frame(&mut rd).await.unwrap().unwrap(), json!({ "welcome": { "ops": ["browser"] } }));
        send(&mut wr, json!({ "id": 1, "browser": { "op": "open", "owner": 3 } })).await;
        assert_eq!(read_frame(&mut rd).await.unwrap().unwrap(), json!({ "id": 1, "browser": { "ok": { "block": 7 } } }));
        send(&mut wr, json!({ "id": 2, "browser": { "op": "pdf" } })).await;
        assert_eq!(read_frame(&mut rd).await.unwrap().unwrap(), json!({ "id": 2, "browser": { "error": { "kind": "unsupported", "message": "no" } } }));
        send(&mut wr, json!({ "id": 3, "fork": { "block": 1 } })).await;
        assert_eq!(read_frame(&mut rd).await.unwrap().unwrap()["fork"]["error"]["kind"], "unsupported");
    }

    #[tokio::test]
    async fn events_from_a_cursor_and_a_wait_that_an_event_ends() {
        let logs = Arc::new(Logs::default());
        logs.open(1);
        logs.push(1, "committed", json!({ "url": "about:blank" }));
        logs.push(1, "loaded", json!({ "url": "about:blank" }));
        let all = logs.since(1, 0, None).await.unwrap();
        assert_eq!(all["next"], 2);
        assert_eq!(all["events"][1], json!({ "url": "about:blank", "seq": 2, "type": "loaded" }));
        assert_eq!(logs.since(1, 2, None).await.unwrap()["events"], json!([]));
        let waiting = { let logs = logs.clone(); tokio::spawn(async move { logs.since(1, 2, Some(Duration::from_secs(5))).await }) };
        tokio::time::sleep(Duration::from_millis(20)).await;
        logs.push(1, "title", json!({ "title": "Example" }));
        let got = waiting.await.unwrap().unwrap();
        assert_eq!(got["events"][0]["title"], "Example");
        assert_eq!(logs.since(9, 0, None).await.unwrap_err().kind, "not_found");
    }
}
