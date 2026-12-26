//! A lease query includes the process asking. Match a local writer by its actual session id
//! first; never treat an arbitrary held lease as ours, or a probe as a reservation.
use crate::host::Host;
use crate::{omp, sessions};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Arc;
use tokio::sync::OwnedMutexGuard;

#[derive(Debug, Serialize)]
#[serde(tag = "reason", rename_all = "camelCase")]
pub enum Block {
    Here { tab: String, message: String },
    Elsewhere { message: String },
    Interrupted { message: String },
    Unknown { message: String },
}

impl Block {
    pub fn unknown(message: impl Into<String>) -> Self {
        Self::Unknown { message: message.into() }
    }

    fn message(self) -> String {
        match self {
            Self::Here { message, .. } | Self::Elsewhere { message } | Self::Interrupted { message } | Self::Unknown { message } => message,
        }
    }
}

/// Unlike indexing, opening only needs the header. Never take an id from a filename or a title.
pub fn identity(agent: &str, file: &str, expected: Option<&str>) -> Result<String, Block> {
    let path = sessions::owned_session_file(agent, file).map_err(Block::unknown)?;
    let id = sessions::session_id(&path)
        .filter(|s| !s.is_empty() && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_')))
        .ok_or_else(|| Block::unknown("The saved file has no valid session ID."))?;
    if expected.is_some_and(|want| want != id) {
        return Err(Block::unknown("A different session now occupies this file. Open the saved session from its current location."));
    }
    Ok(id)
}

#[derive(Deserialize)]
struct Leases {
    held: Vec<String>,
    unknown: Vec<String>,
}

fn lease(id: &str, answer: &str) -> Result<bool, Block> {
    let leases: Leases = serde_json::from_str(answer).map_err(|_| Block::unknown("omp didn't return a lease report."))?;
    if !leases.unknown.is_empty() || leases.held.iter().any(|other| other != id) {
        return Err(Block::unknown("omp couldn't determine who holds this session."));
    }
    Ok(!leases.held.is_empty())
}

pub async fn free(host: &Host, omp: &omp::Omp, id: &str) -> Result<(), Block> {
    if let Some(tab) = host.owner(id) {
        return Err(Block::Here { tab, message: "This session is already open in ompi.".into() });
    }
    let out = omp::exec(Path::new(&omp.info.path), &["session", "lease", "--json", "--", id], &omp.env, None, None).await.map_err(Block::unknown)?;
    if !out.ok {
        return Err(Block::unknown(format!("omp couldn't check this session's lease. {}", out.stderr.trim())));
    }
    if lease(id, &out.stdout)? {
        return Err(Block::Elsewhere { message: "Another omp process holds this session. Close it there before writing here.".into() });
    }
    Ok(())
}

/// Merely starting rpc-ui writes session_activation. Don't age interrupted subagents out of
/// omp's recovery window just to show history.
pub fn protect_tools(file: &str) -> Result<(), Block> {
    if sessions::interrupted_tools(Path::new(file)) {
        return Err(Block::Interrupted { message: "Opening for chat can prevent omp from restoring interrupted subagents.".into() });
    }
    Ok(())
}

/// Detect a race with another writer, including omp opening a continuation copy rather than
/// reporting an error. A held lease alone cannot distinguish those cases.
pub async fn verify(host: &Host, handle: u64, file: &str, id: &str) -> Result<Box<serde_json::value::RawValue>, Block> {
    let state_reply = host.request(handle, r#"{"type":"get_state"}"#.into()).await.map_err(Block::unknown)?;
    let state = crate::host::session_identity(&state_reply).ok_or_else(|| Block::unknown("Invalid session state."))?;
    let actual = state.session_file.and_then(|p| std::fs::canonicalize(p).ok());
    if state.session_id.as_deref() != Some(id) || actual.is_none() || actual != std::fs::canonicalize(file).ok() {
        return Err(Block::unknown("omp didn't open the selected session. It may have moved or been claimed elsewhere. No work was resumed."));
    }
    let cmd = serde_json::json!({"type":"get_session_lease", "sessionIds":[id]});
    let raw = host.request(handle, cmd.to_string()).await.map_err(Block::unknown)?;
    #[derive(Deserialize)]
    struct Reply<'a> {
        success: bool,
        #[serde(borrow)]
        data: &'a serde_json::value::RawValue,
    }
    let reply: Reply<'_> = serde_json::from_str(raw.get()).map_err(|_| Block::unknown("omp didn't confirm ownership."))?;
    if !reply.success || !lease(id, reply.data.get())? {
        return Err(Block::unknown("omp didn't confirm ownership."));
    }
    Ok(state_reply)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Duplicate {
    file: String,
    id: String,
    handle: Option<u64>,
    modified_ms: Option<u64>,
}

pub(crate) struct CopyCheck {
    source: Duplicate,
    saved: Arc<sessions::CopySnapshot>,
    _source: OwnedMutexGuard<()>,
    _target: OwnedMutexGuard<()>,
    _writer: Option<OwnedMutexGuard<()>>,
}

fn fresh_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().enumerate().all(|(i, c)| match i {
        8 | 13 | 18 | 23 => c == b'-',
        14 => c == b'4',
        19 => matches!(c, b'8' | b'9' | b'a' | b'b'),
        _ => c.is_ascii_hexdigit() && !c.is_ascii_uppercase(),
    })
}

impl Duplicate {
    pub async fn prepare(self, host: &Host, omp: &omp::Omp, key: &str, cwd: &str) -> Result<CopyCheck, String> {
        if omp::parse_version(&omp.info.version).is_none_or(|v| v < [19, 4, 5]) {
            return Err("Duplicate session needs omp 19.4.5 or later.".into());
        }
        if !fresh_id(key) || key == self.id || host.owner(key).is_some() {
            return Err("A copy needs a new session ID.".into());
        }
        if !Path::new(&self.file).is_absolute() {
            return Err("Select the exact saved session file to duplicate.".into());
        }
        let agent = &omp.info.agent_dir;
        let id = identity(agent, &self.file, Some(&self.id)).map_err(Block::message)?;
        let source = host.try_reserve(&id)?;
        let target = host.try_reserve(key)?;
        let writer = self.handle.map(|h| host.hold_idle(h)).transpose()?;
        if let Some(path) = sessions::copy_file(agent, key) {
            return Err(format!("Copy {key} already exists at {}. No new copy was created.", path.display()));
        }
        let path = sessions::owned_session_file(agent, &self.file)?;
        let cwd = cwd.to_owned();
        let modified = self.modified_ms;
        let saved = tokio::task::spawn_blocking(move || {
            if sessions::interrupted_tools(&path) {
                return Err("This session has interrupted tools. Resolve them before duplicating it.".into());
            }
            sessions::copy_snapshot(path, &id, &cwd, modified)
        }).await.map_err(|e| e.to_string())??;
        let check = CopyCheck { source: self, saved: Arc::new(saved), _source: source, _target: target, _writer: writer };
        check.check_source(host, omp).await?;
        Ok(check)
    }
}

impl CopyCheck {
    pub fn file(&self) -> &str {
        &self.source.file
    }

    async fn check_source(&self, host: &Host, omp: &omp::Omp) -> Result<(), String> {
        let s = &self.source;
        if let Some(h) = s.handle {
            idle_writer(host, h, &s.file, &s.id, &self.saved.last, &self.saved.leaf, self.saved.model.as_deref()).await?;
        } else {
            free(host, omp, &s.id).await.map_err(Block::message)?;
        }
        self.saved.unchanged(&s.file, &s.id)
    }

    pub async fn finish(&self, host: &Host, omp: &omp::Omp, handle: u64, key: &str) -> Result<(), String> {
        let file = host.status(handle).and_then(|s| s.session_file).ok_or("omp didn't identify the copy.")?;
        let path = sessions::owned_session_file(&omp.info.agent_dir, &file)?;
        let (saved, parent, id) = (self.saved.clone(), self.source.id.clone(), key.to_owned());
        let leaf = tokio::task::spawn_blocking(move || saved.verify_copy(&path, &id, &parent)).await.map_err(|e| e.to_string())??;
        idle_writer(host, handle, &file, key, &leaf, &leaf, self.saved.model.as_deref()).await?;
        self.check_source(host, omp).await
    }
}

pub(crate) fn copy_error(agent: &str, key: &str, error: String) -> String {
    match sessions::copy_file(agent, key) {
        Some(path) => format!("A copy was created but may be incomplete: {key} at {}. {error}", path.display()),
        None => format!("Couldn't open the copy. No saved copy was found for {key}. {error}"),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WriterState {
    is_settled: bool,
    is_streaming: bool,
    is_compacting: bool,
    has_pending_async_work: bool,
    queued_message_count: usize,
    goal: Option<serde::de::IgnoredAny>,
    model: Option<Model>,
}

#[derive(Deserialize)]
struct Model {
    provider: String,
    id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Cursor {
    entries: Vec<serde::de::IgnoredAny>,
    leaf_id: String,
}

#[derive(Deserialize)]
struct Response<T> {
    success: bool,
    data: T,
}

async fn idle_writer(host: &Host, handle: u64, file: &str, id: &str, last: &str, leaf: &str, model: Option<&str>) -> Result<(), String> {
    let raw = verify(host, handle, file, id).await.map_err(Block::message)?;
    check_idle(raw.get(), model)?;
    if !host.status(handle).is_some_and(|s| s.phase == crate::host::Phase::Idle && !s.needs_input) {
        return Err("This session is no longer idle.".into());
    }
    // A bounded cursor read catches both unsaved entries and navigation away from the saved leaf.
    let cmd = serde_json::json!({"type":"get_entries", "since":last});
    let raw = host.request(handle, cmd.to_string()).await?;
    check_position(raw.get(), leaf)
}

fn check_idle(reply: &str, model: Option<&str>) -> Result<(), String> {
    let Response { success, data: state } = serde_json::from_str::<Response<WriterState>>(reply).map_err(|_| "omp couldn't confirm this session is idle.")?;
    if state.goal.is_some() {
        return Err("End the goal before duplicating this session.".into());
    }
    if !success || !state.is_settled || state.is_streaming || state.is_compacting || state.has_pending_async_work || state.queued_message_count != 0 {
        return Err("Wait for this session to finish its pending work before duplicating it.".into());
    }
    if model.is_some_and(|expected| !state.model.is_some_and(|m| expected.split_once('/') == Some((m.provider.as_str(), m.id.as_str())))) {
        return Err("omp couldn't confirm the saved model for this session.".into());
    }
    Ok(())
}

fn check_position(raw: &str, leaf: &str) -> Result<(), String> {
    let reply: Response<Cursor> = serde_json::from_str(raw).map_err(|_| sessions::WRONG_LEAF)?;
    if !reply.success || !reply.data.entries.is_empty() || reply.data.leaf_id != leaf {
        return Err(sessions::WRONG_LEAF.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_copy_requires_a_new_uuid_and_an_idle_writer_at_the_saved_leaf() {
        assert!(fresh_id("3d11b827-abca-4bbb-8aaa-2bf2cde7306d"));
        for bad in ["source", "3d11b827-abca-4bbb-1aaa-2bf2cde7306d", "3d11b827-abca-4bbb-8aaa-2bf2cde7306/"] {
            assert!(!fresh_id(bad));
        }
        let idle = serde_json::json!({"success":true,"data":{
            "isSettled":true,"isStreaming":false,"isCompacting":false,"hasPendingAsyncWork":false,"queuedMessageCount":0,
            "goal":null,"model":{"provider":"p","id":"m"}
        }});
        check_idle(&idle.to_string(), Some("p/m")).unwrap();
        assert!(check_idle(&idle.to_string(), Some("p/different")).is_err());
        for (field, value) in [("isSettled", false.into()), ("isStreaming", true.into()), ("isCompacting", true.into()),
            ("hasPendingAsyncWork", true.into()), ("queuedMessageCount", 1.into()), ("goal", serde_json::json!({"enabled":true}))]
        {
            let mut busy = idle.clone();
            busy["data"][field] = value;
            assert!(check_idle(&busy.to_string(), None).is_err(), "{field}");
        }
        check_position(r#"{"success":true,"data":{"entries":[],"leafId":"last"}}"#, "last").unwrap();
        for bad in [r#"{"success":false}"#, r#"{"success":true,"data":{"entries":[],"leafId":"older"}}"#,
            r#"{"success":true,"data":{"entries":[{"id":"unsaved"}],"leafId":"last"}}"#]
        {
            assert!(check_position(bad, "last").is_err());
        }
    }

    #[test]
    fn unknown_or_malformed_lease_never_means_free() {
        assert!(!lease("s", r#"{"held":[],"unknown":[]}"#).unwrap());
        assert!(lease("s", r#"{"held":["s"],"unknown":[]}"#).unwrap());
        for bad in [r#"{"held":[],"unknown":["s"]}"#, r#"{"held":["other"],"unknown":[]}"#, r#"{"held":[]}"#, "not JSON"] {
            assert!(lease("s", bad).is_err());
        }
    }
}
