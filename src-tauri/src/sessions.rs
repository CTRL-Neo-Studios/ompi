//! Index omp's session store by reading the first two lines of each JSONL file (the
//! fixed-width title record, optional, and the session header) and the end of the file (the
//! last message's time and the last prompt).

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SessionMeta {
    pub file: String,
    pub id: String,
    pub cwd: String,
    pub title: Option<String>,
    pub created: String,
    pub modified_ms: u64,
    /// When the last message was written, else `modified_ms`. Opening a session touches its
    /// file without adding a message, so lists sort by this.
    pub last_activity_ms: u64,
    /// The last thing the user asked, one line, for telling apart forks with the same title.
    pub last_prompt: Option<String>,
    pub parent_session: Option<String>,
    /// The session this file continues: omp moved the conversation here because the original
    /// file was open in another process. Same history, same title; a copy, not a branch.
    pub continuation_of: Option<String>,
    /// What made this session from `parent_session`, when omp recorded it: `rewind`, `edit`,
    /// `retry` (going back in a conversation) or `fork`, `btw`, `task`, … (on purpose).
    pub fork_trigger: Option<String>,
    /// The file's size, for saying what deleting it frees.
    pub bytes: u64,
    /// The main checkout when `cwd` is a linked git worktree (a `/wt` session), and the
    /// worktree's branch: the sidebar lists the session under that project (plans/W16 §3.1).
    pub checkout: Option<String>,
    pub branch: Option<String>,
    /// How the session stopped when it didn't finish, read from its end as omp's picker does:
    /// `error`, `aborted`, `interrupted` (cut off, or stopped mid tool call) or `pending` (no
    /// reply to the last prompt).
    pub ended: Option<&'static str>,
    /// In omp's `session-pins.json`; set by `list` on each call, never cached.
    pub pinned: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    #[serde(rename = "type")]
    kind: String,
    v: Option<u32>,
    id: Option<String>,
    cwd: Option<String>,
    title: Option<String>,
    timestamp: Option<String>,
    parent_session: Option<String>,
    continuation_of: Option<String>,
    fork_trigger: Option<String>,
}

pub fn root(agent_dir: &str) -> PathBuf {
    Path::new(agent_dir).join("sessions")
}

/// What the last list read from each file, by path, with the length and mtime it was read at:
/// the session watcher lists on every change, and only the changed files need reading again.
/// Files that aren't sessions are kept as `None` so they aren't reparsed either.
static LISTED: Mutex<BTreeMap<PathBuf, (u64, SystemTime, Option<SessionMeta>)>> = Mutex::new(BTreeMap::new());

/// Most threads a list reads files on; the reads are small and mostly wait on the disk.
const LIST_THREADS: usize = 8;

/// The session files of the store, `<root>/<project>/<file>.jsonl`, with their length and mtime.
pub(crate) fn files(root: &Path) -> Vec<(PathBuf, u64, SystemTime)> {
    let Ok(projects) = std::fs::read_dir(root) else { return Vec::new() };
    projects
        .flatten()
        .filter(|d| d.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|d| std::fs::read_dir(d.path()).ok())
        .flatten()
        .flatten()
        .map(|f| f.path())
        .filter(|p| p.extension().is_some_and(|e| e == "jsonl"))
        .filter_map(|p| {
            let m = std::fs::metadata(&p).ok()?;
            Some((p, m.len(), m.modified().ok()?))
        })
        .collect()
}

/// `read` of each item, with its index, on up to `LIST_THREADS` threads.
pub(crate) fn in_parallel<I: Sync, T: Send>(items: &[I], read: impl Fn(&I) -> T + Sync) -> Vec<(usize, T)> {
    let next = AtomicUsize::new(0);
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get()).min(LIST_THREADS).min(items.len());
    std::thread::scope(|s| {
        let workers: Vec<_> = (0..threads)
            .map(|_| {
                s.spawn(|| {
                    let mut got = Vec::new();
                    loop {
                        let i = next.fetch_add(1, Ordering::Relaxed);
                        let Some(item) = items.get(i) else { return got };
                        got.push((i, read(item)));
                    }
                })
            })
            .collect();
        workers.into_iter().flat_map(|w| w.join().unwrap_or_default()).collect()
    })
}

pub fn list(agent_dir: &str) -> Vec<SessionMeta> {
    let root = root(agent_dir);
    let files = files(&root);
    let mut out = Vec::with_capacity(files.len());
    let mut stale = Vec::new();
    {
        let listed = LISTED.lock().unwrap_or_else(|e| e.into_inner());
        for f in &files {
            match listed.get(&f.0) {
                Some((len, mtime, meta)) if (*len, *mtime) == (f.1, f.2) => out.extend(meta.clone()),
                _ => stale.push(f),
            }
        }
    }
    let read = in_parallel(&stale, |f| read_meta(&f.0));
    let mut listed = LISTED.lock().unwrap_or_else(|e| e.into_inner());
    // A file of this store the walk didn't find was deleted.
    let seen: HashSet<&Path> = files.iter().map(|f| f.0.as_path()).collect();
    listed.retain(|p, _| !p.starts_with(&root) || seen.contains(p.as_path()));
    for (i, meta) in read {
        let (path, len, mtime) = stale[i];
        out.extend(meta.clone());
        listed.insert(path.clone(), (*len, *mtime, meta));
    }
    drop(listed);
    // A session nothing was asked in has neither title nor prompt: omp writes one each time it
    // starts, used or not (plans/W27-windows.md §6.5).
    out.retain(|m| m.title.is_some());
    out.sort_by(|a, b| b.last_activity_ms.cmp(&a.last_activity_ms));
    let pins = pins(agent_dir);
    for m in &mut out {
        m.pinned = pins.contains(&m.id);
    }
    out
}

fn header(lines: &mut std::io::Lines<BufReader<File>>) -> Option<Record> {
    let mut rec: Record = serde_json::from_str(&lines.next()?.ok()?).ok()?;
    if rec.kind == "title" && rec.v == Some(1) {
        let title = rec.title.filter(|t| !t.trim().is_empty());
        rec = serde_json::from_str(&lines.next()?.ok()?).ok()?;
        rec.title = title.or(rec.title);
    }
    (rec.kind == "session").then_some(rec)
}

pub(crate) fn session_id(path: &Path) -> Option<String> {
    header(&mut BufReader::new(File::open(path).ok()?).lines())?.id
}

/// A deliberate fork writes a timestamped file with this exact UUID, even when copying
/// artifacts fails before rpc-ui becomes ready. Never use the newest file in a folder.
pub(crate) fn copy_file(agent: &str, id: &str) -> Option<PathBuf> {
    let suffix = format!("_{id}.jsonl");
    std::fs::read_dir(root(agent)).ok()?.flatten()
        .filter(|d| d.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|d| std::fs::read_dir(d.path()).ok())
        .flatten().flatten()
        .find(|f| f.file_name().to_string_lossy().ends_with(&suffix))
        .map(|f| f.path())
}

const CHANGED: &str = "This session changed while it was being duplicated. Select its saved version again.";
const INCOMPLETE: &str = "This session has incomplete saved history and can't be duplicated safely.";
pub(crate) const WRONG_LEAF: &str = "omp can only duplicate the saved position. Return to the saved end or use Fork from here.";

pub(crate) struct CopySnapshot {
    path: PathBuf,
    cwd: String,
    revision: (u64, SystemTime),
    entries: usize,
    body: u64,
    pub last: String,
    pub leaf: String,
    pub model: Option<String>,
}

fn revision(path: &Path) -> Result<(u64, SystemTime), String> {
    let m = std::fs::metadata(path).map_err(|e| e.to_string())?;
    Ok((m.len(), m.modified().map_err(|e| e.to_string())?))
}

fn same_project(saved: Option<&str>, cwd: &str) -> bool {
    saved.is_some_and(|s| s == cwd || Path::new(s).canonicalize().is_ok_and(|p| Path::new(cwd).canonicalize().is_ok_and(|other| p == other)))
}

// An absent activeLeafId selects the entry itself. An explicit null selects no leaf.
fn active_leaf<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(d).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedEntry {
    #[serde(rename = "type")]
    kind: String,
    id: String,
    parent_id: Option<String>,
    #[serde(default, deserialize_with = "active_leaf")]
    active_leaf_id: Option<Option<String>>,
    message: Option<Message>,
    mode: Option<String>,
    model: Option<String>,
    role: Option<String>,
    custom_type: Option<String>,
}

/// Follow the saved branch rather than a sibling's last goal or tool call. A late usage
/// record can be physically last without selecting itself as the active leaf.
pub(crate) fn copy_snapshot(path: PathBuf, id: &str, cwd: &str, modified_ms: Option<u64>) -> Result<CopySnapshot, String> {
    use std::hash::{DefaultHasher, Hash, Hasher};
    #[derive(Default, Clone, Copy)]
    struct Branch {
        goal: bool,
        pending: Option<&'static str>,
        model: Option<usize>,
    }
    let revision = revision(&path)?;
    if modified_ms.is_some_and(|ms| revision.1.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64) != ms) {
        return Err(CHANGED.into());
    }
    let mut lines = BufReader::new(File::open(&path).map_err(|e| e.to_string())?).lines();
    let rec = header(&mut lines).ok_or(INCOMPLETE)?;
    if rec.id.as_deref() != Some(id) || !same_project(rec.cwd.as_deref(), cwd) {
        return Err("The selected session or its project has changed.".into());
    }
    let mut branches = std::collections::HashMap::new();
    let mut models = Vec::new();
    let mut last = String::new();
    let mut selected = None;
    let mut body = DefaultHasher::new();
    let mut conversation = false;
    for line in lines {
        let line = line.map_err(|e| e.to_string())?;
        let entry: SavedEntry = serde_json::from_str(&line).map_err(|_| INCOMPLETE)?;
        let mut branch = match &entry.parent_id {
            Some(p) => *branches.get(p).ok_or(INCOMPLETE)?,
            None => Branch::default(),
        };
        match entry.kind.as_str() {
            "message" => {
                let m = entry.message.ok_or(INCOMPLETE)?;
                conversation = true;
                // Side messages don't resolve the last assistant's tool calls.
                branch.pending = match m.role.as_str() {
                    "user" => Some("This session has an unanswered prompt. Finish it before duplicating."),
                    "assistant" if !m.content.tool_call && m.stop_reason.as_deref() != Some("toolUse") && ended_by(&m) != Some("interrupted") => None,
                    "assistant" | "toolResult" => Some("This session has an interrupted turn. Resolve it before duplicating."),
                    _ => branch.pending,
                };
            }
            "reset_boundary" => branch.pending = None,
            "mode_change" => branch.goal = matches!(entry.mode.as_deref().ok_or(INCOMPLETE)?, "goal" | "goal_paused"),
            "model_change" if entry.role.as_deref().is_none_or(|r| r == "default") => {
                branch.model = Some(models.len());
                models.push(entry.model.ok_or(INCOMPLETE)?);
            }
            "session" | "title" => return Err(INCOMPLETE.into()),
            _ => {}
        }
        if entry.id.is_empty() || branches.insert(entry.id.clone(), branch).is_some() {
            return Err(INCOMPLETE.into());
        }
        last = entry.id;
        selected = entry.active_leaf_id;
        line.hash(&mut body);
    }
    if !conversation {
        return Err("There isn't a saved conversation to duplicate yet.".into());
    }
    let leaf = match selected {
        Some(id) => id.ok_or(WRONG_LEAF)?,
        None => last.clone(),
    };
    let branch = branches.get(&leaf).ok_or(WRONG_LEAF)?;
    if branch.goal {
        return Err("End the goal before duplicating this session.".into());
    }
    if let Some(reason) = branch.pending {
        return Err(reason.into());
    }
    let model = branch.model.map(|i| models.swap_remove(i));
    Ok(CopySnapshot { path, cwd: rec.cwd.ok_or(INCOMPLETE)?, revision, entries: branches.len(), body: body.finish(), last, leaf, model })
}

impl CopySnapshot {
    pub fn unchanged(&self, file: &str, id: &str) -> Result<(), String> {
        if !Path::new(file).canonicalize().is_ok_and(|p| p == self.path) || revision(&self.path)? != self.revision || session_id(&self.path).as_deref() != Some(id) {
            return Err(CHANGED.into());
        }
        Ok(())
    }

    /// omp copies all branches, then records a new writer activation on the selected leaf.
    /// Refuse a truncated, repaired or redirected history, even if the new id looks right.
    pub fn verify_copy(&self, path: &Path, id: &str, parent: &str) -> Result<String, String> {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut lines = BufReader::new(File::open(path).map_err(|e| e.to_string())?).lines();
        let rec = header(&mut lines).ok_or(INCOMPLETE)?;
        if path == self.path || rec.id.as_deref() != Some(id) || rec.parent_session.as_deref() != Some(parent)
            || rec.fork_trigger.as_deref() != Some("fork") || rec.continuation_of.is_some() || !same_project(rec.cwd.as_deref(), &self.cwd)
        {
            return Err("omp didn't create a separate fork of the selected session in its project.".into());
        }
        let mut body = DefaultHasher::new();
        for line in lines.by_ref().take(self.entries) {
            line.map_err(|e| e.to_string())?.hash(&mut body);
        }
        if body.finish() != self.body {
            return Err("omp didn't preserve the complete saved history.".into());
        }
        let activation: SavedEntry = serde_json::from_str(&lines.next().ok_or(INCOMPLETE)?.map_err(|e| e.to_string())?).map_err(|_| INCOMPLETE)?;
        if activation.kind != "custom" || activation.custom_type.as_deref() != Some("session_activation")
            || activation.parent_id.as_ref() != Some(&self.leaf) || lines.next().is_some()
        {
            return Err(WRONG_LEAF.into());
        }
        Ok(activation.id)
    }
}

pub fn read_meta(path: &Path) -> Option<SessionMeta> {
    let mut lines = BufReader::new(File::open(path).ok()?).lines();
    let rec = header(&mut lines)?;
    let stat = std::fs::metadata(path).ok();
    let modified_ms = stat
        .as_ref()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64);
    let title = rec.title.filter(|t| !t.trim().is_empty()).or_else(|| first_prompt(lines));
    let tail = read_end(path, STATUS_TAIL);
    let cwd = rec.cwd?;
    // ponytail: read with the file, so a branch switched in the worktree shows once the
    // session writes again.
    let (checkout, branch) = worktree_of(&cwd).map_or((None, None), |(c, b)| (Some(c), b));
    Some(SessionMeta {
        file: path.to_string_lossy().into_owned(),
        id: rec.id?,
        cwd,
        title,
        created: rec.timestamp.unwrap_or_default(),
        modified_ms,
        last_activity_ms: tail.activity_ms.unwrap_or(modified_ms),
        last_prompt: tail.prompt,
        parent_session: rec.parent_session,
        continuation_of: rec.continuation_of,
        fork_trigger: rec.fork_trigger,
        bytes: stat.map_or(0, |m| m.len()),
        checkout,
        branch,
        ended: tail.ended,
        pinned: false,
    })
}

/// Where another file of a conversation leaves the one open (plans/W29-conversations.md §3.2).
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub file: String,
    /// The last entry it shares with the open file; `None` when it went back to the start.
    pub branch_at: Option<String>,
    /// Its first entry of its own.
    pub first: String,
    /// Its first prompt of its own, one line.
    pub prompt: Option<String>,
    /// Prompts of its own.
    pub turns: usize,
    /// Its last answer finished (not stopped, not failed).
    pub answered: bool,
    pub last_activity_ms: u64,
    pub bytes: u64,
}

/// One entry of a session file, as much as a version needs.
struct Step {
    id: String,
    parent: Option<String>,
    role: Option<String>,
    stop: Option<String>,
    /// The line itself, kept for user messages only (their text names the version).
    line: Option<String>,
}

fn steps(path: &Path) -> Vec<Step> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Raw {
        #[serde(rename = "type")]
        kind: String,
        id: Option<String>,
        parent_id: Option<String>,
        message: Option<Msg>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Msg {
        role: String,
        stop_reason: Option<String>,
    }
    let Ok(f) = File::open(path) else { return Vec::new() };
    BufReader::new(f)
        .lines()
        .map_while(Result::ok)
        .filter_map(|line| {
            let r: Raw = serde_json::from_str(&line).ok()?;
            if r.kind == "session" || r.kind == "title" {
                return None;
            }
            let (role, stop) = r.message.map_or((None, None), |m| (Some(m.role), m.stop_reason));
            let line = (r.kind == "message" && role.as_deref() == Some("user")).then_some(line);
            Some(Step { id: r.id?, parent: r.parent_id, role, stop, line })
        })
        .collect()
}

/// How each of `others` leaves `file`: from its newest entry back to the start, its entries the
/// open file doesn't have. A file with nothing of its own (an ancestor the open one holds whole)
/// has none. Several files can leave from the same place the same way; the page groups them.
// ponytail: reads every file whole on each call (the user's longest conversation is 17 files,
// 42 MB); cache by length and time, as `list` does, if opening one feels slow.
pub fn versions(agent_dir: &str, file: &str, others: &[String]) -> Result<Vec<Version>, String> {
    let open: HashSet<String> = steps(&owned_session_file(agent_dir, file)?).into_iter().map(|s| s.id).collect();
    let mut out = Vec::new();
    for other in others {
        let Ok(path) = owned_session_file(agent_dir, other) else { continue };
        let all = steps(&path);
        let at: std::collections::HashMap<&str, &Step> = all.iter().map(|s| (s.id.as_str(), s)).collect();
        // Its conversation as it stands: the newest entry and its ancestors, oldest first.
        let mut path_back = Vec::new();
        let mut cur = all.last();
        while let Some(s) = cur {
            if path_back.len() > all.len() {
                break;
            }
            path_back.push(s);
            cur = s.parent.as_deref().and_then(|p| at.get(p).copied());
        }
        path_back.reverse();
        let Some(start) = path_back.iter().position(|s| !open.contains(&s.id)) else { continue };
        let own = &path_back[start..];
        if !own.iter().any(|s| s.role.is_some()) {
            continue;
        }
        let meta = read_meta(&path);
        out.push(Version {
            file: other.clone(),
            branch_at: own[0].parent.clone(),
            first: own[0].id.clone(),
            prompt: own.iter().find_map(|s| s.line.as_deref().and_then(|l| user_prompt(l.as_bytes()))),
            turns: own.iter().filter(|s| s.line.is_some()).count(),
            answered: own.iter().rev().find(|s| s.role.as_deref() == Some("assistant")).is_some_and(|s| !matches!(s.stop.as_deref(), Some("aborted" | "error"))),
            last_activity_ms: meta.as_ref().map_or(0, |m| m.last_activity_ms),
            bytes: meta.map_or(0, |m| m.bytes),
        });
    }
    out.sort_by_key(|v| std::cmp::Reverse(v.last_activity_ms));
    Ok(out)
}

/// The main checkout and branch of a linked git worktree: its `.git` is a file naming
/// `<checkout>/.git/worktrees/<name>`, whose `HEAD` names the branch (none when detached).
fn worktree_of(cwd: &str) -> Option<(String, Option<String>)> {
    let text = std::fs::read_to_string(Path::new(cwd).join(".git")).ok()?;
    let gitdir = text.lines().find_map(|l| l.strip_prefix("gitdir:"))?.trim();
    // git writes `/` on Windows too (`C:/…/.git/worktrees/x`); the checkout is named as the
    // system spells it, so it matches the project's own folder.
    let unix = if cfg!(windows) { gitdir.replace('\\', "/") } else { gitdir.to_string() };
    let (checkout, _) = unix.split_once("/.git/worktrees/")?;
    let checkout = if cfg!(windows) { checkout.replace('/', "\\") } else { checkout.to_string() };
    let head = std::fs::read_to_string(Path::new(gitdir).join("HEAD")).ok();
    Some((checkout, head.and_then(|h| h.trim().strip_prefix("ref: refs/heads/").map(str::to_string))))
}

/// Where a session's file is now: `/wt` and `/move` move it to the new folder's place in the
/// store under the same name and delete the old one (plans/W16 §6). `None` when it is nowhere.
pub fn moved(agent_dir: &str, file: &str) -> Option<String> {
    let name = Path::new(file).file_name()?;
    std::fs::read_dir(root(agent_dir)).ok()?.flatten().map(|d| d.path().join(name)).find(|p| p.is_file()).map(|p| p.to_string_lossy().into_owned())
}

/// A file omp named before the first message may never have existed. Otherwise keep a
/// missing path for the ownership check to report, rather than starting a blank session.
pub(crate) fn resume_path(agent: &str, file: &str, provisional: bool) -> Option<String> {
    if Path::new(file).exists() {
        return Some(file.to_owned());
    }
    moved(agent, file).or_else(|| (!provisional).then(|| file.to_owned()))
}

/// How much of a file's end is read for its last message, growing while none is found whole.
/// One tool result can be megabytes, so the last step is large; past it the file's mtime stands in.
const END_WINDOWS: [u64; 3] = [64 * 1024, 1024 * 1024, 8 * 1024 * 1024];

/// How far from the end omp's picker looks for the last message, to say how a session ended.
const STATUS_TAIL: u64 = 32 * 1024;

#[derive(Default)]
struct End {
    activity_ms: Option<u64>,
    prompt: Option<String>,
    ended: Option<&'static str>,
    tools: bool,
}

/// Activating a new writer resets the window in which omp can recover interrupted subagents.
/// Check the last tool batch even if its payload is larger than the picker's status window.
pub(crate) fn interrupted_tools(path: &Path) -> bool {
    read_end(path, u64::MAX).tools
}

/// The last message's timestamp and the last user prompt, from the end of the file. Lines are
/// matched by their start (`{"type":"message"`) so huge tool results are never parsed. The
/// prompt is looked for only as far as the window that found the last message.
fn read_end(path: &Path, status_window: u64) -> End {
    let Ok(mut f) = File::open(path) else { return End::default() };
    let Ok(len) = f.metadata().map(|m| m.len()) else { return End::default() };
    for window in END_WINDOWS {
        let start = len.saturating_sub(window);
        let mut buf = Vec::new();
        if f.seek(SeekFrom::Start(start)).is_err() || (&mut f).take(window).read_to_end(&mut buf).is_err() {
            return End::default();
        }
        // The first piece is cut unless the window reaches the file's start.
        let mut lines: Vec<&[u8]> = buf.split(|&b| b == b'\n').collect();
        if start > 0 && !lines.is_empty() {
            lines.remove(0);
        }
        let reset = lines.iter().rposition(|l| l.starts_with(br#"{"type":"reset_boundary""#)).map(|i| lines[i].as_ptr());
        let messages: Vec<&[u8]> = lines.into_iter().filter(|l| l.starts_with(br#"{"type":"message""#)).collect();
        let Some(last) = messages.last() else {
            if start == 0 {
                return End::default();
            }
            continue;
        };
        // Only messages starting in the last 32 KiB, as omp's picker reads them: a session whose
        // last message is further back reads as finished there, so it does here too.
        let tail_from = len.saturating_sub(status_window);
        let tail = messages
            .iter()
            .rev()
            .take_while(|l| reset.is_none_or(|at| l.as_ptr() > at))
            .take_while(|l| tail_from == 0 || start + (l.as_ptr() as usize - buf.as_ptr() as usize) as u64 > tail_from)
            .find_map(|l| serde_json::from_slice::<Entry>(l).ok());
        let ended = tail.as_ref().and_then(|e| ended_by(&e.message));
        return End {
            activity_ms: field(last, br#""timestamp":""#).and_then(iso_ms),
            prompt: messages.iter().rev().find_map(|l| user_prompt(l)),
            ended,
            tools: ended == Some("interrupted") && tail.is_some_and(|e| e.message.role == "toolResult" || e.message.content.tool_call || e.message.stop_reason.as_deref() == Some("aborted")),
        };
    }
    End::default()
}

/// The string value after `key` in the first 400 bytes of `line`, where an entry keeps its
/// id, parent and timestamp.
pub(crate) fn field<'a>(line: &'a [u8], key: &[u8]) -> Option<&'a str> {
    let head = &line[..line.len().min(400)];
    let at = head.windows(key.len()).position(|w| w == key)? + key.len();
    let end = head[at..].iter().position(|&b| b == b'"')?;
    std::str::from_utf8(&head[at..at + end]).ok()
}

/// A `message` entry, as much as search, copying and the end status read.
#[derive(Deserialize)]
pub(crate) struct Entry {
    pub id: Option<String>,
    pub timestamp: Option<String>,
    pub message: Message,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Message {
    pub role: String,
    pub stop_reason: Option<String>,
    error_message: Option<String>,
    #[serde(default)]
    pub content: Content,
}

/// A message's `content`, a string or blocks: its text blocks joined (thinking, tool calls and
/// pictures left out), and whether it calls a tool. Read block by block so tool arguments and
/// pictures are skipped, never built.
#[derive(Default)]
pub(crate) struct Content {
    pub text: String,
    pub tool_call: bool,
}

impl<'de> Deserialize<'de> for Content {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Visit;
        impl<'de> serde::de::Visitor<'de> for Visit {
            type Value = Content;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a string or content blocks")
            }
            fn visit_str<E>(self, s: &str) -> Result<Content, E> {
                Ok(Content { text: s.to_owned(), tool_call: false })
            }
            fn visit_string<E>(self, text: String) -> Result<Content, E> {
                Ok(Content { text, tool_call: false })
            }
            fn visit_unit<E>(self) -> Result<Content, E> {
                Ok(Content::default())
            }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(self, mut seq: A) -> Result<Content, A::Error> {
                #[derive(Deserialize)]
                struct Block {
                    #[serde(rename = "type", default)]
                    kind: String,
                    text: Option<String>,
                }
                let mut c = Content::default();
                while let Some(b) = seq.next_element::<Block>()? {
                    match (b.kind.as_str(), b.text) {
                        ("text", Some(t)) if c.text.is_empty() => c.text = t,
                        ("text", Some(t)) => {
                            c.text.push('\n');
                            c.text.push_str(&t);
                        }
                        ("toolCall", _) => c.tool_call = true,
                        _ => {}
                    }
                }
                Ok(c)
            }
        }
        d.deserialize_any(Visit)
    }
}

/// How a session whose last message is `m` ended, as omp's picker says it; `None` when it finished.
fn ended_by(m: &Message) -> Option<&'static str> {
    match (m.role.as_str(), m.stop_reason.as_deref()) {
        ("assistant", Some("error")) => Some("error"),
        ("assistant", Some("aborted")) if m.error_message.as_deref() == Some("Previous OMP process exited before completing the turn.") => Some("interrupted"),
        ("assistant", Some("aborted")) => Some("aborted"),
        ("assistant", Some("length")) => Some("interrupted"),
        ("assistant", _) if m.content.tool_call => Some("interrupted"),
        ("toolResult", _) => Some("interrupted"),
        ("user", _) => Some("pending"),
        _ => None,
    }
}

/// omp's pinned sessions, `<agentDir>/session-pins.json`.
const PINS: &str = "session-pins.json";

/// The pinned sessions' ids, in the file's order. As omp reads the file: an array, of which
/// only the strings count; anything else is nothing pinned.
pub fn pins(agent_dir: &str) -> Vec<String> {
    let Ok(bytes) = std::fs::read(Path::new(agent_dir).join(PINS)) else { return Vec::new() };
    match serde_json::from_slice(&bytes) {
        Ok(serde_json::Value::Array(ids)) => ids
            .into_iter()
            .filter_map(|v| match v {
                serde_json::Value::String(s) => Some(s),
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// Pin or unpin session `id`, written as omp writes the file (tab-indented, to a temp file then
/// renamed, owner-only) so omp's own picker agrees.
// shortcut: doesn't take omp's `session-pins.json.lock`, so a pin omp writes in the same instant
// can be lost; take the lock if both start writing pins often.
pub fn pin(agent_dir: &str, id: &str, pinned: bool) -> Result<(), String> {
    use std::io::Write;
    static WRITING: Mutex<()> = Mutex::new(());
    let _one = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let mut ids = pins(agent_dir);
    if pinned == ids.iter().any(|i| i == id) {
        return Ok(());
    }
    if pinned {
        ids.push(id.to_owned());
    } else {
        ids.retain(|i| i != id);
    }
    let mut body = Vec::new();
    ids.serialize(&mut serde_json::Serializer::with_formatter(&mut body, serde_json::ser::PrettyFormatter::with_indent(b"\t"))).map_err(|e| e.to_string())?;
    let file = Path::new(agent_dir).join(PINS);
    let tmp = Path::new(agent_dir).join(format!("{PINS}.ompi-{}.tmp", std::process::id()));
    let written = (|| -> std::io::Result<()> {
        let mut open = std::fs::OpenOptions::new();
        open.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut open, 0o600);
        open.open(&tmp)?.write_all(&body)?;
        std::fs::rename(&tmp, &file)
    })();
    written.map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("{}: {e}", file.display())
    })
}

/// How much omp's store takes, and what `omp gc` would do (Settings › Storage).
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StorageReport {
    pub sessions_bytes: u64,
    pub blobs_bytes: u64,
    pub archive_bytes: u64,
    /// Where `omp gc` keeps the sessions it archives, gzipped: `<agentDir>/../archive/sessions`.
    pub archive_dir: String,
    /// `omp gc --json`, a dry run.
    pub gc: serde_json::Value,
}

/// The store's sizes; a folder that isn't there takes 0.
pub fn storage(agent_dir: &str, gc: serde_json::Value) -> StorageReport {
    let agent = Path::new(agent_dir);
    let archive_dir = agent.parent().unwrap_or(agent).join("archive").join("sessions").to_string_lossy().into_owned();
    let size = |p: &Path| crate::ompcfg::dir_bytes(&[p.to_string_lossy().into_owned()]);
    StorageReport { sessions_bytes: size(&root(agent_dir)), blobs_bytes: size(&agent.join("blobs")), archive_bytes: size(Path::new(&archive_dir)), archive_dir, gc }
}

/// A user message's text on one line, shortened like a title; `None` for other messages.
fn user_prompt(line: &[u8]) -> Option<String> {
    let head = &line[..line.len().min(400)];
    let key = br#""role":"user""#;
    if !head.windows(key.len()).any(|w| w == key) {
        return None;
    }
    first_prompt(std::iter::once(Ok(String::from_utf8_lossy(line).into_owned())))
}

/// Milliseconds since the epoch for an RFC 3339 UTC time as omp writes it
/// (`2026-12-05T05:33:34.536Z`). Other offsets aren't written by omp and read as `None`.
pub(crate) fn iso_ms(s: &str) -> Option<u64> {
    let b = s.as_bytes();
    if b.len() < 20 || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' || !s.ends_with('Z') {
        return None;
    }
    let num = |r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    let (y, mo, d) = (num(0..4)?, num(5..7)?, num(8..10)?);
    let (h, mi, sec) = (num(11..13)?, num(14..16)?, num(17..19)?);
    let frac = s.get(19..s.len() - 1).filter(|f| f.starts_with('.')).map_or(Some(0), |f| {
        let digits: String = f[1..].chars().chain("000".chars()).take(3).collect();
        digits.parse::<i64>().ok()
    })?;
    // Days from 1970-01-01 to the date (Howard Hinnant's days_from_civil).
    let y = if mo <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if mo > 2 { mo - 3 } else { mo + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    u64::try_from(((days * 24 + h) * 60 + mi) * 60 + sec).ok().map(|t| t * 1000 + frac as u64)
}

/// Lines scanned for a first prompt before giving up; keeps indexing cheap on huge files.
const PROMPT_SCAN_LINES: usize = 64;
const PROMPT_TITLE_CHARS: usize = 80;

/// Untitled sessions (omp only auto-titles in the TUI) are named after their first user prompt.
fn first_prompt(lines: impl Iterator<Item = std::io::Result<String>>) -> Option<String> {
    #[derive(Deserialize)]
    struct E {
        #[serde(rename = "type")]
        kind: String,
        message: Option<M>,
    }
    #[derive(Deserialize)]
    struct M {
        role: String,
        content: serde_json::Value,
    }
    for line in lines.take(PROMPT_SCAN_LINES).map_while(Result::ok) {
        if !line.contains(r#""role":"user""#) {
            continue;
        }
        let Ok(E { kind, message: Some(m) }) = serde_json::from_str::<E>(&line) else { continue };
        if kind != "message" || m.role != "user" {
            continue;
        }
        let text = match &m.content {
            serde_json::Value::String(s) => s.clone(),
            serde_json::Value::Array(blocks) => blocks.iter().filter_map(|b| b.get("text")?.as_str()).collect::<Vec<_>>().join(" "),
            _ => continue,
        };
        // The one-use document reference belongs to the bridge, not the sidebar or tab title.
        let text = match text.rsplit_once("[ompi-document:") {
            Some((prefix, id)) if (prefix.is_empty() || prefix.ends_with("\n\n")) && id.len() == 37
                && id.ends_with(']') && id[..36].bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') => {
                    if prefix.trim().is_empty() { "Attached document" } else { prefix }
                }
            _ => text.as_str(),
        };
        // `/review` sends a long "## Code Review Request"; its Mode line says what is reviewed.
        let one_line = review_mode(text).map_or_else(|| text.split_whitespace().collect::<Vec<_>>().join(" "), |m| format!("Review: {}", m.strip_prefix("Reviewing ").unwrap_or(m)));
        if one_line.is_empty() {
            continue;
        }
        let mut out: String = one_line.chars().take(PROMPT_TITLE_CHARS).collect();
        if one_line.chars().count() > PROMPT_TITLE_CHARS {
            out.push('…');
        }
        return Some(out);
    }
    None
}

/// The Mode line of omp's `/review` request (plans/W17-review.md §3.1): "Reviewing uncommitted
/// changes (staged + unstaged)", "custom instructions".
fn review_mode(text: &str) -> Option<&str> {
    let rest = text.strip_prefix("## Code Review Request\n\n")?;
    let line = rest.strip_prefix("### Mode\n\n").or_else(|| rest.strip_prefix("Mode: "))?.lines().next()?;
    Some(line.trim().trim_end_matches('.')).filter(|l| !l.is_empty())
}

/// Resolve `file` and require it to be a `.jsonl` directly inside a project folder of the store.
pub fn owned_session_file(agent_dir: &str, file: &str) -> Result<PathBuf, String> {
    let root = root(agent_dir).canonicalize().map_err(|e| format!("session store: {e}"))?;
    let path = Path::new(file).canonicalize().map_err(|e| format!("{file}: {e}"))?;
    let inside = path.parent().and_then(Path::parent) == Some(root.as_path());
    if !inside || path.extension().is_none_or(|e| e != "jsonl") {
        return Err(format!("{file} is not a session file in {}", root.display()));
    }
    Ok(path)
}

/// A file a tail read may open: a session file, or the conversation of an agent a session
/// started, which omp keeps beside it as `<session stem>/<agent>.jsonl`.
fn readable_file(agent_dir: &str, file: &str) -> Result<PathBuf, String> {
    if let Ok(path) = owned_session_file(agent_dir, file) {
        return Ok(path);
    }
    let root = root(agent_dir).canonicalize().map_err(|e| format!("session store: {e}"))?;
    let path = Path::new(file).canonicalize().map_err(|e| format!("{file}: {e}"))?;
    let inside = path.parent().and_then(Path::parent).and_then(Path::parent) == Some(root.as_path());
    if !inside || path.extension().is_none_or(|e| e != "jsonl") {
        return Err(format!("{file} is not a session file in {}", root.display()));
    }
    Ok(path)
}

/// A page of history holds at most this many bytes of entries, unless one entry alone is larger.
pub const PAGE_BYTES: usize = 4 * 1024 * 1024;

/// Read past a page's limit on the first read, so the line that ends the page is usually in it.
const PAGE_SLACK: u64 = 64 * 1024;

/// The title and session records of a session file, which aren't entries.
fn is_header(line: &[u8]) -> bool {
    line.starts_with(br#"{"type":"title""#) || line.starts_with(br#"{"type":"session""#)
}

/// A page of a session's history, read backwards from its file: the entries that end by byte
/// `before` (default: the end of the file), oldest first, as many as fit in `max_bytes` (default
/// `PAGE_BYTES`, always at least one). omp's `get_entries` has no paging and sends a long session
/// in one reply of tens of MB; the file holds the same records, one per line.
///
/// The reply copies raw lines except for document bodies and provider echoes. `omittedBytes`
/// discounts those from the webview history budget without changing any file offsets.
/// `start` is the offset of the oldest entry returned, the `before` of the page before it, or 0
/// when nothing older is left; `size` is the file's length when read, so a caller can tell a
/// rewritten file.
pub fn read_page(agent_dir: &str, file: &str, before: Option<u64>, max_bytes: Option<usize>) -> Result<String, String> {
    use std::fmt::Write;
    let path = readable_file(agent_dir, file)?;
    let err = |e: std::io::Error| format!("{}: {e}", path.display());
    let mut f = File::open(&path).map_err(err)?;
    let size = f.metadata().map_err(err)?.len();
    let max_bytes = max_bytes.unwrap_or(PAGE_BYTES);
    let end_at = before.map_or(size, |b| b.min(size));
    // The file's bytes from `pos` to `end_at`, grown towards the start one read at a time.
    let (mut buf, mut pos, mut chunk) = (Vec::new(), end_at, (max_bytes as u64).saturating_add(PAGE_SLACK));
    // The lines kept, newest first, as offsets in the file, and the end of the next line back.
    let (mut lines, mut bytes, mut end) = (Vec::<(u64, u64)>::new(), 0usize, end_at);
    let mut full = false;
    'read: while pos > 0 {
        let start = pos.saturating_sub(chunk);
        let mut older = vec![0; (end_at - start) as usize];
        let (prefix, tail) = older.split_at_mut((pos - start) as usize);
        f.seek(SeekFrom::Start(start)).and_then(|_| f.read_exact(prefix)).map_err(err)?;
        tail.copy_from_slice(&buf);
        (buf, pos, chunk) = (older, start, chunk.saturating_mul(2));
        loop {
            let line_start = match buf[..(end - pos) as usize].iter().rposition(|&b| b == b'\n') {
                Some(nl) => pos + nl as u64 + 1,
                None if pos == 0 => 0,
                // Don't fetch a huge preceding document twice just to find it won't fit.
                None if !lines.is_empty() && bytes + (end - pos) as usize > max_bytes => {
                    full = true;
                    break 'read;
                }
                None => continue 'read,
            };
            let line = &buf[(line_start - pos) as usize..(end - pos) as usize];
            let line = line.strip_suffix(b"\r").unwrap_or(line);
            // Lines that don't parse are skipped rather than break the reply: a last line still
            // being written, or one cut short by a crash that the next record was appended to.
            if line.starts_with(b"{") && !is_header(line) && serde_json::from_slice::<serde::de::IgnoredAny>(line).is_ok() {
                if !lines.is_empty() && bytes + line.len() > max_bytes {
                    full = true;
                    break 'read;
                }
                bytes += line.len();
                lines.push((line_start, line_start + line.len() as u64));
            }
            if line_start == 0 {
                break 'read;
            }
            end = line_start - 1;
        }
    }
    let start = if full { lines.last().map_or(0, |l| l.0) } else { 0 };
    let mut body = String::with_capacity(bytes.min(max_bytes).min(PAGE_BYTES) + lines.len() + 96);
    body.push_str(r#"{"entries":["#);
    let mut omitted = 0;
    for (i, &(from, to)) in lines.iter().rev().enumerate() {
        if i > 0 {
            body.push(',');
        }
        let line = std::str::from_utf8(&buf[(from - pos) as usize..(to - pos) as usize]).map_err(|e| format!("{}: {e}", path.display()))?;
        let clean = crate::frame::for_webview(line).map_err(|_| "Couldn't prepare the saved message for display.")?;
        omitted += line.len().saturating_sub(clean.len());
        body.push_str(&clean);
    }
    write!(body, r#"],"start":{start},"size":{size}"#).unwrap();
    if omitted > 0 {
        write!(body, r#","omittedBytes":{omitted}"#).unwrap();
    }
    body.push('}');
    Ok(body)
}

/// Delete a session file and its artifact folder (`<stem>/`).
pub fn delete(agent_dir: &str, file: &str) -> Result<(), String> {
    let path = owned_session_file(agent_dir, file)?;
    let artifacts = path.with_extension("");
    if artifacts.is_dir() {
        std::fs::remove_dir_all(&artifacts).map_err(|e| format!("{}: {e}", artifacts.display()))?;
    }
    std::fs::remove_file(&path).map_err(|e| format!("{}: {e}", path.display()))
}

/// Delete the session files the last `list` found nothing asked in, untouched for `idle`; how
/// many went. Ones touched sooner may be open in omp or ompi, waiting for a first message.
// ponytail: by age, not by asking which omp processes hold which file; an empty session left
// open longer than `idle` is deleted under it, and omp writes a new one when it next writes.
pub fn delete_empty(agent_dir: &str, idle: Duration) -> usize {
    let root = root(agent_dir);
    let empty: Vec<PathBuf> = LISTED
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .filter(|(p, (_, mtime, meta))| {
            p.starts_with(&root) && meta.as_ref().is_some_and(|m| m.title.is_none()) && mtime.elapsed().is_ok_and(|age| age >= idle)
        })
        .map(|(p, _)| p.clone())
        .collect();
    empty
        .iter()
        .filter(|p| match delete(agent_dir, &p.to_string_lossy()) {
            Ok(()) => true,
            Err(e) => {
                log::warn!("couldn't delete an empty session: {e}");
                false
            }
        })
        .count()
}

/// The first !command can write a log before omp creates the session's JSONL.
pub fn log_path(agent_dir: &str, file: &str, id: &str) -> Result<PathBuf, String> {
    let file = Path::new(file);
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) || file.extension().is_none_or(|e| e != "jsonl") {
        return Err("Invalid session log.".into());
    }
    let root = root(agent_dir).canonicalize().map_err(|e| format!("session store: {e}"))?;
    let project = file.parent().and_then(|p| p.canonicalize().ok()).filter(|p| p.parent() == Some(root.as_path()))
        .ok_or("This log isn't in the session store.")?;
    let stem = file.file_stem().filter(|s| *s != "." && *s != "..").ok_or("Invalid session name.")?;
    let log = project.join(stem).join("local").join(format!("{id}.log"));
    if log.canonicalize().as_ref().ok() != Some(&log) || !log.is_file() {
        return Err("The full output is missing or isn't a regular log in this session.".into());
    }
    Ok(log)
}

/// A plan artifact's path, `<stem>/local/<slug>-plan.md`; the slug can't name a path.
fn plan_path(agent_dir: &str, file: &str, slug: &str) -> Result<PathBuf, String> {
    if slug.is_empty() || !slug.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(format!("invalid plan slug {slug:?}"));
    }
    Ok(owned_session_file(agent_dir, file)?.with_extension("").join("local").join(format!("{slug}-plan.md")))
}

pub fn read_plan(agent_dir: &str, file: &str, slug: &str) -> Result<String, String> {
    let path = plan_path(agent_dir, file, slug)?;
    std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))
}

/// The plan as the user edited it in review, written over omp's file.
pub fn write_plan(agent_dir: &str, file: &str, slug: &str, content: &str) -> Result<(), String> {
    let path = plan_path(agent_dir, file, slug)?;
    std::fs::write(&path, content).map_err(|e| format!("{}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn store() -> (tempdir::Dir, String) {
        let d = tempdir::Dir::new();
        std::fs::create_dir_all(d.path.join("sessions/-proj")).unwrap();
        let s = d.path.to_string_lossy().into_owned();
        (d, s)
    }

    #[test]
    fn only_an_unwritten_session_may_start_blank() {
        let (_d, agent) = store();
        let file = format!("{agent}/sessions/-old/a.jsonl");
        assert_eq!(resume_path(&agent, &file, true), None);
        assert_eq!(resume_path(&agent, &file, false).as_deref(), Some(file.as_str()));
        // Joined one by one: Windows gives it back with its own separator.
        let moved = Path::new(&agent).join("sessions").join("-proj").join("a.jsonl").to_string_lossy().into_owned();
        std::fs::write(&moved, r#"{"type":"session","id":"a"}"#).unwrap();
        assert_eq!(resume_path(&agent, &file, false), Some(moved));
    }

    #[test]
    fn file_identity_beats_stale_metadata_or_name() {
        use crate::ownership::identity;
        let (d, agent) = store();
        let path = d.path.join("sessions/-proj/other.jsonl");
        let file = path.to_str().unwrap();
        std::fs::write(&path, "{\"type\":\"title\",\"v\":1,\"id\":\"other\"}\n{\"type\":\"session\",\"id\":\"actual\"}\n").unwrap();
        assert_eq!(identity(&agent, file, None).unwrap(), "actual");
        assert!(identity(&agent, file, Some("other")).is_err());
        std::fs::write(&path, r#"{"type":"session","id":"s & whoami"}"#).unwrap();
        assert!(identity(&agent, file, None).is_err());
        std::fs::remove_file(&path).unwrap();
        assert!(identity(&agent, file, Some("actual")).is_err());
    }

    const SOURCE: &str = r#"{"type":"session","id":"s","cwd":"/p"}"#;
    const ASK: &str = r#"{"type":"message","id":"u","parentId":null,"message":{"role":"user","content":"start"}}"#;
    const ANSWER: &str = r#"{"type":"message","id":"a","parentId":"u","message":{"role":"assistant","stopReason":"stop"}}"#;

    #[test]
    fn copy_refuses_unsaved_interrupted_pending_and_stale_input() {
        let (d, _agent) = store();
        let path = d.path.join("sessions/-proj/a.jsonl");
        let snapshot = || copy_snapshot(path.clone(), "s", "/p", None);
        for records in [
            vec![SOURCE],
            vec![SOURCE, ASK],
            vec![SOURCE, ASK, r#"{"type":"message","id":"a","parentId":"u","message":{"role":"assistant","content":[{"type":"toolCall"}]}}"#,
                 r#"{"type":"message","id":"b","parentId":"a","message":{"role":"bashExecution"}}"#],
            vec![SOURCE, ASK, ANSWER, r#"{"type":"mode_change","id":"g","parentId":"a","mode":"goal"}"#],
            vec![SOURCE, ASK, ANSWER, r#"{"type":"mode_change","id":"g","parentId":"a","mode":"goal_paused"}"#],
            vec![SOURCE, ASK, ANSWER, r#"{"type":"custom","id":"bad","parentId":"missing"}"#],
            vec![SOURCE, ASK, ANSWER, r#"{"type":"message","id":"partial"#],
        ] {
            write(&path, &records);
            assert!(snapshot().is_err(), "{records:?}");
        }
        write(&path, &[SOURCE, ASK, ANSWER]);
        assert!(copy_snapshot(path.clone(), "s", "/p", Some(0)).is_err());
        assert!(copy_snapshot(path.clone(), "s", "/different", None).is_err());
        let source = snapshot().unwrap();
        write(&path, &[SOURCE, ASK, ANSWER, r#"{"type":"reset_boundary","id":"r","parentId":"a"}"#]);
        assert!(source.unchanged(path.to_str().unwrap(), "s").is_err());
    }

    #[test]
    fn copy_preserves_every_branch_and_activates_the_saved_position_only() {
        let (d, agent) = store();
        let source = d.path.join("sessions/-proj/source session.jsonl");
        let copy = d.path.join("sessions").join("-proj").join("now_new.jsonl");
        let fork = r#"{"type":"session","id":"new","cwd":"/p","parentSession":"s","forkTrigger":"fork"}"#;
        let goal = r#"{"type":"mode_change","id":"g","parentId":"a","mode":"goal"}"#;
        let clear = r#"{"type":"reset_boundary","id":"r","parentId":"a"}"#;
        let usage = r#"{"type":"model_usage","id":"m","parentId":"g","activeLeafId":"r"}"#;
        let activation = r#"{"type":"custom","customType":"session_activation","id":"new-leaf","parentId":"r"}"#;
        write(&source, &[SOURCE, ASK, ANSWER, goal, clear, usage]);
        let saved = copy_snapshot(source.canonicalize().unwrap(), "s", "/p", None).unwrap();
        assert_eq!((&*saved.last, &*saved.leaf), ("m", "r"));
        saved.unchanged(source.to_str().unwrap(), "s").unwrap();
        write(&copy, &[fork, ASK, ANSWER, goal, clear, usage, activation]);
        assert_eq!(saved.verify_copy(&copy, "new", "s").unwrap(), "new-leaf");
        assert!(saved.verify_copy(&copy, "new", "other").is_err());
        assert!(saved.verify_copy(&copy, "wrong", "s").is_err());
        write(&copy, &[&fork.replace("\"fork\"", "\"rewind\""), ASK, ANSWER, goal, clear, usage, activation]);
        assert!(saved.verify_copy(&copy, "new", "s").is_err());
        write(&copy, &[fork, ASK, ANSWER, clear, usage, activation]);
        assert!(saved.verify_copy(&copy, "new", "s").is_err());
        write(&copy, &[fork, ASK, ANSWER, goal, clear, usage, &activation.replace("\"r\"", "\"m\"")]);
        assert!(saved.verify_copy(&copy, "new", "s").is_err());
        let error = crate::ownership::copy_error(&agent, "new", "artifact failure".into());
        assert!(error.contains("incomplete") && error.contains(copy.to_str().unwrap()) && error.contains("artifact failure"));
        assert!(!crate::ownership::copy_error(&agent, "missing", "failure".into()).contains(copy.to_str().unwrap()));
    }

    #[test]
    fn a_session_ends_as_omp_picker_says() {
        let (d, _agent) = store();
        let path = d.path.join("sessions/-proj/e.jsonl");
        let ended = |lines: &[&str]| {
            let mut f = File::create(&path).unwrap();
            writeln!(f, r#"{{"type":"session","id":"e","cwd":"/p"}}"#).unwrap();
            for l in lines {
                writeln!(f, "{l}").unwrap();
            }
            drop(f);
            read_meta(&path).unwrap().ended
        };
        let msg = |m: &str| format!(r#"{{"type":"message","id":"x","parentId":null,"timestamp":"2026-12-05T05:00:00.000Z","message":{m}}}"#);
        let answer = |stop: &str, content: &str| msg(&format!(r#"{{"role":"assistant","content":{content},"stopReason":"{stop}"}}"#));
        let text = r#"[{"type":"text","text":"done"}]"#;
        assert_eq!(ended(&[&answer("stop", text)]), None);
        assert_eq!(ended(&[&answer("error", text)]), Some("error"));
        assert_eq!(ended(&[&answer("aborted", text)]), Some("aborted"));
        assert_eq!(ended(&[&msg(r#"{"role":"assistant","stopReason":"aborted","errorMessage":"Previous OMP process exited before completing the turn."}"#)]), Some("interrupted"));
        assert!(interrupted_tools(&path));
        assert_eq!(ended(&[&answer("length", text)]), Some("interrupted"));
        assert!(!interrupted_tools(&path));
        assert_eq!(ended(&[&answer("toolUse", r#"[{"type":"text","text":"reading"},{"type":"toolCall","id":"t","name":"read","arguments":{"path":"a"}}]"#)]), Some("interrupted"));
        assert_eq!(ended(&[&msg(r#"{"role":"toolResult","toolCallId":"t","content":[{"type":"text","text":"x"}]}"#)]), Some("interrupted"));
        assert!(interrupted_tools(&path));
        assert_eq!(ended(&[&msg(r#"{"role":"toolResult"}"#), r#"{"type":"reset_boundary","id":"r"}"#]), None);
        assert!(!interrupted_tools(&path));
        assert_eq!(ended(&[&msg(r#"{"role":"user","content":"hi"}"#)]), Some("pending"));
        // Entries that aren't messages, and a last line still being written, don't count.
        let half = &msg(r#"{"role":"user","content":"hi"}"#)[..60];
        assert_eq!(ended(&[&answer("error", text), r#"{"type":"model_change","id":"m"}"#, half]), Some("error"));
        // A last message further back than omp's picker reads: finished, as it says.
        let big = format!(r#"{{"type":"custom","id":"c","data":"{}"}}"#, "x".repeat(40 * 1024));
        assert_eq!(ended(&[&answer("error", text), &big]), None);
    }

    #[test]
    fn pins_are_written_as_omp_writes_them_and_listed() {
        let (d, agent) = store();
        let file = d.path.join("session-pins.json");
        assert!(pins(&agent).is_empty());
        pin(&agent, "a", true).unwrap();
        pin(&agent, "b", true).unwrap();
        pin(&agent, "a", true).unwrap();
        assert_eq!(pins(&agent), ["a", "b"]);
        pin(&agent, "a", false).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "[\n\t\"b\"\n]");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        pin(&agent, "b", false).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "[]");
        // Only an array's strings count, as omp reads it.
        std::fs::write(&file, r#"["s1", 3, null, "zz"]"#).unwrap();
        assert_eq!(pins(&agent), ["s1", "zz"]);
        std::fs::write(&file, r#"{"s1": true}"#).unwrap();
        assert!(pins(&agent).is_empty());
        // The list marks pinned sessions without reading their files again.
        let ask = r#"{"type":"message","message":{"role":"user","content":"hi"}}"#;
        write(&d.path.join("sessions/-proj/s1.jsonl"), &[r#"{"type":"session","id":"s1","cwd":"/p"}"#, ask]);
        write(&d.path.join("sessions/-proj/s2.jsonl"), &[r#"{"type":"session","id":"s2","cwd":"/p"}"#, ask]);
        let pinned = || {
            let mut all: Vec<_> = list(&agent).into_iter().map(|m| (m.id, m.pinned)).collect();
            all.sort();
            all
        };
        assert_eq!(pinned(), [("s1".to_string(), false), ("s2".to_string(), false)]);
        pin(&agent, "s2", true).unwrap();
        assert_eq!(pinned(), [("s1".to_string(), false), ("s2".to_string(), true)]);
    }

    #[test]
    fn storage_sizes_the_store_blobs_and_archive() {
        let d = tempdir::Dir::new();
        let agent = d.path.join("agent");
        for (f, n) in [("agent/sessions/-p/a.jsonl", 10), ("agent/blobs/b", 5), ("archive/sessions/-p/c.jsonl.gz", 3)] {
            std::fs::create_dir_all(d.path.join(f).parent().unwrap()).unwrap();
            std::fs::write(d.path.join(f), "x".repeat(n)).unwrap();
        }
        let r = storage(&agent.to_string_lossy(), serde_json::json!({ "apply": false }));
        assert_eq!((r.sessions_bytes, r.blobs_bytes, r.archive_bytes), (10, 5, 3));
        assert_eq!(Path::new(&r.archive_dir), d.path.join("archive/sessions"));
        std::fs::remove_dir_all(d.path.join("archive")).unwrap();
        assert_eq!(storage(&agent.to_string_lossy(), serde_json::Value::Null).archive_bytes, 0);
    }

    #[test]
    fn utc_times_read_as_epoch_milliseconds() {
        assert_eq!(iso_ms("1970-01-01T00:00:00.000Z"), Some(0));
        assert_eq!(iso_ms("2026-12-05T05:33:34.536Z"), Some(1_796_448_814_536));
        assert_eq!(iso_ms("2000-02-29T12:00:00Z"), Some(951_825_600_000));
        assert_eq!(iso_ms("2026-12-05T05:33:34.5Z"), Some(1_796_448_814_500));
        assert_eq!(iso_ms("2026-12-05T05:33:34+02:00"), None);
        assert_eq!(iso_ms("yesterday"), None);
    }

    #[test]
    fn the_index_reads_the_last_message_and_prompt_from_the_end() {
        let (_d, agent) = store();
        let path = format!("{agent}/sessions/-proj/a.jsonl");
        let mut f = File::create(&path).unwrap();
        writeln!(f, r#"{{"type":"session","id":"a","cwd":"/p","timestamp":"t","parentSession":"x","continuationOf":"x"}}"#).unwrap();
        writeln!(f, r#"{{"type":"message","id":"1","parentId":null,"timestamp":"2026-12-05T05:00:00.000Z","message":{{"role":"user","content":"first ask"}}}}"#).unwrap();
        writeln!(f, r#"{{"type":"message","id":"2","parentId":"1","timestamp":"2026-12-05T05:01:00.000Z","message":{{"role":"user","content":[{{"type":"text","text":"second   ask"}}]}}}}"#).unwrap();
        // A tool result bigger than the first window, then a non-message entry written on open.
        writeln!(f, r#"{{"type":"message","id":"3","parentId":"2","timestamp":"2026-12-05T05:02:00.000Z","message":{{"role":"toolResult","content":"{}"}}}}"#, "x".repeat(100_000)).unwrap();
        writeln!(f, r#"{{"type":"model_change","id":"4","parentId":"3","timestamp":"2026-12-05T09:00:00.000Z"}}"#).unwrap();
        drop(f);
        let m = read_meta(Path::new(&path)).unwrap();
        assert_eq!(m.title.as_deref(), Some("first ask"));
        assert_eq!(m.last_prompt.as_deref(), Some("second ask"));
        assert_eq!(m.last_activity_ms, iso_ms("2026-12-05T05:02:00.000Z").unwrap());
        assert_eq!(m.continuation_of.as_deref(), Some("x"));

        // No messages at all: the file's mtime stands in.
        let empty = format!("{agent}/sessions/-proj/b.jsonl");
        std::fs::write(&empty, "{\"type\":\"session\",\"id\":\"b\",\"cwd\":\"/p\"}\n").unwrap();
        let m = read_meta(Path::new(&empty)).unwrap();
        assert_eq!((m.last_activity_ms, m.last_prompt), (m.modified_ms, None));
    }

    fn ids(page: &serde_json::Value) -> Vec<String> {
        page["entries"].as_array().unwrap().iter().map(|e| e["id"].as_str().unwrap().to_owned()).collect()
    }

    fn page(agent: &str, path: &str, before: Option<u64>, max_bytes: usize) -> serde_json::Value {
        serde_json::from_str(&read_page(agent, path, before, Some(max_bytes)).unwrap()).unwrap()
    }

    /// Every entry of a file, paged from the end back to the start.
    fn walk(agent: &str, path: &str, max_bytes: usize) -> Vec<String> {
        let (mut all, mut before) = (Vec::new(), None);
        loop {
            let p = page(agent, path, before, max_bytes);
            assert_eq!(p["size"], std::fs::metadata(path).unwrap().len());
            all.splice(0..0, ids(&p));
            match p["start"].as_u64().unwrap() {
                0 => return all,
                start => before = Some(start),
            }
        }
    }

    #[test]
    fn paging_back_to_the_start_returns_every_entry_once() {
        let (_d, agent) = store();
        let path = format!("{agent}/sessions/-proj/a.jsonl");
        let entry = |i: usize, pad: usize| format!(r#"{{"type":"message","id":"e{i}","pad":"{}"}}"#, "x".repeat(pad));
        let mut text = String::from("{\"type\":\"title\",\"v\":1,\"title\":\"t\"}\n{\"type\":\"session\",\"id\":\"s\"}\n");
        for i in 0..20 {
            // A line spanning several reads, CRLF endings, and lines that aren't entries in
            // between, one of them a record cut short by a crash with the next one appended to it.
            text += &entry(i, if i == 7 { 200_000 } else { i * 37 % 300 });
            text += if i % 2 == 0 { "\r\n" } else { "\n" };
            if i == 12 {
                text += "{\"type\":\"session\",\"id\":\"again\"}\n\nnot json\n{\"type\":\"message\",\"id\":\"cut\",\"pa{\"type\":\"message\",\"id\":\"glued\"}\n";
            }
        }
        std::fs::write(&path, &text).unwrap();
        let every: Vec<String> = (0..20).map(|i| format!("e{i}")).collect();
        for max in [1, 400, 5000, usize::MAX] {
            assert_eq!(walk(&agent, &path, max), every, "pages of {max} bytes");
        }
        // One line bigger than a page comes alone.
        let at = |id: &str| text.find(&format!(r#"{{"type":"message","id":"{id}""#)).unwrap() as u64;
        assert_eq!(ids(&page(&agent, &path, Some(at("e8")), 100)), ["e7"]);
        // Mid-file: the entries before that offset, oldest first, and where they begin.
        let p = page(&agent, &path, Some(at("e5")), 400);
        assert_eq!(ids(&p), ["e3", "e4"]);
        assert_eq!(p["start"], at("e3"));
        // A last line still being written is left out until it's whole, even without its newline.
        std::fs::write(&path, format!("{text}{{\"type\":\"message\",\"id\":\"e20\",\"pa")).unwrap();
        assert_eq!(walk(&agent, &path, 400), every);
        std::fs::write(&path, format!("{text}{{\"type\":\"message\",\"id\":\"e20\"}}")).unwrap();
        assert_eq!(walk(&agent, &path, 400).last().map(String::as_str), Some("e20"));
    }

    #[test]
    fn document_pages_count_only_visible_bytes_but_keep_file_offsets() {
        let (_d, agent) = store();
        let path = format!("{agent}/sessions/-proj/a.jsonl");
        let prompt = r#"{"type":"message","id":"u","message":{"role":"user","content":"ask"}}"#;
        let blocks = serde_json::json!([{"type":"text","text":"hidden".repeat(40_000)}]).to_string();
        let doc = format!(r#"{{"type":"custom_message","id":"d","parentId":"u","customType":"ompi-document","content":{blocks},"details":{{"files":[{{"status":"Full"}}]}}}}"#);
        let reply = r#"{"type":"message","id":"a","message":{"role":"assistant","content":"ok","providerPayload":{"input":"hidden"}}}"#;
        let text = format!("{prompt}\n{doc}\n{reply}\n");
        std::fs::write(&path, &text).unwrap();
        let latest = page(&agent, &path, None, 512);
        assert_eq!(ids(&latest), ["a"]);
        assert_eq!(latest["entries"][0]["message"]["content"], "ok");
        assert!(latest["entries"][0]["message"]["providerPayload"].is_null());
        let middle = page(&agent, &path, latest["start"].as_u64(), 512);
        assert_eq!(ids(&middle), ["d"]);
        assert_eq!(middle["entries"][0]["details"]["files"][0]["status"], "Full");
        assert_eq!(middle["entries"][0]["parentId"], "u");
        assert_eq!(middle["entries"][0]["content"], serde_json::json!([]));
        assert_eq!(middle["start"], prompt.len() + 1);
        assert_eq!(middle["omittedBytes"], blocks.len() - 2);
        assert_eq!(walk(&agent, &path, 512), ["u", "d", "a"]);
        assert_eq!(std::fs::read_to_string(path).unwrap(), text);
    }

    #[test]
    fn a_page_reads_only_session_files() {
        let (_d, agent) = store();
        let path = format!("{agent}/sessions/-proj/a.jsonl");
        // Only the header records, or nothing at all: no entries and nothing older.
        write(Path::new(&path), &[r#"{"type":"title","v":1,"title":"t"}"#, r#"{"type":"session","id":"s"}"#]);
        let p = page(&agent, &path, None, 400);
        assert_eq!((ids(&p).len(), &p["start"]), (0, &serde_json::json!(0)));
        std::fs::write(&path, "").unwrap();
        assert_eq!(page(&agent, &path, None, 400), serde_json::json!({ "entries": [], "start": 0, "size": 0 }));
        assert!(read_page(&agent, "/etc/hosts", None, None).is_err());
        // An agent's conversation sits one folder down, beside its session; nothing deeper is read.
        let nested = Path::new(&path).with_extension("");
        std::fs::create_dir_all(nested.join("deep")).unwrap();
        write(&nested.join("Alpha.jsonl"), &[r#"{"type":"message","id":"a1","parentId":null}"#]);
        write(&nested.join("deep").join("x.jsonl"), &[r#"{"type":"message","id":"d1","parentId":null}"#]);
        assert_eq!(ids(&page(&agent, nested.join("Alpha.jsonl").to_str().unwrap(), None, 400)), ["a1"]);
        assert!(read_page(&agent, nested.join("deep").join("x.jsonl").to_str().unwrap(), None, None).is_err());
    }

    #[test]
    fn a_list_rereads_only_changed_files() {
        let (d, agent) = store();
        let file = |n: &str| d.path.join(format!("sessions/-proj/{n}.jsonl"));
        let session = |id: &str, title: &str| [format!(r#"{{"type":"title","v":1,"title":"{title}"}}"#), format!(r#"{{"type":"session","id":"{id}","cwd":"/p"}}"#)];
        for (n, title) in [("a", "A1"), ("b", "B1"), ("c", "C1")] {
            write(&file(n), &session(n, title).each_ref().map(String::as_str));
        }
        let titles = || {
            let mut all: Vec<_> = list(&agent).into_iter().map(|m| (m.id, m.title.unwrap_or_default())).collect();
            all.sort();
            all
        };
        let pairs = |p: &[(&str, &str)]| p.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect::<Vec<_>>();
        assert_eq!(titles(), pairs(&[("a", "A1"), ("b", "B1"), ("c", "C1")]));
        // `a` changes behind the list's back, same length and mtime: it isn't read again.
        let mtime = std::fs::metadata(file("a")).unwrap().modified().unwrap();
        write(&file("a"), &session("a", "A2").each_ref().map(String::as_str));
        File::options().write(true).open(file("a")).unwrap().set_modified(mtime).unwrap();
        // `b` grows, and `c` goes away.
        write(&file("b"), &session("b", "B22").each_ref().map(String::as_str));
        std::fs::remove_file(file("c")).unwrap();
        assert_eq!(titles(), pairs(&[("a", "A1"), ("b", "B22")]));
        assert!(!LISTED.lock().unwrap().contains_key(&file("c")));
    }

    mod tempdir {
        pub struct Dir {
            pub path: std::path::PathBuf,
        }
        impl Dir {
            pub fn new() -> Self {
                // Tests run in parallel: a clock-based name can collide and one test's cleanup deletes another's files.
                static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
                let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let path = std::env::temp_dir().join(format!("ompi-test-{}-{n}", std::process::id()));
                let _ = std::fs::remove_dir_all(&path);
                std::fs::create_dir_all(&path).unwrap();
                Self { path }
            }
        }
        impl Drop for Dir {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.path);
            }
        }
    }

    fn write(path: &Path, lines: &[&str]) {
        let mut f = File::create(path).unwrap();
        for l in lines {
            writeln!(f, "{l}").unwrap();
        }
    }

    #[test]
    fn reads_title_record_and_legacy_header() {
        let (d, agent) = store();
        let a = d.path.join("sessions/-proj/a.jsonl");
        write(&a, &[
            r#"{"type":"title","v":1,"title":"Upgrade Nuxt","source":"auto","updatedAt":"x","pad":"   "}"#,
            r#"{"type":"session","version":3,"id":"s1","timestamp":"t1","cwd":"/p","title":"stale"}"#,
        ]);
        let b = d.path.join("sessions/-proj/b.jsonl");
        write(&b, &[r#"{"type":"session","id":"s2","timestamp":"t2","cwd":"/p","parentSession":"/x/a.jsonl"}"#]);
        let c = d.path.join("sessions/-proj/c.jsonl");
        write(&c, &[
            r#"{"type":"title","v":1,"title":"","source":"auto","updatedAt":"x","pad":" "}"#,
            r#"{"type":"session","id":"s3","timestamp":"t3","cwd":"/p"}"#,
            r#"{"type":"model_change","id":"m","parentId":null,"timestamp":"t","model":"a/b"}"#,
            r#"{"type":"message","id":"u","parentId":"m","timestamp":"t","message":{"role":"user","content":[{"type":"text","text":"Explore\n   this   repo."}]}}"#,
        ]);
        write(&d.path.join("sessions/-proj/junk.jsonl"), &["not json"]);
        let mut all = list(&agent);
        all.sort_by(|x, y| x.id.cmp(&y.id));
        assert_eq!(all.len(), 2, "a session with no title and no prompt isn't listed");
        assert_eq!(all[0].title.as_deref(), Some("Upgrade Nuxt"), "the title record beats a stale header title");
        assert_eq!(all[1].title.as_deref(), Some("Explore this repo."), "untitled sessions fall back to the first prompt");
    }

    #[test]
    fn delete_is_confined_to_the_store() {
        let (d, agent) = store();
        let f = d.path.join("sessions/-proj/a.jsonl");
        write(&f, &[r#"{"type":"session","id":"s1","timestamp":"t","cwd":"/p"}"#]);
        std::fs::create_dir_all(d.path.join("sessions/-proj/a/local")).unwrap();
        let outside = d.path.join("victim.jsonl");
        write(&outside, &["x"]);
        assert!(delete(&agent, &outside.to_string_lossy()).is_err());
        let sneaky = d.path.join("sessions/-proj/../../victim.jsonl");
        assert!(delete(&agent, &sneaky.to_string_lossy()).is_err());
        assert!(outside.exists());
        delete(&agent, &f.to_string_lossy()).unwrap();
        assert!(!f.exists() && !d.path.join("sessions/-proj/a").exists());
    }

    #[test]
    fn only_empty_sessions_left_long_enough_are_deleted() {
        let (d, agent) = store();
        let header = |id: &str| format!(r#"{{"type":"session","id":"{id}","timestamp":"t","cwd":"/p"}}"#);
        let empty = d.path.join("sessions/-proj/empty.jsonl");
        write(&empty, &[&header("e")]);
        let used = d.path.join("sessions/-proj/used.jsonl");
        write(&used, &[&header("u"), r#"{"type":"message","message":{"role":"user","content":"hi"}}"#]);
        list(&agent);
        assert_eq!(delete_empty(&agent, Duration::from_secs(3600)), 0, "too recent");
        assert!(empty.exists());
        assert_eq!(delete_empty(&agent, Duration::ZERO), 1);
        assert!(!empty.exists() && used.exists());
    }

    #[test]
    fn a_version_is_what_another_file_has_past_where_it_left() {
        let (d, agent) = store();
        let f = |n: &str| d.path.join(format!("sessions/-proj/{n}.jsonl"));
        let head = |id: &str| format!(r#"{{"type":"session","id":"{id}","timestamp":"t","cwd":"/p"}}"#);
        let user = |id: &str, parent: &str, text: &str| format!(r#"{{"type":"message","id":"{id}","parentId":{parent},"message":{{"role":"user","content":"{text}"}}}}"#);
        let answer = |id: &str, parent: &str, stop: &str| format!(r#"{{"type":"message","id":"{id}","parentId":"{parent}","message":{{"role":"assistant","content":[],"stopReason":"{stop}"}}}}"#);
        // The old file: its last prompt's answer was stopped. The new one asked it again.
        let base = [user("a", "null", "first"), answer("b", "a", "stop")];
        let old = [&head("o")[..], &base[0], &base[1], &user("c", r#""b""#, "second"), &answer("d", "c", "aborted")];
        let new = [&head("n")[..], &base[0], &base[1], &user("c2", r#""b""#, "second   again"), &answer("d2", "c2", "stop")];
        // A file the new one holds whole has nothing of its own.
        let prefix = [&head("p")[..], &base[0], &base[1]];
        write(&f("old"), &old);
        write(&f("new"), &new);
        write(&f("prefix"), &prefix);
        let name = |n: &str| f(n).to_string_lossy().into_owned();
        let got = versions(&agent, &name("new"), &[name("old"), name("prefix")]).unwrap();
        assert_eq!(got.len(), 1);
        let v = &got[0];
        assert_eq!((v.branch_at.as_deref(), v.first.as_str(), v.prompt.as_deref(), v.turns, v.answered), (Some("b"), "c", Some("second"), 1, false));
        let back = versions(&agent, &name("old"), &[name("new")]).unwrap();
        assert_eq!((back[0].first.as_str(), back[0].prompt.as_deref(), back[0].answered), ("c2", Some("second again"), true));
    }

    #[test]
    fn only_a_regular_log_in_this_session_opens_even_before_the_first_turn() {
        let (d, agent) = store();
        let project = d.path.join("sessions/-proj");
        let file = project.join("a.jsonl");
        let file = file.to_str().unwrap();
        let local = project.join("a/local");
        std::fs::create_dir_all(&local).unwrap();
        let log = local.join("0.log");
        std::fs::write(&log, "first").unwrap();
        assert_eq!(log_path(&agent, file, "0").unwrap(), log.canonicalize().unwrap());
        assert!(log_path(&agent, file, "1").is_err());
        assert!(log_path(&agent, file, "../../a/local/0").is_err());
        assert!(log_path(&agent, project.join("b.jsonl").to_str().unwrap(), "0").is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&log, local.join("2.log")).unwrap();
            assert!(log_path(&agent, file, "2").is_err());
            std::os::unix::fs::symlink(project.join("a"), project.join("b")).unwrap();
            assert!(log_path(&agent, project.join("b.jsonl").to_str().unwrap(), "0").is_err());
        }
    }

    #[test]
    fn plan_slug_cannot_escape() {
        let (d, agent) = store();
        let f = d.path.join("sessions/-proj/a.jsonl");
        write(&f, &[r#"{"type":"session","id":"s1","timestamp":"t","cwd":"/p"}"#]);
        std::fs::create_dir_all(d.path.join("sessions/-proj/a/local")).unwrap();
        std::fs::write(d.path.join("sessions/-proj/a/local/add-hello-plan.md"), "1. step").unwrap();
        assert_eq!(read_plan(&agent, &f.to_string_lossy(), "add-hello").unwrap(), "1. step");
        assert!(read_plan(&agent, &f.to_string_lossy(), "../../x").is_err());
        write_plan(&agent, &f.to_string_lossy(), "add-hello", "2. edited").unwrap();
        assert_eq!(read_plan(&agent, &f.to_string_lossy(), "add-hello").unwrap(), "2. edited");
        assert!(write_plan(&agent, &f.to_string_lossy(), "../../x", "y").is_err());
    }

    #[test]
    fn a_worktree_session_names_its_checkout_and_branch_and_a_moved_file_is_found() {
        let (d, agent) = store();
        let repo = d.path.join("repo");
        std::fs::create_dir_all(repo.join(".git/worktrees/wt1")).unwrap();
        std::fs::write(repo.join(".git/worktrees/wt1/HEAD"), "ref: refs/heads/feature/x\n").unwrap();
        let wt = d.path.join("wt1");
        std::fs::create_dir_all(&wt).unwrap();
        // As git writes it: with `/`, on Windows too.
        std::fs::write(wt.join(".git"), format!("gitdir: {}\n", repo.join(".git/worktrees/wt1").to_string_lossy().replace('\\', "/"))).unwrap();
        std::fs::create_dir_all(d.path.join("sessions/-wt1")).unwrap();
        let f = d.path.join("sessions/-wt1/t_s1.jsonl");
        // A prompt each: a session nothing was asked in isn't listed.
        let ask = r#"{"type":"message","message":{"role":"user","content":"hi"}}"#;
        write(&f, &[&format!(r#"{{"type":"session","id":"s1","timestamp":"t","cwd":{}}}"#, serde_json::to_string(&wt).unwrap()), ask]);
        let main = d.path.join("sessions/-proj/t_s2.jsonl");
        write(&main, &[&format!(r#"{{"type":"session","id":"s2","timestamp":"t","cwd":{}}}"#, serde_json::to_string(&repo).unwrap()), ask]);
        let mut all = list(&agent);
        all.sort_by(|x, y| x.id.cmp(&y.id));
        assert_eq!(all[0].checkout.as_deref(), Some(&*repo.to_string_lossy()));
        assert_eq!(all[0].branch.as_deref(), Some("feature/x"));
        assert_eq!((all[1].checkout.as_deref(), all[1].branch.as_deref()), (None, None), "the main checkout's own `.git` is a folder");
        let gone = d.path.join("sessions/-proj/t_s1.jsonl");
        assert_eq!(moved(&agent, &gone.to_string_lossy()).map(PathBuf::from), Some(f.clone()));
        assert_eq!(moved(&agent, &d.path.join("sessions/-proj/nope.jsonl").to_string_lossy()), None);
    }

    #[test]
    fn document_references_are_not_session_titles() {
        let marker = "[ompi-document:8286e9f8-7103-4e19-a9e1-64730fc4ff52]";
        let prompt = |text: &str| first_prompt(std::iter::once(Ok(serde_json::json!({"type":"message","message":{"role":"user","content":text}}).to_string())));
        assert_eq!(prompt(marker).as_deref(), Some("Attached document"));
        assert_eq!(prompt(&format!("Review this.\n\n{marker}")).as_deref(), Some("Review this."));
        assert_eq!(prompt("Explain [ompi-document:example]").as_deref(), Some("Explain [ompi-document:example]"));
    }

    #[test]
    fn a_review_session_is_titled_by_what_it_reviews() {
        let prompt = |text: &str| first_prompt(std::iter::once(Ok(serde_json::json!({ "type": "message", "message": { "role": "user", "content": [{ "type": "text", "text": text }] } }).to_string())));
        assert_eq!(prompt("## Code Review Request\n\n### Mode\n\nReviewing commit `90558ee`\n\n### Changed Files").as_deref(), Some("Review: commit `90558ee`"));
        assert_eq!(prompt("## Code Review Request\n\nMode: custom instructions.\n").as_deref(), Some("Review: custom instructions"));
        assert_eq!(prompt("## Code Review Request: mine").as_deref(), Some("## Code Review Request: mine"));
    }
}
