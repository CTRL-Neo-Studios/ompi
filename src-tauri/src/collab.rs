//! Local hosts, through omp's versioned CLI only. Neither stream is safe to log or return as an error.

use crate::omp;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt};

const FAILED: &str = "failed";
const CHANGED: &str = "changed";
const UNSUPPORTED: &str = "unsupported";
const LIST_BYTES: u64 = 1024 * 1024;
const LINK_BYTES: u64 = 64 * 1024;

type Res<T> = Result<T, &'static str>;

#[derive(Deserialize, Serialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Access {
    View,
    Control,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Room {
    instance_id: String,
    generation: u32,
    session_name: Option<String>,
    cwd: String,
    participants: u32,
    relay_connected: bool,
    access: Access,
}

#[derive(Deserialize)]
struct Listing {
    version: u32,
    hosts: Vec<Room>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Link {
    version: u32,
    instance_id: String,
    generation: u32,
    access: Access,
    url: String,
}

// omp's registry syntax, excluding flags and selectors that could fall back to matching a PID.
fn valid_id(id: &str) -> bool {
    (8..=64).contains(&id.len())
        && !id.starts_with('-')
        && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && (id.starts_with('0') || id.parse::<u32>().is_err())
}

fn rooms(bytes: &[u8]) -> Res<Vec<Room>> {
    let mut list: Listing = serde_json::from_slice(bytes).map_err(|_| FAILED)?;
    if list.version != 1 {
        return Err(UNSUPPORTED);
    }
    for room in &mut list.hosts {
        if !valid_id(&room.instance_id) || room.generation == 0 || room.participants == 0 {
            return Err(FAILED);
        }
        // Names and paths supplied by other processes can contain line breaks and bidi overrides.
        for label in room.session_name.iter_mut().chain(std::iter::once(&mut room.cwd)) {
            label.retain(|c| !c.is_control() && !matches!(c, '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}'));
        }
    }
    Ok(list.hosts)
}

fn checked_link(bytes: &[u8], id: &str, generation: u32, access: Access) -> Res<String> {
    let link: Link = serde_json::from_slice(bytes).map_err(|_| FAILED)?;
    if link.version != 1 {
        return Err(UNSUPPORTED);
    }
    // The CLI lists again. Its generation may no longer be the one the user selected.
    if link.instance_id != id || link.generation != generation || link.access != access {
        return Err(CHANGED);
    }
    if link.url.is_empty() {
        return Err(FAILED);
    }
    // The browser invite parser checks the destination and the actual grant before copying.
    Ok(link.url)
}

pub async fn list(home: Option<&Path>) -> Res<Vec<Room>> {
    rooms(&run(home, &["collab", "list", "--json"], LIST_BYTES).await?)
}

pub async fn link(home: Option<&Path>, id: &str, generation: u32, access: Access) -> Res<String> {
    if !valid_id(id) || generation == 0 {
        return Err(FAILED);
    }
    // Omitting --view requests control. Never fall back to it on error.
    let args: &[&str] = match access {
        Access::View => &["collab", "link", id, "--view", "--json"],
        Access::Control => &["collab", "link", id, "--json"],
    };
    checked_link(&run(home, args, LINK_BYTES).await?, id, generation, access)
}

async fn bounded(stream: impl AsyncRead + Unpin, limit: u64) -> std::io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    stream.take(limit + 1).read_to_end(&mut bytes).await?;
    if bytes.len() as u64 > limit {
        return Err(std::io::ErrorKind::InvalidData.into());
    }
    Ok(bytes)
}

async fn run(home: Option<&Path>, args: &[&str], limit: u64) -> Res<Vec<u8>> {
    let omp = omp::get().await.map_err(|_| FAILED)?;
    if !omp.info.supported {
        return Err(UNSUPPORTED);
    }
    let mut cmd = omp::command(&omp.info.path);
    cmd.args(args).env_clear().envs(&omp.env).env_remove("FORCE_COLOR").env("NO_COLOR", "1");
    if let Some(dir) = home {
        // Only the e2e host supplies this. The registry follows the config root, not the agent dir.
        cmd.env("HOME", dir).env("USERPROFILE", dir).env_remove("PI_CONFIG_DIR");
    }
    let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true).spawn().map_err(|_| FAILED)?;
    let stdout = child.stdout.take().ok_or(FAILED)?;
    let stderr = child.stderr.take().ok_or(FAILED)?;
    let read = async { tokio::try_join!(bounded(stdout, limit), bounded(stderr, 16 * 1024), child.wait()) };
    let Ok(Ok((out, mut err, status))) = tokio::time::timeout(Duration::from_secs(20), read).await else {
        omp::kill(&mut child).await;
        return Err(FAILED);
    };
    if !status.success() {
        err.make_ascii_lowercase();
        return Err(failure(std::str::from_utf8(&err).unwrap_or_default()));
    }
    Ok(out)
}

// omp 19 reports registry failures as text on stderr, even with --json.
fn failure(error: &str) -> &'static str {
    if ["unknown command", "unknown subcommand", "unknown flag", "unknown option", "unrecognized subcommand"].iter().any(|s| error.contains(s)) {
        UNSUPPORTED
    } else if ["no active collab host matches", "matches more than one collab host", "started a new room since it was listed", "does not publish", "did not answer the link request"]
        .iter()
        .any(|s| error.contains(s))
    {
        CHANGED
    } else {
        FAILED
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn listing_projects_only_room_metadata_and_rejects_unknown_protocols() {
        let list = br#"{"version":1,"hosts":[{"instanceId":"host-one","generation":2,"sessionName":"demo\n\u202e","cwd":"/tmp","participants":3,"access":"view","relayConnected":false,"pid":123,"url":"private"}]}"#;
        let value = serde_json::to_value(rooms(list).unwrap()).unwrap();
        assert_eq!(value, json!([{"instanceId":"host-one","generation":2,"sessionName":"demo","cwd":"/tmp","participants":3,"access":"view","relayConnected":false}]));
        assert!(rooms(br#"{"version":1,"hosts":[]}"#).unwrap().is_empty());
        assert!(matches!(rooms(br#"{"version":2,"hosts":[]}"#), Err(UNSUPPORTED)));
        assert!(matches!(rooms(b"private"), Err(FAILED)));
    }

    #[test]
    fn a_link_must_match_the_exact_selection() {
        let reply = br#"{"version":1,"instanceId":"host-one","generation":2,"access":"control","url":"https://example.invalid/#private"}"#;
        assert!(checked_link(reply, "host-one", 2, Access::Control).is_ok());
        assert_eq!(checked_link(reply, "host-two", 2, Access::Control), Err(CHANGED));
        assert_eq!(checked_link(reply, "host-one", 1, Access::Control), Err(CHANGED));
        assert_eq!(checked_link(reply, "host-one", 2, Access::View), Err(CHANGED));
        let newer = br#"{"version":2,"instanceId":"host-one","generation":2,"access":"view","url":"private"}"#;
        assert_eq!(checked_link(newer, "host-one", 2, Access::View), Err(UNSUPPORTED));
        assert_eq!(checked_link(b"private", "host-one", 2, Access::View), Err(FAILED));
    }

    #[test]
    fn no_pid_flag_or_free_form_selector() {
        for id in ["", "12", "12345678", "--version", "room one", "room/path", "room;cmd"] {
            assert!(!valid_id(id));
        }
        assert!(valid_id("1234567890123456"));
        assert!(valid_id("0b87ffa247f85a94"));
    }

    #[test]
    fn cli_errors_never_echo_output() {
        assert_eq!(failure("error: no active collab host matches host-one"), CHANGED);
        assert_eq!(failure("error: host host-one does not publish control access"), CHANGED);
        assert_eq!(failure("error: unknown command collab"), UNSUPPORTED);
        assert_eq!(failure("error: unreadable directory: private"), FAILED);
    }

    #[tokio::test]
    async fn oversized_output_is_not_accepted_as_a_valid_prefix() {
        assert_eq!(bounded(&b"[]"[..], 2).await.unwrap(), b"[]");
        assert!(bounded(&b"[] "[..], 2).await.is_err());
    }
}
