//! A session's artifact folder (`<session stem>/` next to its file): tool output omp saved in
//! full, plans, subagent transcripts, images. Listed and read here, never written.

use crate::sessions::owned_session_file;
use base64::Engine;
use serde::Serialize;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

/// Folders deeper than this are not walked (blob stores nest further).
const MAX_DEPTH: usize = 3;
const MAX_ENTRIES: usize = 2000;
/// Text is returned up to this size, then marked truncated.
const TEXT_CAP: u64 = 512 * 1024;
const IMAGE_CAP: u64 = 8 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Artifact {
    /// Path relative to the artifact folder, `/`-separated.
    pub name: String,
    pub path: String,
    pub size: u64,
    /// Modification time in ms since the epoch.
    pub modified: u64,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Content {
    Text { text: String, truncated: bool },
    Image { mime: String, base64: String },
    Binary { size: u64 },
}

fn folder(agent_dir: &str, file: &str) -> Result<PathBuf, String> {
    Ok(owned_session_file(agent_dir, file)?.with_extension(""))
}

/// Every file in the session's artifact folder, newest first. Hidden files (locks) are skipped.
pub fn list(agent_dir: &str, file: &str) -> Result<Vec<Artifact>, String> {
    let dir = folder(agent_dir, file)?;
    let mut out = Vec::new();
    if dir.is_dir() {
        walk(&dir, &dir, 0, &mut out);
    }
    out.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| a.name.cmp(&b.name)));
    Ok(out)
}

fn walk(root: &Path, dir: &Path, depth: usize, out: &mut Vec<Artifact>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for entry in rd.flatten() {
        if out.len() >= MAX_ENTRIES {
            return;
        }
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            if depth + 1 < MAX_DEPTH {
                walk(root, &path, depth + 1, out);
            }
            continue;
        }
        let rel = path.strip_prefix(root).unwrap_or(&path);
        out.push(Artifact {
            name: rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"),
            path: path.to_string_lossy().into_owned(),
            size: meta.len(),
            modified: meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64),
        });
    }
}

/// Read one artifact by its name from `list`. The name must stay inside the folder.
pub fn read(agent_dir: &str, file: &str, name: &str) -> Result<Content, String> {
    let rel = Path::new(name);
    if name.is_empty() || !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(format!("invalid artifact name {name:?}"));
    }
    let dir = folder(agent_dir, file)?.canonicalize().map_err(|e| format!("artifact folder: {e}"))?;
    let path = dir.join(rel).canonicalize().map_err(|e| format!("{name}: {e}"))?;
    if !path.starts_with(&dir) || !path.is_file() {
        return Err(format!("{name} is not a file in this session's artifacts"));
    }
    let size = path.metadata().map_err(|e| format!("{name}: {e}"))?.len();
    let ext = path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    let mime = match ext.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    };
    if let Some(mime) = mime {
        if size > IMAGE_CAP {
            return Ok(Content::Binary { size });
        }
        let bytes = std::fs::read(&path).map_err(|e| format!("{name}: {e}"))?;
        return Ok(Content::Image { mime: mime.into(), base64: base64::engine::general_purpose::STANDARD.encode(bytes) });
    }
    use std::io::Read;
    let mut bytes = Vec::new();
    std::fs::File::open(&path)
        .and_then(|f| f.take(TEXT_CAP).read_to_end(&mut bytes))
        .map_err(|e| format!("{name}: {e}"))?;
    if bytes.contains(&0) {
        return Ok(Content::Binary { size });
    }
    Ok(Content::Text { text: String::from_utf8_lossy(&bytes).into_owned(), truncated: size > TEXT_CAP })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_and_reads_inside_the_folder_only() {
        let base = std::env::temp_dir().join(format!("ompi-artifacts-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let project = base.join("sessions/-proj");
        let art = project.join("s1");
        std::fs::create_dir_all(art.join("local")).unwrap();
        std::fs::write(project.join("s1.jsonl"), "{}\n").unwrap();
        std::fs::write(project.join("secret.txt"), "no").unwrap();
        std::fs::write(art.join("1.bash.log"), "hello").unwrap();
        std::fs::write(art.join("local/plan.md"), "# Plan").unwrap();
        std::fs::write(art.join(".lock"), "").unwrap();
        std::fs::write(art.join("shot.png"), [0x89, b'P', b'N', b'G']).unwrap();
        std::fs::write(art.join("blob.bin"), [1, 0, 2]).unwrap();
        let agent = base.to_string_lossy().into_owned();
        let file = project.join("s1.jsonl").to_string_lossy().into_owned();

        let mut names: Vec<_> = list(&agent, &file).unwrap().into_iter().map(|a| a.name).collect();
        names.sort();
        assert_eq!(names, ["1.bash.log", "blob.bin", "local/plan.md", "shot.png"]);

        assert_eq!(read(&agent, &file, "local/plan.md").unwrap(), Content::Text { text: "# Plan".into(), truncated: false });
        assert!(matches!(read(&agent, &file, "shot.png").unwrap(), Content::Image { .. }));
        assert_eq!(read(&agent, &file, "blob.bin").unwrap(), Content::Binary { size: 3 });
        assert!(read(&agent, &file, "../secret.txt").is_err());
        assert!(read(&agent, &file, "/etc/hosts").is_err());
        assert!(read(&agent, &file, "local").is_err());
        // Only files in the session store qualify.
        assert!(list(&agent, &project.join("secret.txt").to_string_lossy()).is_err());
        std::fs::remove_dir_all(&base).unwrap();
    }
}
