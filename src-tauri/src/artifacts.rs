//! A session's artifact folder (`<session stem>/` next to its file): tool output omp saved in
//! full, plans, subagent transcripts, images. Listed and read here; only artifacts are written.
//!
//! Ompi Artifacts (plans/W86-artifact-folders.md) are the files under its `local/artifacts/`,
//! which omp writes with `write` and `edit`, and the user edits in ompi (plans/W14-artifacts.md
//! §3.1). omp's versions are rebuilt from the session's transcripts: omp's own change journal
//! skips the session folder. The user's are kept by ompi in `.ompi/versions/`.

mod folders;
pub use folders::{catalog, moves, organize, Catalog, Move};
use folders::{checked, linked, movements, sidecar};
use crate::sessions::owned_session_file;
use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::io::{BufRead, BufReader};
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

/// Folders deeper than this are not walked (blob stores nest further).
const MAX_DEPTH: usize = 3;
const MAX_ENTRIES: usize = 2000;
/// Text is returned up to this size, then marked truncated.
const TEXT_CAP: u64 = 512 * 1024;
/// A table opens whole in its grid, which draws only the rows in view (plans/W14 §3.4).
const TABLE_CAP: u64 = 16 * 1024 * 1024;

fn text_cap(name: &str) -> u64 {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".csv") || lower.ends_with(".tsv") { TABLE_CAP } else { TEXT_CAP }
}
const IMAGE_CAP: u64 = 8 * 1024 * 1024;
/// What a tile in the Artifacts view shows of a file (plans/W19 §3.4): the start of a text, a
/// picture whole if it is this small.
const PREVIEW_TEXT: u64 = 2 * 1024;
const PREVIEW_IMAGE: u64 = 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Artifact {
    /// Path relative to the artifact folder, `/`-separated.
    pub name: String,
    pub path: String,
    pub size: u64,
    /// Modification time in ms since the epoch.
    pub modified: u64,
}

/// Where artifacts live, relative to the session folder.
const ARTIFACTS: &str = "local/artifacts";
/// The user's versions, relative to the session folder: `<name>/<run>`, one file per run of edits,
/// named by when it began. A dot folder: forks copy it, `list` skips it, and `local://` (omp's
/// view of the folder) doesn't reach it.
const USER_VERSIONS: &str = ".ompi/versions";
/// Comments on artifacts, relative to the session folder: `<name>.jsonl`, a log of events that ompi
/// and omp's comments tool (the bridge) both append to (plans/W14-artifacts.md §3.3).
const COMMENTS: &str = ".ompi/comments";
/// A comments log is read up to this size.
const COMMENTS_CAP: u64 = 4 * 1024 * 1024;
/// One event is at most this long; a comment is a few paragraphs at most.
const EVENT_CAP: usize = 64 * 1024;

/// One saved state of an artifact.
#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    /// When it landed, in ms since the epoch.
    pub at: u64,
    /// Who made it: `Main`, a subagent's id, or empty for the user or a change found only on disk.
    pub agent: String,
    /// `write` or `edit`; `user` for the user's edits in ompi; `disk` when the file differs from
    /// the last of those (changed by `bash` or outside omp, or copied by a fork from an earlier
    /// message).
    pub tool: &'static str,
    pub size: u64,
}

/// An artifact (a file name in `local/artifacts/`) and its versions, oldest first.
#[derive(Serialize, Debug, PartialEq)]
pub struct History {
    pub name: String,
    pub versions: Vec<Version>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Content {
    Text { text: String, truncated: bool },
    Image { mime: String, base64: String },
    Binary { size: u64 },
}

fn folder(agent_dir: &str, file: &str) -> Result<PathBuf, String> {
    Ok(owned_session_file(agent_dir, file)?.with_extension(""))
}

/// Every file in the session's artifact folder, newest first. Hidden files (locks) are skipped.
pub fn list(agent_dir: &str, file: &str) -> Result<Vec<Artifact>, String> {
    let dir = folder(agent_dir, file)?;
    checked(&dir, dir.clone())?;
    let mut out = Vec::new();
    if dir.is_dir() {
        walk(&dir, &dir, 0, &mut out);
    }
    out.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| a.name.cmp(&b.name)));
    Ok(out)
}

fn walk(root: &Path, dir: &Path, depth: usize, out: &mut Vec<Artifact>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for entry in rd.flatten() {
        if out.len() >= MAX_ENTRIES {
            return;
        }
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if linked(&meta) { continue; }
        if meta.is_dir() {
            if depth + 1 < MAX_DEPTH {
                walk(root, &path, depth + 1, out);
            }
            continue;
        }
        let rel = path.strip_prefix(root).unwrap_or(&path);
        out.push(Artifact {
            name: rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"),
            path: path.to_string_lossy().into_owned(),
            size: meta.len(),
            modified: meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64),
        });
    }
}

/// Read one artifact by its name from `list`. The name must stay inside the folder.
pub fn read(agent_dir: &str, file: &str, name: &str) -> Result<Content, String> {
    read_capped(agent_dir, file, name, text_cap(name), IMAGE_CAP)
}

/// The start of an artifact, for its tile. An SVG is a picture written as text: its tile needs
/// all of it.
pub fn preview(agent_dir: &str, file: &str, name: &str) -> Result<Content, String> {
    let svg = name.to_ascii_lowercase().ends_with(".svg");
    read_capped(agent_dir, file, name, if svg { PREVIEW_IMAGE } else { PREVIEW_TEXT }, PREVIEW_IMAGE)
}

fn read_capped(agent_dir: &str, file: &str, name: &str, cap: u64, image_cap: u64) -> Result<Content, String> {
    let rel = Path::new(name);
    if name.is_empty() || !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(format!("invalid artifact name {name:?}"));
    }
    let root = folder(agent_dir, file)?;
    if let Some(n) = name.strip_prefix("local/artifacts/") {
        artifact_name(n).ok_or_else(|| format!("invalid artifact name {n:?}"))?;
    }
    checked(&root, root.join(rel))?;
    let dir = root.canonicalize().map_err(|e| format!("artifact folder: {e}"))?;
    let path = dir.join(rel).canonicalize().map_err(|e| format!("{name}: {e}"))?;
    if !path.starts_with(&dir) || !path.is_file() {
        return Err(format!("{name} is not a file in this session's artifacts"));
    }
    let size = path.metadata().map_err(|e| format!("{name}: {e}"))?.len();
    let ext = path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    let mime = match ext.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    };
    if let Some(mime) = mime {
        if size > image_cap {
            return Ok(Content::Binary { size });
        }
        let bytes = std::fs::read(&path).map_err(|e| format!("{name}: {e}"))?;
        return Ok(Content::Image { mime: mime.into(), base64: base64::engine::general_purpose::STANDARD.encode(bytes) });
    }
    use std::io::Read;
    let mut bytes = Vec::new();
    std::fs::File::open(&path)
        .and_then(|f| f.take(cap).read_to_end(&mut bytes))
        .map_err(|e| format!("{name}: {e}"))?;
    if bytes.contains(&0) {
        return Ok(Content::Binary { size });
    }
    Ok(Content::Text { text: String::from_utf8_lossy(&bytes).into_owned(), truncated: size > cap })
}

/// Relative to `local://artifacts/`; never interpret a URL as a native absolute path.
fn artifact_url(url: &str) -> Option<&str> {
    artifact_name(url.strip_prefix("local://artifacts/")?)
}

fn artifact_name(name: &str) -> Option<&str> {
    name.split('/').all(|p| !p.is_empty() && !p.starts_with('.') && !p.contains(['\\', ':']) && !p.contains(char::is_control)).then_some(name)
}

/// Current edit format and older hashline headers in saved conversations.
fn edit_targets(input: &str) -> impl Iterator<Item = &str> {
    input.lines().filter_map(|l| l.strip_prefix("@@:open ").or_else(|| l.strip_prefix('[')?.strip_suffix(']')?.rsplit_once('#').map(|(p, _)| p)))
}

struct Hit {
    id: String,
    at: u64,
    agent: String,
    tool: &'static str,
    name: String,
    text: String,
}

enum Call {
    Write { name: String, text: String },
    Edit(Vec<String>),
}

/// The session's transcripts: its own file (`Main`) and every agent's beside it, nested agents
/// included (`<stem>/<Parent>/<Child>.jsonl`).
fn transcripts(session: &Path, folder: &Path) -> Vec<(String, PathBuf)> {
    fn walk(dir: &Path, depth: usize, out: &mut Vec<(String, PathBuf)>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for entry in rd.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if entry.metadata().is_ok_and(|m| linked(&m)) { continue; }
            if path.is_dir() {
                if depth < MAX_DEPTH && name != "local" && name != "blobs" && !name.starts_with('.') {
                    walk(&path, depth + 1, out);
                }
            } else if let Some(stem) = name.strip_suffix(".jsonl").filter(|s| *s != "changes") {
                out.push((stem.to_owned(), path));
            }
        }
    }
    let mut out = vec![("Main".to_owned(), session.to_path_buf())];
    walk(folder, 1, &mut out);
    out
}

/// Every successful `write` or `edit` of an artifact in the transcripts (of `only`, if given),
/// oldest first: a write's content from its call, an edit's whole new text from its result.
/// Keyed by name, not absolute path: transcripts copied into a fork keep the parent's paths.
fn replay(session: &Path, folder: &Path, moves: &[Move], keep: &dyn Fn(&str) -> bool) -> Vec<Hit> {
    let mut hits = Vec::new();
    for (agent, path) in transcripts(session, folder) {
        let Ok(f) = std::fs::File::open(&path) else { continue };
        let mut calls: HashMap<String, (String, Call)> = HashMap::new();
        for line in BufReader::new(f).split(b'\n').map_while(Result::ok) {
            // Most lines never mention an artifact; only those, and results while a call to one
            // waits (a write's result needn't name its path), are parsed.
            let has = |s: &[u8]| line.windows(s.len()).any(|w| w == s);
            if !has(b"artifacts/") && (calls.is_empty() || !has(b"\"toolResult\"")) {
                continue;
            }
            let Ok(v) = serde_json::from_slice::<Value>(&line) else { continue };
            let m = &v["message"];
            match m["role"].as_str() {
                Some("assistant") => {
                    for b in m["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "toolCall") {
                        let (Some(id), a) = (b["id"].as_str(), &b["arguments"]) else { continue };
                        // Providers can reuse tool-call ids after a restart; transcript entry
                        // ids survive a fork and identify the original assistant message.
                        let entry = v["id"].as_str().unwrap_or(id);
                        let relevant = |n: &&str| {
                            if moves.is_empty() { return keep(n); }
                            let mut name = n.to_string();
                            folders::resolve(moves, &mut name, entry);
                            keep(&name)
                        };
                        let call = match b["name"].as_str() {
                            Some("write") => a["path"].as_str().and_then(artifact_url).filter(relevant).zip(a["content"].as_str()).map(|(n, t)| Call::Write { name: n.into(), text: t.into() }),
                            Some("edit") => {
                                let names: Vec<String> = edit_targets(a["input"].as_str().unwrap_or_default()).chain(a["path"].as_str()).filter_map(artifact_url).filter(relevant).map(Into::into).collect();
                                (!names.is_empty()).then_some(Call::Edit(names))
                            }
                            _ => None,
                        };
                        if let Some(call) = call {
                            calls.insert(id.into(), (entry.into(), call));
                        }
                    }
                }
                Some("toolResult") => {
                    let Some(id) = m["toolCallId"].as_str() else { continue };
                    let Some((entry, call)) = calls.remove(id) else { continue };
                    if m["isError"] == true {
                        continue;
                    }
                    let at = m["timestamp"].as_u64().unwrap_or(0);
                    match call {
                        Call::Write { name, text } => hits.push(Hit { id: entry, at, agent: agent.clone(), tool: "write", name, text }),
                        Call::Edit(names) => {
                            let d = &m["details"];
                            let per = d["perFileResults"].as_array().map_or_else(|| vec![d], |a| a.iter().collect());
                            for r in per {
                                let (Some(p), Some(text)) = (r["path"].as_str(), r["newText"].as_str()) else { continue };
                                let path = p.replace('\\', "/");
                                if let Some(name) = names.iter().find(|n| path.ends_with(&format!("/{ARTIFACTS}/{n}"))) {
                                    hits.push(Hit { id: entry.clone(), at, agent: agent.clone(), tool: "edit", name: name.clone(), text: text.into() });
                                }
                            }
                        }
                    }
                }
                _ => {}
            }
        }
    }
    for hit in &mut hits { folders::resolve(moves, &mut hit.name, &hit.id); }
    hits
}

/// Add the user's numbered runs, ordered by when they began for ties in modification time.
fn user_hits(folder: &Path, name: &str, hits: &mut Vec<Hit>) -> Result<(), String> {
    let dir = sidecar(folder, name, false)?;
    let entries = match std::fs::read_dir(dir) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        other => other.map_err(|e| e.to_string())?,
    };
    let mut runs: Vec<(u64, PathBuf)> = entries.flatten().filter_map(|r| Some((r.file_name().to_str()?.parse().ok()?, r.path()))).collect();
    runs.sort();
    for (_, path) in runs {
        let meta = path.symlink_metadata().map_err(|e| e.to_string())?;
        if linked(&meta) || !meta.is_file() { return Err(format!("Invalid saved version for {name}")); }
        let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
        hits.push(Hit { id: String::new(), at: modified_ms(&meta), agent: String::new(), tool: "user", name: name.into(), text });
    }
    Ok(())
}

fn hits(session: &Path, folder: &Path, name: &str) -> Result<Vec<Hit>, String> {
    let mut all = replay(session, folder, &movements(folder)?, &|n| n == name);
    user_hits(folder, name, &mut all)?;
    all.sort_by_key(|h| h.at);
    Ok(all)
}

/// Write `text` to `path` whole: into a dot file beside it, then renamed over it, so a reader
/// never sees half of it.
fn put(path: &Path, text: &str) -> Result<(), String> {
    let dir = path.parent().ok_or("no folder")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    use std::io::Write;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    tmp.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    tmp.persist(path).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(())
}

/// Save the user's text of artifact `name` (plans/W14-artifacts.md §3.1). It is kept as version
/// `run` (one per run of edits, replaced as the run goes on), then written to the file unless the
/// file is no longer `base`, the text the user's editor started from: a change ompi hasn't shown
/// the user is never written over. Returns whether the file was written.
pub fn write(agent_dir: &str, file: &str, name: &str, text: &str, base: &str, run: u64) -> Result<bool, String> {
    let name = artifact_name(name).ok_or_else(|| format!("invalid artifact name {name:?}"))?;
    let folder = folder(agent_dir, file)?;
    let _guard = folders::MUTATION.lock();
    folders::recover_pending(&folder)?;
    checked(&folder, folder.join(ARTIFACTS).join(name))?;
    // A link in the folder must not lead out of it.
    let dir = folder.join(ARTIFACTS).canonicalize().map_err(|e| format!("artifact folder: {e}"))?;
    let path = dir.join(name).canonicalize().map_err(|e| format!("{name}: {e}"))?;
    if !path.starts_with(&dir) || !path.is_file() {
        return Err(format!("{name} is not a file in this session's artifacts"));
    }
    put(&sidecar(&folder, name, false)?.join(run.to_string()), text)?;
    if std::fs::read(&path).map_err(|e| format!("{name}: {e}"))? != base.as_bytes() {
        return Ok(false);
    }
    put(&path, text)?;
    Ok(true)
}

fn comments_path(agent_dir: &str, file: &str, name: &str) -> Result<PathBuf, String> {
    let root = folder(agent_dir, file)?;
    folders::recover_pending(&root)?;
    sidecar(&root, name, true)
}

/// The comments log of artifact `name`; empty when it has none.
pub fn comments(agent_dir: &str, file: &str, name: &str) -> Result<String, String> {
    let _guard = folders::MUTATION.lock();
    let path = comments_path(agent_dir, file, name)?;
    use std::io::Read;
    let mut text = String::new();
    match std::fs::File::open(&path) {
        Ok(f) => f.take(COMMENTS_CAP).read_to_string(&mut text).map(|_| text).map_err(|e| format!("{name}: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(format!("{name}: {e}")),
    }
}

/// Add one event, a JSON object, to the comments log of artifact `name`. One write of a whole
/// line in append mode, so an event omp's tool appends at the same moment isn't lost.
pub fn comment(agent_dir: &str, file: &str, name: &str, event: &str) -> Result<(), String> {
    if event.len() > EVENT_CAP || !serde_json::from_str::<Value>(event).is_ok_and(|v| v.is_object()) {
        return Err("a comment event is one JSON object, up to 64 KB".into());
    }
    let _guard = folders::MUTATION.lock();
    let path = comments_path(agent_dir, file, name)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    use std::io::Write;
    // serde_json writes no raw line breaks inside strings, so the event stays one line.
    let line = format!("{}\n", serde_json::from_str::<Value>(event).map_err(|e| e.to_string())?);
    std::fs::OpenOptions::new().create(true).append(true).open(&path).and_then(|mut f| f.write_all(line.as_bytes())).map_err(|e| format!("{}: {e}", path.display()))
}

fn modified_ms(meta: &std::fs::Metadata) -> u64 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

/// Every artifact on disk with its versions, most recently changed first. The file itself is
/// the newest version: when it differs from the last write, edit or user's version, it is one
/// more (`disk`).
// ponytail: re-reads every transcript per call; cache by transcript size if long sessions make it slow.
pub fn history(agent_dir: &str, file: &str, only: Option<&str>) -> Result<Vec<History>, String> {
    let session = owned_session_file(agent_dir, file)?;
    let root = session.with_extension("");
    let Some(name) = only else { return Ok(catalog(agent_dir, file, "", true)?.history) };
    let moves = movements(&root)?;
    let name = artifact_name(name).ok_or_else(|| format!("invalid artifact name {name:?}"))?;
    let path = checked(&root, root.join(ARTIFACTS).join(name))?;
    if !path.is_file() { return Ok(Vec::new()); }
    let meta = path.metadata().map_err(|e| e.to_string())?;
    let a = Artifact { name: format!("{ARTIFACTS}/{name}"), path: path.to_string_lossy().into_owned(), size: meta.len(), modified: modified_ms(&meta) };
    histories(&session, &root, &[a], &moves)
}

fn histories(session: &Path, root: &Path, files: &[Artifact], moves: &[Move]) -> Result<Vec<History>, String> {
    if files.is_empty() { return Ok(Vec::new()); }
    let mut by: BTreeMap<&str, Vec<Hit>> = files.iter().map(|a| (&a.name[ARTIFACTS.len()+1..], Vec::new())).collect();
    for hit in replay(session, root, moves, &|n| by.contains_key(n)) {
        if let Some(v) = by.get_mut(hit.name.as_str()) { v.push(hit); }
    }
    let mut out = Vec::with_capacity(files.len());
    for file in files {
        let name = &file.name[ARTIFACTS.len()+1..];
        let mut hits = by.remove(name).unwrap_or_default();
        user_hits(root, name, &mut hits)?;
        hits.sort_by_key(|h| h.at);
        let same = hits.last().is_some_and(|h| h.text.len() as u64 == file.size && std::fs::read(&file.path).is_ok_and(|b| b == h.text.as_bytes()));
        let mut versions: Vec<_> = hits.into_iter().map(|h| Version { at: h.at, agent: h.agent, tool: h.tool, size: h.text.len() as u64 }).collect();
        if !same { versions.push(Version { at: file.modified, agent: String::new(), tool: "disk", size: file.size }); }
        out.push(History { name: name.into(), versions });
    }
    out.sort_by(|a, b| b.versions.last().map(|v| v.at).cmp(&a.versions.last().map(|v| v.at)).then_with(|| a.name.cmp(&b.name)));
    Ok(out)
}

/// Version `index` of artifact `name`, as `history` numbers them. The last may be the file on disk.
pub fn version(agent_dir: &str, file: &str, name: &str, index: usize) -> Result<Content, String> {
    let name = artifact_name(name).ok_or_else(|| format!("invalid artifact name {name:?}"))?;
    let session = owned_session_file(agent_dir, file)?;
    let hits = hits(&session, &session.with_extension(""), name)?;
    match hits.get(index) {
        Some(h) => {
            let mut end = h.text.len().min(text_cap(name) as usize);
            while !h.text.is_char_boundary(end) {
                end -= 1;
            }
            Ok(Content::Text { text: h.text[..end].into(), truncated: end < h.text.len() })
        }
        None if index == hits.len() => read(agent_dir, file, &format!("{ARTIFACTS}/{name}")),
        None => Err(format!("{name} has no version {}", index + 1)),
    }
}

/// Version `index` of an artifact in full: the text a write or edit left, or, for the version
/// after the last of those, the file on disk.
enum Full {
    Text(String),
    Disk(PathBuf),
}

fn full(agent_dir: &str, file: &str, name: &str, index: usize) -> Result<Full, String> {
    let name = artifact_name(name).ok_or_else(|| format!("invalid artifact name {name:?}"))?;
    let session = owned_session_file(agent_dir, file)?;
    let folder = session.with_extension("");
    checked(&folder, folder.join(ARTIFACTS).join(name))?;
    let mut hits = hits(&session, &folder, name)?;
    if index < hits.len() {
        return Ok(Full::Text(hits.swap_remove(index).text));
    }
    if index > hits.len() {
        return Err(format!("{name} has no version {}", index + 1));
    }
    // A link in the folder must not lead out of it.
    let dir = folder.join(ARTIFACTS).canonicalize().map_err(|e| format!("artifact folder: {e}"))?;
    let path = dir.join(name).canonicalize().map_err(|e| format!("{name}: {e}"))?;
    if !path.starts_with(&dir) || !path.is_file() {
        return Err(format!("{name} is not a file in this session's artifacts"));
    }
    Ok(Full::Disk(path))
}

/// A page is read whole up to this size.
const PAGE_CAP: u64 = 8 * 1024 * 1024;

/// Version `index` of artifact `name` as text, in full: what a page frame is served.
pub fn version_text(agent_dir: &str, file: &str, name: &str, index: usize) -> Result<String, String> {
    match full(agent_dir, file, name, index)? {
        Full::Text(t) => Ok(t),
        Full::Disk(p) => {
            let size = p.metadata().map_err(|e| format!("{name}: {e}"))?.len();
            if size > PAGE_CAP {
                return Err(format!("{name} is {size} bytes; pages are shown up to {PAGE_CAP}"));
            }
            std::fs::read_to_string(&p).map_err(|e| format!("{name}: {e}"))
        }
    }
}

/// Write version `index` of artifact `name`, in full, to `dest`: a path the user chose (Save as…).
/// `converted` is the version in another form the app made of it (a document as a web page, an
/// SVG as a PNG), and is written instead.
pub fn save(agent_dir: &str, file: &str, name: &str, index: usize, dest: &str, converted: Option<&[u8]>) -> Result<(), String> {
    let dest = Path::new(dest);
    if !dest.is_absolute() {
        return Err(format!("{} is not an absolute path", dest.display()));
    }
    match (converted, full(agent_dir, file, name, index)?) {
        (Some(t), _) => std::fs::write(dest, t),
        (None, Full::Text(t)) => std::fs::write(dest, t),
        (None, Full::Disk(p)) => std::fs::copy(p, dest).map(|_| ()),
    }
    .map_err(|e| format!("{}: {e}", dest.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_and_reads_inside_the_folder_only() {
        let base = std::env::temp_dir().join(format!("ompi-artifacts-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let project = base.join("sessions/-proj");
        let art = project.join("s1");
        std::fs::create_dir_all(art.join("local")).unwrap();
        std::fs::write(project.join("s1.jsonl"), "{}\n").unwrap();
        std::fs::write(project.join("secret.txt"), "no").unwrap();
        std::fs::write(art.join("1.bash.log"), "hello").unwrap();
        std::fs::write(art.join("local/plan.md"), "# Plan").unwrap();
        std::fs::write(art.join(".lock"), "").unwrap();
        std::fs::write(art.join("shot.png"), [0x89, b'P', b'N', b'G']).unwrap();
        std::fs::write(art.join("blob.bin"), [1, 0, 2]).unwrap();
        let agent = base.to_string_lossy().into_owned();
        let file = project.join("s1.jsonl").to_string_lossy().into_owned();

        let mut names: Vec<_> = list(&agent, &file).unwrap().into_iter().map(|a| a.name).collect();
        names.sort();
        assert_eq!(names, ["1.bash.log", "blob.bin", "local/plan.md", "shot.png"]);

        assert_eq!(read(&agent, &file, "local/plan.md").unwrap(), Content::Text { text: "# Plan".into(), truncated: false });
        assert!(matches!(read(&agent, &file, "shot.png").unwrap(), Content::Image { .. }));
        assert_eq!(read(&agent, &file, "blob.bin").unwrap(), Content::Binary { size: 3 });
        assert!(read(&agent, &file, "../secret.txt").is_err());
        assert!(read(&agent, &file, "/etc/hosts").is_err());
        assert!(read(&agent, &file, "local").is_err());
        // A tile's preview: the start of a text, an SVG whole.
        std::fs::write(art.join("local/long.md"), "x".repeat(5000)).unwrap();
        std::fs::write(art.join("local/pic.svg"), format!("<svg>{}</svg>", " ".repeat(5000))).unwrap();
        assert_eq!(preview(&agent, &file, "local/long.md").unwrap(), Content::Text { text: "x".repeat(2048), truncated: true });
        assert!(matches!(preview(&agent, &file, "local/pic.svg").unwrap(), Content::Text { truncated: false, .. }));
        // Only files in the session store qualify.
        assert!(list(&agent, &project.join("secret.txt").to_string_lossy()).is_err());
        std::fs::remove_dir_all(&base).unwrap();
    }

    fn call(id: &str, name: &str, args: Value) -> String {
        serde_json::json!({ "type": "message", "message": { "role": "assistant", "content": [{ "type": "toolCall", "id": id, "name": name, "arguments": args }] } }).to_string()
    }
    fn result(id: &str, at: u64, details: Value, error: bool) -> String {
        serde_json::json!({ "type": "message", "message": { "role": "toolResult", "toolCallId": id, "isError": error, "timestamp": at, "details": details } }).to_string()
    }
    fn text(c: Content) -> String {
        match c {
            Content::Text { text, .. } => text,
            other => panic!("not text: {other:?}"),
        }
    }

    #[test]
    fn versions_come_from_the_transcripts_and_the_file_on_disk() {
        let base = std::env::temp_dir().join(format!("ompi-artifact-versions-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let project = base.join("sessions/-proj");
        let folder = project.join("s1");
        let art = folder.join(ARTIFACTS);
        std::fs::create_dir_all(&art).unwrap();
        // Paths as a fork keeps them: the parent session's absolute folder, not this one's.
        let abs = |n: &str| format!("/agent/sessions/-proj/s0/{ARTIFACTS}/{n}");
        let main = [
            call("w1", "write", serde_json::json!({ "path": "local://artifacts/page.html", "content": "v1" })),
            result("w1", 100, serde_json::json!({ "resolvedPath": abs("page.html") }), false),
            // A failed write is no version.
            call("w2", "write", serde_json::json!({ "path": "local://artifacts/page.html", "content": "lost" })),
            result("w2", 150, serde_json::json!({}), true),
            // A hashline edit names its file only in the input's header.
            call("e1", "edit", serde_json::json!({ "input": "[local://artifacts/page.html#AB12]\nPUT 1.=1:\n+v2" })),
            result("e1", 200, serde_json::json!({ "path": abs("page.html"), "newText": "v2" }), false),
            // A failed edit has no path and is no version either.
            call("e2", "edit", serde_json::json!({ "input": "[local://artifacts/page.html#FFFF]\nCUT 1" })),
            result("e2", 250, serde_json::json!({ "errorKind": "unknown_tag" }), true),
            // One edit across a workspace file and an artifact: only the artifact counts.
            call("e3", "edit", serde_json::json!({ "input": "[src/a.ts#1111]\nPUT 1.=1:\n+x\n[local://artifacts/notes.md#2222]\nPUT 1.=1:\n+n2" })),
            result("e3", 300, serde_json::json!({ "perFileResults": [{ "path": "/w/src/a.ts", "newText": "x" }, { "path": abs("notes.md"), "newText": "n2" }] }), false),
            // A workspace path that happens to contain local/artifacts/, and other local:// files.
            call("e4", "edit", serde_json::json!({ "input": "[/w/local/artifacts/page.html#3333]\nPUT 1.=1:\n+no" })),
            result("e4", 350, serde_json::json!({ "path": "/w/local/artifacts/page.html", "newText": "no" }), false),
            call("w3", "write", serde_json::json!({ "path": "local://PLAN.md", "content": "plan" })),
            result("w3", 360, serde_json::json!({}), false),
            call("w4", "write", serde_json::json!({ "path": "local://artifacts/sub/x.html", "content": "nested" })),
            result("w4", 370, serde_json::json!({}), false),
            call("w5", "write", serde_json::json!({ "path": "local://artifacts/notes.md", "content": "n1" })),
            result("w5", 50, serde_json::json!({}), false),
            call("w6", "write", serde_json::json!({ "path": "local://artifacts/gone.md", "content": "deleted since" })),
            result("w6", 60, serde_json::json!({}), false),
        ];
        std::fs::write(project.join("s1.jsonl"), main.join("\n") + "\n").unwrap();
        // A subagent's edit, in its own transcript, lands between the main agent's; its path as Windows spells it.
        let sub = [
            call("s1", "edit", serde_json::json!({ "input": "[local://artifacts/page.html#CD34]\nPUT 1.=1:\n+v3" })),
            result("s1", 220, serde_json::json!({ "path": format!("C:\\agent\\sessions\\-proj\\s0\\{ARTIFACTS}\\page.html"), "newText": "v3" }), false),
        ];
        std::fs::write(folder.join("Helper.jsonl"), sub.join("\n")).unwrap();
        std::fs::write(folder.join("changes.jsonl"), "{}\n").unwrap();
        // On disk: page.html as the last edit left it; notes.md changed since (bash, say); an
        // artifact no tool call made; a file in a subfolder.
        std::fs::write(art.join("page.html"), "v3").unwrap();
        std::fs::write(art.join("notes.md"), "n3").unwrap();
        std::fs::write(art.join("found.csv"), "a,b").unwrap();
        std::fs::create_dir_all(art.join("sub")).unwrap();
        std::fs::write(art.join("sub/x.html"), "nested").unwrap();
        let agent = base.to_string_lossy().into_owned();
        let file = project.join("s1.jsonl").to_string_lossy().into_owned();

        let h = history(&agent, &file, None).unwrap();
        let single = history(&agent, &file, Some("notes.md")).unwrap();
        assert_eq!(single.len(), 1);
        assert_eq!(single[0].name, "notes.md");
        assert_eq!(single[0].versions.iter().map(|v| v.tool).collect::<Vec<_>>(), ["write", "edit", "disk"]);
        let summary: Vec<(&str, Vec<(&str, &str)>)> = h.iter().map(|a| (a.name.as_str(), a.versions.iter().map(|v| (v.tool, v.agent.as_str())).collect())).collect();
        let page = h.iter().find(|a| a.name == "page.html").unwrap();
        assert_eq!(page.versions.iter().map(|v| v.at).collect::<Vec<_>>(), [100, 200, 220]);
        let mut sorted = summary.clone();
        sorted.sort();
        assert_eq!(sorted, [
            ("found.csv", vec![("disk", "")]),
            ("notes.md", vec![("write", "Main"), ("edit", "Main"), ("disk", "")]),
            ("page.html", vec![("write", "Main"), ("edit", "Main"), ("edit", "Helper")]),
            ("sub/x.html", vec![("write", "Main")]),
        ]);

        let all: Vec<String> = (0..3).map(|i| text(version(&agent, &file, "page.html", i).unwrap())).collect();
        assert_eq!(all, ["v1", "v2", "v3"]);
        assert!(version(&agent, &file, "page.html", 4).is_err());
        assert_eq!(text(version(&agent, &file, "notes.md", 2).unwrap()), "n3");
        assert!(version(&agent, &file, "../s1.jsonl", 0).is_err());
        assert_eq!(text(version(&agent, &file, "sub/x.html", 0).unwrap()), "nested");
        let out = base.join("saved.md");
        save(&agent, &file, "notes.md", 1, &out.to_string_lossy(), None).unwrap();
        assert_eq!(std::fs::read_to_string(&out).unwrap(), "n2");
        save(&agent, &file, "notes.md", 2, &out.to_string_lossy(), None).unwrap();
        assert_eq!(std::fs::read_to_string(&out).unwrap(), "n3");
        assert!(save(&agent, &file, "notes.md", 0, "relative.md", None).is_err());
        save(&agent, &file, "notes.md", 0, &out.to_string_lossy(), Some(&[0x89, b'P', b'N', b'G'])).unwrap();
        assert_eq!(std::fs::read(&out).unwrap(), [0x89, b'P', b'N', b'G']);
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn the_users_text_is_kept_as_a_version_and_never_written_over_an_unseen_change() {
        let base = std::env::temp_dir().join(format!("ompi-artifact-write-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let project = base.join("sessions/-proj");
        let folder = project.join("s1");
        let art = folder.join(ARTIFACTS);
        std::fs::create_dir_all(&art).unwrap();
        let main = [
            call("w1", "write", serde_json::json!({ "path": "local://artifacts/notes.md", "content": "omp" })),
            result("w1", 100, serde_json::json!({}), false),
        ];
        std::fs::write(project.join("s1.jsonl"), main.join("\n") + "\n").unwrap();
        std::fs::write(art.join("notes.md"), "omp").unwrap();
        std::fs::write(base.join("outside.md"), "outside").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(base.join("outside.md"), art.join("link.md")).unwrap();
        let agent = base.to_string_lossy().into_owned();
        let file = project.join("s1.jsonl").to_string_lossy().into_owned();
        let tools = |name: &str| history(&agent, &file, Some(name)).unwrap().remove(0).versions.into_iter().map(|v| v.tool).collect::<Vec<_>>();

        // Only an existing artifact can be written.
        for bad in ["../s1.jsonl", "sub/x.md", ".hidden", "missing.md", ""] {
            assert!(write(&agent, &file, bad, "x", "", 1).is_err(), "{bad}");
        }
        #[cfg(unix)]
        assert!(write(&agent, &file, "link.md", "x", "outside", 1).is_err());
        assert_eq!(std::fs::read_to_string(base.join("outside.md")).unwrap(), "outside");

        // One run of edits is one version, however often it saves.
        assert!(write(&agent, &file, "notes.md", "mine 1", "omp", 7).unwrap());
        assert!(write(&agent, &file, "notes.md", "mine 2", "mine 1", 7).unwrap());
        assert_eq!(std::fs::read_to_string(art.join("notes.md")).unwrap(), "mine 2");
        assert_eq!(tools("notes.md"), ["write", "user"]);
        assert_eq!(text(version(&agent, &file, "notes.md", 1).unwrap()), "mine 2");
        // The version list and the artifact list don't show ompi's own files.
        assert!(list(&agent, &file).unwrap().iter().all(|a| !a.name.contains("ompi")));

        // The file changed since the editor loaded it: the user's text is kept as a version,
        // and the file is left as it is.
        std::fs::write(art.join("notes.md"), "changed by omp").unwrap();
        assert!(!write(&agent, &file, "notes.md", "mine 3", "mine 2", 9).unwrap());
        assert_eq!(std::fs::read_to_string(art.join("notes.md")).unwrap(), "changed by omp");
        assert_eq!(tools("notes.md"), ["write", "user", "user", "disk"]);
        assert_eq!(text(version(&agent, &file, "notes.md", 2).unwrap()), "mine 3");
        assert_eq!(text(version(&agent, &file, "notes.md", 3).unwrap()), "changed by omp");
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn moved_artifacts_keep_history_on_reuse_of_the_old_path_and_call_id() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("sessions/-proj");
        let root = project.join("s1");
        let art = root.join(ARTIFACTS);
        std::fs::create_dir_all(&art).unwrap();
        let agent = temp.path().to_str().unwrap();
        let path = project.join("s1.jsonl");
        let file = path.to_str().unwrap();
        let write_call = |entry: &str, text: &str| {
            let mut row: Value = serde_json::from_str(&call("call_1", "write", serde_json::json!({"path":"local://artifacts/notes.md", "content":text}))).unwrap();
            row["id"] = entry.into();
            row.to_string()
        };
        let before = [write_call("first", "original"), result("call_1", 1, serde_json::json!({}), false)].join("\n");
        std::fs::write(file, &before).unwrap();
        std::fs::write(art.join("notes.md"), "original").unwrap();
        assert!(write(agent, file, "notes.md", "mine", "original", 1).unwrap());
        comment(agent, file, "notes.md", r#"{"text":"keep"}"#).unwrap();
        organize(agent, file, "create", "Research", None).unwrap();
        organize(agent, file, "create", "Research/Été 1", None).unwrap();
        organize(agent, file, "move", "notes.md", Some("Research/Été 1/notes.md")).unwrap();
        organize(agent, file, "move", "Research", Some("Archive")).unwrap();
        let moved = "Archive/Été 1/notes.md";
        let next = [before, write_call("second", "new"), result("call_1", 2, serde_json::json!({}), false)].join("\n");
        std::fs::write(file, next).unwrap();
        std::fs::write(art.join("notes.md"), "new").unwrap();
        assert_eq!(text(version(agent, file, "notes.md", 0).unwrap()), "new");
        assert_eq!(text(version(agent, file, moved, 0).unwrap()), "original");
        assert_eq!(text(version(agent, file, moved, 1).unwrap()), "mine");
        assert_eq!(comments(agent, file, "notes.md").unwrap(), "");
        assert!(comments(agent, file, moved).unwrap().contains("keep"));
        assert_eq!(catalog(agent, file, "", false).unwrap().files.len(), 1);
        assert_eq!(catalog(agent, file, "", true).unwrap().files.len(), 2);
        assert_eq!(catalog(agent, file, "Archive/Été 1", false).unwrap().history[0].versions.len(), 2);
        assert!(organize(agent, file, "move", moved, Some("notes.md")).is_err());
        assert!(organize(agent, file, "move", "Archive", Some("Archive/inside")).is_err());
        assert!(organize(agent, file, "remove", "Archive", None).is_err());
        assert!(write(agent, file, moved, "changed", "mine", 2).unwrap());
        assert!(!write(agent, file, moved, "conflict", "mine", 3).unwrap());
        assert_eq!(std::fs::read_to_string(art.join(moved)).unwrap(), "changed");
        assert_eq!(std::fs::read_to_string(art.join("notes.md")).unwrap(), "new");
        let export = temp.path().join("out");
        save(agent, file, moved, 0, export.to_str().unwrap(), None).unwrap();
        assert_eq!(std::fs::read_to_string(export).unwrap(), "original");
    }

    #[test]
    fn nested_edit_results_and_catalog_are_independent_of_unrelated_session_files() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("sessions/-proj");
        let root = project.join("s1");
        let art = root.join(ARTIFACTS);
        let file = project.join("s1.jsonl");
        let agent = temp.path().to_str().unwrap();
        let file = file.to_str().unwrap();
        std::fs::create_dir_all(art.join("foo.jsonl")).unwrap();
        let mut rows = Vec::new();
        let mut edits = Vec::new();
        for n in ["foo.jsonl/page.html", "page.html"] {
            rows.push(format!("{}:open local://artifacts/{n}", "@@"));
            edits.push(serde_json::json!({ "path": format!("C:\\work\\parent\\local\\artifacts\\{}", n.replace('/', "\\")), "newText": n }));
            std::fs::write(art.join(n), n).unwrap();
        }
        std::fs::write(file, [
            call("edit", "edit", serde_json::json!({ "input": rows.join("\n") })),
            result("edit", 3, serde_json::json!({ "perFileResults":edits }), false),
        ].join("\n")).unwrap();
        for i in 0..=MAX_ENTRIES { std::fs::File::create(root.join(format!("{i}.log"))).unwrap(); }
        let both = history(agent, file, None).unwrap();
        assert_eq!(both.len(), 2);
        for h in both {
            assert_eq!(h.versions[0].tool, "edit");
            assert_eq!(version_text(agent, file, &h.name, 0).unwrap(), h.name);
        }
        comment(agent, file, "foo", r#"{"text":"first"}"#).unwrap();
        comment(agent, file, "foo.jsonl/page.html", r#"{"text":"second"}"#).unwrap();
        assert!(!comments(agent, file, "foo").unwrap().contains("second"));
        organize(agent, file, "create", "Empty", None).unwrap();
        std::fs::write(art.join("Empty/.hidden"), "").unwrap();
        assert!(organize(agent, file, "remove", "Empty", None).is_err());
        std::fs::remove_file(art.join("Empty/.hidden")).unwrap();
        organize(agent, file, "remove", "Empty", None).unwrap();
        assert!(catalog(agent, file, "Empty", false).err().unwrap().starts_with("Folder not found:"));
        for n in ["", "../escape", "a/../b", ".ompi", "a/.private", "/root", "C:/a", "a\\b", "a//b", "a/", "a\nb"] {
            assert!(organize(agent, file, "create", n, None).is_err());
            assert!(comment(agent, file, n, "{}").is_err());
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(temp.path(), art.join("link")).unwrap();
            std::os::unix::fs::symlink(temp.path(), root.join(".ompi/nested-comments/link.dir")).unwrap();
            assert!(organize(agent, file, "create", "link/escape", None).is_err());
            assert!(comment(agent, file, "link/escape", "{}").is_err());
            assert!(catalog(agent, file, "link", false).is_err());
            assert!(!temp.path().join("escape").exists());
        }
    }

    #[test]
    fn comments_are_a_log_of_whole_lines_beside_the_artifact() {
        let base = std::env::temp_dir().join(format!("ompi-artifact-comments-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let project = base.join("sessions/-proj");
        std::fs::create_dir_all(project.join("s1").join(ARTIFACTS)).unwrap();
        std::fs::write(project.join("s1.jsonl"), "{}\n").unwrap();
        let agent = base.to_string_lossy().into_owned();
        let file = project.join("s1.jsonl").to_string_lossy().into_owned();

        assert_eq!(comments(&agent, &file, "notes.md").unwrap(), "");
        // A text with a line break inside stays one line of the log.
        comment(&agent, &file, "notes.md", r#"{"type":"thread","id":"a","text":"two\nlines"}"#).unwrap();
        comment(&agent, &file, "notes.md", r#"{ "type": "resolve", "id": "a" }"#).unwrap();
        assert_eq!(comments(&agent, &file, "notes.md").unwrap(), "{\"type\":\"thread\",\"id\":\"a\",\"text\":\"two\\nlines\"}\n{\"type\":\"resolve\",\"id\":\"a\"}\n");
        // Only objects, only artifact names.
        assert!(comment(&agent, &file, "notes.md", "[1]").is_err());
        assert!(comment(&agent, &file, "notes.md", "{} {}").is_err());
        assert!(comment(&agent, &file, "../s1.jsonl", "{}").is_err());
        assert!(comments(&agent, &file, ".hidden").is_err());
        // ompi's own files never show as artifacts.
        assert!(list(&agent, &file).unwrap().is_empty());
        std::fs::remove_dir_all(&base).unwrap();
    }
}
