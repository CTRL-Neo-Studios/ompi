//! Debug-only end-to-end host: serves the webview's commands over a localhost WebSocket, so a
//! browser running the Nuxt dev server can drive the real `Host` and a real omp. Built only with
//! `--features e2e` (`bun run e2e`); the app never contains it.
//!
//! Wire format, one JSON text message each:
//!   page → host  `{"id": 1, "cmd": "session_open", "args": {…}}`
//!   host → page  `{"id": 1, "ok": true, "value": …}` or `{"id": 1, "ok": false, "error": "…"}`
//!   host → page  `{"event": "omp:status", "payload": …}`
//!   host → page  `{"channel": 7, "message": …}` (frames for a `session_attach` channel)
//!
//! The socket is bound to 127.0.0.1 and its path is a random token printed at start.

use crate::commands::{self, OpenArgs, OpenCtx, Runs};
use crate::host::{Events, Host, Status};
use crate::overlays::{Policy, Scope};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::ipc::{Channel, InvokeResponseBody};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{broadcast, mpsc};
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::StatusCode;
use tokio_tungstenite::tungstenite::Message;

pub struct Options {
    pub port: u16,
    /// Folder the page's folder picker returns; created with a `notes.txt` if missing.
    pub workspace: PathBuf,
    /// Overlays and run files; wiped at start.
    pub data: PathBuf,
    /// omp's agent folder for e2e sessions (`PI_CODING_AGENT_DIR`, set by the binary), kept
    /// apart from the user's own so test sessions never appear in their app. Kept across runs.
    pub agent: PathBuf,
    /// The model omp's default and side roles (titles, commit, smol) use in e2e sessions, so a
    /// test run never calls a cloud model unless one is chosen in the page. `provider/id`.
    pub model: String,
}

struct Broadcast(broadcast::Sender<String>);

impl Events for Broadcast {
    fn status(&self, s: Status) {
        let _ = self.0.send(json!({ "event": "omp:status", "payload": s }).to_string());
    }
}

struct Server {
    host: Arc<Host>,
    runs: Runs,
    events: Arc<Broadcast>,
    data: PathBuf,
    bridge: String,
    workspace: PathBuf,
    configs: Vec<String>,
    /// Artifact pages, served on their own port (`pages_port`) as the app serves `artifact:`.
    pages: Arc<crate::pages::Pages>,
    pages_port: u16,
    /// The page's terminals (plans/W41-terminal.md), as the app keeps them.
    terminals: crate::terminal::Terminals,
}

#[derive(Deserialize)]
struct Call {
    id: u64,
    cmd: String,
    #[serde(default)]
    args: Value,
}

pub async fn serve(opts: Options) -> Result<(), String> {
    let opts_agent = opts.agent.clone();
    // Refuse to run against the user's own store: a login shell that sets the variable itself
    // would otherwise send test sessions there.
    let agent = crate::omp::get().await?.info.agent_dir.clone();
    let want = std::fs::canonicalize(&opts_agent).unwrap_or(opts_agent.clone());
    if std::fs::canonicalize(&agent).unwrap_or_else(|_| PathBuf::from(&agent)) != want {
        return Err(format!("omp uses {agent}, not the e2e agent folder {}; is PI_CODING_AGENT_DIR set in your shell profile?", want.display()));
    }

    let _ = std::fs::remove_dir_all(&opts.data);
    std::fs::create_dir_all(&opts.data).map_err(|e| format!("{}: {e}", opts.data.display()))?;
    std::fs::create_dir_all(&opts.workspace).map_err(|e| format!("{}: {e}", opts.workspace.display()))?;
    crate::made::root(&opts.data)?;
    let notes = opts.workspace.join("notes.txt");
    if !notes.exists() {
        std::fs::write(&notes, "hello\n").map_err(|e| e.to_string())?;
    }
    // Not canonicalised: on macOS that turns `/var/folders/…` into `/private/var/folders/…`, while
    // omp records the cwd without `/private`, and the session filters compare the two.
    let workspace = std::path::absolute(&opts.workspace).map_err(|e| e.to_string())?;
    let bridge = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/ompi-bridge.ts");

    let roles_file = opts.data.join("e2e-roles.yml");
    let roles = json!({ "modelRoles": { "default": opts.model, "tiny": opts.model, "smol": opts.model, "commit": opts.model } });
    std::fs::write(&roles_file, roles.to_string()).map_err(|e| format!("{}: {e}", roles_file.display()))?;

    // Artifact pages: plain HTTP on a port of their own, with the app's headers. Rendering only:
    // a browser has neither the app's CSP nor Tauri's IPC, so the safety checks stay with the
    // production build.
    let pages = Arc::new(crate::pages::Pages::default());
    let pages_listener = TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| e.to_string())?;
    let pages_port = pages_listener.local_addr().map_err(|e| e.to_string())?.port();
    let served = pages.clone();
    tokio::spawn(async move {
        while let Ok((stream, _)) = pages_listener.accept().await {
            let pages = served.clone();
            tokio::spawn(async move {
                if let Err(e) = serve_page(&pages, stream).await {
                    eprintln!("e2e page: {e}");
                }
            });
        }
    });

    let (tx, _) = broadcast::channel(1024);
    let server = Arc::new(Server {
        host: Arc::new(Host::default()),
        runs: Runs::default(),
        events: Arc::new(Broadcast(tx)),
        data: opts.data,
        bridge: bridge.to_string_lossy().into_owned(),
        workspace,
        configs: vec![roles_file.to_string_lossy().into_owned()],
        pages,
        pages_port,
        terminals: Default::default(),
    });

    let listener = TcpListener::bind(("127.0.0.1", opts.port)).await.map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = token();
    // The launcher waits for this line.
    println!("OMPI_E2E port={port} token={token} workspace={}", server.workspace.display());

    // Report only the e2e workspace's sessions (its worktrees' too), and conversations without a
    // project, as the app reports only projects it knows.
    let (sessions_tx, root, data) = (server.events.0.clone(), server.workspace.clone(), server.data.clone());
    let sink: crate::watch::Sink = Arc::new(move |mut c: crate::watch::SessionsChanged| {
        c.upserted.retain(|m| in_workspace(m, &root) || crate::noproject::contains(&data, &m.cwd));
        if c.upserted.is_empty() && c.removed.is_empty() {
            return;
        }
        let _ = sessions_tx.send(serde_json::json!({ "event": "omp:sessions", "payload": c }).to_string());
    });
    let _watcher = crate::watch::start(&agent, sink)?;

    let reaper = server.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        loop {
            tick.tick().await;
            reaper.host.reap_idle(&*reaper.events).await;
        }
    });

    loop {
        let (stream, _) = listener.accept().await.map_err(|e| e.to_string())?;
        let (server, token) = (server.clone(), token.clone());
        tokio::spawn(async move {
            if let Err(e) = connection(server, stream, token).await {
                eprintln!("e2e connection: {e}");
            }
        });
    }
}

/// 16 random bytes as hex. tungstenite's WebSocket key draws them from an OS-seeded CSPRNG.
fn token() -> String {
    use base64::Engine;
    let key = tokio_tungstenite::tungstenite::handshake::client::generate_key();
    let bytes = base64::engine::general_purpose::STANDARD.decode(key).expect("tungstenite's key is base64");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Answer one HTTP request for an artifact page: `GET /<token>`, then close.
async fn serve_page(pages: &Arc<crate::pages::Pages>, mut stream: TcpStream) -> std::io::Result<()> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut buf = vec![0u8; 8192];
    let mut n = 0;
    while n < buf.len() {
        let k = stream.read(&mut buf[n..]).await?;
        n += k;
        if k == 0 || buf[..n].windows(4).any(|w| w == b"\r\n\r\n") {
            break;
        }
    }
    let head = String::from_utf8_lossy(&buf[..n]);
    let path = head.split_whitespace().nth(1).unwrap_or("/");
    let token = path.trim_start_matches('/').split(['?', '#']).next().unwrap_or("").to_owned();
    let pages = pages.clone();
    let s = tokio::task::spawn_blocking(move || pages.serve(&token)).await.map_err(std::io::Error::other)?;
    let mut out = format!("HTTP/1.1 {} {}\r\nContent-Length: {}\r\nConnection: close\r\n", s.status, if s.status == 200 { "OK" } else { "Not Found" }, s.body.len());
    for (k, v) in s.headers {
        out.push_str(&format!("{k}: {v}\r\n"));
    }
    out.push_str("\r\n");
    stream.write_all(out.as_bytes()).await?;
    stream.write_all(&s.body).await?;
    stream.shutdown().await
}

async fn connection(server: Arc<Server>, stream: TcpStream, token: String) -> Result<(), String> {
    let path = format!("/{token}");
    let check = |req: &Request, res: Response| -> Result<Response, ErrorResponse> {
        if req.uri().path() == path {
            Ok(res)
        } else {
            let mut deny = ErrorResponse::new(Some("bad token".into()));
            *deny.status_mut() = StatusCode::FORBIDDEN;
            Err(deny)
        }
    };
    let ws = tokio_tungstenite::accept_hdr_async(stream, check).await.map_err(|e| e.to_string())?;
    let (mut sink, mut source) = ws.split();

    // One writer: replies and channel frames from this page, status events for every page.
    let (out, mut outbox) = mpsc::unbounded_channel::<String>();
    let mut statuses = server.events.0.subscribe();
    let writer = tokio::spawn(async move {
        loop {
            let text = tokio::select! {
                m = outbox.recv() => match m { Some(t) => t, None => break },
                s = statuses.recv() => match s {
                    Ok(t) => t,
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(_) => break,
                },
            };
            if sink.send(Message::text(text)).await.is_err() {
                break;
            }
        }
    });

    while let Some(msg) = source.next().await {
        let text = match msg {
            Ok(Message::Text(t)) => t,
            Ok(Message::Close(_)) | Err(_) => break,
            Ok(_) => continue,
        };
        let call: Call = match serde_json::from_str(text.as_str()) {
            Ok(c) => c,
            Err(e) => {
                eprintln!("e2e: bad call: {e}");
                continue;
            }
        };
        let (server, out) = (server.clone(), out.clone());
        tokio::spawn(async move {
            let id = call.id;
            let reply = match dispatch(&server, &out, call.cmd, call.args).await {
                Ok(value) => json!({ "id": id, "ok": true, "value": value }),
                Err(error) => json!({ "id": id, "ok": false, "error": error }),
            };
            let _ = out.send(reply.to_string());
        });
    }
    // The page is gone (reload or close); its channels fail from now on, like a dropped webview.
    writer.abort();
    Ok(())
}

fn arg<T: serde::de::DeserializeOwned>(args: &Value, key: &str) -> Result<T, String> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Value::Null)).map_err(|e| format!("argument {key}: {e}"))
}

fn to_value<T: serde::Serialize>(v: T) -> Result<Value, String> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

// Never discover the user's own hosts. A test terminal must share this disposable home.
fn collab_home() -> Option<PathBuf> {
    std::env::var_os("OMPI_E2E_COLLAB_HOME").map(PathBuf::from).filter(|p| p.is_absolute() && p.is_dir())
}

async fn dispatch(s: &Server, out: &mpsc::UnboundedSender<String>, cmd: String, args: Value) -> Result<Value, String> {
    let host = &s.host;
    match cmd.as_str() {
        "omp_info" => to_value(commands::omp_info().await?),
        "omp_check_update" => to_value(commands::omp_check_update().await?),
        "omp_setup_plan" => to_value(commands::omp_setup_plan().await?),
        "omp_setup_start" => to_value(commands::omp_setup_start(arg(&args, "kind")?).await?),
        "omp_setup_state" => to_value(commands::omp_setup_state().await?),
        "omp_setup_stop" => to_value(commands::omp_setup_stop().await?),
        "collab_list" => match collab_home() {
            Some(home) => to_value(crate::collab::list(Some(&home)).await?),
            None => Ok(json!([])),
        },
        "collab_link" => {
            let home = collab_home().ok_or("changed")?;
            let id: String = arg(&args, "instanceId")?;
            let url = crate::collab::link(Some(&home), &id, arg(&args, "generation")?, arg(&args, "access")?).await?;
            Ok(Value::String(url))
        }
        // The e2e host keeps its own watcher on the data folder it started with.
        "omp_redetect" => to_value(crate::omp::redetect().await?.info.clone()),
        "omp_candidates" => to_value(crate::omp::candidates().await),
        // The e2e host keeps to the omp it was started with.
        "omp_choose" => Err("the e2e host can't switch omp".to_string()),
        "omp_models" => to_value(commands::omp_models().await?),
        "model_context" => to_value(commands::model_context(arg(&args, "provider")?, arg(&args, "modelId")?).await?),
        "save_model_context" => to_value(commands::save_model_context(arg(&args, "provider")?, arg(&args, "modelId")?, arg(&args, "revision")?, arg(&args, "input")?).await?),
        // omp's CLI and agent folder already point at the isolated store (PI_CODING_AGENT_DIR).
        "omp_config_list" => to_value(commands::omp_config_list().await?),
        "omp_config_set" => to_value(commands::omp_config_set(arg(&args, "key")?, arg(&args, "value")?).await?),
        "dir_bytes" => to_value(commands::dir_bytes(arg(&args, "paths")?).await),
        "folders" => to_value(commands::folders(arg(&args, "paths")?)),
        "folder_editors" => to_value(crate::open_in::folder_editors().await),
        "open_folder" => to_value(crate::open_in::open_folder(arg(&args, "path")?, arg(&args, "editor")?).await?),
        "clipboard_files" => to_value(commands::clipboard_files()),
        "memory_list" => to_value(commands::memory_list(arg(&args, "db")?).await?),
        "omp_config_reset" => to_value(commands::omp_config_reset(arg(&args, "key")?).await?),
        "omp_auth_key" => to_value(commands::omp_auth_key(arg(&args, "provider")?, arg(&args, "key")?).await?),
        "omp_config_options" => to_value(commands::omp_config_options(arg(&args, "key")?).await?),
        "mcp_servers" => to_value(commands::mcp_servers().await?),
        "mcp_save" => to_value(commands::mcp_save(arg(&args, "name")?, arg(&args, "server")?, arg(&args, "renameFrom")?).await?),
        "mcp_test" => to_value(commands::mcp_test(arg(&args, "server")?).await?),
        // The plugins folder follows PI_CONFIG_DIR, which the harness's start line sets.
        "plugin_list" => to_value(commands::plugin_list().await?),
        "plugin_set_enabled" => to_value(commands::plugin_set_enabled(arg(&args, "name")?, arg(&args, "enabled")?, arg(&args, "scope")?).await?),
        "plugin_features" => to_value(commands::plugin_features(arg(&args, "name")?).await?),
        "plugin_set_features" => to_value(commands::plugin_set_features(arg(&args, "name")?, arg(&args, "on")?).await?),
        "plugin_settings" => to_value(commands::plugin_settings(arg(&args, "name")?).await?),
        "plugin_set_setting" => to_value(commands::plugin_set_setting(arg(&args, "name")?, arg(&args, "key")?, arg(&args, "value")?).await?),
        "plugin_doctor" => to_value(commands::plugin_doctor(arg(&args, "fix")?).await?),
        "plugin_upgrade" => to_value(commands::plugin_upgrade(arg(&args, "name")?).await?),
        "plugin_uninstall" => to_value(commands::plugin_uninstall(arg(&args, "name")?).await?),
        "plugin_search" => to_value(commands::plugin_search(arg(&args, "text")?, arg(&args, "from")?).await?),
        "plugin_package" => to_value(commands::plugin_package(arg(&args, "name")?).await?),
        "plugin_install" => to_value(commands::plugin_install(arg(&args, "spec")?).await?),
        "marketplace_list" => to_value(commands::marketplace_list().await?),
        "marketplace_add" => to_value(commands::marketplace_add(arg(&args, "source")?).await?),
        "marketplace_refresh" => to_value(commands::marketplace_refresh(arg(&args, "name")?).await?),
        "marketplace_remove" => to_value(commands::marketplace_remove(arg(&args, "name")?).await?),
        "marketplace_upgrade" => to_value(commands::marketplace_upgrade(arg(&args, "id")?).await?),
        "plugin_updates" => to_value(commands::plugin_updates().await?),
        "no_project_root" => to_value(crate::noproject::root(&s.data)?.to_string_lossy()),
        "no_project_new" => to_value(crate::noproject::create(&s.data)?.to_string_lossy()),
        "missing_folders" => to_value(commands::missing_folders(arg(&args, "paths")?)),
        "no_project_files" => to_value(crate::noproject::files(&s.data, &arg::<String>(&args, "path")?)?),
        "no_project_remove" => to_value(crate::noproject::remove(&s.data, &arg::<String>(&args, "path")?)?),
        "made_root" => to_value(crate::made::root(&s.data)?.to_string_lossy()),
        "terminal_open" => {
            let id: u64 = arg(&args, "output")?;
            let out = out.clone();
            // Bytes go as base64, the exit as JSON; the page's IPC stand-in turns them back.
            let channel = Channel::new(move |body| {
                let frame = match body {
                    InvokeResponseBody::Raw(bytes) => format!(r#"{{"channel":{id},"bytes":"{}"}}"#, base64::Engine::encode(&base64::engine::general_purpose::STANDARD, bytes)),
                    InvokeResponseBody::Json(json) => format!(r#"{{"channel":{id},"message":{json}}}"#),
                };
                let _ = out.send(frame);
                Ok(())
            });
            to_value(crate::terminal::open(&s.terminals, &arg::<String>(&args, "cwd")?, arg(&args, "cols")?, arg(&args, "rows")?, arg::<Option<String>>(&args, "command")?.as_deref(), channel)?)
        }
        "terminal_write" => to_value(crate::terminal::write(&s.terminals, arg(&args, "id")?, &arg::<String>(&args, "data")?)?),
        "terminal_resize" => to_value(crate::terminal::resize(&s.terminals, arg(&args, "id")?, arg(&args, "cols")?, arg(&args, "rows")?)?),
        "terminal_close" => {
            crate::terminal::close(&s.terminals, arg(&args, "id")?);
            Ok(Value::Null)
        }
        "terminal_busy" => to_value(crate::terminal::busy(&s.terminals, &arg::<Vec<u32>>(&args, "ids")?)),
        "made_read" => to_value(crate::made::read(&s.data, &arg::<String>(&args, "path")?)?),
        "made_link" => to_value(crate::made::link(&s.data, &arg::<String>(&args, "path")?).await?),
        "made_remove" => to_value(crate::made::remove(&s.data, &arg::<String>(&args, "path")?)?),
        "plugin_view_page" => {
            let file = crate::made::view_file(&arg::<String>(&args, "dir")?, &arg::<String>(&args, "view")?)?;
            let token = s.pages.register_view(file, &json!({ "state": arg::<Value>(&args, "state")?, "theme": arg::<Value>(&args, "theme")? }));
            to_value(format!("http://127.0.0.1:{}/{token}", s.pages_port))
        }
        "omp_usage" => to_value(commands::omp_usage().await?),
        "omp_stats" => to_value(commands::omp_stats().await?),
        "omp_history" => to_value(commands::omp_history(arg(&args, "daysFrom")?, arg(&args, "modelsFrom")?).await?),
        "session_artifacts" => to_value(commands::session_artifacts(arg(&args, "file")?).await?),
        "artifact_read" => to_value(commands::artifact_read(arg(&args, "file")?, arg(&args, "name")?).await?),
        "artifact_preview" => to_value(commands::artifact_preview(arg(&args, "file")?, arg(&args, "name")?).await?),
        "artifact_folder" => to_value(commands::artifact_folder(arg(&args, "file")?, arg(&args, "folder")?, arg(&args, "search")?).await?),
        "artifact_moves" => to_value(commands::artifact_moves(arg(&args, "file")?).await?),
        "artifact_organize" => to_value(commands::artifact_organize(arg(&args, "file")?, arg(&args, "action")?, arg(&args, "name")?, arg(&args, "destination")?).await?),
        "artifact_history" => to_value(commands::artifact_history(arg(&args, "file")?, arg(&args, "name")?).await?),
        "artifact_version" => to_value(commands::artifact_version(arg(&args, "file")?, arg(&args, "name")?, arg(&args, "index")?).await?),
        "artifact_save" => to_value(commands::artifact_save(arg(&args, "file")?, arg(&args, "name")?, arg(&args, "index")?, arg(&args, "dest")?, arg(&args, "converted")?, arg(&args, "picture")?).await?),
        "artifact_write" => to_value(commands::artifact_write(arg(&args, "file")?, arg(&args, "name")?, arg(&args, "text")?, arg(&args, "base")?, arg(&args, "run")?).await?),
        "artifact_comments" => to_value(commands::artifact_comments(arg(&args, "file")?, arg(&args, "name")?).await?),
        "artifact_comment" => to_value(commands::artifact_comment(arg(&args, "file")?, arg(&args, "name")?, arg(&args, "event")?).await?),
        "artifact_page" => {
            let agent = crate::omp::get().await?.info.agent_dir.clone();
            let token = s.pages.register(&agent, &arg::<String>(&args, "file")?, &arg::<String>(&args, "name")?, arg(&args, "index")?, arg(&args, "hosts")?)?;
            to_value(format!("http://127.0.0.1:{}/{token}", s.pages_port))
        }
        "session_live" => to_value(commands::live_sessions(host)),
        "session_pin" => to_value(commands::session_pin(arg(&args, "id")?, arg(&args, "pinned")?).await?),
        "session_search" => to_value(commands::session_search(arg(&args, "query")?, arg(&args, "limit")?, arg(&args, "files")?).await?),
        "session_text" => to_value(commands::session_text(arg(&args, "file")?).await?),
        "storage_report" => to_value(commands::storage_report().await?),
        "storage_clean" => to_value(commands::storage_clean().await?),
        // Only sessions under the e2e workspace: the page never sees the user's real projects.
        "session_list" => {
            // Never deletes: the store may be the user's own.
            let all = commands::session_list(false).await?;
            to_value(all.into_iter().filter(|m| in_workspace(m, &s.workspace) || crate::noproject::contains(&s.data, &m.cwd)).collect::<Vec<_>>())
        }
        "session_access" => to_value(commands::access(host, &arg::<String>(&args, "file")?, arg(&args, "handle")?).await?),
        "session_open" => {
            let open: OpenArgs = arg(&args, "args")?;
            // A page restored from an earlier run may name a session in another store, such as
            // the user's own; resuming it there would write to it. A file not written yet (a
            // session nothing was sent to) isn't resumed at all (`Host::open`).
            if let Some(file) = open.resume.as_deref().filter(|f| Path::new(f).exists()) {
                let agent = crate::omp::get().await?.info.agent_dir.clone();
                crate::sessions::owned_session_file(&agent, file)?;
            }
            let ctx = OpenCtx { data: s.data.clone(), bridge: s.bridge.clone(), events: s.events.clone(), configs: s.configs.clone() };
            to_value(commands::open_session(host, &s.runs, ctx, open).await?)
        }
        "session_attach" => {
            let handle: u64 = arg(&args, "handle")?;
            let id: u64 = arg(&args, "channel")?;
            let out = out.clone();
            let channel = Channel::new(move |body| {
                if let InvokeResponseBody::Json(frame) = body {
                    let _ = out.send(format!(r#"{{"channel":{id},"message":{frame}}}"#));
                }
                Ok(())
            });
            host.attach(handle, channel)?;
            Ok(Value::Null)
        }
        "session_detach" => {
            host.detach(arg(&args, "handle")?);
            Ok(Value::Null)
        }
        "session_status" => to_value(host.status(arg(&args, "handle")?)),
        "session_log" => to_value(commands::session_log(arg(&args, "file")?, arg(&args, "id")?).await?),
        "session_send" => {
            host.send(arg(&args, "handle")?, arg(&args, "frame")?)?;
            Ok(Value::Null)
        }
        "session_visible" => {
            host.set_visible(arg(&args, "handle")?, arg(&args, "visible")?);
            Ok(Value::Null)
        }
        "session_request" => {
            let timeout_ms: Option<u64> = arg(&args, "timeoutMs")?;
            let timeout = timeout_ms.map_or(crate::host::REQUEST_TIMEOUT, |ms| Duration::from_millis(ms.clamp(1_000, 30 * 60_000)));
            let raw = host.request_within(arg(&args, "handle")?, arg(&args, "command")?, timeout).await?;
            serde_json::from_str(raw.get()).map_err(|e| e.to_string())
        }
        "session_refresh_file" => {
            host.refresh_session_file(&*s.events, arg(&args, "handle")?).await;
            Ok(Value::Null)
        }
        "session_close" => {
            host.close(arg(&args, "handle")?).await;
            Ok(Value::Null)
        }
        "session_delete" => to_value(commands::session_delete(arg(&args, "file")?).await?),
        "session_versions" => to_value(commands::session_versions(arg(&args, "file")?, arg(&args, "others")?).await?),
        "plan_read" => to_value(commands::plan_read(arg(&args, "file")?, arg(&args, "slug")?).await?),
        "plan_write" => to_value(commands::plan_write(arg(&args, "file")?, arg(&args, "slug")?, arg(&args, "content")?).await?),
        "omp_blob" => to_value(commands::omp_blob(arg(&args, "hash")?).await?),
        "session_page" => {
            let agent = crate::omp::get().await?.info.agent_dir.clone();
            let page = crate::sessions::read_page(&agent, &arg::<String>(&args, "file")?, arg(&args, "before")?, arg(&args, "maxBytes")?)?;
            serde_json::from_str(&page).map_err(|e| e.to_string())
        }
        "plan_save" => to_value(commands::plan_save(arg(&args, "path")?, arg(&args, "content")?).await?),
        "drafts_load" => to_value(crate::drafts::load(&s.data)?),
        "draft_write" => {
            let (id, body): (String, Option<String>) = (arg(&args, "id")?, arg(&args, "body")?);
            to_value(crate::drafts::write(&s.data, &id, body.as_deref())?)
        }
        "draft_picture_write" => {
            let (id, data): (String, Option<String>) = (arg(&args, "id")?, arg(&args, "data")?);
            to_value(crate::drafts::write_picture(&s.data, &id, data.as_deref())?)
        }
        "draft_picture" => to_value(crate::drafts::picture(&s.data, &arg::<String>(&args, "id")?)?),
        "drafts_bytes" => to_value(crate::drafts::bytes(&s.data)),
        "drafts_clear" => to_value(crate::drafts::clear(&s.data)?),
        "palette_read" => to_value(commands::palette_read(arg(&args, "path")?).await?),
        "palette_write" => to_value(commands::palette_write(arg(&args, "path")?, arg(&args, "content")?).await?),
        "scope_set" => {
            let scope: Scope = arg(&args, "scope")?;
            to_value(commands::set_scope(&s.data, &s.runs, arg(&args, "runKey")?, scope, arg(&args, "planning")?)?)
        }
        "browser_allow" => to_value(commands::allow_browser(&s.data, &s.runs, arg(&args, "runKey")?)?),
        "workspace_rules_set" => {
            let rules: BTreeMap<String, Policy> = arg(&args, "rules")?;
            to_value(commands::set_workspace_rules(&s.data, &arg::<String>(&args, "workspaceId")?, &rules)?)
        }
        // Stand-ins for native dialogs: the folder picker gets the e2e workspace (a folder added to
        // a project, a `library` folder beside it, plans/W56), a file picker its notes.txt, a save
        // dialog the file name it suggests (or saved-plan.md) inside it.
        "e2e_pick" => {
            let directory: bool = arg::<Option<bool>>(&args, "directory")?.unwrap_or(false);
            let adding = arg::<Option<String>>(&args, "title")?.is_some_and(|t| t.starts_with("Add a folder to"));
            let p = if directory && adding {
                let lib = s.workspace.with_file_name("library");
                std::fs::create_dir_all(&lib).map_err(|e| e.to_string())?;
                std::fs::write(lib.join("strings.ts"), "export const shout = (s: string) => s.toUpperCase()\n").map_err(|e| e.to_string())?;
                lib
            } else if directory {
                s.workspace.clone()
            } else {
                s.workspace.join("notes.txt")
            };
            Ok(Value::String(p.to_string_lossy().into_owned()))
        }
        "e2e_save_path" => {
            let name = arg::<Option<String>>(&args, "name")?.unwrap_or_else(|| "saved-plan.md".into());
            let name = Path::new(&name).file_name().ok_or("no file name")?.to_owned();
            Ok(Value::String(s.workspace.join(name).to_string_lossy().into_owned()))
        }
        // The harness has no window to watch and no log file: page errors go to its terminal.
        "heartbeat" => Ok(Value::Null),
        "log_error" => {
            eprintln!("page: {}", arg::<String>(&args, "message")?);
            Ok(Value::Null)
        }
        "ompi_log" => Err("the e2e host keeps no log".into()),
        // Its stores live in the page's localStorage.
        "store_unreadable" => Ok(Value::Null),
        other => Err(format!("e2e host: unknown command {other}")),
    }
}

/// A session in the e2e workspace, or in a worktree of it (`/wt`).
fn in_workspace(m: &crate::sessions::SessionMeta, root: &Path) -> bool {
    Path::new(&m.cwd).starts_with(root) || m.checkout.as_deref().is_some_and(|c| Path::new(c).starts_with(root))
}
