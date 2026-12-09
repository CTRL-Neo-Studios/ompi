//! Conversations without a project (plans/W23-no-project.md): each runs omp in an empty folder of
//! its own under `<app data>/no-project/`, made when it starts and removed with it. Nothing here
//! touches a path outside that folder.

use std::path::{Path, PathBuf};

/// Where the conversations' folders live, made if missing. Not canonicalized: omp records a
/// session's folder without macOS's `/private` (probe, W23.0), and the app data folder has none.
/// Rebuilt from its parts, so a `T//x` (`$TMPDIR` ends in `/`) reads as omp writes it.
pub fn root(app_data: &Path) -> Result<PathBuf, String> {
    let dir: PathBuf = app_data.join("no-project").components().collect();
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    Ok(dir)
}

/// A new empty folder for one conversation.
pub fn create(app_data: &Path) -> Result<PathBuf, String> {
    let root = root(app_data)?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    // A counter besides the clock: two conversations started in the same millisecond.
    static SEQ: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dir = root.join(format!("{stamp:x}-{n}"));
    std::fs::create_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    Ok(dir)
}

/// The folder a path names if it is one conversation's: directly inside the root.
fn owned(app_data: &Path, path: &str) -> Result<PathBuf, String> {
    let root = root(app_data)?;
    let p = Path::new(path);
    let inside = p.parent() == Some(root.as_path()) && p.file_name().is_some_and(|n| n != "." && n != "..");
    if inside { Ok(p.to_path_buf()) } else { Err(format!("{path} is not a conversation's folder")) }
}

/// Whether `cwd` is a conversation's folder (or inside one).
pub fn contains(app_data: &Path, cwd: &str) -> bool {
    root(app_data).is_ok_and(|r| Path::new(cwd).starts_with(r))
}

/// A conversation's folder again, for one whose folder went missing: omp starts in it.
pub fn ensure(app_data: &Path, cwd: &str) -> Result<(), String> {
    if contains(app_data, cwd) && !Path::new(cwd).exists() {
        std::fs::create_dir_all(cwd).map_err(|e| format!("{cwd}: {e}"))?;
    }
    Ok(())
}

/// Files omp left in a conversation's folder, for the question before it is deleted.
pub fn files(app_data: &Path, path: &str) -> Result<usize, String> {
    fn count(dir: &Path) -> usize {
        std::fs::read_dir(dir).map(|it| it.flatten().map(|e| if e.file_type().is_ok_and(|t| t.is_dir()) { count(&e.path()) } else { 1 }).sum()).unwrap_or(0)
    }
    Ok(count(&owned(app_data, path)?))
}

/// Remove a conversation's folder and what is in it.
pub fn remove(app_data: &Path, path: &str) -> Result<(), String> {
    let dir = owned(app_data, path)?;
    match std::fs::remove_dir_all(&dir) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("{}: {e}", dir.display())),
        _ => Ok(()),
    }
}

/// At startup: remove the empty folders of conversations never sent a message. They have no
/// session to list them, and a view is never restored without its session file.
pub fn sweep_empty(app_data: &Path) {
    let Ok(root) = root(app_data) else { return };
    let Ok(entries) = std::fs::read_dir(&root) else { return };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() && std::fs::read_dir(&p).is_ok_and(|mut d| d.next().is_none()) {
            let _ = std::fs::remove_dir(&p);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folders_are_made_counted_and_removed_only_inside_the_root() {
        let data = std::env::temp_dir().join(format!("ompi-noproject-{}", std::process::id()));
        let a = create(&data).unwrap();
        let b = create(&data).unwrap();
        assert_ne!(a, b);
        assert!(contains(&data, a.to_str().unwrap()));
        assert!(!contains(&data, data.to_str().unwrap()));
        std::fs::create_dir_all(a.join("sub")).unwrap();
        std::fs::write(a.join("sub/x.txt"), "x").unwrap();
        std::fs::write(a.join("y.txt"), "y").unwrap();
        assert_eq!(files(&data, a.to_str().unwrap()).unwrap(), 2);
        // Never the root, nor anything outside or below it.
        assert!(remove(&data, root(&data).unwrap().to_str().unwrap()).is_err());
        assert!(remove(&data, a.join("sub").to_str().unwrap()).is_err());
        assert!(remove(&data, data.to_str().unwrap()).is_err());
        assert!(remove(&data, &format!("{}/../x", root(&data).unwrap().display())).is_err());
        remove(&data, a.to_str().unwrap()).unwrap();
        assert!(!a.exists());
        // A missing folder comes back; an empty one goes at startup.
        ensure(&data, a.to_str().unwrap()).unwrap();
        assert!(a.exists());
        sweep_empty(&data);
        assert!(!a.exists() && !b.exists());
        std::fs::remove_dir_all(&data).unwrap();
    }
}
