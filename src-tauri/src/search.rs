//! Search what was said in omp's sessions, and a session as text (plans/W50-sessions.md §3.1,
//! §3.2). Only prompts and replies count: tool output, thinking and pictures are left out.

use crate::sessions::{self, Entry};
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

/// A prompt or a reply.
struct Said {
    id: String,
    user: bool,
    at_ms: u64,
    text: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub file: String,
    pub entry_id: String,
    /// `user` or `assistant`.
    pub role: &'static str,
    pub snippet: String,
    pub at_ms: u64,
}

/// What each session file says, newest first, by path with the length and mtime it was read at,
/// as `sessions::list` keeps metas: only changed files are read again.
type Cache = BTreeMap<PathBuf, (u64, SystemTime, Arc<Vec<Said>>)>;
static SAID: Mutex<Cache> = Mutex::new(BTreeMap::new());

/// Characters of text a hit shows around what matched, and how many of them come before it.
const SNIPPET_CHARS: usize = 160;
const SNIPPET_BEFORE: usize = 50;

/// The prompts and replies of a session file, in file order.
fn said(path: &Path) -> Vec<Said> {
    let Ok(f) = File::open(path) else { return Vec::new() };
    let (mut r, mut line, mut out) = (BufReader::new(f), Vec::new(), Vec::new());
    loop {
        line.clear();
        if !matches!(r.read_until(b'\n', &mut line), Ok(n) if n > 0) {
            return out;
        }
        if !line.starts_with(br#"{"type":"message""#) {
            continue;
        }
        // Tool results are most of a store's bytes: told apart by the role near the line's start,
        // they are never parsed.
        let user = match sessions::field(&line, br#""role":""#) {
            Some("user") => true,
            Some("assistant") => false,
            _ => continue,
        };
        let Ok(e) = serde_json::from_slice::<Entry>(&line) else { continue };
        if e.message.content.text.trim().is_empty() {
            continue;
        }
        let at_ms = e.timestamp.as_deref().and_then(sessions::iso_ms).unwrap_or(0);
        out.push(Said { id: e.id.unwrap_or_default(), user, at_ms, text: e.message.content.text });
    }
}

/// Every session file of the store with its mtime and what it says, reading the files that
/// changed since the last search.
fn cached(agent_dir: &str) -> Vec<(PathBuf, SystemTime, Arc<Vec<Said>>)> {
    let root = sessions::root(agent_dir);
    let files = sessions::files(&root);
    // Held while reading: a search typed meanwhile waits for these reads instead of repeating them.
    let mut cache = SAID.lock().unwrap_or_else(|e| e.into_inner());
    let stale: Vec<&(PathBuf, u64, SystemTime)> = files.iter().filter(|f| cache.get(&f.0).is_none_or(|c| (c.0, c.1) != (f.1, f.2))).collect();
    let read = sessions::in_parallel(&stale, |f| {
        let mut all = said(&f.0);
        all.sort_by_key(|s| std::cmp::Reverse(s.at_ms));
        Arc::new(all)
    });
    let seen: HashSet<&Path> = files.iter().map(|f| f.0.as_path()).collect();
    cache.retain(|p, _| !p.starts_with(&root) || seen.contains(p.as_path()));
    for (i, all) in read {
        let (path, len, mtime) = stale[i];
        cache.insert(path.clone(), (*len, *mtime, all));
    }
    files.iter().filter_map(|(p, _, mtime)| Some((p.clone(), *mtime, cache.get(p)?.2.clone()))).collect()
}

/// The sessions that said every term of `query`, newest first: one hit per file, its newest
/// message holding them all. Words match anywhere and in any order, case aside; text in double
/// quotes matches as a phrase.
pub fn search(agent_dir: &str, query: &str, limit: usize) -> Vec<SearchHit> {
    let terms = terms(query);
    if terms.is_empty() || limit == 0 {
        return Vec::new();
    }
    let all = cached(agent_dir);
    let mut found: Vec<(&Path, SystemTime, &Said, usize)> = all
        .iter()
        .filter_map(|(path, mtime, said)| {
            // Newest first: the first message that matches is the file's hit.
            said.iter().find_map(|s| {
                let at = find(&s.text, &terms[0])?;
                terms[1..].iter().all(|t| find(&s.text, t).is_some()).then_some((path.as_path(), *mtime, s, at))
            })
        })
        .collect();
    found.sort_by(|a, b| (b.2.at_ms, b.1).cmp(&(a.2.at_ms, a.1)));
    found
        .into_iter()
        .take(limit)
        .map(|(path, _, s, at)| SearchHit {
            file: path.to_string_lossy().into_owned(),
            entry_id: s.id.clone(),
            role: if s.user { "user" } else { "assistant" },
            snippet: snippet(&s.text, at),
            at_ms: s.at_ms,
        })
        .collect()
}

/// A query's terms, lowercased: its words, and phrases in double quotes (an unclosed quote runs
/// to the end).
fn terms(query: &str) -> Vec<String> {
    query
        .split('"')
        .enumerate()
        .flat_map(|(i, part)| if i % 2 == 1 { vec![part.trim()] } else { part.split_whitespace().collect() })
        .filter(|t| !t.is_empty())
        .map(str::to_lowercase)
        .collect()
}

/// Where `term`, lowercase, first occurs in `text`, case aside.
fn find(text: &str, term: &str) -> Option<usize> {
    if term.is_ascii() {
        // Bytes compared, the common case and much faster: Unicode lowercase differs from ASCII's
        // only for the few letters that lower to ASCII (the Kelvin sign, dotted İ).
        return text.as_bytes().windows(term.len()).position(|w| w.eq_ignore_ascii_case(term.as_bytes()));
    }
    text.char_indices().map(|(i, _)| i).find(|&i| {
        let mut lower = text[i..].chars().flat_map(char::to_lowercase);
        term.chars().all(|c| lower.next() == Some(c))
    })
}

/// About `SNIPPET_CHARS` of `text` from a little before byte `at`, on one line, with `…` where
/// it was cut.
fn snippet(text: &str, at: usize) -> String {
    let start = text[..at].char_indices().rev().nth(SNIPPET_BEFORE - 1).map_or(0, |(i, _)| i);
    let mut out = String::from(if text[..start].trim().is_empty() { "" } else { "…" });
    let (mut n, mut space) = (0, false);
    for c in text[start..].chars() {
        if c.is_whitespace() {
            space = n > 0;
            continue;
        }
        if n >= SNIPPET_CHARS {
            out.push('…');
            break;
        }
        if space {
            out.push(' ');
            n += 1;
            space = false;
        }
        out.push(c);
        n += 1;
    }
    out
}

/// A session as Markdown for the clipboard: its title, then each prompt and reply in order.
pub fn text(agent_dir: &str, file: &str) -> Result<String, String> {
    let path = sessions::owned_session_file(agent_dir, file)?;
    let mut out = sessions::read_meta(&path).and_then(|m| m.title).map_or_else(String::new, |t| format!("# {t}\n\n"));
    for s in said(&path) {
        out.push_str(if s.user { "## You\n\n" } else { "## omp\n\n" });
        out.push_str(s.text.trim());
        out.push_str("\n\n");
    }
    out.truncate(out.trim_end().len());
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (PathBuf, String) {
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let d = std::env::temp_dir().join(format!("ompi-search-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("sessions/-proj")).unwrap();
        let s = d.to_string_lossy().into_owned();
        (d, s)
    }

    fn message(id: &str, at: &str, role: &str, content: serde_json::Value) -> String {
        serde_json::json!({ "type": "message", "id": id, "parentId": null, "timestamp": at, "message": { "role": role, "content": content } }).to_string()
    }

    fn session(d: &Path, name: &str, lines: &[String]) -> String {
        let path = d.join(format!("sessions/-proj/{name}.jsonl"));
        let mut text = format!("{{\"type\":\"session\",\"id\":\"{name}\",\"cwd\":\"/p\"}}\n");
        for l in lines {
            text += l;
            text.push('\n');
        }
        std::fs::write(&path, text).unwrap();
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn search_matches_every_term_case_aside_and_phrases_as_written() {
        let (d, agent) = store();
        let a = session(&d, "a", &[
            message("a1", "2026-12-01T10:00:00.000Z", "user", "Why does the Nuxt build fail?".into()),
            message("a2", "2026-12-01T10:01:00.000Z", "assistant", serde_json::json!([
                { "type": "thinking", "thinking": "secret nuxt musing" },
                { "type": "text", "text": "The build fails because   Vite\nis old." },
                { "type": "toolCall", "id": "t", "name": "read", "arguments": { "path": "nuxt.config.ts" } },
            ])),
            message("a3", "2026-12-01T10:02:00.000Z", "toolResult", serde_json::json!([{ "type": "text", "text": "nuxt tool output" }])),
        ]);
        let b = session(&d, "b", &[message("b1", "2026-12-02T10:00:00.000Z", "user", serde_json::json!([{ "type": "text", "text": "Über NUXT" }]))]);
        let hits = |q: &str| search(&agent, q, 10).into_iter().map(|h| (h.file, h.entry_id, h.role)).collect::<Vec<_>>();
        // One hit per file, its newest matching message; files newest first.
        assert_eq!(hits("nuxt"), [(b.clone(), "b1".into(), "user"), (a.clone(), "a1".into(), "user")]);
        assert_eq!(hits("VITE build"), [(a.clone(), "a2".into(), "assistant")]);
        assert_eq!(hits("über"), [(b.clone(), "b1".into(), "user")]);
        assert_eq!(hits("\"build fails\""), [(a.clone(), "a2".into(), "assistant")]);
        assert_eq!(hits("\"fails build\""), []);
        // Thinking and tool output aren't searched.
        assert_eq!(hits("musing"), []);
        assert_eq!(hits("output"), []);
        assert_eq!(search(&agent, "nuxt", 1).len(), 1);
        assert_eq!(search(&agent, "  \"\" ", 10).len(), 0);
        // A changed file is read again.
        session(&d, "b", &[message("b1", "2026-12-02T10:00:00.000Z", "user", "something else".into())]);
        assert_eq!(hits("nuxt"), [(a, "a1".into(), "user")]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_snippet_is_one_line_around_the_match() {
        let long = format!("{}  needle\n\nhere {}", "a ".repeat(100), "b ".repeat(200));
        let s = snippet(&long, long.find("needle").unwrap());
        assert!(s.starts_with('…') && s.ends_with('…'), "{s}");
        assert!(s.contains("a needle here b") && !s.contains("  "));
        assert!((150..=165).contains(&s.chars().count()), "{}", s.chars().count());
        assert_eq!(snippet("  short\n text ", 2), "short text");
        // Cuts land on character boundaries.
        let wide = "é".repeat(400);
        assert_eq!(snippet(&wide, 200 * 2).chars().count(), SNIPPET_CHARS + 2);
        assert_eq!(find("ÉCOLE École", "école"), Some(0));
        assert_eq!(find("xx École", "école"), Some(3));
    }

    #[test]
    fn a_session_as_text_has_its_title_prompts_and_replies() {
        let (d, agent) = store();
        let path = d.join("sessions/-proj/t.jsonl");
        let lines = [
            r#"{"type":"title","v":1,"title":"Fix it"}"#.to_string(),
            r#"{"type":"session","id":"t","cwd":"/p"}"#.to_string(),
            message("1", "2026-12-01T10:00:00.000Z", "user", " Fix the bug \n".into()),
            message("2", "2026-12-01T10:01:00.000Z", "assistant", serde_json::json!([{ "type": "toolCall", "id": "x", "name": "read", "arguments": {} }])),
            message("3", "2026-12-01T10:02:00.000Z", "toolResult", "file text".into()),
            message("4", "2026-12-01T10:03:00.000Z", "assistant", serde_json::json!([{ "type": "text", "text": "Fixed." }, { "type": "text", "text": "Done." }])),
        ];
        std::fs::write(&path, lines.join("\n")).unwrap();
        assert_eq!(text(&agent, &path.to_string_lossy()).unwrap(), "# Fix it\n\n## You\n\nFix the bug\n\n## omp\n\nFixed.\nDone.");
        let outside = d.join("x.jsonl");
        std::fs::write(&outside, lines.join("\n")).unwrap();
        assert!(text(&agent, &outside.to_string_lossy()).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }
}
