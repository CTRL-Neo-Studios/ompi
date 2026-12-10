//! omp's own configuration, for Settings: its config keys through the `omp config` CLI (so omp
//! validates and stores every value itself), and the MCP servers in `<agentDir>/mcp.json`, which
//! is edited in place (unknown fields kept, written atomically) and can be probed: a short MCP
//! handshake over stdio or HTTP that lists a server's tools.

use crate::omp;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

/// The value no enum accepts: `omp config set <key> PROBE` fails and lists the valid ones.
const PROBE: &str = "__ompi_probe__";
const PROTOCOL: &str = "2025-06-18";
const TEST_TIMEOUT: Duration = Duration::from_secs(15);
/// `tools/list` pages followed before giving up on a server that never ends its list.
const MAX_PAGES: usize = 20;

/// `omp <args>` in the agent folder, so no project's `.omp` layer colours the answer.
pub(crate) async fn cli(args: &[&str]) -> Result<omp::Ran, String> {
    cli_with(args, None).await
}

async fn cli_with(args: &[&str], input: Option<&str>) -> Result<omp::Ran, String> {
    let o = omp::get().await?;
    omp::exec(Path::new(&o.info.path), args, &o.env, Some(Path::new(&o.info.agent_dir)), input).await
}

/// Store an API key for a provider `/login` doesn't offer, with `omp auth import -` (the format
/// `omp auth export` writes). The key goes over stdin, never as an argument. omp replaces the
/// provider's stored key, if any; sessions started afterwards use it (plans/W8 §6).
pub async fn auth_key(provider: &str, key: &str) -> Result<(), String> {
    let doc = json!({ "version": 1, "credentials": [{ "provider": provider, "credential": { "type": "api_key", "key": key } }] });
    let ran = cli_with(&["auth", "import", "-"], Some(&doc.to_string())).await?;
    if ran.ok { Ok(()) } else { Err(failure(&ran)) }
}

/// What omp said went wrong, without its `Error:` prefix or the usage hint after a blank line.
fn failure(ran: &omp::Ran) -> String {
    let text = if ran.stderr.trim().is_empty() { ran.stdout.trim() } else { ran.stderr.trim() };
    let first = text.split("\n\n").next().unwrap_or(text).trim();
    let first = first.strip_prefix("Error: ").or_else(|| first.strip_prefix("error: ")).unwrap_or(first);
    if first.is_empty() { "omp config failed".into() } else { first.to_string() }
}

/// Every config key: `{ key: { value?, type, description, redacted? } }` (`omp config list --json`).
pub async fn config_list() -> Result<Value, String> {
    let ran = cli(&["config", "list", "--json"]).await?;
    if !ran.ok {
        return Err(failure(&ran));
    }
    serde_json::from_str(&ran.stdout).map_err(|e| format!("omp config list: {e}"))
}

/// One key as omp holds it now: `{ key, value?, type, description }`.
async fn config_get(key: &str) -> Result<Value, String> {
    let ran = cli(&["config", "get", key, "--json"]).await?;
    if !ran.ok {
        return Err(failure(&ran));
    }
    serde_json::from_str(&ran.stdout).map_err(|e| format!("omp config get {key}: {e}"))
}

/// `omp config set <key> <value>`; the value is one argument (JSON for arrays and records).
/// Returns the key as omp stored it, so the UI shows what omp kept rather than what was typed.
pub async fn config_set(key: &str, value: &str) -> Result<Value, String> {
    // `--`: a value such as `-1` would otherwise be read as a flag.
    let ran = cli(&["config", "set", key, "--", value]).await?;
    if !ran.ok {
        return Err(failure(&ran));
    }
    config_get(key).await
}

/// `omp config reset <key>`: back to omp's default. Returns the key as it is afterwards.
pub async fn config_reset(key: &str) -> Result<Value, String> {
    let ran = cli(&["config", "reset", key]).await?;
    if !ran.ok {
        return Err(failure(&ran));
    }
    config_get(key).await
}

/// The values an enum key accepts. omp's CLI doesn't list them, but setting an invalid one fails
/// with `Invalid value: X. Valid values: a, b, c`. Only enum keys are probed; if omp accepts the
/// probe anyway, the key is put back as it was and the list is empty.
pub async fn config_options(key: &str) -> Result<Vec<String>, String> {
    let before = config_get(key).await?;
    if before.get("type").and_then(Value::as_str) != Some("enum") {
        return Ok(Vec::new());
    }
    let ran = cli(&["config", "set", key, "--", PROBE]).await?;
    if ran.ok {
        log::warn!("omp accepted the probe value for {key}; resetting it");
        let after = config_reset(key).await?;
        if let Some(Value::String(was)) = before.get("value").filter(|v| Some(*v) != after.get("value")) {
            cli(&["config", "set", key, "--", was]).await?;
        }
        return Ok(Vec::new());
    }
    Ok(parse_valid_values(&format!("{}\n{}", ran.stderr, ran.stdout)))
}

/// The list after `Valid values:` in omp's error text, to the end of that line.
fn parse_valid_values(text: &str) -> Vec<String> {
    let Some((_, rest)) = text.split_once("Valid values:") else { return Vec::new() };
    let line = rest.lines().next().unwrap_or("");
    line.split(',').map(|v| v.trim().trim_end_matches('.').trim_matches(['"', '\'', '`']).to_string()).filter(|v| !v.is_empty()).collect()
}

// ───────────────────────────── mcp.json ─────────────────────────────

async fn mcp_file() -> Result<PathBuf, String> {
    Ok(Path::new(&omp::get().await?.info.agent_dir).join("mcp.json"))
}

/// One writer at a time: two saves must not both read the file before either writes it.
static MCP_WRITE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Bytes in the folders `paths` name, all files below them; a missing one counts 0. Settings ›
/// Memory watches omp's embedding caches with it while recall by meaning downloads (plans/W9).
pub fn dir_bytes(paths: &[String]) -> u64 {
    fn walk(p: &Path) -> u64 {
        let Ok(meta) = std::fs::symlink_metadata(p) else { return 0 };
        if !meta.is_dir() {
            return meta.len();
        }
        std::fs::read_dir(p).map(|d| d.flatten().map(|e| walk(&e.path())).sum()).unwrap_or(0)
    }
    paths.iter().map(|p| walk(Path::new(p))).sum()
}

/// The `mcpServers` object of `<agentDir>/mcp.json`, in file order; `{}` when there is no file.
pub async fn mcp_read() -> Result<Value, String> {
    read_servers(&mcp_file().await?)
}

/// Add or replace server `name` (`Some`), or remove it (`None`). `rename_from` is the name the
/// server had when editing began; `None` means a new one, which may not replace an existing one.
/// Returns the servers afterwards.
pub async fn mcp_write(name: &str, server: Option<Value>, rename_from: Option<String>) -> Result<Value, String> {
    let file = mcp_file().await?;
    let _guard = MCP_WRITE.lock().await;
    write_server(&file, name, server, rename_from.as_deref())?;
    read_servers(&file)
}

fn read_root(file: &Path) -> Result<Option<(String, Value)>, String> {
    let text = match std::fs::read_to_string(file) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("{}: {e}", file.display())),
    };
    if text.trim().is_empty() {
        return Ok(None);
    }
    let root: Value = serde_json::from_str(&text).map_err(|e| format!("{} isn't valid JSON ({e}). Fix it by hand; ompi won't overwrite it.", file.display()))?;
    if !root.is_object() {
        return Err(format!("{} doesn't hold a JSON object", file.display()));
    }
    Ok(Some((text, root)))
}

fn read_servers(file: &Path) -> Result<Value, String> {
    let servers = read_root(file)?.and_then(|(_, root)| root.get("mcpServers").filter(|s| s.is_object()).cloned());
    Ok(servers.unwrap_or_else(|| json!({})))
}

/// Change only `mcpServers[name]` in `file` and keep everything else as it was read, key order
/// included. Written to a temp file beside it and renamed over, so a crash never leaves half a
/// file; a missing file is created (private: it can hold tokens).
fn write_server(file: &Path, name: &str, server: Option<Value>, rename_from: Option<&str>) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("The server needs a name".into());
    }
    let (text, mut root) = read_root(file)?.unwrap_or_else(|| (String::new(), json!({})));
    let obj = root.as_object_mut().expect("read_root returns objects");
    let slot = obj.entry("mcpServers").or_insert_with(|| json!({}));
    if !slot.is_object() {
        return Err(format!("mcpServers in {} isn't an object", file.display()));
    }
    let servers = slot.as_object_mut().expect("checked above");
    match server {
        None => {
            servers.shift_remove(name);
        }
        Some(def) => {
            if !def.is_object() {
                return Err("A server is a JSON object".into());
            }
            match rename_from {
                Some(old) if old == name => {}
                _ if servers.contains_key(name) => return Err(format!("There is already a server named {name}")),
                // A rename keeps the server's place in the file.
                Some(old) => {
                    if let Some(at) = servers.keys().position(|k| k == old) {
                        servers.shift_remove(old);
                        servers.shift_insert(at, name.to_string(), Value::Null);
                    }
                }
                None => {}
            }
            servers.insert(name.to_string(), def);
        }
    }
    let mut body = Vec::new();
    // Keep the file's indentation: omp and editors differ on tabs.
    let indent: &[u8] = if text.contains("\n\t") { b"\t" } else { b"  " };
    let mut ser = serde_json::Serializer::with_formatter(&mut body, serde_json::ser::PrettyFormatter::with_indent(indent));
    root.serialize(&mut ser).map_err(|e| e.to_string())?;
    body.push(b'\n');

    let dir = file.parent().ok_or("mcp.json has no folder")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let tmp = dir.join(format!(".mcp.json.ompi-{}.tmp", std::process::id()));
    let written = (|| -> std::io::Result<()> {
        std::fs::write(&tmp, &body)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(file).map(|m| m.permissions().mode() & 0o777).unwrap_or(0o600);
            std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(mode))?;
        }
        std::fs::rename(&tmp, file)
    })();
    written.map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("{}: {e}", file.display())
    })
}

// ───────────────────────────── probing a server ─────────────────────────────

/// What a test of one server found.
#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct McpProbe {
    pub ok: bool,
    pub server_name: Option<String>,
    pub server_version: Option<String>,
    pub tools: Vec<String>,
    pub error: Option<String>,
    pub ms: u64,
}

/// What the handshake learned, before timing and errors are folded into a `McpProbe`.
#[derive(Default, Debug)]
struct Found {
    name: Option<String>,
    version: Option<String>,
    tools: Vec<String>,
}

/// Connect to one server definition the way a session would, far enough to list its tools:
/// `initialize`, `notifications/initialized`, `tools/list`. Never an `Err`: a failure is a probe
/// with `ok: false` and the reason.
pub async fn mcp_test(server: Value) -> McpProbe {
    let started = Instant::now();
    let kind = kind_of(&server);
    let result = match kind {
        "sse" => Err("Testing isn't supported for SSE servers".to_string()),
        "http" => match tokio::time::timeout(TEST_TIMEOUT, probe_http(&server)).await {
            Ok(r) => r,
            Err(_) => Err(format!("The server didn't answer within {}s", TEST_TIMEOUT.as_secs())),
        },
        "stdio" => match omp::get().await {
            Ok(o) => probe_stdio(&server, &o.env).await,
            Err(e) => Err(e),
        },
        other => Err(format!("ompi doesn't know the server type {other:?}")),
    };
    let ms = started.elapsed().as_millis() as u64;
    match result {
        Ok(f) => McpProbe { ok: true, server_name: f.name, server_version: f.version, tools: f.tools, error: None, ms },
        Err(error) => McpProbe { error: Some(error), ms, ..McpProbe::default() },
    }
}

/// `type`, or what the fields imply: a `command` is stdio, a `url` is HTTP.
fn kind_of(server: &Value) -> &str {
    match server.get("type").and_then(Value::as_str) {
        Some("streamable-http" | "streamableHttp") => "http",
        Some(t) if !t.is_empty() => t,
        _ if server.get("command").is_some() => "stdio",
        _ if server.get("url").is_some() => "http",
        _ => "stdio",
    }
}

fn string_map(v: Option<&Value>) -> Vec<(String, String)> {
    let Some(Value::Object(m)) = v else { return Vec::new() };
    m.iter().map(|(k, v)| (k.clone(), v.as_str().map_or_else(|| v.to_string(), str::to_string))).collect()
}

fn request(id: u64, method: &str, params: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })
}

fn initialize() -> Value {
    request(1, "initialize", json!({ "protocolVersion": PROTOCOL, "capabilities": {}, "clientInfo": { "name": "ompi", "version": env!("CARGO_PKG_VERSION") } }))
}

fn initialized() -> Value {
    json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })
}

fn tools_list(id: u64, cursor: Option<&str>) -> Value {
    request(id, "tools/list", cursor.map_or_else(|| json!({}), |c| json!({ "cursor": c })))
}

/// The `result` of a JSON-RPC response, or its error as text.
fn result_of(mut response: Value) -> Result<Value, String> {
    if let Some(err) = response.get("error").filter(|e| !e.is_null()) {
        let message = err.get("message").and_then(Value::as_str).unwrap_or("unknown error");
        return Err(format!("The server answered with an error: {message}"));
    }
    Ok(response.get_mut("result").map(Value::take).unwrap_or(Value::Null))
}

fn take_server_info(found: &mut Found, init: &Value) {
    let info = init.get("serverInfo");
    let text = |k: &str| info.and_then(|i| i.get(k)).and_then(Value::as_str).map(str::to_string);
    found.name = text("title").or_else(|| text("name"));
    found.version = text("version");
}

/// Add one `tools/list` page's names; the cursor of the next page, if there is one.
fn take_tools(found: &mut Found, page: &Value) -> Option<String> {
    if let Some(tools) = page.get("tools").and_then(Value::as_array) {
        found.tools.extend(tools.iter().filter_map(|t| t.get("name").and_then(Value::as_str)).map(str::to_string));
    }
    page.get("nextCursor").and_then(Value::as_str).filter(|c| !c.is_empty()).map(str::to_string)
}

fn is_response(v: &Value, id: u64) -> bool {
    v.get("id").and_then(Value::as_u64) == Some(id) && (v.get("result").is_some() || v.get("error").is_some())
}

/// Start the server's command with the login-shell environment plus its own, and speak
/// newline-delimited JSON-RPC on its stdin and stdout. The child is stopped afterwards; a
/// failure carries the last lines it wrote to stderr.
async fn probe_stdio(server: &Value, env: &HashMap<String, String>) -> Result<Found, String> {
    let command = server.get("command").and_then(Value::as_str).map(str::trim).filter(|c| !c.is_empty()).ok_or("The server has no command")?;
    let args: Vec<String> = server.get("args").and_then(Value::as_array).map(|a| a.iter().map(|v| v.as_str().map_or_else(|| v.to_string(), str::to_string)).collect()).unwrap_or_default();
    let mut cmd = omp::command(omp::resolve(command, env));
    cmd.args(&args)
        .env_clear()
        .envs(env)
        .envs(string_map(server.get("env")))
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    if let Some(home) = Some(omp::home(env)).filter(|h| Path::new(h).is_dir()) {
        cmd.current_dir(home);
    }
    let mut child = cmd.spawn().map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { format!("{command} wasn't found on your PATH") } else { format!("Couldn't start {command}: {e}") })?;
    let mut stdin = child.stdin.take().ok_or("no stdin")?;
    let mut lines = BufReader::new(child.stdout.take().ok_or("no stdout")?).lines();
    let stderr = child.stderr.take().ok_or("no stderr")?;
    // Keep reading stderr so a chatty server never blocks on a full pipe; remember its end.
    let tail = std::sync::Arc::new(parking_lot::Mutex::new(VecDeque::<String>::new()));
    let sink = tail.clone();
    let drain = tokio::spawn(async move {
        let mut err = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = err.next_line().await {
            let mut t = sink.lock();
            if t.len() == 5 {
                t.pop_front();
            }
            t.push_back(line.chars().take(300).collect());
        }
    });

    let talk = async {
        async fn say(stdin: &mut tokio::process::ChildStdin, msg: &Value) -> Result<(), String> {
            stdin.write_all(format!("{msg}\n").as_bytes()).await.map_err(|_| "The server closed its input".to_string())?;
            stdin.flush().await.map_err(|e| e.to_string())
        }
        async fn hear(lines: &mut tokio::io::Lines<BufReader<tokio::process::ChildStdout>>, id: u64) -> Result<Value, String> {
            loop {
                let line = lines.next_line().await.map_err(|e| e.to_string())?.ok_or("The server exited before it answered")?;
                // Anything else on stdout (logs, its own requests and notifications) is skipped.
                if let Ok(v) = serde_json::from_str::<Value>(line.trim()) {
                    if is_response(&v, id) {
                        return result_of(v);
                    }
                }
            }
        }
        let mut found = Found::default();
        say(&mut stdin, &initialize()).await?;
        take_server_info(&mut found, &hear(&mut lines, 1).await?);
        say(&mut stdin, &initialized()).await?;
        let mut cursor: Option<String> = None;
        for page in 0..MAX_PAGES {
            let id = 2 + page as u64;
            say(&mut stdin, &tools_list(id, cursor.as_deref())).await?;
            cursor = take_tools(&mut found, &hear(&mut lines, id).await?);
            if cursor.is_none() {
                break;
            }
        }
        Ok::<Found, String>(found)
    };
    let result = match tokio::time::timeout(TEST_TIMEOUT, talk).await {
        Ok(r) => r,
        Err(_) => Err(format!("The server didn't answer within {}s", TEST_TIMEOUT.as_secs())),
    };

    // Closing stdin is how a stdio server is asked to leave (and lets whatever it started leave
    // too); one that stays is killed.
    drop(stdin);
    if tokio::time::timeout(Duration::from_millis(400), child.wait()).await.is_err() {
        omp::kill(&mut child).await;
        let _ = tokio::time::timeout(Duration::from_secs(1), child.wait()).await;
    }
    let _ = tokio::time::timeout(Duration::from_millis(200), drain).await;
    result.map_err(|e| {
        let said: Vec<String> = tail.lock().iter().cloned().collect();
        if said.is_empty() { e } else { format!("{e}\n{}", said.join("\n")) }
    })
}

/// The JSON-RPC response with `id` in a Streamable HTTP body: either the JSON itself (possibly a
/// batch) or an SSE stream whose `data:` lines carry it. `None` until it has arrived.
fn response_in(body: &str, sse: bool, id: u64) -> Option<Value> {
    let pick = |v: Value| match v {
        Value::Array(items) => items.into_iter().find(|i| is_response(i, id)),
        v if is_response(&v, id) => Some(v),
        _ => None,
    };
    if !sse {
        return serde_json::from_str(body.trim()).ok().and_then(pick);
    }
    // Events end at a blank line; an event's `data:` lines join with newlines.
    let mut data = String::new();
    for line in body.lines().chain(std::iter::once("")) {
        let line = line.trim_end_matches('\r');
        if let Some(rest) = line.strip_prefix("data:") {
            if !data.is_empty() {
                data.push('\n');
            }
            data.push_str(rest.strip_prefix(' ').unwrap_or(rest));
        } else if line.is_empty() && !data.is_empty() {
            if let Some(found) = serde_json::from_str(&data).ok().and_then(pick) {
                return Some(found);
            }
            data.clear();
        }
    }
    None
}

/// Why an HTTP status isn't an answer, in words someone can act on.
fn status_error(status: u16, body: &str) -> String {
    match status {
        401 | 403 => format!("The server wants a login ({status}). omp signs in when a session first uses it."),
        404 | 405 => format!("The server answered {status}: this URL doesn't speak MCP over HTTP. Check the address, or the type if it is an SSE server."),
        _ => {
            let said: String = body.trim().chars().take(200).collect();
            if said.is_empty() { format!("The server answered {status}") } else { format!("The server answered {status}: {said}") }
        }
    }
}

/// POST the handshake to a Streamable HTTP server. Each answer may be JSON or an SSE stream;
/// the session id from `initialize` is carried into the calls that follow.
async fn probe_http(server: &Value) -> Result<Found, String> {
    let url = server.get("url").and_then(Value::as_str).map(str::trim).filter(|u| !u.is_empty()).ok_or("The server has no URL")?;
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("The URL must start with http:// or https://".into());
    }
    let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(10)).user_agent(concat!("ompi/", env!("CARGO_PKG_VERSION"))).build().map_err(|e| e.to_string())?;
    let headers = string_map(server.get("headers"));
    let mut session: Option<String> = None;
    let mut protocol: Option<String> = None;

    // One POST; `want` is the response id to wait for, `None` for a notification.
    async fn post(client: &reqwest::Client, url: &str, headers: &[(String, String)], session: &mut Option<String>, protocol: Option<&str>, msg: &Value, want: Option<u64>) -> Result<Value, String> {
        let mut req = client.post(url).header("Accept", "application/json, text/event-stream").json(msg);
        for (k, v) in headers {
            req = req.header(k.as_str(), v.as_str());
        }
        if let Some(s) = session.as_deref() {
            req = req.header("Mcp-Session-Id", s);
        }
        if let Some(p) = protocol {
            req = req.header("MCP-Protocol-Version", p);
        }
        let mut res = req.send().await.map_err(|e| {
            let mut why = e.to_string();
            let mut src = std::error::Error::source(&e);
            while let Some(s) = src {
                why = s.to_string();
                src = s.source();
            }
            if e.is_builder() { format!("That request can't be sent: {why}") } else { format!("Couldn't reach the server: {why}") }
        })?;
        if let Some(s) = res.headers().get("mcp-session-id").and_then(|v| v.to_str().ok()) {
            *session = Some(s.to_string());
        }
        let status = res.status();
        let Some(id) = want else {
            // A notification is accepted with 202 and no body; nothing to wait for.
            return if status.is_success() { Ok(Value::Null) } else { Err(status_error(status.as_u16(), "")) };
        };
        if !status.is_success() {
            let body = res.text().await.unwrap_or_default();
            // Some servers put a JSON-RPC error in a 4xx body.
            if let Some(v) = response_in(&body, false, id) {
                return result_of(v);
            }
            return Err(status_error(status.as_u16(), &body));
        }
        let sse = res.headers().get("content-type").and_then(|v| v.to_str().ok()).is_some_and(|t| t.starts_with("text/event-stream"));
        // Read as it arrives: an SSE stream may stay open after the response is on it.
        let mut body = Vec::new();
        while let Some(chunk) = res.chunk().await.map_err(|e| format!("The connection dropped: {e}"))? {
            body.extend_from_slice(&chunk);
            if body.len() > 8 << 20 {
                return Err("The server's answer is too large".into());
            }
            if sse {
                if let Some(v) = response_in(&String::from_utf8_lossy(&body), true, id) {
                    return result_of(v);
                }
            }
        }
        response_in(&String::from_utf8_lossy(&body), sse, id).map_or_else(|| Err("The server's answer isn't an MCP response".to_string()), result_of)
    }

    let mut found = Found::default();
    let init = post(&client, url, &headers, &mut session, None, &initialize(), Some(1)).await?;
    take_server_info(&mut found, &init);
    if let Some(p) = init.get("protocolVersion").and_then(Value::as_str) {
        protocol = Some(p.to_string());
    }
    post(&client, url, &headers, &mut session, protocol.as_deref(), &initialized(), None).await?;
    let mut cursor: Option<String> = None;
    for page in 0..MAX_PAGES {
        let id = 2 + page as u64;
        let list = post(&client, url, &headers, &mut session, protocol.as_deref(), &tools_list(id, cursor.as_deref()), Some(id)).await?;
        cursor = take_tools(&mut found, &list);
        if cursor.is_none() {
            break;
        }
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dir_bytes_counts_files_below_each_folder_and_skips_missing_ones() {
        let root = std::env::temp_dir().join(format!("ompi-dir-bytes-{}", std::process::id()));
        std::fs::create_dir_all(root.join("a/b")).unwrap();
        std::fs::write(root.join("a/one"), [0u8; 10]).unwrap();
        std::fs::write(root.join("a/b/two"), [0u8; 5]).unwrap();
        let s = |p: &str| root.join(p).to_string_lossy().into_owned();
        assert_eq!(dir_bytes(&[s("a"), s("missing"), s("a/b/two")]), 20);
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn valid_values_come_from_omps_error() {
        let text = "Error: Invalid value: __ompi_probe__. Valid values: minimal, low, medium, high, xhigh, max, auto\n";
        assert_eq!(parse_valid_values(text), ["minimal", "low", "medium", "high", "xhigh", "max", "auto"]);
        assert_eq!(parse_valid_values("\nError: Invalid value: x. Valid values: \"a\", b.\nRun omp config list"), ["a", "b"]);
        assert!(parse_valid_values("Error: Invalid number: abc").is_empty());
    }

    #[test]
    fn omps_failure_text_loses_its_prefix_and_hint() {
        let ran = |stderr: &str, stdout: &str| omp::Ran { ok: false, stdout: stdout.into(), stderr: stderr.into() };
        assert_eq!(failure(&ran("Error: Invalid number: abc\n", "")), "Invalid number: abc");
        assert_eq!(failure(&ran("Unknown setting: a.b\n\nRun 'omp config list' to see available keys\n", "")), "Unknown setting: a.b");
        assert_eq!(failure(&ran("", "Error: on stdout")), "on stdout");
    }

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ompi-cfg-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn saving_a_server_keeps_everything_else() {
        let dir = scratch("keep");
        let file = dir.join("mcp.json");
        let before = "{\n\t\"$schema\": \"https://example.test/mcp.json\",\n\t\"zeta\": { \"keep\": [1, 2] },\n\t\"mcpServers\": {\n\t\t\"b\": { \"command\": \"b\", \"future\": { \"x\": 1 } },\n\t\t\"a\": { \"type\": \"http\", \"url\": \"https://a.test\" }\n\t},\n\t\"after\": true\n}\n";
        std::fs::write(&file, before).unwrap();

        write_server(&file, "c", Some(json!({ "command": "c", "args": ["--x"] })), None).unwrap();
        let text = std::fs::read_to_string(&file).unwrap();
        let root: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(root.as_object().unwrap().keys().collect::<Vec<_>>(), ["$schema", "zeta", "mcpServers", "after"], "top-level order kept");
        assert_eq!(root["zeta"], json!({ "keep": [1, 2] }));
        assert_eq!(root["mcpServers"]["b"], json!({ "command": "b", "future": { "x": 1 } }), "an untouched server keeps fields ompi doesn't know");
        assert_eq!(root["mcpServers"].as_object().unwrap().keys().collect::<Vec<_>>(), ["b", "a", "c"], "file order, new one last");
        assert!(text.contains("\n\t\"mcpServers\""), "tabs stay tabs");
        assert!(text.ends_with("}\n"));

        // A rename keeps the place; a name in use is refused; removing takes only that one.
        write_server(&file, "b2", Some(json!({ "command": "b" })), Some("b")).unwrap();
        assert_eq!(read_servers(&file).unwrap().as_object().unwrap().keys().collect::<Vec<_>>(), ["b2", "a", "c"]);
        assert!(write_server(&file, "a", Some(json!({ "command": "x" })), None).is_err());
        assert!(write_server(&file, "a", Some(json!({ "command": "x" })), Some("c")).is_err());
        write_server(&file, "a", Some(json!({ "type": "http", "url": "https://a2.test" })), Some("a")).unwrap();
        write_server(&file, "b2", None, None).unwrap();
        let servers = read_servers(&file).unwrap();
        assert_eq!(servers, json!({ "a": { "type": "http", "url": "https://a2.test" }, "c": { "command": "c", "args": ["--x"] } }));
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "no temp file left behind");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_missing_file_is_created_and_a_broken_one_is_left_alone() {
        let dir = scratch("new");
        let file = dir.join("agent").join("mcp.json");
        assert_eq!(read_servers(&file).unwrap(), json!({}));
        write_server(&file, "one", Some(json!({ "command": "one" })), None).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{\n  \"mcpServers\": {\n    \"one\": {\n      \"command\": \"one\"\n    }\n  }\n}\n");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        std::fs::write(&file, "{ not json").unwrap();
        assert!(read_servers(&file).is_err());
        assert!(write_server(&file, "two", Some(json!({ "command": "two" })), None).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{ not json", "never overwritten");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn responses_are_found_in_json_and_sse_bodies() {
        let json_body = r#"{"jsonrpc":"2.0","id":1,"result":{"serverInfo":{"name":"s"}}}"#;
        assert_eq!(response_in(json_body, false, 1).unwrap()["result"]["serverInfo"]["name"], "s");
        assert!(response_in(json_body, false, 2).is_none());
        assert_eq!(response_in(&format!("[{{\"jsonrpc\":\"2.0\",\"method\":\"x\"}},{json_body}]"), false, 1).unwrap()["id"], 1);

        let sse = "event: message\r\nid: 7\r\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/message\",\"params\":{}}\r\n\r\n: keep-alive\n\nevent: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":2,\ndata: \"result\":{\"tools\":[{\"name\":\"a\"},{\"name\":\"b\"}]}}\n\n";
        let v = response_in(sse, true, 2).unwrap();
        let mut found = Found::default();
        assert_eq!(take_tools(&mut found, &result_of(v).unwrap()), None);
        assert_eq!(found.tools, ["a", "b"]);
        assert!(response_in(sse, true, 1).is_none(), "a notification isn't the answer");
        assert!(response_in("data: {\"jsonrpc\":\"2.0\",\"id\":1,\"resu", true, 1).is_none(), "half an event isn't one yet");
        // No blank line yet, but the stream has ended: the last event still counts.
        assert!(response_in("data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}", true, 1).is_some());
    }

    #[test]
    fn errors_and_statuses_read_plainly() {
        assert_eq!(result_of(json!({ "id": 1, "error": { "code": -32601, "message": "Method not found" } })).unwrap_err(), "The server answered with an error: Method not found");
        assert_eq!(status_error(401, "{}"), "The server wants a login (401). omp signs in when a session first uses it.");
        assert!(status_error(500, " boom ").ends_with("500: boom"));
        assert_eq!(kind_of(&json!({ "command": "x" })), "stdio");
        assert_eq!(kind_of(&json!({ "url": "https://x" })), "http");
        assert_eq!(kind_of(&json!({ "type": "sse", "url": "https://x" })), "sse");
    }

    fn sh(script: &str) -> Value {
        json!({ "command": "/bin/sh", "args": ["-c", script], "env": { "FAKE_NAME": "fake" } })
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_stdio_server_is_asked_for_its_tools() {
        let env: HashMap<String, String> = std::env::vars().collect();
        // Answers initialize, logs noise on stdout, waits for the notification and the list call.
        let script = r#"read a; echo "starting up"; echo "{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"protocolVersion\":\"2025-06-18\",\"capabilities\":{},\"serverInfo\":{\"name\":\"$FAKE_NAME\",\"version\":\"1.2.3\"}}}"; read b; read c; echo '{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"alpha"}],"nextCursor":"p2"}}'; read d; echo '{"jsonrpc":"2.0","id":3,"result":{"tools":[{"name":"beta"}]}}'; read e"#;
        let found = probe_stdio(&sh(script), &env).await.unwrap();
        assert_eq!(found.name.as_deref(), Some("fake"), "the server's own env reaches it");
        assert_eq!(found.version.as_deref(), Some("1.2.3"));
        assert_eq!(found.tools, ["alpha", "beta"]);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_stdio_server_that_dies_reports_what_it_said() {
        let env: HashMap<String, String> = std::env::vars().collect();
        let err = probe_stdio(&sh("echo 'missing API key' >&2; exit 3"), &env).await.unwrap_err();
        assert!(err.starts_with("The server exited before it answered") || err.starts_with("The server closed its input"), "{err}");
        assert!(err.ends_with("missing API key"), "{err}");
        let err = probe_stdio(&json!({ "command": "ompi-no-such-binary-xyz" }), &env).await.unwrap_err();
        assert_eq!(err, "ompi-no-such-binary-xyz wasn't found on your PATH");
        let probe = mcp_test(json!({ "type": "sse", "url": "https://x.test/sse" })).await;
        assert!(!probe.ok);
        assert_eq!(probe.error.as_deref(), Some("Testing isn't supported for SSE servers"));
    }
}
