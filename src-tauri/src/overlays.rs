//! Access scopes as omp `--config` overlays owned by ompi. omp watches these files in RPC
//! modes, so rewriting one changes approval behavior without restarting the session.
//! JSON is valid YAML, so overlays are written as JSON.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum Scope {
    AlwaysAsk,
    /// omp's `always-ask-cached`: asks like `AlwaysAsk`, and an answer can be remembered for the
    /// file or folder, for the session or always (plans/W11-ask-and-remember.md).
    AlwaysAskCached,
    Write,
    Yolo,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Policy {
    Allow,
    Prompt,
    Deny,
}

/// Tools that run code or act outside the working tree. Prompted while planning because
/// omp's plan-mode guard only blocks `write`/`edit`. Not `bash`: the clamped Write mode already
/// asks before exec-tier commands, and an override would also prompt the read-tier `propose`.
const PLAN_GATED_TOOLS: &[&str] = &["eval", "media", "browser", "task", "computer"];

pub fn dir(app_data: &Path) -> PathBuf {
    app_data.join("overlays")
}

/// Run overlays belong to one process. Any left on disk at startup are from a crash: remove them.
pub fn sweep_stale_runs(app_data: &Path) {
    let Ok(entries) = std::fs::read_dir(dir(app_data)) else { return };
    for e in entries.flatten() {
        let name = e.file_name();
        if name.to_string_lossy().starts_with("run-") {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

pub fn workspace_path(app_data: &Path, workspace_id: &str) -> Result<PathBuf, String> {
    Ok(dir(app_data).join(format!("ws-{}.yml", safe_key(workspace_id)?)))
}

pub fn run_path(app_data: &Path, run_key: &str) -> Result<PathBuf, String> {
    Ok(dir(app_data).join(format!("run-{}.yml", safe_key(run_key)?)))
}

fn safe_key(k: &str) -> Result<&str, String> {
    if !k.is_empty() && k.len() <= 128 && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        Ok(k)
    } else {
        Err(format!("invalid overlay key {k:?}"))
    }
}

/// omp merges the overlays in order. Planning can narrow a workspace grant, but its
/// prompt must never replace a denial. Keep restrictions last, including on live updates.
pub fn write_workspace(data: &Path, id: &str, rules: &BTreeMap<String, Policy>) -> Result<(PathBuf, PathBuf), String> {
    let grants = workspace_path(data, id)?;
    let restrictions = grants.with_extension("restrictions.yml");
    let mut allow = BTreeMap::new();
    let mut require = BTreeMap::new();
    for (tool, policy) in rules {
        if *policy == Policy::Allow {
            allow.insert(tool, policy);
        } else {
            require.insert(tool.as_str(), *policy);
        }
    }
    // 19.9's single media key covers more than either legacy tool. Ask afresh rather
    // than extending a grant or silently losing a restriction. Never edit stored rules.
    if ["generate_image", "tts"].iter().any(|tool| rules.contains_key(*tool)) && !rules.contains_key("media") {
        require.insert("media", Policy::Prompt);
    }
    write_atomic(&grants, &serde_json::json!({ "tools": { "approval": allow } }).to_string())?;
    write_atomic(&restrictions, &serde_json::json!({ "tools": { "approval": require } }).to_string())?;
    Ok((grants, restrictions))
}

/// Per-session mode, loaded between the workspace grants and restrictions.
/// While planning, Full access is clamped to Write and executable tools are prompted.
/// `task.structured` is on so omp's reviewers report findings through `yield`, as data ompi
/// draws (plans/W17-review.md, W17.D8); off, they report in free text.
/// `tools.intentTracing` is on so each call comes with a sentence of what it is for, which its
/// row says (plans/W32-work-rows.md W32.D2): omp turns it on by itself only in its terminal.
/// `browser`: the user allowed it for this session, which omp's own card doesn't offer for it.
/// Planning still asks.
pub fn run_body(scope: Scope, planning: bool, browser: bool) -> String {
    let mode = if planning && scope == Scope::Yolo { Scope::Write } else { scope };
    let mut tools = serde_json::json!({ "approvalMode": mode, "intentTracing": true });
    if planning {
        let gated: BTreeMap<&str, Policy> = PLAN_GATED_TOOLS.iter().map(|t| (*t, Policy::Prompt)).collect();
        tools["approval"] = serde_json::to_value(gated).expect("map serializes");
    } else if browser {
        tools["approval"] = serde_json::json!({ "browser": Policy::Allow });
    }
    // The recap turns omp's idle scheduler on, which also compacts when idle: off, as ompi's
    // sessions have always been (plans/W35-empty-composer.md, W35.D5). A goal goes on by itself
    // only in the run modes `goal.continuationModes` lists (plans/W43-modes.md, W43.D1).
    serde_json::json!({
        "tools": tools,
        "task": { "structured": true },
        "compaction": { "idleEnabled": false },
        "goal": { "continuationModes": ["interactive", "rpc"] },
    })
    .to_string()
}

/// Write via a temp file + rename so omp never reads a half-written overlay.
pub fn write_atomic(path: &Path, body: &str) -> Result<(), String> {
    let parent = path.parent().ok_or("overlay path has no parent")?;
    std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    // Unique per write: two sessions of one workspace may rewrite its overlay at the same time.
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp = path.with_extension(format!("yml.{}-{n}.tmp", std::process::id()));
    std::fs::write(&tmp, body).map_err(|e| format!("{}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("{}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_session_can_allow_the_browser_but_planning_asks() {
        let approval = |planning, browser| serde_json::from_str::<serde_json::Value>(&run_body(Scope::AlwaysAsk, planning, browser)).unwrap()["tools"]["approval"].clone();
        assert_eq!(approval(false, true), serde_json::json!({ "browser": "allow" }));
        assert_eq!(approval(true, true)["browser"], "prompt");
        assert!(approval(false, false).is_null());
    }

    #[test]
    fn planning_clamps_full_access() {
        let v: serde_json::Value = serde_json::from_str(&run_body(Scope::Yolo, true, false)).unwrap();
        assert_eq!(v["tools"]["approvalMode"], "write");
        assert_eq!(v["tools"]["approval"]["eval"], "prompt");
        assert_eq!(v["tools"]["approval"]["media"], "prompt");
        assert!(v["tools"]["approval"].get("bash").is_none(), "an override would prompt `propose` too");
        let v: serde_json::Value = serde_json::from_str(&run_body(Scope::AlwaysAsk, true, false)).unwrap();
        assert_eq!(v["tools"]["approvalMode"], "always-ask", "planning never loosens a stricter scope");
        let v: serde_json::Value = serde_json::from_str(&run_body(Scope::Yolo, false, false)).unwrap();
        assert_eq!(v["tools"]["approvalMode"], "yolo");
        assert!(v["tools"].get("approval").is_none());
        let v: serde_json::Value = serde_json::from_str(&run_body(Scope::AlwaysAskCached, true, false)).unwrap();
        assert_eq!(v["tools"]["approvalMode"], "always-ask-cached", "omp's own name for Ask and remember");
        assert_eq!(v["task"]["structured"], true, "reviewers yield findings as data");
        assert_eq!(v["tools"]["intentTracing"], true, "each call says what it is for");
        assert_eq!(v["compaction"]["idleEnabled"], false, "the recap's scheduler doesn't compact by itself");
        assert_eq!(v["goal"]["continuationModes"], serde_json::json!(["interactive", "rpc"]), "a goal goes on by itself under ompi");
    }

    #[test]
    fn old_media_rules_stay_scoped_and_live_denials_win_over_plan_prompts() {
        let dir = tempfile::tempdir().unwrap();
        let mut rules = BTreeMap::from([("generate_image".into(), Policy::Allow), ("tts".into(), Policy::Deny)]);
        let (before, after) = write_workspace(dir.path(), "work", &rules).unwrap();
        let policies = |p: &Path| serde_json::from_slice::<serde_json::Value>(&std::fs::read(p).unwrap()).unwrap()["tools"]["approval"].clone();
        assert_eq!(policies(&before), serde_json::json!({"generate_image":"allow"}));
        assert_eq!(policies(&after), serde_json::json!({"media":"prompt", "tts":"deny"}));
        rules.insert("media".into(), Policy::Deny);
        write_workspace(dir.path(), "work", &rules).unwrap();
        assert_eq!(policies(&after)["media"], "deny");
        write_workspace(dir.path(), "work", &BTreeMap::new()).unwrap();
        assert_eq!(policies(&after), serde_json::json!({}));
    }

    #[test]
    fn rejects_unsafe_keys() {
        assert!(run_path(Path::new("/x"), "../evil").is_err());
        assert!(workspace_path(Path::new("/x"), "").is_err());
        assert!(run_path(Path::new("/x"), "01a1-33cd_ok").is_ok());
    }
}
