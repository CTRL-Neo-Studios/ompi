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
use std::time::{SystemTime, UNIX_EPOCH};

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

pub fn list(agent_dir: &str) -> Vec<SessionMeta> {
    let root = root(agent_dir);
    let Ok(projects) = std::fs::read_dir(&root) else { return Vec::new() };
    let files: Vec<(PathBuf, u64, SystemTime)> = projects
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
        .collect();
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
    let next = AtomicUsize::new(0);
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get()).min(LIST_THREADS).min(stale.len());
    let read: Vec<(usize, Option<SessionMeta>)> = std::thread::scope(|s| {
        let workers: Vec<_> = (0..threads)
            .map(|_| {
                s.spawn(|| {
                    let mut got = Vec::new();
                    loop {
                        let i = next.fetch_add(1, Ordering::Relaxed);
                        let Some(f) = stale.get(i) else { return got };
                        got.push((i, read_meta(&f.0)));
                    }
                })
            })
            .collect();
        workers.into_iter().flat_map(|w| w.join().unwrap_or_default()).collect()
    });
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
    out.sort_by(|a, b| b.last_activity_ms.cmp(&a.last_activity_ms));
    out
}

pub fn read_meta(path: &Path) -> Option<SessionMeta> {
    let mut lines = BufReader::new(File::open(path).ok()?).lines();
    let mut title = None;
    let mut rec: Record = serde_json::from_str(&lines.next()?.ok()?).ok()?;
    if rec.kind == "title" && rec.v == Some(1) {
        title = rec.title.filter(|t| !t.trim().is_empty());
        rec = serde_json::from_str(&lines.next()?.ok()?).ok()?;
    }
    if rec.kind != "session" {
        return None;
    }
    let modified_ms = std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64);
    let title = title.or(rec.title.filter(|t| !t.trim().is_empty())).or_else(|| first_prompt(lines));
    let tail = read_end(path);
    Some(SessionMeta {
        file: path.to_string_lossy().into_owned(),
        id: rec.id?,
        cwd: rec.cwd?,
        title,
        created: rec.timestamp.unwrap_or_default(),
        modified_ms,
        last_activity_ms: tail.activity_ms.unwrap_or(modified_ms),
        last_prompt: tail.prompt,
        parent_session: rec.parent_session,
        continuation_of: rec.continuation_of,
    })
}

/// How much of a file's end is read for its last message, growing while none is found whole.
/// One tool result can be megabytes, so the last step is large; past it the file's mtime stands in.
const END_WINDOWS: [u64; 3] = [64 * 1024, 1024 * 1024, 8 * 1024 * 1024];

#[derive(Default)]
struct End {
    activity_ms: Option<u64>,
    prompt: Option<String>,
}

/// The last message's timestamp and the last user prompt, from the end of the file. Lines are
/// matched by their start (`{"type":"message"`) so huge tool results are never parsed. The
/// prompt is looked for only as far as the window that found the last message.
fn read_end(path: &Path) -> End {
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
        let messages: Vec<&[u8]> = lines.into_iter().filter(|l| l.starts_with(br#"{"type":"message""#)).collect();
        let Some(last) = messages.last() else {
            if start == 0 {
                return End::default();
            }
            continue;
        };
        return End {
            activity_ms: field(last, br#""timestamp":""#).and_then(iso_ms),
            prompt: messages.iter().rev().find_map(|l| user_prompt(l)),
        };
    }
    End::default()
}

/// The string value after `key` in the first 400 bytes of `line`, where an entry keeps its
/// id, parent and timestamp.
fn field<'a>(line: &'a [u8], key: &[u8]) -> Option<&'a str> {
    let head = &line[..line.len().min(400)];
    let at = head.windows(key.len()).position(|w| w == key)? + key.len();
    let end = head[at..].iter().position(|&b| b == b'"')?;
    std::str::from_utf8(&head[at..at + end]).ok()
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
fn iso_ms(s: &str) -> Option<u64> {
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
        let one_line = text.split_whitespace().collect::<Vec<_>>().join(" ");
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

/// The most a tail read returns: the newest entries that fit in this many bytes and this count.
pub const TAIL_BYTES: usize = 16 * 1024 * 1024;
pub const TAIL_ENTRIES: usize = 3000;

/// A tail read's first read from the end of the file, doubled each time it needs more.
const TAIL_CHUNK: u64 = 256 * 1024;

/// The title and session records at the top of a session file, which aren't entries.
fn is_header(line: &[u8]) -> bool {
    line.starts_with(br#"{"type":"title""#) || line.starts_with(br#"{"type":"session""#)
}

/// The newest entries of a session, read backwards from the end of its file so the cost follows
/// what is returned, not the file's size. omp answers `get_entries` in one reply and refuses
/// replies over 64 MiB, so a session past that size can't be loaded over RPC at all; its file
/// holds the same records, one per line. Returns `{ entries, leafId, total }`: the last entries
/// that fit the limits (always at least one), the id of the last entry, and, with `count`, how
/// many entries the file holds (else `null`, as counting reads the whole file).
pub fn read_tail(agent_dir: &str, file: &str, max_bytes: usize, max_entries: usize, count: bool) -> Result<serde_json::Value, String> {
    let path = readable_file(agent_dir, file)?;
    let err = |e: std::io::Error| format!("{}: {e}", path.display());
    let mut f = File::open(&path).map_err(err)?;
    let len = f.metadata().map_err(err)?.len();
    // Newest first until the end.
    let mut entries: Vec<serde_json::Value> = Vec::new();
    let (mut kept, mut bytes) = (0usize, 0usize);
    // Keeps one line if it fits; false once the limits are reached.
    let mut take = |line: &[u8]| {
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        if line.is_empty() || is_header(line) {
            return true;
        }
        if kept > 0 && (kept >= max_entries || bytes + line.len() > max_bytes) {
            return false;
        }
        kept += 1;
        bytes += line.len();
        entries.extend(serde_json::from_slice(line).ok());
        true
    };
    let (mut pos, mut chunk) = (len, TAIL_CHUNK);
    // The start of the oldest line read so far, which began before the last read did.
    let mut cut = Vec::new();
    'read: while pos > 0 {
        let start = pos.saturating_sub(chunk);
        let mut buf = vec![0; (pos - start) as usize];
        f.seek(SeekFrom::Start(start)).and_then(|_| f.read_exact(&mut buf)).map_err(err)?;
        buf.extend_from_slice(&cut);
        (pos, chunk) = (start, chunk * 2);
        let mut end = buf.len();
        while let Some(nl) = buf[..end].iter().rposition(|&b| b == b'\n') {
            if !take(&buf[nl + 1..end]) {
                break 'read;
            }
            end = nl;
        }
        // What precedes the first newline is whole only at the start of the file.
        if pos == 0 {
            take(&buf[..end]);
        }
        buf.truncate(end);
        cut = buf;
    }
    entries.reverse();
    let leaf = entries.last().and_then(|e| e.get("id")).cloned().unwrap_or(serde_json::Value::Null);
    let total = if count { Some(count_entries(&mut f).map_err(err)?) } else { None };
    Ok(serde_json::json!({ "entries": entries, "leafId": leaf, "total": total }))
}

/// How many entries a file holds, from its newlines alone: every line but the title and session
/// records at the top (omp writes no blank lines). Nothing is parsed, so this runs at disk speed.
fn count_entries(f: &mut File) -> std::io::Result<usize> {
    f.seek(SeekFrom::Start(0))?;
    let mut r = BufReader::with_capacity(1 << 20, f);
    let mut head = r.fill_buf()?;
    let mut headers = 0;
    while headers < 2 && is_header(head) {
        headers += 1;
        head = head.iter().position(|&b| b == b'\n').map_or(&[], |nl| &head[nl + 1..]);
    }
    let (mut lines, mut last) = (0, b'\n');
    loop {
        let buf = r.fill_buf()?;
        let Some(&end) = buf.last() else { break };
        lines += buf.iter().filter(|&&b| b == b'\n').count();
        last = end;
        let n = buf.len();
        r.consume(n);
    }
    Ok(lines + usize::from(last != b'\n') - headers)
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

/// Read a plan artifact: `<stem>/local/<slug>-plan.md`.
pub fn read_plan(agent_dir: &str, file: &str, slug: &str) -> Result<String, String> {
    if slug.is_empty() || !slug.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(format!("invalid plan slug {slug:?}"));
    }
    let path = owned_session_file(agent_dir, file)?.with_extension("").join("local").join(format!("{slug}-plan.md"));
    std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))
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

    #[test]
    fn a_tail_read_keeps_the_newest_entries_that_fit() {
        let (_d, agent) = store();
        let path = format!("{agent}/sessions/-proj/big.jsonl");
        let mut f = File::create(&path).unwrap();
        writeln!(f, r#"{{"type":"title","v":1,"title":"t"}}"#).unwrap();
        writeln!(f, r#"{{"type":"session","id":"s","cwd":"/p"}}"#).unwrap();
        for i in 0..10 {
            writeln!(f, r#"{{"type":"message","id":"e{i}","parentId":null,"pad":"{}"}}"#, "x".repeat(100)).unwrap();
        }
        let ids = |v: &serde_json::Value| v["entries"].as_array().unwrap().iter().map(|e| e["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        let all = read_tail(&agent, &path, usize::MAX, usize::MAX, true).unwrap();
        assert_eq!((ids(&all).len(), &all["leafId"], &all["total"]), (10, &serde_json::json!("e9"), &serde_json::json!(10)));
        let by_count = read_tail(&agent, &path, usize::MAX, 3, true).unwrap();
        assert_eq!(ids(&by_count), ["e7", "e8", "e9"]);
        // Each line is about 150 bytes: 400 bytes holds two, and one byte still returns the last.
        assert_eq!(ids(&read_tail(&agent, &path, 400, usize::MAX, true).unwrap()), ["e8", "e9"]);
        assert_eq!(ids(&read_tail(&agent, &path, 1, usize::MAX, true).unwrap()), ["e9"]);
        assert_eq!(by_count["total"], 10);
        assert!(read_tail(&agent, "/etc/hosts", 1, 1, true).is_err());
        // An agent's conversation sits one folder down, beside its session; nothing deeper is read.
        let nested = Path::new(&path).with_extension("");
        std::fs::create_dir_all(nested.join("deep")).unwrap();
        write(&nested.join("Alpha.jsonl"), &[r#"{"type":"message","id":"a1","parentId":null}"#]);
        write(&nested.join("deep").join("x.jsonl"), &[r#"{"type":"message","id":"d1","parentId":null}"#]);
        assert_eq!(ids(&read_tail(&agent, nested.join("Alpha.jsonl").to_str().unwrap(), usize::MAX, usize::MAX, true).unwrap()), ["a1"]);
        assert!(read_tail(&agent, nested.join("deep").join("x.jsonl").to_str().unwrap(), 1, 1, true).is_err());
    }

    #[test]
    fn a_tail_read_from_the_end_returns_whole_lines() {
        let (_d, agent) = store();
        let ids = |v: &serde_json::Value| v["entries"].as_array().unwrap().iter().map(|e| e["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        let entry = |id: &str, pad: usize| format!(r#"{{"type":"message","id":"{id}","pad":"{}"}}"#, "x".repeat(pad));
        let path = format!("{agent}/sessions/-proj/a.jsonl");
        // Entries bigger than the first reads, CRLF endings, and no newline after the last line.
        let chunk = TAIL_CHUNK as usize;
        let lines = [r#"{"type":"title","v":1,"title":"t"}"#.to_owned(), r#"{"type":"session","id":"s"}"#.to_owned(), entry("e0", 10), entry("e1", chunk * 3), entry("e2", 10), entry("e3", chunk + 7), entry("e4", 5)];
        std::fs::write(&path, lines.join("\r\n")).unwrap();
        let all = read_tail(&agent, &path, usize::MAX, usize::MAX, true).unwrap();
        assert_eq!(ids(&all), ["e0", "e1", "e2", "e3", "e4"]);
        assert_eq!((&all["leafId"], &all["total"]), (&serde_json::json!("e4"), &serde_json::json!(5)));
        // A limit on the count skips counting the file.
        let some = read_tail(&agent, &path, usize::MAX, 3, false).unwrap();
        assert_eq!((ids(&some), &some["total"]), (vec!["e2".to_owned(), "e3".into(), "e4".into()], &serde_json::Value::Null));
        // The byte limit stops before the big entry.
        assert_eq!(ids(&read_tail(&agent, &path, chunk * 2, usize::MAX, false).unwrap()), ["e2", "e3", "e4"]);

        // Only the header records: no entries.
        std::fs::write(&path, format!("{}\n{}\n", lines[0], lines[1])).unwrap();
        let none = read_tail(&agent, &path, usize::MAX, usize::MAX, true).unwrap();
        assert_eq!((ids(&none).len(), &none["leafId"], &none["total"]), (0, &serde_json::Value::Null, &serde_json::json!(0)));
        // A session record alone, no title and no newline.
        std::fs::write(&path, &lines[1]).unwrap();
        assert_eq!(read_tail(&agent, &path, usize::MAX, usize::MAX, true).unwrap()["total"], 0);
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
        assert_eq!(all.len(), 3);
        assert_eq!(all[0].title.as_deref(), Some("Upgrade Nuxt"), "the title record beats a stale header title");
        assert_eq!(all[1].title, None, "no title and no prompt");
        assert_eq!(all[2].title.as_deref(), Some("Explore this repo."), "untitled sessions fall back to the first prompt");
        assert_eq!(all[1].parent_session.as_deref(), Some("/x/a.jsonl"));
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
    fn plan_slug_cannot_escape() {
        let (d, agent) = store();
        let f = d.path.join("sessions/-proj/a.jsonl");
        write(&f, &[r#"{"type":"session","id":"s1","timestamp":"t","cwd":"/p"}"#]);
        std::fs::create_dir_all(d.path.join("sessions/-proj/a/local")).unwrap();
        std::fs::write(d.path.join("sessions/-proj/a/local/add-hello-plan.md"), "1. step").unwrap();
        assert_eq!(read_plan(&agent, &f.to_string_lossy(), "add-hello").unwrap(), "1. step");
        assert!(read_plan(&agent, &f.to_string_lossy(), "../../x").is_err());
    }
}
