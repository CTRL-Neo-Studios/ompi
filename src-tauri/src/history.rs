//! omp's usage history, for the Usage dialog. `omp stats --json` reports only the last 24 hours
//! (omp 19.4), but omp keeps every assistant message's model, tokens and cost in `stats.db`
//! beside its agent folder, and brings it up to date whenever `omp stats` runs. This reads it,
//! read-only, summed per local day and per model. The table is omp's own, so a missing database
//! or column is an error the dialog shows, never a crash.

use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DayTotal {
    /// Local date, `YYYY-MM-DD`.
    pub day: String,
    pub requests: u64,
    pub tokens: u64,
    pub cost: f64,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelTotal {
    pub provider: String,
    pub model: String,
    pub requests: u64,
    pub tokens: u64,
    pub cost: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct History {
    /// Days with any requests since `days_from`, oldest first.
    pub days: Vec<DayTotal>,
    /// Every model used since `models_from`, costliest first.
    pub models: Vec<ModelTotal>,
}

/// `stats.db` sits beside omp's agent folder (`~/.omp/agent` → `~/.omp/stats.db`).
pub fn db_path(agent_dir: &str) -> Option<PathBuf> {
    Path::new(agent_dir).parent().map(|p| p.join("stats.db"))
}

/// Sum the history: per local day from `days_from`, per model from `models_from` (both ms).
pub fn read(db: &Path, days_from: i64, models_from: i64) -> Result<History, String> {
    if !db.exists() {
        return Err(format!("omp's usage history isn't at {}", db.display()));
    }
    let conn = Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
        .map_err(|e| format!("Couldn't open omp's usage history: {e}"))?;
    conn.busy_timeout(std::time::Duration::from_secs(5)).map_err(|e| e.to_string())?;
    let err = |e: rusqlite::Error| format!("Couldn't read omp's usage history: {e}");

    let mut q = conn
        .prepare(
            "SELECT date(timestamp / 1000, 'unixepoch', 'localtime') AS day, COUNT(*), SUM(total_tokens), SUM(cost_total)
             FROM messages WHERE timestamp >= ?1 GROUP BY day ORDER BY day",
        )
        .map_err(err)?;
    let days = q
        .query_map([days_from], |r| {
            Ok(DayTotal { day: r.get(0)?, requests: r.get::<_, i64>(1)?.max(0) as u64, tokens: r.get::<_, Option<i64>>(2)?.unwrap_or(0).max(0) as u64, cost: r.get::<_, Option<f64>>(3)?.unwrap_or(0.0) })
        })
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;

    let mut q = conn
        .prepare(
            "SELECT provider, model, COUNT(*), SUM(total_tokens), SUM(cost_total)
             FROM messages WHERE timestamp >= ?1 GROUP BY provider, model ORDER BY SUM(cost_total) DESC, COUNT(*) DESC",
        )
        .map_err(err)?;
    let models = q
        .query_map([models_from], |r| {
            Ok(ModelTotal { provider: r.get(0)?, model: r.get(1)?, requests: r.get::<_, i64>(2)?.max(0) as u64, tokens: r.get::<_, Option<i64>>(3)?.unwrap_or(0).max(0) as u64, cost: r.get::<_, Option<f64>>(4)?.unwrap_or(0.0) })
        })
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;

    Ok(History { days, models })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The columns this reads, in omp's `messages` table.
    fn fixture(dir: &Path) -> PathBuf {
        let db = dir.join("stats.db");
        let c = Connection::open(&db).unwrap();
        c.execute_batch(
            "CREATE TABLE messages (id INTEGER PRIMARY KEY, provider TEXT NOT NULL, model TEXT NOT NULL, timestamp INTEGER NOT NULL, total_tokens INTEGER NOT NULL, cost_total REAL NOT NULL);",
        )
        .unwrap();
        // Noon UTC, so every time zone within ±11 h keeps them on the same local day.
        let noon = |day: i64| 1_764_590_400_000 + day * 86_400_000; // 2025-12-01T12:00Z
        for (provider, model, at, tokens, cost) in [
            ("anthropic", "fable", noon(0), 100, 0.5),
            ("anthropic", "fable", noon(0), 50, 0.25),
            ("ollama", "gemma", noon(1), 10, 0.0),
            ("anthropic", "opus", noon(30), 1000, 2.0),
        ] {
            c.execute(
                "INSERT INTO messages (provider, model, timestamp, total_tokens, cost_total) VALUES (?1, ?2, ?3, ?4, ?5)",
                rusqlite::params![provider, model, at, tokens, cost],
            )
            .unwrap();
        }
        db
    }

    #[test]
    fn sums_by_local_day_and_by_model_since_each_start() {
        let dir = std::env::temp_dir().join(format!("ompi-history-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = fixture(&dir);
        let h = read(&db, 0, 1_764_590_400_000 + 86_400_000).unwrap();
        assert_eq!(h.days.len(), 3);
        assert_eq!((h.days[0].requests, h.days[0].tokens, h.days[0].cost), (2, 150, 0.75));
        // Models only from day 1: fable's day-0 requests are left out.
        let names: Vec<_> = h.models.iter().map(|m| (m.model.as_str(), m.requests)).collect();
        assert_eq!(names, vec![("opus", 1), ("gemma", 1)]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_missing_database_is_an_error_not_a_panic() {
        assert!(read(Path::new("/nonexistent/stats.db"), 0, 0).unwrap_err().contains("isn't at"));
        assert_eq!(db_path("/u/.omp/agent"), Some(PathBuf::from("/u/.omp/stats.db")));
    }
}
