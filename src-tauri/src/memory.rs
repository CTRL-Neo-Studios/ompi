//! What omp remembers about a project, for the Memory view (plans/W9-memory.md §3.3). omp's
//! mnemopi memory keeps one SQLite file per project and offers no way to list it, so this reads
//! the file read-only while omp writes to it (WAL; probed in §6). Changes go through omp.

use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use std::path::PathBuf;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Memory {
    pub id: String,
    /// `working`: as kept. `episodic`: omp's summary of older ones.
    pub store: &'static str,
    pub content: String,
    /// Who kept it: `coding-agent-retain`, `coding-agent-transcript`, `coding-agent-memory-command`…
    pub source: Option<String>,
    pub timestamp: Option<String>,
    /// The omp session it came from.
    pub session: Option<String>,
}

/// omp reports the file with the home folder as `~`.
fn expand(path: &str, home: &str) -> PathBuf {
    match path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")) {
        Some(rest) if !home.is_empty() => PathBuf::from(home).join(rest),
        _ => PathBuf::from(path),
    }
}

/// Every memory in force, newest first: kept ones not yet summarised, and the summaries. Ones
/// that were retired, or summarised into another, are left out.
pub fn list(db: &str) -> Result<Vec<Memory>, String> {
    let path = expand(db, &crate::omp::home(&std::env::vars().collect()));
    if !path.exists() {
        return Ok(Vec::new());
    }
    let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
        .map_err(|e| format!("Couldn't open omp's memory: {e}"))?;
    conn.busy_timeout(std::time::Duration::from_secs(5)).map_err(|e| e.to_string())?;
    let err = |e: rusqlite::Error| format!("Couldn't read omp's memory: {e}");
    let mut q = conn
        .prepare(
            // A malformed metadata blob reads as no session, not as a failed list.
            "SELECT id, 'working', content, source, timestamp, CASE WHEN json_valid(metadata_json) THEN json_extract(metadata_json, '$.session_id') END FROM working_memory
               WHERE id IS NOT NULL AND consolidated_at IS NULL AND valid_until IS NULL AND superseded_by IS NULL
             UNION ALL
             SELECT id, 'episodic', content, source, timestamp, CASE WHEN json_valid(metadata_json) THEN json_extract(metadata_json, '$.session_id') END FROM episodic_memory
               WHERE valid_until IS NULL AND superseded_by IS NULL
             ORDER BY 5 DESC",
        )
        .map_err(err)?;
    let rows = q
        .query_map([], |r| {
            let store: String = r.get(1)?;
            Ok(Memory {
                id: r.get(0)?,
                store: if store == "episodic" { "episodic" } else { "working" },
                content: r.get(2)?,
                source: r.get(3)?,
                timestamp: r.get(4)?,
                session: r.get(5)?,
            })
        })
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_memories_in_force_newest_first() {
        let file = std::env::temp_dir().join(format!("ompi-memory-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&file);
        let c = Connection::open(&file).unwrap();
        c.execute_batch(
            "CREATE TABLE working_memory (id TEXT PRIMARY KEY, content TEXT NOT NULL, source TEXT, timestamp TEXT, metadata_json TEXT, consolidated_at TEXT, valid_until TEXT, superseded_by TEXT);
             CREATE TABLE episodic_memory (rowid INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, content TEXT NOT NULL, source TEXT, timestamp TEXT, metadata_json TEXT, valid_until TEXT, superseded_by TEXT);
             INSERT INTO working_memory VALUES ('a', 'Ships on Fridays', 'coding-agent-retain', '2026-12-07T10:00:00Z', '{\"session_id\":\"s1\"}', NULL, NULL, NULL);
             INSERT INTO working_memory VALUES ('b', 'summarised away', 'coding-agent-transcript', '2026-12-07T11:00:00Z', NULL, '2026-12-07T12:00:00Z', NULL, NULL);
             INSERT INTO working_memory VALUES ('c', 'retired', 'coding-agent-retain', '2026-12-07T12:00:00Z', NULL, NULL, '2026-12-07T13:00:00Z', NULL);
             INSERT INTO episodic_memory (id, content, source, timestamp, metadata_json) VALUES ('e', 'Older summary', 'sleep_consolidation', '2026-12-06T10:00:00Z', 'not json');
             INSERT INTO working_memory VALUES ('d', 'Newest', 'coding-agent-memory-command', '2026-12-07T14:00:00Z', NULL, NULL, NULL, NULL);",
        )
        .unwrap();
        drop(c);
        let got = list(file.to_str().unwrap()).unwrap();
        assert_eq!(got.iter().map(|m| (m.id.as_str(), m.store)).collect::<Vec<_>>(), [("d", "working"), ("a", "working"), ("e", "episodic")]);
        assert_eq!(got[1].session.as_deref(), Some("s1"));
        assert_eq!(got[2].session, None);
        assert!(list("/no/such/memory.db").unwrap().is_empty());
        std::fs::remove_file(&file).unwrap();
    }

    #[test]
    fn expands_the_home_folder_spelled_either_way() {
        assert_eq!(expand("~/.omp/memory.db", "/Users/a"), PathBuf::from("/Users/a").join(".omp/memory.db"));
        assert_eq!(expand("~\\.omp\\memory.db", "C:\\Users\\a"), PathBuf::from("C:\\Users\\a").join(".omp\\memory.db"));
        assert_eq!(expand("~/x", ""), PathBuf::from("~/x"));
        assert_eq!(expand("/abs/x", "/Users/a"), PathBuf::from("/abs/x"));
    }
}
