//! Index omp's session store by reading the first two lines of each JSONL file (the
//! fixed-width title record, optional, and the session header) and the end of the file (the
//! last message's time and the last prompt).

use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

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

pub fn list(agent_dir: &str) -> Vec<SessionMeta> {
    let Ok(projects) = std::fs::read_dir(root(agent_dir)) else { return Vec::new() };
    let mut out: Vec<SessionMeta> = projects
        .flatten()
        .filter(|d| d.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|d| std::fs::read_dir(d.path()).ok())
        .flatten()
        .flatten()
        .map(|f| f.path())
        .filter(|p| p.extension().is_some_and(|e| e == "jsonl"))
        .filter_map(|p| read_meta(&p))
        .collect();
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

/// The newest entries of a session, read from its file. omp answers `get_entries` in one reply
/// and refuses replies over 64 MiB, so a session past that size can't be loaded over RPC at
/// all; its file holds the same records, one per line. Returns `{ entries, leafId, total }`:
/// the last entries that fit the limits (always at least one), the id of the last entry, and
/// how many entries the file holds.
pub fn read_tail(agent_dir: &str, file: &str, max_bytes: usize, max_entries: usize) -> Result<serde_json::Value, String> {
    use std::collections::VecDeque;
    let path = readable_file(agent_dir, file)?;
    let reader = BufReader::new(File::open(&path).map_err(|e| format!("{}: {e}", path.display()))?);
    let mut kept: VecDeque<Vec<u8>> = VecDeque::new();
    let (mut bytes, mut total) = (0usize, 0usize);
    for line in reader.split(b'\n') {
        let line = line.map_err(|e| format!("{}: {e}", path.display()))?;
        // The title and header records at the top aren't entries.
        if line.is_empty() || line.starts_with(br#"{"type":"title""#) || line.starts_with(br#"{"type":"session""#) {
            continue;
        }
        total += 1;
        bytes += line.len();
        kept.push_back(line);
        while kept.len() > 1 && (bytes > max_bytes || kept.len() > max_entries) {
            bytes -= kept.pop_front().map_or(0, |l| l.len());
        }
    }
    let entries: Vec<serde_json::Value> = kept.iter().filter_map(|l| serde_json::from_slice(l).ok()).collect();
    let leaf = entries.last().and_then(|e| e.get("id")).cloned().unwrap_or(serde_json::Value::Null);
    Ok(serde_json::json!({ "entries": entries, "leafId": leaf, "total": total }))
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
        let all = read_tail(&agent, &path, usize::MAX, usize::MAX).unwrap();
        assert_eq!((ids(&all).len(), &all["leafId"], &all["total"]), (10, &serde_json::json!("e9"), &serde_json::json!(10)));
        let by_count = read_tail(&agent, &path, usize::MAX, 3).unwrap();
        assert_eq!(ids(&by_count), ["e7", "e8", "e9"]);
        // Each line is about 150 bytes: 400 bytes holds two, and one byte still returns the last.
        assert_eq!(ids(&read_tail(&agent, &path, 400, usize::MAX).unwrap()), ["e8", "e9"]);
        assert_eq!(ids(&read_tail(&agent, &path, 1, usize::MAX).unwrap()), ["e9"]);
        assert_eq!(by_count["total"], 10);
        assert!(read_tail(&agent, "/etc/hosts", 1, 1).is_err());
        // An agent's conversation sits one folder down, beside its session; nothing deeper is read.
        let nested = Path::new(&path).with_extension("");
        std::fs::create_dir_all(nested.join("deep")).unwrap();
        write(&nested.join("Alpha.jsonl"), &[r#"{"type":"message","id":"a1","parentId":null}"#]);
        write(&nested.join("deep").join("x.jsonl"), &[r#"{"type":"message","id":"d1","parentId":null}"#]);
        assert_eq!(ids(&read_tail(&agent, nested.join("Alpha.jsonl").to_str().unwrap(), usize::MAX, usize::MAX).unwrap()), ["a1"]);
        assert!(read_tail(&agent, nested.join("deep").join("x.jsonl").to_str().unwrap(), 1, 1).is_err());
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
