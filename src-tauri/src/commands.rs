//! Tauri commands exposed to the webview.

use crate::host::{Events, Host, SpawnArgs, Status};
use crate::ownership::{self, Block};
use crate::overlays::{self, Policy, Scope};
use crate::{artifacts, drafts, made, market, model_context, noproject, omp, omp_setup, ompcfg, plugins, search, sessions, watch};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, State};

type Res<T> = Result<T, String>;

/// The access scope each run overlay was last written with, by run key. A reloaded webview
/// reads it back instead of resetting a live session to the workspace default.
#[derive(Default)]
pub struct Runs(Mutex<HashMap<String, RunScope>>);

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RunScope {
    pub scope: Scope,
    pub planning: bool,
    /// The browser is allowed for this process, as omp's own session answers are.
    #[serde(skip)]
    pub browser: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    handle: u64,
    omp_version: String,
    supports_bash_exclude_from_context: bool,
    /// True when the key already had a live process; `scope` is then the one it runs with.
    reattached: bool,
    #[serde(flatten)]
    run: RunScope,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum OpenResult {
    Open(Opened),
    Blocked(Block),
}

fn app_data(app: &AppHandle) -> Res<PathBuf> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn bridge_path(app: &AppHandle) -> Res<String> {
    let p = app
        .path()
        .resolve("resources/ompi-bridge.ts", tauri::path::BaseDirectory::Resource)
        .map_err(|e| format!("bridge extension: {e}"))?;
    Ok(p.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn omp_info() -> Res<omp::OmpInfo> {
    omp::get().await.map(|o| o.info.clone())
}

#[tauri::command]
pub async fn omp_check_update() -> Res<omp::UpdateCheck> {
    omp::check_update().await
}

/// Where omp would be installed, and how big it is.
#[tauri::command]
pub async fn omp_setup_plan() -> Res<omp_setup::Plan> {
    omp_setup::plan().await
}

/// Install or update omp in the background; `omp_setup_state` says how it goes.
#[tauri::command]
pub async fn omp_setup_start(kind: omp_setup::Kind) -> Res<()> {
    omp_setup::start(kind);
    Ok(())
}

#[tauri::command]
pub async fn omp_setup_state() -> Res<omp_setup::State> {
    Ok(omp_setup::state())
}

#[tauri::command]
pub async fn omp_setup_stop() -> Res<()> {
    omp_setup::stop().await;
    Ok(())
}

#[tauri::command]
pub async fn collab_list() -> Res<Vec<crate::collab::Room>> {
    Ok(crate::collab::list(None).await?)
}

#[tauri::command]
pub async fn collab_link(instance_id: String, generation: u32, access: crate::collab::Access) -> Res<String> {
    Ok(crate::collab::link(None, &instance_id, generation, access).await?)
}

/// Every omp install found on this computer, for Settings › About.
#[tauri::command]
pub async fn omp_candidates() -> Res<Vec<omp::Candidate>> {
    Ok(omp::candidates().await)
}

/// Run `path` from now on (`None`: the one ompi finds itself). New sessions use it.
#[tauri::command]
pub async fn omp_choose(app: AppHandle, path: Option<String>) -> Res<omp::OmpInfo> {
    let omp = omp::choose(path).await?;
    watch_sessions(&app, &omp.info.agent_dir);
    Ok(omp.info.clone())
}

/// Look for omp again (after installing or updating it) and watch the session store it reports.
#[tauri::command]
pub async fn omp_redetect(app: AppHandle) -> Res<omp::OmpInfo> {
    let omp = omp::redetect().await?;
    watch_sessions(&app, &omp.info.agent_dir);
    Ok(omp.info.clone())
}

/// The session store watcher and the folder it watches.
#[derive(Default)]
pub struct Watching(Mutex<Option<(String, notify::RecommendedWatcher)>>);

/// Watch omp's session store, unless that folder is already watched. Replaces the watcher when
/// re-detection finds omp with a different data folder.
pub fn watch_sessions(app: &AppHandle, agent_dir: &str) {
    let state = app.state::<Watching>();
    let mut slot = state.0.lock();
    if slot.as_ref().is_some_and(|(dir, _)| dir == agent_dir) {
        return;
    }
    let handle = app.clone();
    let sink: watch::Sink = Arc::new(move |c| {
        let _ = handle.emit("omp:sessions", c);
    });
    match watch::start(agent_dir, sink) {
        Ok(w) => *slot = Some((agent_dir.to_string(), w)),
        Err(e) => log::error!("{e}"),
    }
}

/// omp's model catalogue without a session (`omp models --json`), for choosing a model when a
/// session can't be opened with its own.
#[tauri::command]
pub async fn omp_models() -> Res<serde_json::Value> {
    let v = omp_json("models", &["models", "--json"], 30).await?;
    Ok(v.get("models").cloned().unwrap_or(v))
}

#[tauri::command]
pub async fn model_context(provider: String, model_id: String) -> Res<model_context::ModelOverride> {
    model_context::access(&provider, &model_id, None).await
}

#[tauri::command]
pub async fn save_model_context(provider: String, model_id: String, revision: String, input: model_context::ModelWindow) -> Res<model_context::ModelOverride> {
    model_context::access(&provider, &model_id, Some((&revision, input))).await
}

/// Every omp config key with its value, type and description (`omp config list --json`).
#[tauri::command]
pub async fn omp_config_list() -> Res<serde_json::Value> {
    ompcfg::config_list().await
}

/// `omp config set`: `value` is one argument (JSON for arrays and records). Returns the key as
/// omp stored it; a value omp refuses is an error carrying omp's words.
#[tauri::command]
pub async fn omp_config_set(key: String, value: String) -> Res<serde_json::Value> {
    ompcfg::config_set(&key, &value).await
}

/// Bytes below the folders `paths` name (omp's embedding caches, while they download).
#[tauri::command]
pub async fn dir_bytes(paths: Vec<String>) -> u64 {
    tokio::task::spawn_blocking(move || ompcfg::dir_bytes(&paths)).await.unwrap_or(0)
}

/// Which of `paths` are folders: the composer puts a dropped or pasted folder in as its path,
/// and attaches a file.
#[tauri::command]
pub fn folders(paths: Vec<String>) -> Vec<bool> {
    paths.iter().map(|p| Path::new(p).is_dir()).collect()
}

/// What was copied in Finder or File Explorer, as paths; none when the clipboard holds no files.
/// The web view only hands a paste the files' names.
#[tauri::command]
pub fn clipboard_files() -> Vec<String> {
    arboard::Clipboard::new()
        .and_then(|mut c| c.get().file_list())
        .map(|l| l.into_iter().map(|p| p.to_string_lossy().into_owned()).collect())
        .unwrap_or_default()
}

/// Store an API key for `provider` through `omp auth import`, the key on stdin.
#[tauri::command]
pub async fn omp_auth_key(provider: String, key: String) -> Res<()> {
    ompcfg::auth_key(&provider, &key).await
}

/// `omp config reset`: the key goes back to omp's default. Returns it as it is afterwards.
#[tauri::command]
pub async fn omp_config_reset(key: String) -> Res<serde_json::Value> {
    ompcfg::config_reset(&key).await
}

/// The values an enum key accepts (see `ompcfg::config_options` for how they are found).
#[tauri::command]
pub async fn omp_config_options(key: String) -> Res<Vec<String>> {
    ompcfg::config_options(&key).await
}

/// The servers in omp's own `mcp.json`, by name, in file order.
#[tauri::command]
pub async fn mcp_servers() -> Res<serde_json::Value> {
    ompcfg::mcp_read().await
}

/// Add, replace (`rename_from` is its name before editing) or remove (`server: None`) one MCP
/// server. Returns the servers afterwards.
#[tauri::command]
pub async fn mcp_save(name: String, server: Option<serde_json::Value>, rename_from: Option<String>) -> Res<serde_json::Value> {
    ompcfg::mcp_write(&name, server, rename_from).await
}

/// Connect to one server definition and list its tools. A failure is a result, not an error.
#[tauri::command]
pub async fn mcp_test(server: serde_json::Value) -> Res<ompcfg::McpProbe> {
    Ok(ompcfg::mcp_test(server).await)
}

// ── Plugins (plans/W21-plugins.md): omp's `omp plugin` CLI, see plugins.rs ───────────────────

/// Installed plugins: `{ npm, marketplace }`, npm ones with their package's description.
#[tauri::command]
pub async fn plugin_list() -> Res<serde_json::Value> {
    plugins::list().await
}

/// Switch a plugin on or off (`scope` for a marketplace one). Returns the list afterwards.
#[tauri::command]
pub async fn plugin_set_enabled(name: String, enabled: bool, scope: Option<String>) -> Res<serde_json::Value> {
    plugins::set_enabled(&name, enabled, scope.as_deref()).await
}

#[tauri::command]
pub async fn plugin_features(name: String) -> Res<serde_json::Value> {
    plugins::features(&name).await
}

/// Turn on exactly these features. Returns the features afterwards.
#[tauri::command]
pub async fn plugin_set_features(name: String, on: Vec<String>) -> Res<serde_json::Value> {
    plugins::set_features(&name, &on).await
}

/// Settings and schema, secrets left out (`secretsSet` names those stored).
#[tauri::command]
pub async fn plugin_settings(name: String) -> Res<serde_json::Value> {
    plugins::settings(&name).await
}

/// Set a setting, or delete it with `value: None`. Returns the settings afterwards.
#[tauri::command]
pub async fn plugin_set_setting(name: String, key: String, value: Option<String>) -> Res<serde_json::Value> {
    plugins::set_setting(&name, &key, value.as_deref()).await
}

#[tauri::command]
pub async fn plugin_doctor(fix: bool) -> Res<serde_json::Value> {
    plugins::doctor(fix).await
}

#[tauri::command]
pub async fn plugin_upgrade(name: String) -> Res<serde_json::Value> {
    plugins::upgrade(&name).await
}

/// Remove a plugin. Returns the list afterwards.
#[tauri::command]
pub async fn plugin_uninstall(name: String) -> Res<serde_json::Value> {
    plugins::uninstall(&name).await
}

// ── Finding and installing plugins (plans/W22-marketplace.md), see market.rs ─────────────────

/// A page of pi's catalog (npm packages tagged `pi-package`) matching `text`.
#[tauri::command]
pub async fn plugin_search(text: String, from: usize) -> Res<serde_json::Value> {
    market::search(&text, from).await
}

/// An npm package as the install dialog shows it.
#[tauri::command]
pub async fn plugin_package(name: String) -> Res<serde_json::Value> {
    market::package(&name).await
}

/// Install a package, a Git source or `name@marketplace`. Returns the installed list afterwards.
#[tauri::command]
pub async fn plugin_install(spec: String) -> Res<serde_json::Value> {
    market::install(&spec).await
}

/// The marketplaces added, each with its catalog.
#[tauri::command]
pub async fn marketplace_list() -> Res<serde_json::Value> {
    market::marketplaces().await
}

#[tauri::command]
pub async fn marketplace_add(source: String) -> Res<serde_json::Value> {
    market::add(&source).await
}

/// Fetch one marketplace's catalog again, or every one's with `name: None`.
#[tauri::command]
pub async fn marketplace_refresh(name: Option<String>) -> Res<serde_json::Value> {
    market::refresh(name.as_deref()).await
}

#[tauri::command]
pub async fn marketplace_remove(name: String) -> Res<serde_json::Value> {
    market::remove(&name).await
}

/// Upgrade a marketplace plugin. Returns the installed list afterwards.
#[tauri::command]
pub async fn marketplace_upgrade(id: String) -> Res<serde_json::Value> {
    market::upgrade(&id).await
}

/// Installed plugins with a newer version: `[{ id, from, to }]`.
#[tauri::command]
pub async fn plugin_updates() -> Res<serde_json::Value> {
    market::updates().await
}

// ── Conversations without a project (plans/W23-no-project.md), see noproject.rs ──────────────

/// Where conversations without a project keep their folders.
#[tauri::command]
pub fn no_project_root(app: AppHandle) -> Res<String> {
    Ok(noproject::root(&app_data(&app)?)?.to_string_lossy().into_owned())
}

/// A new empty folder for a conversation without a project.
#[tauri::command]
pub fn no_project_new(app: AppHandle) -> Res<String> {
    Ok(noproject::create(&app_data(&app)?)?.to_string_lossy().into_owned())
}

/// Which of `paths` aren't folders now: moved, deleted, or on a disk not plugged in (a project's,
/// plans/W56-projects.md §3.2).
#[tauri::command]
pub fn missing_folders(paths: Vec<String>) -> Vec<String> {
    paths.into_iter().filter(|p| !Path::new(p).is_dir()).collect()
}

/// Files omp left in a conversation's folder.
#[tauri::command]
pub fn no_project_files(app: AppHandle, path: String) -> Res<usize> {
    noproject::files(&app_data(&app)?, &path)
}

/// Remove a conversation's folder, after its session is deleted.
#[tauri::command]
pub fn no_project_remove(app: AppHandle, path: String) -> Res<()> {
    noproject::remove(&app_data(&app)?, &path)
}

// ── Creator Mode (plans/W24-creator-mode.md), see made.rs ────────────────────────────────────

/// Where made plugins live, with ompi's guide in it.
#[tauri::command]
pub fn made_root(app: AppHandle) -> Res<String> {
    Ok(made::root(&app_data(&app)?)?.to_string_lossy().into_owned())
}

/// What the offer card says about the made plugin in `path`.
#[tauri::command]
pub fn made_read(app: AppHandle, path: String) -> Res<made::Made> {
    made::read(&app_data(&app)?, &path)
}

/// Turn a made plugin on: link it into omp. Returns the plugin list.
#[tauri::command]
pub async fn made_link(app: AppHandle, path: String) -> Res<serde_json::Value> {
    made::link(&app_data(&app)?, &path).await
}

/// Delete a made plugin's folder, once omp has let go of it.
#[tauri::command]
pub fn made_remove(app: AppHandle, path: String) -> Res<()> {
    made::remove(&app_data(&app)?, &path)
}

/// Register view `view` of the plugin in `dir` for a sandboxed frame, with what its
/// `window.ompi` starts with, and return the frame's URL.
#[tauri::command]
pub fn plugin_view_page(pages: State<'_, Arc<crate::pages::Pages>>, dir: String, view: String, state: serde_json::Value, theme: serde_json::Value) -> Res<String> {
    let file = made::view_file(&dir, &view)?;
    Ok(crate::page_url(&pages.register_view(file, &serde_json::json!({ "state": state, "theme": theme }))))
}

/// Provider quota windows and resets for every signed-in account (`omp usage --json`).
/// omp asks each provider live, so this takes a second or so.
#[tauri::command]
pub async fn omp_usage() -> Res<serde_json::Value> {
    omp_json("usage", &["usage", "--json"], 60).await
}

/// Request history by model, folder and time (`omp stats --json`). omp first indexes session
/// files it hasn't seen, which can take a while after heavy use.
#[tauri::command]
pub async fn omp_stats() -> Res<serde_json::Value> {
    omp_json("stats", &["stats", "--json"], 120).await
}

/// A year of usage by day and 30 days by model, from omp's `stats.db` (see `history.rs`).
/// `omp stats` runs first: it brings the database up to date with every session file.
#[tauri::command]
pub async fn omp_history(days_from: i64, models_from: i64) -> Res<crate::history::History> {
    omp_stats().await?;
    let omp = omp::get().await?;
    let db = crate::history::db_path(&omp.info.agent_dir).ok_or("omp's agent folder has no parent")?;
    tokio::task::spawn_blocking(move || crate::history::read(&db, days_from, models_from))
        .await
        .map_err(|e| e.to_string())?
}

/// What omp remembers about a project: its memory file (`db`, as omp's memory status names it), read-only.
#[tauri::command]
pub async fn memory_list(db: String) -> Res<Vec<crate::memory::Memory>> {
    tokio::task::spawn_blocking(move || crate::memory::list(&db)).await.map_err(|e| e.to_string())?
}

/// Run an omp subcommand that prints JSON, with no session and no stdin.
async fn omp_json(what: &str, args: &[&str], timeout_secs: u64) -> Res<serde_json::Value> {
    let omp = omp::get().await?;
    let out = tokio::time::timeout(
        Duration::from_secs(timeout_secs),
        omp::command(&omp.info.path)
            .args(args)
            .env_clear()
            .envs(&omp.env)
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| format!("omp {what} timed out"))?
    .map_err(|e| format!("omp {what}: {e}"))?;
    if !out.status.success() {
        return Err(format!("omp {what} failed: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("omp {what}: {e}"))
}

#[tauri::command]
pub async fn session_log(file: String, id: String) -> Res<PathBuf> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || sessions::log_path(&agent, &file, &id)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn session_artifacts(file: String) -> Res<Vec<artifacts::Artifact>> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || artifacts::list(&agent, &file)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn artifact_read(file: String, name: String) -> Res<artifacts::Content> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || artifacts::read(&agent, &file, &name)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn artifact_preview(file: String, name: String) -> Res<artifacts::Content> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || artifacts::preview(&agent, &file, &name)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn artifact_folder(file: String, folder: String, search: bool) -> Res<artifacts::Catalog> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || artifacts::catalog(&agent, &file, &folder, search)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn artifact_moves(file: String) -> Res<Vec<artifacts::Move>> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || artifacts::moves(&agent, &file)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn artifact_organize(file: String, action: String, name: String, destination: Option<String>) -> Res<Vec<artifacts::Move>> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || artifacts::organize(&agent, &file, &action, &name, destination.as_deref())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn artifact_history(file: String, name: Option<String>) -> Res<Vec<artifacts::History>> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || artifacts::history(&agent, &file, name.as_deref())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn artifact_version(file: String, name: String, index: usize) -> Res<artifacts::Content> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || artifacts::version(&agent, &file, &name, index)).await.map_err(|e| e.to_string())?
}

/// Save the user's text of artifact `name`, kept as version `run`; the file is written only if
/// it is still `base`. Returns whether it was (plans/W14-artifacts.md §3.1).
#[tauri::command]
pub async fn artifact_write(file: String, name: String, text: String, base: String, run: u64) -> Res<bool> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || artifacts::write(&agent, &file, &name, &text, &base, run)).await.map_err(|e| e.to_string())?
}

/// The comments log of artifact `name` (plans/W14-artifacts.md §3.3).
#[tauri::command]
pub async fn artifact_comments(file: String, name: String) -> Res<String> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || artifacts::comments(&agent, &file, &name)).await.map_err(|e| e.to_string())?
}

/// Add one event to the comments log of artifact `name`.
#[tauri::command]
pub async fn artifact_comment(file: String, name: String, event: String) -> Res<()> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || artifacts::comment(&agent, &file, &name, &event)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn artifact_save(file: String, name: String, index: usize, dest: String, converted: Option<String>, picture: Option<String>) -> Res<()> {
    use base64::Engine as _;
    let agent = omp::get().await?.info.agent_dir.clone();
    // A picture the app drew (an SVG as a PNG) comes as base64; other forms are text.
    let bytes = match picture {
        Some(p) => Some(base64::engine::general_purpose::STANDARD.decode(p).map_err(|e| format!("picture: {e}"))?),
        None => converted.map(String::into_bytes),
    };
    tokio::task::spawn_blocking(move || artifacts::save(&agent, &file, &name, index, &dest, bytes.as_deref())).await.map_err(|e| e.to_string())?
}

/// Register version `index` of page artifact `name` for a sandboxed frame, allowed to load from
/// `hosts`, and return the frame's URL.
#[tauri::command]
pub async fn artifact_page(pages: State<'_, Arc<crate::pages::Pages>>, file: String, name: String, index: usize, hosts: Vec<String>) -> Res<String> {
    let agent = omp::get().await?.info.agent_dir.clone();
    Ok(crate::page_url(&pages.register(&agent, &file, &name, index, hosts)?))
}

/// `delete_empty`: also delete the sessions nothing was asked in, untouched for a day
/// (Settings › Appearance › Sidebar).
#[tauri::command]
pub async fn session_list(delete_empty: bool) -> Res<Vec<sessions::SessionMeta>> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || {
        let all = sessions::list(&agent);
        if delete_empty {
            sessions::delete_empty(&agent, std::time::Duration::from_secs(24 * 60 * 60));
        }
        all
    })
    .await
    .map_err(|e| e.to_string())
}

/// Pin or unpin a session in omp's `session-pins.json` (plans/W50-sessions.md §3.3).
#[tauri::command]
pub async fn session_pin(id: String, pinned: bool) -> Res<()> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || sessions::pin(&agent, &id, pinned)).await.map_err(|e| e.to_string())?
}

/// Matches from at most `limit` session files in the chosen project.
#[tauri::command]
pub async fn session_search(query: String, limit: usize, files: Option<Vec<std::path::PathBuf>>) -> Res<Vec<search::SearchHit>> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || search::search(&agent, &query, limit, files)).await.map_err(|e| e.to_string())
}

/// A session's prompts and replies as Markdown, for the clipboard.
#[tauri::command]
pub async fn session_text(file: String) -> Res<String> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || search::text(&agent, &file)).await.map_err(|e| e.to_string())?
}

/// How much omp's store takes, and what `omp gc` would do (plans/W50-sessions.md §3.6).
#[tauri::command]
pub async fn storage_report() -> Res<sessions::StorageReport> {
    let agent = omp::get().await?.info.agent_dir.clone();
    let gc = omp_json("gc", &["gc", "--json", "--agent-dir", &agent], 120).await?;
    tokio::task::spawn_blocking(move || sessions::storage(&agent, gc)).await.map_err(|e| e.to_string())
}

/// Run `omp gc --apply`: deletes unused blobs and archives cold sessions; what it did.
#[tauri::command]
pub async fn storage_clean() -> Res<serde_json::Value> {
    let agent = omp::get().await?.info.agent_dir.clone();
    omp_json("gc", &["gc", "--apply", "--json", "--agent-dir", &agent], 600).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenArgs {
    cwd: String,
    pub(crate) resume: Option<String>,
    duplicate: Option<ownership::Duplicate>,
    session_id: Option<String>,
    /// omp can name a file before the first prompt writes it. Only such a tab may start new.
    #[serde(default)]
    provisional: bool,
    #[serde(default)]
    open_for_chat: bool,
    model: Option<String>,
    /// omp's `--api-key` for `model`'s provider, held in memory only. Accounts sends a
    /// placeholder so omp starts on a machine with no model yet (plans/W8 §6); never a real key,
    /// since arguments show in `ps`.
    api_key: Option<String>,
    #[serde(default)]
    extra_dirs: Vec<String>,
    workspace_id: String,
    run_key: String,
    scope: Scope,
    #[serde(default)]
    planning: bool,
    /// The workspace's stored per-tool rules; the workspace overlay is rebuilt from them.
    #[serde(default)]
    rules: BTreeMap<String, Policy>,
    /// omp's pages show live in ompi's window (W34.D7: Settings › Appearance › Show omp's browser live).
    #[serde(default = "yes")]
    live_browser: bool,
}

fn yes() -> bool {
    true
}

/// What opening a session needs besides the host: where overlays live, the bridge extension,
/// and where status events go. The Tauri commands and the e2e server each supply their own.
pub struct OpenCtx {
    pub data: PathBuf,
    pub bridge: String,
    pub events: Arc<dyn Events>,
    /// Extra `--config` overlays after ompi's own (the e2e host's local-model roles).
    pub configs: Vec<String>,
}

/// omp's reports to ompi's developer (`ompi_report`), one JSON line each.
pub fn reports_path(data: &Path) -> PathBuf {
    data.join("reports.jsonl")
}

/// Add a report of ompi's own to that file, stamped with the time and ompi's version: what ompi
/// refused omp, recorded whether or not the model reports it.
pub fn append_report(data: &Path, mut report: serde_json::Value) {
    use std::io::Write;
    report["at"] = iso_now().into();
    report["ompi"] = env!("CARGO_PKG_VERSION").into();
    let line = format!("{report}\n");
    let written = std::fs::create_dir_all(data).and_then(|()| std::fs::OpenOptions::new().create(true).append(true).open(reports_path(data))?.write_all(line.as_bytes()));
    if let Err(e) = written {
        log::warn!("couldn't record a report: {e}");
    }
}

/// Now as `2026-12-13T20:34:14.922Z`, as the bridge's reports have it.
fn iso_now() -> String {
    iso_of(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64))
}

fn iso_of(ms: i64) -> String {
    let (days, rest) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rest / 3_600_000, rest / 60_000 % 60, rest / 1000 % 60, rest % 1000)
}

fn reattach(host: &Host, runs: &Runs, args: &OpenArgs) -> Option<OpenResult> {
    let handle = host.live_handle(&args.run_key)?;
    let omp_version = host.omp_version(handle)?;
    let run = runs.0.lock().get(&args.run_key).copied().unwrap_or(RunScope { scope: args.scope, planning: args.planning, browser: false });
    let supports_bash_exclude_from_context = host.supports_bash_exclude_from_context(handle);
    Some(OpenResult::Open(Opened { handle, omp_version, supports_bash_exclude_from_context, reattached: true, run }))
}

pub async fn open_session(host: &Arc<Host>, runs: &Runs, ctx: OpenCtx, args: OpenArgs) -> Res<OpenResult> {
    if args.duplicate.is_some() && (args.resume.is_some() || args.session_id.is_some() || args.provisional || args.open_for_chat || args.model.is_some() || args.api_key.is_some()) {
        return Err("Duplicate the saved session without a resume or model override.".into());
    }
    // A reload during startup must not see a process before its identity has been verified.
    let _tab = host.reserve(&format!("tab:{}", args.run_key)).await;
    // Reattach: leave the live process and its overlay alone, and report the scope it has.
    if let Some(open) = reattach(host, runs, &args) {
        if args.duplicate.is_some() {
            return Err("This copy is already open. No new copy was created.".into());
        }
        return Ok(open);
    }
    let omp = omp::get().await?;
    if !omp.info.supported {
        return Err(format!("omp {} is too old; ompi needs {} or later", omp.info.version, omp.info.min_version));
    }
    let resume = if let Some(file) = &args.resume {
        host.wait_closed(file).await;
        sessions::resume_path(&omp.info.agent_dir, file, args.provisional)
    } else {
        None
    };
    let mut reservation = None;
    if let Some(file) = &resume {
        let id = match ownership::identity(&omp.info.agent_dir, file, args.session_id.as_deref()) {
            Ok(id) => id,
            Err(block) => return Ok(OpenResult::Blocked(block)),
        };
        let guard = host.reserve(&id).await;
        if let Some(open) = reattach(host, runs, &args) {
            return Ok(open);
        }
        if let Err(block) = ownership::free(host, &omp, &id).await {
            return Ok(OpenResult::Blocked(block));
        }
        if !args.open_for_chat {
            if let Err(block) = ownership::protect_tools(file) {
                return Ok(OpenResult::Blocked(block));
            }
        }
        reservation = Some((guard, id));
    }
    let copy = if let Some(source) = args.duplicate {
        Some(source.prepare(host, &omp, &args.run_key, &args.cwd).await?)
    } else {
        None
    };
    // A conversation without a project: its folder again if it went, and memory off for it (W23.D5).
    let mut configs = ctx.configs;
    if noproject::contains(&ctx.data, &args.cwd) {
        noproject::ensure(&ctx.data, &args.cwd)?;
        let off = overlays::dir(&ctx.data).join("no-project.yml");
        overlays::write_atomic(&off, r#"{"memory":{"backend":"off"}}"#)?;
        configs.push(off.to_string_lossy().into_owned());
    }
    let (grants, restrictions) = overlays::write_workspace(&ctx.data, &args.workspace_id, &args.rules)?;
    let run = overlays::run_path(&ctx.data, &args.run_key)?;
    overlays::write_atomic(&run, &overlays::run_body(args.scope, args.planning, false))?;
    // omp's pages in ompi's window, unless the setting is off (plans/W34-browser-pip.md, W34.D7).
    let mut env = omp.env.clone();
    // The bridge's `ompi_report` tool appends here: what omp found missing or wrong in ompi.
    env.insert("OMPI_REPORTS".into(), reports_path(&ctx.data).to_string_lossy().into_owned());
    env.insert("OMPI_VERSION".into(), env!("CARGO_PKG_VERSION").into());
    let pane = args.live_browser.then(crate::tern::pane_env).flatten().map(|(pane, vars)| {
        env.extend(vars);
        // The pane is this omp's: an ompi started from another omp's terminal inherits that
        // omp's claim, which keeps omp's pages out of the pane (omp `terminal-owner.ts`).
        env.remove("PI_TERMINAL_OWNER_PID");
        pane
    });
    let spawn = SpawnArgs {
        program: omp.info.path.clone().into(),
        omp_version: omp.info.version.clone(),
        env,
        key: args.run_key.clone(),
        cwd: args.cwd,
        resume: resume.clone(),
        fork: copy.as_ref().map(|c| c.file().to_owned()),
        model: args.model,
        api_key: args.api_key,
        extra_dirs: args.extra_dirs,
        configs: [&grants, &run, &restrictions].into_iter().map(|p| p.to_string_lossy().into_owned()).chain(configs).collect(),
        extensions: vec![ctx.bridge],
        owned_files: vec![run],
    };
    let run = RunScope { scope: args.scope, planning: args.planning, browser: false };
    let handle = match host.open(ctx.events, spawn).await {
        Ok(handle) => handle,
        Err(error) => {
            if copy.is_some() {
                return Err(ownership::copy_error(&omp.info.agent_dir, &args.run_key, error));
            }
            if let Some((_, id)) = &reservation {
                if let Err(block) = ownership::free(host, &omp, id).await {
                    return Ok(OpenResult::Blocked(block));
                }
            }
            return Err(error);
        }
    };
    if let Some(copy) = copy {
        if let Err(error) = copy.finish(host, &omp, handle, &args.run_key).await {
            host.close(handle).await;
            return Err(ownership::copy_error(&omp.info.agent_dir, &args.run_key, error));
        }
    }
    if let (Some(file), Some((_, id))) = (&resume, &reservation) {
        if let Err(block) = ownership::verify(host, handle, file, id).await {
            host.close(handle).await;
            return Ok(OpenResult::Blocked(ownership::free(host, &omp, id).await.err().unwrap_or(block)));
        }
    }
    if let Some(pane) = pane {
        crate::tern::bind(pane, handle);
    }
    runs.0.lock().insert(args.run_key, run);
    let supports_bash_exclude_from_context = host.supports_bash_exclude_from_context(handle);
    Ok(OpenResult::Open(Opened { handle, omp_version: omp.info.version.clone(), supports_bash_exclude_from_context, reattached: false, run }))
}

#[tauri::command]
pub async fn session_open(app: AppHandle, host: State<'_, Arc<Host>>, runs: State<'_, Runs>, args: OpenArgs) -> Res<OpenResult> {
    let ctx = OpenCtx { data: app_data(&app)?, bridge: bridge_path(&app)?, events: Arc::new(app), configs: Vec::new() };
    open_session(host.inner(), runs.inner(), ctx, args).await
}

/// A change of version stays in the running process. Check before switching, then confirm
/// that omp didn't redirect the switch to a copy.
pub async fn access(host: &Host, file: &str, handle: Option<u64>) -> Res<Option<Block>> {
    let omp = omp::get().await?;
    let id = match ownership::identity(&omp.info.agent_dir, file, None) {
        Ok(id) => id,
        Err(block) => return Ok(Some(block)),
    };
    Ok(match handle {
        Some(h) => ownership::verify(host, h, file, &id).await.err(),
        None => ownership::free(host, &omp, &id).await.and_then(|()| ownership::protect_tools(file)).err(),
    })
}

#[tauri::command]
pub async fn session_access(host: State<'_, Arc<Host>>, file: String, handle: Option<u64>) -> Res<Option<Block>> {
    access(&host, &file, handle).await
}

#[tauri::command]
pub fn session_attach(host: State<'_, Arc<Host>>, handle: u64, channel: Channel<InvokeResponseBody>) -> Res<()> {
    host.attach(handle, channel)
}

#[tauri::command]
pub fn session_detach(host: State<'_, Arc<Host>>, handle: u64) {
    host.detach(handle);
}

#[derive(Serialize)]
pub struct Live {
    key: String,
    handle: u64,
}

pub fn live_sessions(host: &Host) -> Vec<Live> {
    host.live().into_iter().map(|(key, handle)| Live { key, handle }).collect()
}

#[tauri::command]
pub fn session_live(host: State<'_, Arc<Host>>) -> Vec<Live> {
    live_sessions(host.inner())
}

#[tauri::command]
pub fn session_status(host: State<'_, Arc<Host>>, handle: u64) -> Option<Status> {
    host.status(handle)
}

/// Fire-and-forget frame; responses arrive on the attached channel, correlated by `id`.
#[tauri::command]
pub fn session_send(host: State<'_, Arc<Host>>, handle: u64, frame: String) -> Res<()> {
    host.send(handle, frame)
}

#[tauri::command]
pub fn session_visible(host: State<'_, Arc<Host>>, handle: u64, visible: bool) {
    host.set_visible(handle, visible);
}

/// Request/response: the host assigns the id and returns the response frame.
#[tauri::command]
pub async fn session_request(host: State<'_, Arc<Host>>, handle: u64, command: String, timeout_ms: Option<u64>) -> Res<InvokeResponseBody> {
    // Long operations (compaction) pass a longer limit; nothing waits forever.
    let timeout = timeout_ms.map_or(crate::host::REQUEST_TIMEOUT, |ms| Duration::from_millis(ms.clamp(1_000, 30 * 60_000)));
    let raw = host.request_within(handle, command, timeout).await?;
    Ok(InvokeResponseBody::Json(raw.get().to_owned()))
}

#[tauri::command]
pub async fn session_refresh_file(app: AppHandle, host: State<'_, Arc<Host>>, handle: u64) -> Res<()> {
    host.refresh_session_file(&app, handle).await;
    Ok(())
}

#[tauri::command]
pub async fn session_close(host: State<'_, Arc<Host>>, handle: u64) -> Res<()> {
    host.close(handle).await;
    Ok(())
}

/// How the conversation's other files leave `file` (plans/W29-conversations.md §3.2).
#[tauri::command]
pub async fn session_versions(file: String, others: Vec<String>) -> Res<Vec<sessions::Version>> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || sessions::versions(&agent, &file, &others)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn session_delete(file: String) -> Res<()> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || sessions::delete(&agent, &file)).await.map_err(|e| e.to_string())?
}

/// A page of a session's history from its file (`sessions::read_page`), sent as the JSON it was
/// built as rather than parsed and serialised again.
#[tauri::command]
pub async fn session_page(file: String, before: Option<u64>, max_bytes: Option<usize>) -> Res<tauri::ipc::Response> {
    let agent = omp::get().await?.info.agent_dir.clone();
    let page = tokio::task::spawn_blocking(move || sessions::read_page(&agent, &file, before, max_bytes))
        .await
        .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(page))
}

#[tauri::command]
pub async fn plan_read(file: String, slug: String) -> Res<String> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || sessions::read_plan(&agent, &file, &slug)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn plan_write(file: String, slug: String, content: String) -> Res<()> {
    let agent = omp::get().await?.info.agent_dir.clone();
    tokio::task::spawn_blocking(move || sessions::write_plan(&agent, &file, &slug, &content)).await.map_err(|e| e.to_string())?
}

/// An image omp saved by reference: a session's entries carry `blob:sha256:<hex>` in place of
/// the picture, whose bytes are in omp's blob store. Returned as base64 for a `data:` URL. Only a
/// hash of 64 hex digits is accepted, so the name can't reach outside that folder.
#[tauri::command]
pub async fn omp_blob(hash: String) -> Res<String> {
    use base64::Engine;
    if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(format!("{hash} is not an image reference"));
    }
    let path = Path::new(&omp::get().await?.info.agent_dir).join("blobs").join(&hash);
    let bytes = tokio::task::spawn_blocking(move || std::fs::read(&path)).await.map_err(|e| e.to_string())?.map_err(|e| format!("couldn't read the image: {e}"))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

pub fn set_scope(data: &Path, runs: &Runs, run_key: String, scope: Scope, planning: bool) -> Res<()> {
    let browser = runs.0.lock().get(&run_key).is_some_and(|r| r.browser);
    write_run(data, runs, run_key, RunScope { scope, planning, browser })
}

fn write_run(data: &Path, runs: &Runs, run_key: String, run: RunScope) -> Res<()> {
    overlays::write_atomic(&overlays::run_path(data, &run_key)?, &overlays::run_body(run.scope, run.planning, run.browser))?;
    runs.0.lock().insert(run_key, run);
    Ok(())
}

/// Allow the browser for a session that is running (`overlays::run_body`).
pub fn allow_browser(data: &Path, runs: &Runs, run_key: String) -> Res<()> {
    let run = runs.0.lock().get(&run_key).copied().ok_or("This session isn't running.")?;
    write_run(data, runs, run_key, RunScope { browser: true, ..run })
}

#[tauri::command]
pub fn browser_allow(app: AppHandle, runs: State<'_, Runs>, run_key: String) -> Res<()> {
    allow_browser(&app_data(&app)?, runs.inner(), run_key)
}

#[tauri::command]
pub fn scope_set(app: AppHandle, runs: State<'_, Runs>, run_key: String, scope: Scope, planning: bool) -> Res<()> {
    set_scope(&app_data(&app)?, runs.inner(), run_key, scope, planning)
}

pub fn set_workspace_rules(data: &Path, workspace_id: &str, rules: &BTreeMap<String, Policy>) -> Res<()> {
    overlays::write_workspace(data, workspace_id, rules).map(|_| ())
}

#[tauri::command]
pub fn workspace_rules_set(app: AppHandle, workspace_id: String, rules: BTreeMap<String, Policy>) -> Res<()> {
    set_workspace_rules(&app_data(&app)?, &workspace_id, &rules)
}

/// Write a reviewed plan to a path the user picked in the native save dialog.
#[tauri::command]
pub async fn plan_save(path: String, content: String) -> Res<()> {
    let p = PathBuf::from(&path);
    if !p.is_absolute() || p.extension().is_none_or(|e| e != "md") {
        return Err(format!("{path} is not an absolute .md path"));
    }
    tokio::fs::write(&p, content).await.map_err(|e| format!("{path}: {e}"))
}

/// A palette file the user picked to import (plans/W31-palettes.md §3.5), read whole.
#[tauri::command]
pub async fn palette_read(path: String) -> Res<String> {
    let len = tokio::fs::metadata(&path).await.map_err(|e| format!("{path}: {e}"))?.len();
    if len > 1 << 20 {
        return Err(format!("{path} is over 1 MB: not a palette"));
    }
    tokio::fs::read_to_string(&path).await.map_err(|e| format!("{path}: {e}"))
}

/// Write an exported palette to a path the user picked in the native save dialog.
#[tauri::command]
pub async fn palette_write(path: String, content: String) -> Res<()> {
    let p = PathBuf::from(&path);
    if !p.is_absolute() || p.extension().is_none_or(|e| e != "json") {
        return Err(format!("{path} is not an absolute .json path"));
    }
    tokio::fs::write(&p, content).await.map_err(|e| format!("{path}: {e}"))
}

// Unsent messages (plans/W77-composer-drafts-and-tray.md §3).

async fn in_drafts<T: Send + 'static>(app: &AppHandle, f: impl FnOnce(&Path) -> Res<T> + Send + 'static) -> Res<T> {
    let data = app_data(app)?;
    tokio::task::spawn_blocking(move || f(&data)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn drafts_load(app: AppHandle) -> Res<drafts::Loaded> {
    in_drafts(&app, drafts::load).await
}

#[tauri::command]
pub async fn draft_write(app: AppHandle, id: String, body: Option<String>) -> Res<()> {
    in_drafts(&app, move |d| drafts::write(d, &id, body.as_deref())).await
}

#[tauri::command]
pub async fn draft_picture_write(app: AppHandle, id: String, data: Option<String>) -> Res<()> {
    in_drafts(&app, move |d| drafts::write_picture(d, &id, data.as_deref())).await
}

#[tauri::command]
pub async fn draft_picture(app: AppHandle, id: String) -> Res<String> {
    in_drafts(&app, move |d| drafts::picture(d, &id)).await
}

#[tauri::command]
pub async fn drafts_bytes(app: AppHandle) -> Res<u64> {
    in_drafts(&app, |d| Ok(drafts::bytes(d))).await
}

#[tauri::command]
pub async fn drafts_clear(app: AppHandle) -> Res<()> {
    in_drafts(&app, drafts::clear).await
}

#[cfg(test)]
mod tests {
    use super::iso_of;

    #[test]
    fn report_times_read_back_as_omp_writes_them() {
        assert_eq!(iso_of(0), "1970-01-01T00:00:00.000Z");
        // A leap day and the end of a year.
        for ms in [951_782_400_123_i64, 1_798_761_599_999, 1_797_128_385_182] {
            assert_eq!(crate::sessions::iso_ms(&iso_of(ms)), Some(ms as u64), "{}", iso_of(ms));
        }
        assert_eq!(iso_of(951_782_400_123), "2000-02-29T00:00:00.123Z");
    }
}
