//! Unsent messages (plans/W77-composer-drafts-and-tray.md §3): one JSON file per draft in
//! `<app data>/drafts/`, its pictures beside it, so a killed ompi loses at most the last pause and
//! one bad file loses one draft. The page owns what a draft holds (`app/utils/drafts.ts`).

use crate::overlays::write_atomic;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// A picture no draft names is kept this long: its draft may be about to be written.
const ORPHAN: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Serialize)]
pub struct Loaded {
    /// Each draft's JSON, as it was saved.
    drafts: Vec<String>,
    /// Files that couldn't be read; left as they are.
    unread: usize,
}

fn dir(data: &Path) -> PathBuf {
    data.join("drafts")
}

/// Ids are the page's UUIDs. Nothing else may name a file here.
fn file(data: &Path, id: &str, ext: &str) -> Result<PathBuf, String> {
    if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err("not a draft's id".into());
    }
    Ok(dir(data).join(format!("{id}.{ext}")))
}

/// Drafts are plain text: only this user may read the folder.
fn private(data: &Path) -> Result<(), String> {
    let dir = dir(data);
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    Ok(())
}

/// Every saved draft. Also clears half-written files and pictures no draft names any more.
pub fn load(data: &Path) -> Result<Loaded, String> {
    let entries = match std::fs::read_dir(dir(data)) {
        Ok(d) => d,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Loaded { drafts: vec![], unread: 0 }),
        Err(e) => return Err(format!("{}: {e}", dir(data).display())),
    };
    let (mut out, mut pictures) = (Loaded { drafts: vec![], unread: 0 }, vec![]);
    for path in entries.flatten().map(|e| e.path()) {
        match path.extension().and_then(|e| e.to_str()) {
            Some("json") => match std::fs::read_to_string(&path) {
                Ok(body) => out.drafts.push(body),
                Err(e) => {
                    log::error!("{}: {e}", path.display());
                    out.unread += 1;
                }
            },
            Some("picture") => pictures.push(path),
            Some("tmp") => drop(std::fs::remove_file(&path)),
            _ => {}
        }
    }
    // With a draft unread, any picture may be its.
    if out.unread == 0 {
        for path in pictures {
            let named = path.file_stem().and_then(|s| s.to_str()).is_some_and(|id| out.drafts.iter().any(|d| d.contains(id)));
            let old = path.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age > ORPHAN);
            if !named && old {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
    Ok(out)
}

/// Save a draft, or remove it (`None`).
pub fn write(data: &Path, id: &str, body: Option<&str>) -> Result<(), String> {
    let path = file(data, id, "json")?;
    match body {
        Some(body) => {
            private(data)?;
            write_atomic(&path, body)
        }
        None => remove(&path),
    }
}

pub fn write_picture(data: &Path, id: &str, base64: Option<&str>) -> Result<(), String> {
    let path = file(data, id, "picture")?;
    let Some(base64) = base64 else { return remove(&path) };
    let bytes = STANDARD.decode(base64).map_err(|_| "not a picture")?;
    private(data)?;
    std::fs::write(&path, bytes).map_err(|e| format!("{}: {e}", path.display()))
}

pub fn picture(data: &Path, id: &str) -> Result<String, String> {
    let path = file(data, id, "picture")?;
    std::fs::read(&path).map(|b| STANDARD.encode(b)).map_err(|e| format!("couldn't read a draft's picture: {e}"))
}

/// Bytes every draft and picture takes.
pub fn bytes(data: &Path) -> u64 {
    crate::ompcfg::dir_bytes(&[dir(data).to_string_lossy().into_owned()])
}

/// Delete every saved draft and picture, readable or not.
pub fn clear(data: &Path) -> Result<(), String> {
    match std::fs::remove_dir_all(dir(data)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("{}: {e}", dir(data).display())),
        _ => Ok(()),
    }
}

fn remove(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("{}: {e}", path.display())),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "11111111-1111-4111-8111-111111111111";
    const B: &str = "22222222-2222-4222-8222-222222222222";

    #[test]
    fn a_draft_and_its_picture_come_back_and_go() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        assert!(load(data).unwrap().drafts.is_empty(), "no folder yet");
        write_picture(data, B, Some("aGVsbG8=")).unwrap();
        write(data, A, Some(&format!(r#"{{"text":"one","image":"{B}"}}"#))).unwrap();
        write(data, A, Some(&format!(r#"{{"text":"two","image":"{B}"}}"#))).unwrap();
        // What a killed write leaves behind.
        std::fs::write(dir(data).join("x.yml.1-0.tmp"), "{").unwrap();
        let loaded = load(data).unwrap();
        assert_eq!(loaded.drafts.len(), 1);
        assert!(loaded.drafts[0].contains("two"));
        assert_eq!(std::fs::read_dir(dir(data)).unwrap().count(), 2, "the half-written file is gone");
        assert_eq!(picture(data, B).unwrap(), "aGVsbG8=");
        assert!(bytes(data) > 5);
        write(data, A, None).unwrap();
        write(data, A, None).unwrap();
        assert!(load(data).unwrap().drafts.is_empty());
        assert!(picture(data, B).is_ok(), "a new picture waits for its draft");
        clear(data).unwrap();
        clear(data).unwrap();
        assert!(picture(data, B).is_err());
    }

    #[test]
    fn an_old_picture_no_draft_names_is_cleared_unless_a_draft_is_unread() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        write_picture(data, B, Some("aGVsbG8=")).unwrap();
        let path = file(data, B, "picture").unwrap();
        let old = std::time::SystemTime::now() - ORPHAN * 2;
        std::fs::File::options().write(true).open(&path).unwrap().set_modified(old).unwrap();
        let bad = file(data, A, "json").unwrap();
        std::fs::write(&bad, [0xff, 0xfe]).unwrap();
        assert_eq!(load(data).unwrap().unread, 1);
        assert!(path.exists());
        std::fs::remove_file(&bad).unwrap();
        load(data).unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn only_an_id_names_a_file() {
        let tmp = tempfile::tempdir().unwrap();
        for id in ["", "../../etc/passwd", "11111111-1111-4111-8111-11111111111/", "11111111-1111-4111-8111-1111111111112"] {
            assert!(write(tmp.path(), id, Some("x")).is_err(), "{id}");
            assert!(picture(tmp.path(), id).is_err(), "{id}");
        }
    }
}
