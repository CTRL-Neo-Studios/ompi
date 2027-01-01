//! One `omp --mode rpc-ui` process per open session. Rust owns the processes so they
//! survive webview reloads; unanswered dialogs are kept and replayed when a tab attaches.

use crate::frame::{Head, Reassembler, Step, MAX_REASSEMBLED};
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::value::RawValue;
use std::collections::{HashMap, VecDeque};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter};
use std::path::{Path, PathBuf};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use tokio::sync::{mpsc, oneshot, watch};

const STDERR_TAIL: usize = 200;
const STARTUP_TIMEOUT: Duration = Duration::from_secs(60);
const IDLE_REAP_AFTER: Duration = Duration::from_secs(10 * 60);
const SHUTDOWN_GRACE: Duration = Duration::from_secs(5);
/// How long a request waits for omp's response unless the caller asks for longer.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);

/// Dialog methods that block omp until the host answers.
/// `form` is how omp 19 asks its questions; `ask` is the older method, kept for older bridges.
const BLOCKING_METHODS: &[&str] = &["select", "confirm", "input", "editor", "ask", "form"];
const APPROVAL_NOTE: &str = "ompi-approval:";
const MAX_APPROVAL_TAGS: usize = 32;

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Starting,
    Idle,
    Streaming,
    Exited,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub handle: u64,
    pub phase: Phase,
    pub needs_input: bool,
    pub session_file: Option<String>,
    pub exit: Option<String>,
}

/// Where status changes go. The app emits `omp:status`; tests collect them.
pub trait Events: Send + Sync {
    fn status(&self, s: Status);
}

impl Events for AppHandle {
    fn status(&self, s: Status) {
        let _ = self.emit("omp:status", s);
    }
}

pub struct SpawnArgs {
    /// The omp executable and the environment it runs in (from discovery, or a fake in tests).
    pub program: PathBuf,
    pub omp_version: String,
    pub env: HashMap<String, String>,
    /// Stable per-tab key from the webview. A reloaded webview reattaches to the process it
    /// already owns instead of spawning a duplicate omp for the same tab.
    pub key: String,
    pub cwd: String,
    pub resume: Option<String>,
    /// Only on the one launch creating a copy; `key` is its new session id.
    pub fork: Option<String>,
    pub model: Option<String>,
    /// `--api-key` for `model`'s provider (see `OpenArgs::api_key`).
    pub api_key: Option<String>,
    pub extra_dirs: Vec<String>,
    pub configs: Vec<String>,
    pub extensions: Vec<String>,
    /// Per-process files the host deletes when the process is gone (the session's run overlay).
    pub owned_files: Vec<PathBuf>,
}

struct Proc {
    key: String,
    omp_version: String,
    supports_bash_exclude_from_context: bool,
    session_id: Option<String>,
    stdin: mpsc::UnboundedSender<String>,
    pending: HashMap<String, oneshot::Sender<Box<RawValue>>>,
    /// A duplicate reads this writer's saved revision without accepting mutations or closing it.
    snapshot: Arc<tokio::sync::Mutex<()>>,
    dialogs: Vec<(String, String)>,
    /// The bridge's notes on approvals about to open, `(title, tag)`, oldest first. Each tags the
    /// next `select` with that title. Capped: a note whose dialog never opens must not pile up.
    approval_tags: VecDeque<(String, serde_json::Value)>,
    status_frames: HashMap<String, String>,
    channel: Option<Channel<InvokeResponseBody>>,
    phase: Phase,
    session_file: Option<String>,
    stderr: VecDeque<String>,
    /// Resolves (by being dropped) once stderr is drained, so the exit message has the tail.
    stderr_done: Option<oneshot::Receiver<()>>,
    /// Shown in the UI. Only hidden, idle sessions are reaped.
    visible: bool,
    /// omp said `session_settled`: the run is over and nothing is queued or scheduled. A session
    /// whose agent yielded but still has background work is idle but not settled.
    settled: bool,
    settled_since: Instant,
    exit: Option<String>,
    /// Why ompi stopped omp itself, said first: omp's stderr after it can be long (a stack
    /// trace from the broken pipe) and would push it out of the tail.
    stopped_by: Option<String>,
    owned_files: Vec<std::path::PathBuf>,
}

#[derive(Default)]
pub struct Host {
    next: AtomicU64,
    procs: Mutex<HashMap<u64, Proc>>,
    children: Mutex<HashMap<u64, Child>>,
    /// One open at a time per key, so concurrent opens of a tab cannot spawn two processes.
    opening: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// Session files whose omp is shutting down, set to `true` once it has exited. omp writes a
    /// copy of a session (a new file whose `parentSession` is the old id) when it resumes a file
    /// another process still holds, so a reopen waits for the old process first.
    closing: Mutex<HashMap<String, Arc<watch::Sender<bool>>>>,
}

impl Host {
    /// Every running process by key, for a reloaded webview to reattach its tabs and close
    /// processes no tab owns any more.
    pub fn live(&self) -> Vec<(String, u64)> {
        let mut out: Vec<_> = self.procs.lock().iter().filter(|(_, p)| p.phase != Phase::Exited).map(|(h, p)| (p.key.clone(), *h)).collect();
        out.sort_by_key(|(_, h)| *h);
        out
    }

    pub fn owner(&self, id: &str) -> Option<String> {
        self.procs.lock().values().find(|p| p.phase != Phase::Exited && p.session_id.as_deref() == Some(id)).map(|p| p.key.clone())
    }

    pub fn omp_version(&self, handle: u64) -> Option<String> {
        self.procs.lock().get(&handle).map(|p| p.omp_version.clone())
    }

    pub fn supports_bash_exclude_from_context(&self, handle: u64) -> bool {
        self.procs.lock().get(&handle).is_some_and(|p| p.supports_bash_exclude_from_context)
    }

    /// Serialize session opens across tab keys, including aliases of a file. The process gate
    /// below still handles new sessions, which don't have a saved identity.
    pub async fn reserve(&self, id: &str) -> tokio::sync::OwnedMutexGuard<()> {
        self.session_gate(id).lock_owned().await
    }

    fn session_gate(&self, id: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut gates = self.opening.lock();
        gates.retain(|_, g| Arc::strong_count(g) > 1);
        gates.entry(format!("session:{id}")).or_default().clone()
    }

    pub(crate) fn try_reserve(&self, id: &str) -> Result<tokio::sync::OwnedMutexGuard<()>, String> {
        self.session_gate(id).try_lock_owned().map_err(|_| "This session is already being opened or duplicated.".into())
    }

    pub(crate) fn hold_idle(&self, handle: u64) -> Result<tokio::sync::OwnedMutexGuard<()>, String> {
        let mut procs = self.procs.lock();
        let p = live(&mut procs, handle)?;
        if p.phase != Phase::Idle || !p.settled || !p.dialogs.is_empty() || !p.pending.is_empty() {
            return Err("Wait for this session to finish its pending work before duplicating it.".into());
        }
        p.snapshot.clone().try_lock_owned().map_err(|_| "This session is closing or being duplicated.".into())
    }

    /// The running process opened under `key`, if any.
    pub fn live_handle(&self, key: &str) -> Option<u64> {
        self.procs.lock().iter().find(|(_, p)| p.key == key && p.phase != Phase::Exited).map(|(h, _)| *h)
    }

    #[cfg(test)]
    pub fn key_of(&self, handle: u64) -> Option<String> {
        self.procs.lock().get(&handle).map(|p| p.key.clone())
    }

    pub async fn open(self: &Arc<Self>, events: Arc<dyn Events>, args: SpawnArgs) -> Result<u64, String> {
        let gate = self.opening.lock().entry(args.key.clone()).or_default().clone();
        let _held = gate.lock().await;
        let res = self.open_locked(events, args).await;
        drop(_held);
        // Forget the gate once nobody else is waiting on it.
        self.opening.lock().retain(|_, g| Arc::strong_count(g) > 1);
        res
    }

    async fn open_locked(self: &Arc<Self>, events: Arc<dyn Events>, args: SpawnArgs) -> Result<u64, String> {
        // A webview reload (dev HMR, crash recovery) re-opens its tabs: hand back the live process.
        if let Some(handle) = self.live_handle(&args.key) {
            return Ok(handle);
        }
        if let Some(file) = &args.resume {
            self.wait_closed(file).await;
        }
        // Only the caller knows whether a file was ever written. A missing saved file must
        // fail, even if it disappeared between checking the lease and launching omp.
        let resume = args.resume.as_deref();
        let mut cmd = crate::omp::command(&args.program);
        cmd.args(["--mode", "rpc-ui"]);
        if let Some(f) = resume {
            cmd.args(["--resume", f]);
        }
        if let Some(f) = &args.fork {
            cmd.args(["--fork", f, "--session-id", &args.key]);
        }
        // With `--resume`, an explicit model replaces the session's own: how a session whose
        // model omp can no longer restore is opened again.
        if let Some(m) = &args.model {
            cmd.args(["--model", m]);
        }
        if let Some(k) = &args.api_key {
            cmd.args(["--api-key", k]);
        }
        // A folder that can't be found is left out: omp would keep it as a workspace folder. The
        // bridge says so in the conversation (plans/W56-projects.md §3.2).
        for d in args.extra_dirs.iter().filter(|d| Path::new(d).is_dir()) {
            cmd.args(["--add-dir", d]);
        }
        for c in &args.configs {
            cmd.args(["--config", c]);
        }
        for e in &args.extensions {
            cmd.args(["-e", e]);
        }
        cmd.current_dir(&args.cwd)
            .env_clear()
            .envs(&args.env)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        let mut child = cmd.spawn().map_err(|e| format!("failed to start omp: {e}"))?;

        let handle = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let (tx, rx) = mpsc::unbounded_channel::<String>();
        let stdout = child.stdout.take().expect("piped stdout");
        let stderr = child.stderr.take().expect("piped stderr");
        let stdin = child.stdin.take().expect("piped stdin");
        let (stderr_tx, stderr_rx) = oneshot::channel::<()>();
        self.procs.lock().insert(
            handle,
            Proc {
                key: args.key.clone(),
                omp_version: args.omp_version,
                supports_bash_exclude_from_context: false,
                session_id: None,
                stdin: tx,
                pending: HashMap::new(),
                snapshot: Arc::default(),
                dialogs: Vec::new(),
                approval_tags: VecDeque::new(),
                status_frames: HashMap::new(),
                channel: None,
                phase: Phase::Starting,
                session_file: resume.map(str::to_owned),
                stderr: VecDeque::new(),
                stderr_done: Some(stderr_rx),
                visible: false,
                settled: true,
                settled_since: Instant::now(),
                exit: None,
                stopped_by: None,
                owned_files: args.owned_files.clone(),
            },
        );
        self.children.lock().insert(handle, child);

        let (ready_tx, ready_rx) = oneshot::channel();
        tokio::spawn(write_loop(stdin, rx));
        // A reader that panics reads nothing more, and `on_exit` never runs: omp is stopped and
        // its session marked ended with the reason, instead of every request waiting out 60 s.
        let reader = tokio::spawn(self.clone().read_loop(events.clone(), handle, stdout, ready_tx));
        let host = self.clone();
        let ev = events.clone();
        tokio::spawn(async move {
            let Err(e) = reader.await else { return };
            log::error!("omp[{handle}] reader failed: {e}");
            if let Some(p) = host.procs.lock().get_mut(&handle) {
                p.stopped_by = Some(format!("ompi stopped reading omp's output: {e}"));
            }
            let pid = host.children.lock().get(&handle).and_then(Child::id);
            crate::omp::end_tree(pid).await;
            if let Some(c) = host.children.lock().get_mut(&handle) {
                let _ = c.start_kill();
            }
            host.on_exit(&*ev, handle).await;
        });
        tokio::spawn(self.clone().stderr_loop(handle, stderr, stderr_tx));

        let ready = match tokio::time::timeout(STARTUP_TIMEOUT, ready_rx).await {
            Ok(Ok(())) => Ok(()),
            Ok(Err(_)) => Err("omp exited before it was ready".to_string()),
            Err(_) => Err("omp did not become ready within 60 s".to_string()),
        };
        if let Err(msg) = ready {
            return Err(self.fail(handle, msg));
        }
        for (cmd, what) in [
            (r#"{"type":"negotiate_protocol","protocolVersion":2}"#, "negotiate protocol v2"),
            (r#"{"type":"set_event_filter","events":null,"messageUpdates":"delta"}"#, "enable delta updates"),
            (r#"{"type":"set_ask_dialog","enabled":true}"#, "enable ask dialogs"),
        ] {
            let reply = self.request(handle, cmd.to_string()).await.map_err(|e| self.fail(handle, e))?;
            if !is_success(&reply) {
                return Err(self.fail(handle, format!("omp refused to {what}: {}", reply.get())));
            }
        }
        self.refresh_session_file(&*events, handle).await;
        self.set_phase(&*events, handle, Phase::Idle);
        Ok(handle)
    }

    /// Kill a process that failed to start and return the message with its stderr tail.
    fn fail(&self, handle: u64, msg: String) -> String {
        let tail = self.stderr_tail(handle);
        if let Some(p) = self.procs.lock().remove(&handle) {
            remove_files(&p.owned_files);
        }
        if let Some(mut c) = self.children.lock().remove(&handle) {
            tokio::spawn(async move { crate::omp::kill(&mut c).await });
        }
        if tail.is_empty() { msg } else { format!("{msg}\n\n{tail}") }
    }

    /// Send a command and wait up to [`REQUEST_TIMEOUT`] for its response frame.
    pub async fn request(&self, handle: u64, cmd: String) -> Result<Box<RawValue>, String> {
        self.request_within(handle, cmd, REQUEST_TIMEOUT).await
    }

    /// Send a command and wait for its response frame. The host assigns the id.
    pub async fn request_within(&self, handle: u64, mut cmd: String, timeout: Duration) -> Result<Box<RawValue>, String> {
        let id = format!("h{}", self.next.fetch_add(1, Ordering::Relaxed));
        let kind = command_type(&cmd);
        let (tx, rx) = oneshot::channel();
        {
            let mut procs = self.procs.lock();
            let p = live(&mut procs, handle)?;
            if !kind.starts_with("get_") && p.snapshot.try_lock().is_err() {
                return Err("Wait for this session to finish duplicating.".into());
            }
            insert_id(&mut cmd, &id)?;
            p.pending.insert(id.clone(), tx);
            p.stdin.send(cmd).map_err(|_| "session process stdin is closed")?;
        }
        match tokio::time::timeout(timeout, rx).await {
            Ok(r) => r.map_err(|_| "session process exited before replying".to_string()),
            Err(_) => {
                if let Some(p) = self.procs.lock().get_mut(&handle) {
                    p.pending.remove(&id);
                }
                Err(format!("omp did not answer {kind} within {} s", timeout.as_secs()))
            }
        }
    }

    /// Fire-and-forget write: dialog answers, and commands whose replies the webview correlates.
    pub fn send(&self, handle: u64, frame: String) -> Result<(), String> {
        let mut procs = self.procs.lock();
        let p = live(&mut procs, handle)?;
        if p.snapshot.try_lock().is_err() {
            return Err("Wait for this session to finish duplicating.".into());
        }
        if let Some(id) = dialog_response_id(&frame) {
            // omp can cancel a pending approval before the webview sees the switch.
            let Some(index) = p.dialogs.iter().position(|(d, _)| d == &id) else {
                return Err("This request is no longer waiting for an answer.".into());
            };
            p.dialogs.remove(index);
        }
        p.stdin.send(frame).map_err(|_| "session process stdin is closed".to_string())
    }

    /// Attach a webview channel. Replays status chips and any unanswered dialogs.
    pub fn attach(&self, handle: u64, channel: Channel<InvokeResponseBody>) -> Result<(), String> {
        let mut procs = self.procs.lock();
        let p = procs.get_mut(&handle).ok_or("session process is gone")?;
        for raw in p.status_frames.values().chain(p.dialogs.iter().map(|(_, raw)| raw)) {
            let _ = channel.send(InvokeResponseBody::Json(raw.clone()));
        }
        p.channel = Some(channel);
        p.visible = true;
        Ok(())
    }

    pub fn detach(&self, handle: u64) {
        if let Some(p) = self.procs.lock().get_mut(&handle) {
            p.channel = None;
        }
        self.set_visible(handle, false);
    }

    /// The UI shows or hides a session. Frames keep flowing either way; hidden idle sessions
    /// are stopped by the reaper and resumed from their file when shown again.
    pub fn set_visible(&self, handle: u64, visible: bool) {
        if let Some(p) = self.procs.lock().get_mut(&handle) {
            if p.visible && !visible {
                p.settled_since = Instant::now();
            }
            p.visible = visible;
        }
    }

    pub fn status(&self, handle: u64) -> Option<Status> {
        self.procs.lock().get(&handle).map(|p| snapshot(handle, p))
    }

    pub fn stderr_tail(&self, handle: u64) -> String {
        self.procs.lock().get(&handle).map(|p| p.stderr.iter().map(String::as_str).collect()).unwrap_or_default()
    }

    /// Re-read `get_state.sessionFile`; `new_session` and `fork` move a process to another file.
    pub async fn refresh_session_file(&self, events: &dyn Events, handle: u64) {
        let Ok(raw) = self.request(handle, r#"{"type":"get_state"}"#.into()).await else { return };
        let Some(data) = session_identity(&raw) else { return };
        let file = data.session_file;
        let status = {
            let mut procs = self.procs.lock();
            let Some(p) = procs.get_mut(&handle) else { return };
            p.session_id = data.session_id;
            if p.session_file == file {
                return;
            }
            p.session_file = file;
            snapshot(handle, p)
        };
        events.status(status);
    }

    /// Close stdin: omp rejects pending dialogs, drains accepted commands and exits 0. Until it
    /// has, its session file is marked closing (`wait_closed`).
    pub async fn close(&self, handle: u64) {
        let gate = self.procs.lock().get(&handle).map(|p| p.snapshot.clone());
        let Some(gate) = gate else { return };
        let _guard = gate.lock().await;
        // omp names a new session's file only once it has written one, after the first turn, so
        // the file may be unknown here: ask, briefly, so a reopen can wait for this process.
        let unknown = self.procs.lock().get(&handle).is_some_and(|p| p.session_file.is_none() && p.phase != Phase::Exited);
        let asked = if unknown {
            self.request_within(handle, r#"{"type":"get_state"}"#.into(), Duration::from_secs(2)).await.ok().and_then(|raw| session_identity(&raw)?.session_file)
        } else {
            None
        };
        let file = self.procs.lock().remove(&handle).and_then(|p| {
            remove_files(&p.owned_files);
            p.session_file.or(asked)
        });
        let child = self.children.lock().remove(&handle);
        let Some(child) = child else { return };
        let mark = file.map(|f| {
            let tx = Arc::new(watch::Sender::new(false));
            self.closing.lock().insert(file_key(&f), tx.clone());
            (file_key(&f), tx)
        });
        wait_or_kill(child).await;
        if let Some((key, tx)) = mark {
            tx.send_replace(true);
            let mut closing = self.closing.lock();
            if closing.get(&key).is_some_and(|t| Arc::ptr_eq(t, &tx)) {
                closing.remove(&key);
            }
        }
    }

    /// Wait for the process closing `file`, if any, to exit. Bounded: `wait_or_kill` ends it
    /// within the shutdown grace.
    pub(crate) async fn wait_closed(&self, file: &str) {
        let Some(mut rx) = self.closing.lock().get(&file_key(file)).map(|tx| tx.subscribe()) else { return };
        let _ = tokio::time::timeout(SHUTDOWN_GRACE + Duration::from_secs(2), rx.wait_for(|done| *done)).await;
    }

    /// App shutdown: drop every stdin at once, then wait for all children concurrently.
    pub async fn close_all(&self) {
        for (_, p) in self.procs.lock().drain() {
            remove_files(&p.owned_files);
        }
        let children: Vec<Child> = self.children.lock().drain().map(|(_, c)| c).collect();
        let mut set = tokio::task::JoinSet::new();
        for c in children {
            set.spawn(wait_or_kill(c));
        }
        while set.join_next().await.is_some() {}
    }

    /// Stop processes that are settled, dialog-free and hidden for a while.
    pub async fn reap_idle(&self, events: &dyn Events) {
        self.reap_idle_after(events, IDLE_REAP_AFTER).await;
    }

    pub(crate) async fn reap_idle_after(&self, events: &dyn Events, after: Duration) {
        let stale: Vec<u64> = self
            .procs
            .lock()
            .iter()
            .filter(|(_, p)| !p.visible && p.settled && p.phase == Phase::Idle && p.dialogs.is_empty() && p.settled_since.elapsed() >= after && p.snapshot.try_lock().is_ok())
            .map(|(h, _)| *h)
            .collect();
        for h in stale {
            self.close(h).await;
            let status = Status { handle: h, phase: Phase::Exited, needs_input: false, session_file: None, exit: Some("stopped while idle".into()) };
            events.status(status);
        }
    }

    fn set_phase(&self, events: &dyn Events, handle: u64, phase: Phase) {
        let status = {
            let mut procs = self.procs.lock();
            let Some(p) = procs.get_mut(&handle) else { return };
            if p.phase == phase {
                return;
            }
            p.phase = phase;
            if phase == Phase::Idle {
                p.settled_since = Instant::now();
            }
            snapshot(handle, p)
        };
        events.status(status);
    }

    async fn stderr_loop(self: Arc<Self>, handle: u64, stderr: tokio::process::ChildStderr, _done: oneshot::Sender<()>) {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let mut procs = self.procs.lock();
            let Some(p) = procs.get_mut(&handle) else { break };
            // omp writes an extension that fails to load only here (W24.0), mostly before the page
            // attaches: kept with the status frames, which an attach replays, and sent as the
            // frame omp sends for one that fails later.
            if let Some((path, frame)) = load_error_frame(&line) {
                if let Some(ch) = &p.channel {
                    let _ = ch.send(InvokeResponseBody::Json(frame.clone()));
                }
                p.status_frames.insert(format!("e:{path}"), frame);
            }
            if p.stderr.len() == STDERR_TAIL {
                p.stderr.pop_front();
            }
            p.stderr.push_back(line + "\n");
        }
    }

    async fn read_loop(self: Arc<Self>, events: Arc<dyn Events>, handle: u64, stdout: tokio::process::ChildStdout, ready: oneshot::Sender<()>) {
        let mut ready = Some(ready);
        let mut reader = BufReader::with_capacity(1 << 20, stdout);
        let mut chunks = Reassembler::new(MAX_REASSEMBLED);
        let mut buf = Vec::with_capacity(1 << 16);
        loop {
            buf.clear();
            match reader.read_until(b'\n', &mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(_) => {}
            }
            let line = trim_newline(&buf);
            if line.is_empty() {
                continue;
            }
            let head: Head = serde_json::from_slice(line).unwrap_or_default();
            let (head, raw) = if head.kind == "rpc_chunk" {
                match chunks.push(line) {
                    Ok(Step::Pending) => continue,
                    Ok(Step::Frame(raw)) => (serde_json::from_str(raw.get()).unwrap_or_default(), raw),
                    Err(e) => {
                        self.forward_error(handle, &e);
                        continue;
                    }
                }
            } else {
                if let Err(e) = chunks.interrupt() {
                    self.forward_error(handle, &e);
                }
                let Some(raw) = std::str::from_utf8(line).ok().and_then(|s| RawValue::from_string(s.to_owned()).ok()) else {
                    continue;
                };
                (head, raw)
            };
            if head.kind == "ready" {
                if let Some(r) = ready.take() {
                    if let Some(p) = self.procs.lock().get_mut(&handle) {
                        p.supports_bash_exclude_from_context = serde_json::from_str::<serde_json::Value>(raw.get())
                            .is_ok_and(|v| v["supportsBashExcludeFromContext"] == true);
                    }
                    let _ = r.send(());
                }
                continue;
            }
            self.route(&*events, handle, head, raw);
        }
        self.on_exit(&*events, handle).await;
    }

    fn route(&self, events: &dyn Events, handle: u64, head: Head, mut raw: Box<RawValue>) {
        match head.kind.as_str() {
            "agent_start" => self.set_phase(events, handle, Phase::Streaming),
            "agent_end" if head.is_terminal != Some(false) => self.set_phase(events, handle, Phase::Idle),
            _ => {}
        }
        // Both pending requests and unsolicited events cross IPC. Filter after reassembly and
        // before taking the process lock, so a large history reply doesn't block other tabs.
        match crate::frame::for_webview(raw.get()) {
            Ok(std::borrow::Cow::Borrowed(_)) => {}
            Ok(std::borrow::Cow::Owned(clean)) => match RawValue::from_string(clean) {
                Ok(filtered) => raw = filtered,
                Err(_) => return self.forward_error(handle, "couldn't prepare the message for display"),
            },
            Err(_) => return self.forward_error(handle, "couldn't prepare the message for display"),
        }
        let mut status_change = None;
        let channel = {
            let mut procs = self.procs.lock();
            let Some(p) = procs.get_mut(&handle) else { return };
            match head.kind.as_str() {
                "agent_start" => p.settled = false,
                "session_settled" => {
                    p.settled = true;
                    p.settled_since = Instant::now();
                }
                _ => {}
            }
            if head.kind == "response" {
                if let Some(tx) = head.id.as_deref().and_then(|id| p.pending.remove(id)) {
                    let _ = tx.send(raw);
                    return;
                }
            }
            if head.kind == "extension_ui_request" {
                match head.method.as_deref() {
                    Some("notify") => {
                        if let Some(tag) = approval_note(&raw) {
                            if p.approval_tags.len() == MAX_APPROVAL_TAGS {
                                p.approval_tags.pop_front();
                            }
                            p.approval_tags.push_back(tag);
                            return;
                        }
                    }
                    Some("select") if !p.approval_tags.is_empty() => {
                        if let Some(tagged) = tag_approval(&mut p.approval_tags, &raw) {
                            raw = tagged;
                        }
                    }
                    _ => {}
                }
                let had_dialogs = !p.dialogs.is_empty();
                match head.method.as_deref().unwrap_or_default() {
                    m if BLOCKING_METHODS.contains(&m) => p.dialogs.push((head.id.clone().unwrap_or_default(), raw.get().to_owned())),
                    "cancel" => {
                        if let Some(t) = &head.target_id {
                            p.dialogs.retain(|(d, _)| d != t);
                        }
                    }
                    "setStatus" => {
                        let key = format!("s:{}", head.status_key.unwrap_or_default());
                        if head.status_text.is_some() {
                            p.status_frames.insert(key, raw.get().to_owned());
                        } else {
                            p.status_frames.remove(&key);
                        }
                    }
                    "setWidget" => {
                        let key = format!("w:{}", head.widget_key.unwrap_or_default());
                        if head.widget_lines.is_some() {
                            p.status_frames.insert(key, raw.get().to_owned());
                        } else {
                            p.status_frames.remove(&key);
                        }
                    }
                    _ => {}
                }
                if had_dialogs == p.dialogs.is_empty() {
                    status_change = Some(snapshot(handle, p));
                }
            }
            p.channel.clone()
        };
        if let Some(s) = status_change {
            events.status(s);
        }
        if let Some(ch) = channel {
            let _ = ch.send(InvokeResponseBody::Json(raw.get().to_owned()));
        }
    }

    fn forward_error(&self, handle: u64, msg: &str) {
        log::warn!("omp[{handle}] transport: {msg}");
        let frame = serde_json::json!({ "type": "notice", "level": "error", "message": format!("Transport error: {msg}"), "source": "ompi" });
        if let Some(ch) = self.procs.lock().get(&handle).and_then(|p| p.channel.clone()) {
            let _ = ch.send(InvokeResponseBody::Json(frame.to_string()));
        }
    }

    async fn on_exit(&self, events: &dyn Events, handle: u64) {
        let child = self.children.lock().remove(&handle);
        let code = match child {
            Some(mut c) => c.wait().await.ok().map(|s| s.to_string()),
            None => None,
        };
        let drained = self.procs.lock().get_mut(&handle).and_then(|p| p.stderr_done.take());
        if let Some(rx) = drained {
            let _ = tokio::time::timeout(Duration::from_secs(1), rx).await;
        }
        let status = {
            let mut procs = self.procs.lock();
            let Some(p) = procs.get_mut(&handle) else { return };
            p.phase = Phase::Exited;
            remove_files(&std::mem::take(&mut p.owned_files));
            p.pending.clear();
            p.dialogs.clear();
            let n = p.stderr.len();
            let tail: String = p.stderr.iter().skip(n.saturating_sub(20)).map(String::as_str).collect();
            let code = code.unwrap_or_else(|| "unknown status".into());
            let tail = match p.stopped_by.take() { Some(r) => format!("{r}\n{tail}"), None => tail };
            p.exit = Some(if tail.is_empty() { format!("omp exited ({code})") } else { format!("omp exited ({code})\n\n{tail}") });
            snapshot(handle, p)
        };
        events.status(status);
    }
}

/// A process that can still take input. An exited one stays listed for its status, but its
/// stdin queue would accept writes and drop them.
fn live(procs: &mut HashMap<u64, Proc>, handle: u64) -> Result<&mut Proc, String> {
    let p = procs.get_mut(&handle).ok_or("session process is gone")?;
    if p.phase == Phase::Exited {
        return Err("session process has exited".into());
    }
    Ok(p)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Identity {
    pub session_file: Option<String>,
    pub session_id: Option<String>,
}

pub(crate) fn session_identity(raw: &RawValue) -> Option<Identity> {
    #[derive(serde::Deserialize)]
    struct State {
        success: bool,
        data: Option<Identity>,
    }
    serde_json::from_str::<State>(raw.get()).ok().filter(|s| s.success)?.data
}

/// One spelling per session file: omp and the index may name the same file through a symlink.
fn file_key(file: &str) -> String {
    std::fs::canonicalize(file).map_or_else(|_| file.to_owned(), |p| p.to_string_lossy().into_owned())
}

fn snapshot(handle: u64, p: &Proc) -> Status {
    Status { handle, phase: p.phase, needs_input: !p.dialogs.is_empty(), session_file: p.session_file.clone(), exit: p.exit.clone() }
}

fn remove_files(files: &[PathBuf]) {
    for f in files {
        let _ = std::fs::remove_file(f);
    }
}

async fn wait_or_kill(mut child: Child) {
    if tokio::time::timeout(SHUTDOWN_GRACE, child.wait()).await.is_err() {
        crate::omp::kill(&mut child).await;
        let _ = child.wait().await;
    }
}

async fn write_loop(mut stdin: ChildStdin, mut rx: mpsc::UnboundedReceiver<String>) {
    while let Some(mut frame) = rx.recv().await {
        frame.push('\n');
        if stdin.write_all(frame.as_bytes()).await.is_err() || stdin.flush().await.is_err() {
            break;
        }
    }
    let _ = stdin.shutdown().await;
}

fn trim_newline(b: &[u8]) -> &[u8] {
    let b = b.strip_suffix(b"\n").unwrap_or(b);
    b.strip_suffix(b"\r").unwrap_or(b)
}

pub fn is_success(raw: &RawValue) -> bool {
    #[derive(serde::Deserialize)]
    struct R {
        success: Option<bool>,
    }
    serde_json::from_str::<R>(raw.get()).ok().and_then(|r| r.success).unwrap_or(false)
}

/// Splice `"id":"..."` into a JSON object command. Rejects anything that isn't an object.
fn insert_id(cmd: &mut String, id: &str) -> Result<(), String> {
    let t = cmd.trim_start();
    if !t.starts_with('{') {
        return Err("command must be a JSON object".into());
    }
    let off = cmd.len() - t.len() + 1;
    let sep = if cmd[off..].trim_start().starts_with('}') { "" } else { "," };
    let field = format!("\"id\":{}{sep}", serde_json::to_string(id).expect("string serializes"));
    cmd.insert_str(off, &field);
    Ok(())
}

fn command_type(cmd: &str) -> String {
    #[derive(serde::Deserialize)]
    struct C {
        #[serde(rename = "type")]
        kind: Option<String>,
    }
    serde_json::from_str::<C>(cmd).ok().and_then(|c| c.kind).unwrap_or_else(|| "the request".into())
}

/// The bridge's note on an approval about to open: `(title, tag)`, or None for any other notify.
fn approval_note(raw: &RawValue) -> Option<(String, serde_json::Value)> {
    #[derive(serde::Deserialize)]
    struct N {
        message: Option<String>,
    }
    let note = serde_json::from_str::<N>(raw.get()).ok()?.message?;
    let tag: serde_json::Value = serde_json::from_str(note.strip_prefix(APPROVAL_NOTE)?).ok()?;
    let title = tag.get("title")?.as_str()?.to_owned();
    Some((title, tag))
}

/// Add `"approval": {approvalId, toolCallId, toolName}` to a select whose title a note announced,
/// consuming that note. The tag rides on the stored frame, so a replay carries it too.
fn tag_approval(tags: &mut VecDeque<(String, serde_json::Value)>, raw: &RawValue) -> Option<Box<RawValue>> {
    let mut frame: serde_json::Map<String, serde_json::Value> = serde_json::from_str(raw.get()).ok()?;
    let title = frame.get("title")?.as_str()?;
    // Concurrent calls can have identical titles. Newer omp names the gated call itself.
    let call = frame.get("toolCallId");
    let at = tags.iter().position(|(t, tag)| t == title && (call.is_none() || tag.get("toolCallId") == call))?;
    let (_, mut tag) = tags.remove(at)?;
    if let Some(o) = tag.as_object_mut() {
        o.remove("title");
    }
    frame.insert("approval".into(), tag);
    RawValue::from_string(serde_json::Value::Object(frame).to_string()).ok()
}

/// omp's "Failed to load extension <path>: Failed to load extension: <error>" as the path and an
/// `extension_error` frame with `event: "load"`.
fn load_error_frame(line: &str) -> Option<(String, String)> {
    const HEAD: &str = "Failed to load extension ";
    let rest = &line[line.find(HEAD)? + HEAD.len()..];
    let (path, error) = rest.split_once(": ")?;
    let error = error.strip_prefix("Failed to load extension: ").unwrap_or(error);
    Some((path.into(), serde_json::json!({ "type": "extension_error", "extensionPath": path, "event": "load", "error": error }).to_string()))
}

fn dialog_response_id(frame: &str) -> Option<String> {
    #[derive(serde::Deserialize)]
    struct R {
        #[serde(rename = "type")]
        kind: String,
        id: Option<String>,
    }
    let r: R = serde_json::from_str(frame).ok()?;
    (r.kind == "extension_ui_response").then_some(r.id).flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn approval_notes_tag_the_matching_select_once() {
        let raw = |s: &str| RawValue::from_string(s.to_owned()).unwrap();
        let note = raw(r#"{"type":"extension_ui_request","id":"n1","method":"notify","message":"ompi-approval:{\"approvalId\":\"a1\",\"toolCallId\":\"c1\",\"toolName\":\"bash\",\"title\":\"Allow tool: bash\\nCommand: ls\"}"}"#);
        assert!(approval_note(&raw(r#"{"type":"extension_ui_request","id":"n0","method":"notify","message":"ompi:{}"}"#)).is_none());
        let mut tags: VecDeque<_> = approval_note(&note).into_iter().collect();
        assert_eq!(tags.len(), 1);
        let other = raw(r#"{"type":"extension_ui_request","id":"d0","method":"select","title":"Pick one","options":["a"]}"#);
        assert!(tag_approval(&mut tags, &other).is_none());
        let concurrent = raw(r#"{"type":"extension_ui_request","id":"d2","method":"select","title":"Allow tool: bash\nCommand: ls","approval":true,"toolCallId":"c2","options":["Approve Once","Deny"]}"#);
        assert!(tag_approval(&mut tags, &concurrent).is_none());
        let select = raw(r#"{"type":"extension_ui_request","id":"d1","method":"select","title":"Allow tool: bash\nCommand: ls","options":["Approve Once","Deny"]}"#);
        let tagged: serde_json::Value = serde_json::from_str(tag_approval(&mut tags, &select).unwrap().get()).unwrap();
        assert_eq!(tagged["approval"], serde_json::json!({"approvalId":"a1","toolCallId":"c1","toolName":"bash"}));
        assert_eq!(tagged["id"], "d1");
        assert!(tags.is_empty());
        assert!(tag_approval(&mut tags, &select).is_none());
    }

    #[test]
    fn load_failures_on_stderr_become_extension_errors() {
        let (path, frame) = load_error_frame("Failed to load extension ~/.omp/plugins/node_modules/bad/index.ts: Failed to load extension: boom: at import").unwrap();
        assert_eq!(path, "~/.omp/plugins/node_modules/bad/index.ts");
        let v: serde_json::Value = serde_json::from_str(&frame).unwrap();
        assert_eq!(v, serde_json::json!({ "type": "extension_error", "extensionPath": path, "event": "load", "error": "boom: at import" }));
        assert!(load_error_frame("Loaded 3 extensions").is_none());
    }

    #[test]
    fn splices_ids() {
        let mut a = r#"{"type":"get_state"}"#.to_string();
        insert_id(&mut a, "h1").unwrap();
        assert_eq!(a, r#"{"id":"h1","type":"get_state"}"#);
        let mut b = "{}".to_string();
        insert_id(&mut b, "h2").unwrap();
        assert_eq!(b, r#"{"id":"h2"}"#);
        assert!(insert_id(&mut "[1]".to_string(), "x").is_err());
    }

    #[test]
    fn recognises_dialog_responses() {
        assert_eq!(dialog_response_id(r#"{"type":"extension_ui_response","id":"d1","value":"Approve"}"#).as_deref(), Some("d1"));
        assert_eq!(dialog_response_id(r#"{"type":"prompt","id":"p1","message":"x"}"#), None);
    }

    #[test]
    fn reads_success_flag() {
        assert!(is_success(&RawValue::from_string(r#"{"type":"response","success":true}"#.into()).unwrap()));
        assert!(!is_success(&RawValue::from_string(r#"{"type":"response","success":false,"error":"x"}"#.into()).unwrap()));
    }
}
