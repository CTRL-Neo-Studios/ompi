//! The session host against the fake omp (`test/fake-omp.ts`), which plays scenario files.
//! Needs `bun` on PATH.

use crate::host::{is_success, Events, Host, Phase, SpawnArgs, Status};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::ipc::{Channel, InvokeResponseBody};

const WAIT: Duration = Duration::from_secs(15);

#[derive(Default)]
struct Seen {
    statuses: Mutex<Vec<Status>>,
    frames: Mutex<Vec<serde_json::Value>>,
}

impl Events for Seen {
    fn status(&self, s: Status) {
        self.statuses.lock().push(s);
    }
}

impl Seen {
    fn phases(&self) -> Vec<Phase> {
        self.statuses.lock().iter().map(|s| s.phase).collect()
    }

    fn channel(self: &Arc<Self>) -> Channel<InvokeResponseBody> {
        let me = self.clone();
        Channel::new(move |body| {
            if let InvokeResponseBody::Json(s) = body {
                me.frames.lock().push(serde_json::from_str(&s).expect("channel frames are JSON"));
            }
            Ok(())
        })
    }

    fn frames_of(&self, kind: &str) -> Vec<serde_json::Value> {
        self.frames.lock().iter().filter(|f| f["type"] == kind).cloned().collect()
    }
}

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..")
}

fn fake(scenario: &str) -> SpawnArgs {
    static KEY: AtomicU64 = AtomicU64::new(0);
    // Windows needs the whole environment (`SystemRoot`, `Path` as it is spelled) for cmd and bun.
    let mut env: HashMap<String, String> = std::env::vars()
        .filter(|(k, _)| cfg!(windows) || matches!(k.as_str(), "PATH" | "HOME" | "TMPDIR" | "BUN_INSTALL"))
        .collect();
    let path = if scenario.contains('/') { root().join("test").join(scenario) } else { root().join("test/scenarios").join(scenario) };
    assert!(path.is_file(), "missing scenario {}", path.display());
    env.insert("FAKE_OMP_SCENARIO".into(), path.to_string_lossy().into_owned());
    SpawnArgs {
        // Windows can't run a `#!` script: `fake-omp.cmd` hands it to bun.
        program: root().join(if cfg!(windows) { "test/fake-omp.cmd" } else { "test/fake-omp.ts" }),
        omp_version: "19.8.6".into(),
        env,
        key: format!("test-{}", KEY.fetch_add(1, Ordering::Relaxed)),
        cwd: std::env::temp_dir().to_string_lossy().into_owned(),
        resume: None,
        fork: None,
        model: None,
        api_key: None,
        extra_dirs: vec![],
        configs: vec![],
        extensions: vec![],
        owned_files: vec![],
    }
}

async fn until(what: &str, mut cond: impl FnMut() -> bool) {
    let start = Instant::now();
    while !cond() {
        assert!(start.elapsed() < WAIT, "timed out waiting for {what}");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

fn data(raw: &serde_json::value::RawValue) -> serde_json::Value {
    serde_json::from_str::<serde_json::Value>(raw.get()).unwrap()["data"].clone()
}

#[tokio::test]
async fn opens_and_negotiates() {
    let host = Arc::new(Host::default());
    let seen = Arc::new(Seen::default());
    let h = host.open(seen.clone(), fake("chunked.jsonl")).await.expect("session opens");
    let s = host.status(h).unwrap();
    assert_eq!(s.phase, Phase::Idle);
    assert_eq!(s.session_file.as_deref(), Some("/work/sessions/fake.jsonl"), "get_state's sessionFile is picked up");
    assert_eq!(seen.phases().last(), Some(&Phase::Idle));
    assert_eq!(host.live().iter().map(|(_, handle)| *handle).collect::<Vec<_>>(), [h], "a reloaded webview finds it");
    host.close(h).await;
    assert!(host.status(h).is_none());
    assert!(host.live().is_empty());
}

#[tokio::test]
async fn private_shell_support_belongs_to_the_process_not_the_installed_version() {
    let host = Arc::new(Host::default());
    let seen = Arc::new(Seen::default());
    let supported = host.open(seen.clone(), fake("recordings/omp-19.4.4-turn.jsonl")).await.unwrap();
    let unknown = host.open(seen, fake("idle.jsonl")).await.unwrap();
    assert!(host.supports_bash_exclude_from_context(supported));
    assert!(!host.supports_bash_exclude_from_context(unknown));
    host.close_all().await;
}

#[tokio::test]
async fn owner_follows_the_running_id_not_the_requested_file() {
    let host = Arc::new(Host::default());
    let mut args = fake("recordings/omp-19.4.4-turn.jsonl");
    args.resume = Some("/work/sessions/other.jsonl".into());
    let key = args.key.clone();
    let h = host.open(Arc::new(Seen::default()), args).await.unwrap();
    let id = "01a24446-fd4d-75e6-a168-5f6c882482e8";
    assert_eq!(host.owner(id), Some(key));
    assert!(host.owner("other").is_none());
    assert_eq!(host.omp_version(h).as_deref(), Some("19.8.6"));
    host.close(h).await;
    assert!(host.owner(id).is_none());
}

#[tokio::test]
async fn streams_a_recorded_turn() {
    let host = Arc::new(Host::default());
    let seen = Arc::new(Seen::default());
    let h = host.open(seen.clone(), fake("recordings/omp-19.4.4-turn.jsonl")).await.expect("session opens");
    host.attach(h, seen.channel()).unwrap();

    let prompt = r#"{"type":"prompt","message":"Reply with exactly these words and nothing else: hello from omp"}"#;
    let reply = host.request(h, prompt.into()).await.unwrap();
    assert!(is_success(&reply));

    until("the turn to settle", || seen.phases().ends_with(&[Phase::Streaming, Phase::Idle])).await;
    until("agent_end on the channel", || !seen.frames_of("agent_end").is_empty()).await;
    let text: String = seen
        .frames_of("message_update")
        .iter()
        .filter(|f| f["assistantMessageEvent"]["type"] == "text_delta")
        .map(|f| f["assistantMessageEvent"]["delta"].as_str().unwrap().to_owned())
        .collect();
    let end = seen.frames_of("message_end");
    let last = end.last().expect("message_end");
    assert_eq!(last["message"]["role"], "assistant");
    assert!(last["message"]["providerPayload"].is_null());
    assert!(last["message"]["responseId"].is_string());
    let finished = seen.frames_of("agent_end");
    assert!(finished[0]["messages"][1]["providerPayload"].is_null());
    let final_text: String = last["message"]["content"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|b| b["type"] == "text")
        .map(|b| b["text"].as_str().unwrap().to_owned())
        .collect();
    assert!(!text.is_empty());
    assert_eq!(text, final_text, "deltas add up to the final text");
    assert!(seen.frames_of("response").is_empty(), "the host keeps its own responses off the channel");

    let entries = host.request(h, r#"{"type":"get_entries"}"#.into()).await.unwrap();
    assert!(is_success(&entries));
    let page = data(&entries);
    let reply = page["entries"].as_array().unwrap().iter().find(|e| e["message"]["role"] == "assistant").unwrap();
    assert_eq!(reply["message"]["responseId"], last["message"]["responseId"]);
    assert!(reply["message"]["providerPayload"].is_null());

    host.close(h).await;
}

#[tokio::test]
async fn reports_a_crash_mid_turn() {
    let host = Arc::new(Host::default());
    let seen = Arc::new(Seen::default());
    let h = host.open(seen.clone(), fake("crash-mid-turn.jsonl")).await.expect("session opens");
    host.attach(h, seen.channel()).unwrap();
    assert!(is_success(&host.request(h, r#"{"type":"prompt","message":"go"}"#.into()).await.unwrap()));

    let pending = host.request(h, r#"{"type":"get_entries"}"#.into()).await;
    assert_eq!(pending.unwrap_err(), "session process exited before replying");

    until("the exit status", || seen.phases().last() == Some(&Phase::Exited)).await;
    let s = host.status(h).unwrap();
    assert_eq!(s.phase, Phase::Exited);
    assert!(!s.needs_input);
    let exit = s.exit.expect("exit message");
    assert!(exit.contains("exit status: 1") || exit.contains("exit code: 1"), "{exit}");
    assert!(exit.contains("boom (simulated crash)"), "stderr tail is part of the exit message: {exit}");
    assert_eq!(seen.frames_of("message_update").len(), 1, "the delta before the crash reached the channel");
    assert_eq!(host.send(h, r#"{"type":"abort"}"#.into()).unwrap_err(), "session process has exited");
    assert!(host.request(h, r#"{"type":"get_state"}"#.into()).await.is_err());
    host.close(h).await;
}

#[tokio::test]
async fn a_reader_that_panics_ends_its_session_with_the_reason() {
    let host = Arc::new(Host::default());
    let seen = Arc::new(Seen::default());
    let h = host.open(seen.clone(), fake("recordings/omp-19.4.4-turn.jsonl")).await.expect("session opens");
    // The reader sends frames to the page's channel; one that panics stands for any bug in it.
    host.attach(h, Channel::new(|_| panic!("simulated reader bug"))).unwrap();
    let _ = host.request(h, r#"{"type":"prompt","message":"Reply with exactly these words and nothing else: hello from omp"}"#.into()).await;

    until("the exit status", || seen.phases().last() == Some(&Phase::Exited)).await;
    let exit = host.status(h).unwrap().exit.expect("exit message");
    assert!(exit.contains("ompi stopped reading omp's output") && exit.contains("simulated reader bug"), "{exit}");
    assert!(host.request(h, r#"{"type":"get_state"}"#.into()).await.is_err(), "an ended session takes no requests");
    host.close(h).await;
}

#[tokio::test]
async fn reassembles_chunked_frames() {
    let host = Arc::new(Host::default());
    let seen = Arc::new(Seen::default());
    let h = host.open(seen.clone(), fake("chunked.jsonl")).await.expect("session opens");
    host.attach(h, seen.channel()).unwrap();
    let models = host.request(h, r#"{"type":"get_available_models"}"#.into()).await.unwrap();
    assert_eq!(data(&models)["models"].as_array().map(Vec::len), Some(3));
    until("the chunked notice", || !seen.frames_of("notice").is_empty()).await;
    assert_eq!(seen.frames_of("notice")[0]["message"], "a frame split into four chunks");
    host.close(h).await;
}

#[tokio::test]
async fn startup_failure_carries_stderr() {
    let host = Arc::new(Host::default());
    let err = host.open(Arc::new(Seen::default()), fake("dies-before-ready.jsonl")).await.unwrap_err();
    assert!(err.starts_with("omp exited before it was ready"), "{err}");
    assert!(err.contains("config.yml: unexpected token"), "{err}");

    let err = host.open(Arc::new(Seen::default()), fake("refuses-v2.jsonl")).await.unwrap_err();
    assert!(err.starts_with("omp refused to negotiate protocol v2"), "{err}");
}

#[tokio::test]
async fn reopening_a_key_reuses_the_process() {
    let host = Arc::new(Host::default());
    let args = fake("chunked.jsonl");
    let again = SpawnArgs { key: args.key.clone(), ..fake("chunked.jsonl") };
    let a = host.open(Arc::new(Seen::default()), args).await.unwrap();
    let b = host.open(Arc::new(Seen::default()), again).await.unwrap();
    assert_eq!(a, b);
    host.close(a).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn reopening_a_file_waits_for_its_closing_process() {
    // omp writes a copy of a session it resumes while another process still holds the file.
    // Closing one view and opening the same session in another must not overlap the two.
    let host = Arc::new(Host::default());
    let file = "/work/sessions/fake.jsonl".to_string();
    let mut first = fake("idle.jsonl");
    first.env.insert("FAKE_OMP_EXIT_DELAY_MS".into(), "800".into());
    first.resume = Some(file.clone());
    let a = host.open(Arc::new(Seen::default()), first).await.unwrap();

    let closing = { let host = host.clone(); tokio::spawn(async move { host.close(a).await }) };
    tokio::time::sleep(Duration::from_millis(100)).await;
    let started = Instant::now();
    let b = host.open(Arc::new(Seen::default()), SpawnArgs { resume: Some(file), ..fake("idle.jsonl") }).await.unwrap();
    assert!(closing.is_finished(), "the second omp started before the first had exited");
    assert!(started.elapsed() >= Duration::from_millis(500), "opened after {:?}", started.elapsed());
    host.close(b).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_missing_saved_target_never_silently_starts_a_new_session() {
    let host = Arc::new(Host::default());
    let log = std::env::temp_dir().join(format!("ompi-host-argv-{}.jsonl", std::process::id()));
    let _ = std::fs::remove_file(&log);
    let mut args = fake("idle.jsonl");
    args.env.insert("FAKE_OMP_LOG".into(), log.to_string_lossy().into_owned());
    args.resume = Some("/work/sessions/never-written.jsonl".into());
    let h = host.open(Arc::new(Seen::default()), args).await.unwrap();
    let logged = std::fs::read_to_string(&log).unwrap();
    assert!(logged.contains("--resume") && logged.contains("never-written.jsonl"), "lost the selected file: {logged}");
    host.close(h).await;
    let _ = std::fs::remove_file(&log);
}

#[tokio::test]
async fn a_duplicate_opens_the_spaced_source_as_a_fork_not_a_resume() {
    let host = Arc::new(Host::default());
    let log = std::env::temp_dir().join(format!("ompi-fork-argv-{}.jsonl", std::process::id()));
    let _ = std::fs::remove_file(&log);
    let mut args = fake("idle.jsonl");
    let source = "/work with spaces/sessions/source --resume other.jsonl";
    let key = "3d11b827-abca-4bbb-8aaa-2bf2cde7306d";
    args.env.insert("FAKE_OMP_LOG".into(), log.to_string_lossy().into_owned());
    args.key = key.into();
    args.fork = Some(source.into());
    let h = host.open(Arc::new(Seen::default()), args).await.unwrap();
    host.close(h).await;
    let logged = std::fs::read_to_string(&log).unwrap();
    let _ = std::fs::remove_file(&log);
    let launch: serde_json::Value = serde_json::from_str(logged.lines().next().unwrap()).unwrap();
    assert_eq!(launch["argv"], serde_json::json!(["--mode", "rpc-ui", "--fork", source, "--session-id", key]));
}

#[tokio::test]
async fn an_idle_snapshot_excludes_other_duplicates_sends_switches_and_close() {
    let host = Arc::new(Host::default());
    let h = host.open(Arc::new(Seen::default()), fake("idle.jsonl")).await.unwrap();
    let snapshot = host.hold_idle(h).unwrap();
    assert!(host.hold_idle(h).is_err());
    assert!(host.send(h, r#"{"type":"prompt","message":"wrong turn"}"#.into()).is_err());
    assert!(host.request(h, r#"{"type":"new_session"}"#.into()).await.is_err());
    let closing = host.close(h);
    tokio::pin!(closing);
    assert!(tokio::time::timeout(Duration::from_millis(20), &mut closing).await.is_err());
    assert_eq!(host.status(h).unwrap().phase, Phase::Idle);
    drop(snapshot);
    closing.await;
    assert!(host.status(h).is_none());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_new_session_is_guarded_by_the_file_omp_names_at_close() {
    // A session started in this run has no file when it opens; omp names one after the first turn.
    let host = Arc::new(Host::default());
    let mut first = fake("new-session.jsonl");
    first.env.insert("FAKE_OMP_EXIT_DELAY_MS".into(), "800".into());
    let a = host.open(Arc::new(Seen::default()), first).await.unwrap();
    assert_eq!(host.status(a).unwrap().session_file, None);

    let closing = { let host = host.clone(); tokio::spawn(async move { host.close(a).await }) };
    tokio::time::sleep(Duration::from_millis(300)).await;
    let resume = Some("/work/sessions/new.jsonl".to_string());
    let b = host.open(Arc::new(Seen::default()), SpawnArgs { resume, ..fake("idle.jsonl") }).await.unwrap();
    assert!(closing.is_finished(), "the second omp started before the first had exited");
    host.close(b).await;
}

#[tokio::test]
async fn a_request_omp_never_answers_times_out() {
    let host = Arc::new(Host::default());
    let h = host.open(Arc::new(Seen::default()), fake("never-answers.jsonl")).await.unwrap();
    let started = Instant::now();
    let err = host.request_within(h, r#"{"type":"compact"}"#.into(), Duration::from_millis(300)).await.unwrap_err();
    assert_eq!(err, "omp did not answer compact within 0 s");
    assert!(started.elapsed() < Duration::from_secs(5));
    assert_eq!(host.status(h).unwrap().phase, Phase::Idle, "a timeout does not end the session");
    // The process is killed when the host is dropped at the end of the test.
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_opens_of_one_key_share_a_process() {
    let host = Arc::new(Host::default());
    let key = fake("idle.jsonl").key;
    let opens: Vec<_> = (0..4)
        .map(|_| {
            let (host, args) = (host.clone(), SpawnArgs { key: key.clone(), ..fake("idle.jsonl") });
            tokio::spawn(async move { host.open(Arc::new(Seen::default()), args).await.unwrap() })
        })
        .collect();
    let mut handles = Vec::new();
    for o in opens {
        handles.push(o.await.unwrap());
    }
    handles.dedup();
    assert_eq!(handles.len(), 1, "one process for one key: {handles:?}");
    host.close(handles[0]).await;
}

#[tokio::test]
async fn reaper_stops_hidden_idle_sessions_only() {
    let host = Arc::new(Host::default());
    let seen = Arc::new(Seen::default());
    let shown = host.open(seen.clone(), fake("idle.jsonl")).await.unwrap();
    let hidden = host.open(seen.clone(), fake("idle.jsonl")).await.unwrap();
    host.attach(shown, seen.channel()).unwrap();
    host.attach(hidden, seen.channel()).unwrap();
    host.set_visible(hidden, false);
    assert_eq!(host.live_handle(&host_key(&host, hidden)), Some(hidden));

    host.reap_idle_after(&*seen, Duration::ZERO).await;
    assert!(host.status(hidden).is_none(), "the hidden idle session is stopped");
    assert!(host.status(shown).is_some(), "the visible one keeps running");
    let last = seen.statuses.lock().last().cloned().unwrap();
    assert_eq!((last.handle, last.phase, last.exit.as_deref()), (hidden, Phase::Exited, Some("stopped while idle")));
    host.close(shown).await;
}

fn host_key(host: &Host, handle: u64) -> String {
    host.key_of(handle).expect("live process")
}

#[tokio::test]
async fn an_idle_session_with_background_work_is_not_reaped() {
    let host = Arc::new(Host::default());
    let seen = Arc::new(Seen::default());
    let h = host.open(seen.clone(), fake("background-work.jsonl")).await.unwrap();
    host.attach(h, seen.channel()).unwrap();
    assert!(is_success(&host.request(h, r#"{"type":"prompt","message":"go"}"#.into()).await.unwrap()));
    until("the agent to yield", || seen.phases().ends_with(&[Phase::Streaming, Phase::Idle])).await;
    host.set_visible(h, false);

    host.reap_idle_after(&*seen, Duration::ZERO).await;
    assert!(host.status(h).is_some(), "idle but not settled: kept");

    assert!(is_success(&host.request(h, r#"{"type":"abort"}"#.into()).await.unwrap()));
    until("session_settled", || !seen.frames_of("session_settled").is_empty()).await;
    host.reap_idle_after(&*seen, Duration::ZERO).await;
    assert!(host.status(h).is_none(), "settled, hidden and idle: stopped");
}

#[tokio::test]
async fn form_questions_need_input_and_replay_on_attach() {
    let host = Arc::new(Host::default());
    let seen = Arc::new(Seen::default());
    let h = host.open(seen.clone(), fake("form-question.jsonl")).await.unwrap();
    until("the form to be tracked", || host.status(h).is_some_and(|s| s.needs_input)).await;

    // A webview that attaches later (a reload) still gets the open question.
    let late = Arc::new(Seen::default());
    host.attach(h, late.channel()).unwrap();
    let replayed = late.frames_of("extension_ui_request");
    assert_eq!(replayed.len(), 1);
    assert_eq!(replayed[0]["method"], "form");

    host.send(h, r#"{"type":"extension_ui_response","id":"f1","values":{"q1":"pg"}}"#.into()).unwrap();
    assert!(!host.status(h).unwrap().needs_input, "answered");
    assert!(host.send(h, r#"{"type":"extension_ui_response","id":"f1","values":{"q1":"sqlite"}}"#.into()).is_err());
    host.close(h).await;
}

/// A real omp, found as the app finds it and started as the app starts a session, with the
/// bridge, as far as the bridge's `/ompi` command (plans/W27-windows.md W27.1). Opt-in
/// (`OMPI_REAL_OMP=1`): it needs omp installed and a model it can start with.
#[tokio::test]
async fn a_real_omp_starts_a_session_with_the_bridge() {
    if std::env::var_os("OMPI_REAL_OMP").is_none() {
        return;
    }
    let omp = crate::omp::get().await.expect("omp is found");
    let cwd = std::env::temp_dir().join(format!("ompi-real-{}", std::process::id()));
    std::fs::create_dir_all(&cwd).unwrap();
    let args = SpawnArgs {
        program: omp.info.path.clone().into(),
        omp_version: omp.info.version.clone(),
        env: omp.env.clone(),
        key: "real".into(),
        cwd: cwd.to_string_lossy().into_owned(),
        resume: None,
        fork: None,
        model: None,
        api_key: None,
        extra_dirs: vec![],
        configs: vec![],
        extensions: vec![root().join("src-tauri/resources/ompi-bridge.ts").to_string_lossy().into_owned()],
        owned_files: vec![],
    };
    let host = Arc::new(Host::default());
    let h = host.open(Arc::new(Seen::default()), args).await.expect("the session starts");
    let commands = data(&host.request(h, r#"{"type":"get_available_commands"}"#.into()).await.unwrap());
    assert!(commands["commands"].as_array().unwrap().iter().any(|c| c["name"] == "ompi"), "the bridge loaded: {commands}");
    host.close(h).await;
    let _ = std::fs::remove_dir_all(&cwd);
}
