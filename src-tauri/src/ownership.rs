//! A lease query includes the process asking. Match a local writer by its actual session id
//! first; never treat an arbitrary held lease as ours, or a probe as a reservation.
use crate::host::Host;
use crate::{omp, sessions};
use serde::{Deserialize, Serialize};
use std::path::Path;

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
pub async fn verify(host: &Host, handle: u64, file: &str, id: &str) -> Result<(), Block> {
    let raw = host.request(handle, r#"{"type":"get_state"}"#.into()).await.map_err(Block::unknown)?;
    let state = crate::host::session_identity(&raw).ok_or_else(|| Block::unknown("Invalid session state."))?;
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
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_or_malformed_lease_never_means_free() {
        assert!(!lease("s", r#"{"held":[],"unknown":[]}"#).unwrap());
        assert!(lease("s", r#"{"held":["s"],"unknown":[]}"#).unwrap());
        for bad in [r#"{"held":[],"unknown":["s"]}"#, r#"{"held":["other"],"unknown":[]}"#, r#"{"held":[]}"#, "not JSON"] {
            assert!(lease("s", bad).is_err());
        }
    }
}
