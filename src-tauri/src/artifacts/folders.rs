//! W86. Paths in messages are immutable. A move records exactly which completed calls went
//! with the file, so a later write to the same URL starts an independent history.
use super::{artifact_name, modified_ms, owned_session_file, put, Artifact, History, ARTIFACTS, COMMENTS, USER_VERSIONS};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

pub(super) static MUTATION: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
const JOURNAL: &str = ".ompi/artifact-moves.json";

#[derive(Serialize, Default)]
pub struct Catalog {
    folders: Vec<String>,
    pub(super) files: Vec<Artifact>,
    pub(super) history: Vec<History>,
}

#[derive(Serialize, Deserialize)]
pub struct Move {
    from: String,
    to: String,
    at: u64,
    // An edit can target several artifacts, so the path must also match.
    calls: BTreeSet<String>,
}

fn under<'a>(name: &'a str, from: &str) -> Option<&'a str> {
    name.strip_prefix(from).filter(|rest| rest.is_empty() || rest.starts_with('/'))
}

pub(super) fn resolve(moves: &[Move], name: &mut String, call: &str) {
    for m in moves {
        if m.calls.contains(call) && under(name, &m.from).is_some() {
            name.replace_range(..m.from.len(), &m.to);
        }
    }
}

fn validate(name: &str) -> Result<(), String> {
    artifact_name(name).map(|_| ()).ok_or_else(|| format!("Invalid artifact path: {name:?}"))
}

pub(super) fn linked(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 { return true; } // Junction or other reparse point.
    }
    meta.is_symlink()
}

// The session file is already owned. Its sibling directory and every component below it,
// including metadata and not-yet-created destinations, must not redirect the operation.
pub(super) fn checked(root: &Path, path: PathBuf) -> Result<PathBuf, String> {
    let mut current = root.to_owned();
    let tail = path.strip_prefix(root).map_err(|_| "Outside the session folder")?;
    for part in std::iter::once(None).chain(tail.components().map(Some)) {
        if let Some(c) = part {
            if !matches!(c, std::path::Component::Normal(_)) { return Err("Invalid path component".into()); }
            current.push(c);
        }
        match fs::symlink_metadata(&current) {
            Ok(meta) if linked(&meta) => return Err(format!("Refusing a link: {}", current.display())),
            Ok(_) => (),
            Err(e) if e.kind() == ErrorKind::NotFound => break,
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(path)
}

pub(super) fn sidecar(root: &Path, name: &str, comments: bool) -> Result<PathBuf, String> {
    validate(name)?;
    let mut path = root.to_owned();
    if let Some((parents, leaf)) = name.rsplit_once('/') {
        path.push(if comments { ".ompi/nested-comments" } else { ".ompi/nested-versions" });
        for parent in parents.split('/') { path.push(format!("{parent}.dir")); }
        path.push(if comments { format!("{leaf}.jsonl") } else { format!("{leaf}.runs") });
    } else {
        path.push(if comments { COMMENTS } else { USER_VERSIONS });
        path.push(if comments { format!("{name}.jsonl") } else { name.to_owned() });
    }
    checked(root, path)
}

fn scan(root: &Path, folder: &str, recursive: bool) -> Result<Catalog, String> {
    if !folder.is_empty() { validate(folder)?; }
    let base = checked(root, root.join(ARTIFACTS))?;
    let start = checked(root, base.join(folder))?;
    let mut catalog = Catalog::default();
    let mut pending = vec![(start, folder.to_owned())];
    while let Some((dir, prefix)) = pending.pop() {
        let entries = match fs::read_dir(dir) {
            Ok(rd) => rd,
            Err(e) if e.kind() == ErrorKind::NotFound && prefix.is_empty() => continue,
            Err(e) if e.kind() == ErrorKind::NotFound => return Err(format!("Folder not found: {prefix}")),
            Err(e) => return Err(format!("Cannot read {prefix}: {e}")),
        };
        for entry in entries {
            let entry = entry.map_err(|e| e.to_string())?;
            let Ok(leaf) = entry.file_name().into_string() else { continue };
            if artifact_name(&leaf).is_none() { continue; }
            let path = entry.path();
            let meta = entry.metadata().map_err(|e| format!("{leaf}: {e}"))?;
            if linked(&meta) { continue; }
            let name = if prefix.is_empty() { leaf } else { format!("{prefix}/{leaf}") };
            if meta.is_dir() {
                if recursive { pending.push((path, name.clone())); }
                catalog.folders.push(name);
            } else if meta.is_file() {
                catalog.files.push(Artifact {
                    name: format!("{ARTIFACTS}/{name}"), path: path.to_string_lossy().into_owned(),
                    size: meta.len(), modified: modified_ms(&meta),
                });
            }
        }
    }
    catalog.folders.sort();
    Ok(catalog)
}

pub fn catalog(agent: &str, file: &str, folder: &str, search: bool) -> Result<Catalog, String> {
    let session = owned_session_file(agent, file)?;
    let root = session.with_extension("");
    let moves = movements(&root)?;
    let mut catalog = scan(&root, folder, search)?;
    catalog.history = super::histories(&session, &root, &catalog.files, &moves)?;
    Ok(catalog)
}

#[cfg(unix)]
fn rename(from: &Path, to: &Path) -> Result<(), String> {
    use rustix::fs::{renameat_with, RenameFlags, CWD};
    renameat_with(CWD, from, CWD, to, RenameFlags::NOREPLACE).map_err(|e| format!("Could not move to {}: {e}", to.display()))
}

#[cfg(windows)]
fn rename(from: &Path, to: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    let wide = |p: &Path| p.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    // Both buffers are NUL-terminated and live for this call. No REPLACE_EXISTING flag.
    if unsafe { windows_sys::Win32::Storage::FileSystem::MoveFileExW(wide(from).as_ptr(), wide(to).as_ptr(), 0) } == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(())
}

#[derive(Serialize, Deserialize, Default)]
struct Journal {
    moves: Vec<Move>,
    pending: Option<Pending>,
}

#[derive(Serialize, Deserialize)]
struct Pending {
    change: Move,
    // Paths are derived from validated names, never arbitrary destinations from a journal.
    metadata: Vec<(String, bool)>,
    identity: String,
}

fn identity(path: &Path) -> Result<String, String> {
    let meta = path.symlink_metadata().map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(format!("{}:{}", meta.dev(), meta.ino()))
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        Ok(format!("{}:{}", meta.creation_time(), meta.file_size()))
    }
}

fn save(root: &Path, journal: &Journal) -> Result<(), String> {
    let file = checked(root, root.join(JOURNAL))?;
    put(&file, &serde_json::to_string(journal).map_err(|e| e.to_string())?)
}

fn exists(path: &Path) -> Result<bool, String> {
    path.try_exists().map_err(|e| e.to_string())
}

// The exclusive rename of the visible item commits the move. Before it, discard the pending
// record. After it, finish any outstanding sidecars idempotently, even after a restart.
fn recover(root: &Path, mut journal: Journal) -> Result<Journal, String> {
    let Some(pending) = journal.pending.take() else { return Ok(journal) };
    let m = pending.change;
    validate(&m.from)?;
    validate(&m.to)?;
    let from = checked(root, root.join(ARTIFACTS).join(&m.from))?;
    let to = checked(root, root.join(ARTIFACTS).join(&m.to))?;
    if exists(&from)? && identity(&from)? == pending.identity {
        save(root, &journal)?;
        return Ok(journal);
    }
    if exists(&from)? || !exists(&to)? || identity(&to)? != pending.identity {
        return Err(format!("Files changed during the move of {}. Check both locations before retrying.", m.from));
    }
    for (name, comments) in pending.metadata {
        let tail = under(&name, &m.from).ok_or("Invalid move metadata")?;
        let old = sidecar(root, &name, comments)?;
        let new = sidecar(root, &format!("{}{tail}", m.to), comments)?;
        if exists(&old)? {
            rename(&old, &new)?;
        } else if !exists(&new)? {
            return Err(format!("Missing saved data for {name}"));
        }
    }
    journal.moves.push(m);
    save(root, &journal)?;
    Ok(journal)
}

fn load(root: &Path) -> Result<Journal, String> {
    let file = checked(root, root.join(JOURNAL))?;
    let data = match fs::read(file) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Journal::default()),
        other => other.map_err(|e| e.to_string())?,
    };
    let journal: Journal = serde_json::from_slice(&data).map_err(|e| format!("Cannot read artifact moves: {e}"))?;
    for m in &journal.moves {
        validate(&m.from)?;
        validate(&m.to)?;
    }
    recover(root, journal)
}

pub(super) fn recover_pending(root: &Path) -> Result<(), String> {
    load(root).map(|_| ())
}

pub(super) fn movements(root: &Path) -> Result<Vec<Move>, String> {
    let _guard = MUTATION.lock();
    Ok(load(root)?.moves)
}

pub fn moves(agent: &str, file: &str) -> Result<Vec<Move>, String> {
    movements(&super::folder(agent, file)?)
}

pub fn organize(agent: &str, file: &str, action: &str, name: &str, destination: Option<&str>) -> Result<Vec<Move>, String> {
    let _guard = MUTATION.lock();
    let session = owned_session_file(agent, file)?;
    let root = session.with_extension("");
    let mut journal = load(&root)?;
    validate(name)?;
    let base = root.join(ARTIFACTS);
    let source = checked(&root, base.join(name))?;
    match action {
        "create" => {
            fs::create_dir_all(&base).and_then(|()| fs::create_dir(source)).map_err(|e| format!("Cannot create {name}: {e}"))?;
            return Ok(journal.moves);
        }
        "remove" => {
            fs::remove_dir(source).map_err(|e| format!("Cannot remove {name}. Only empty folders can be removed: {e}"))?;
            return Ok(journal.moves);
        }
        "move" => (),
        _ => return Err("Unknown artifact action".into()),
    }
    let dest = destination.ok_or("Choose a destination")?;
    validate(dest)?;
    if under(dest, name).is_some() { return Err("Choose a different folder outside this one.".into()); }
    let target = checked(&root, base.join(dest))?;
    if exists(&target)? { return Err(format!("{dest} already exists.")); }
    let id = identity(&source)?;
    let names = if source.is_dir() {
        scan(&root, name, true)?.files.into_iter().map(|a| a.name[ARTIFACTS.len()+1..].to_owned()).collect::<Vec<_>>()
    } else {
        if !source.is_file() || source.file_name() != target.file_name() { return Err("Move the file without changing its name.".into()); }
        vec![name.to_owned()]
    };
    let mut metadata = Vec::new();
    for file in names {
        for comments in [true, false] {
            let old = sidecar(&root, &file, comments)?;
            let new = sidecar(&root, &format!("{dest}{}", &file[name.len()..]), comments)?;
            if exists(&new)? { return Err(format!("{dest} already has saved data.")); }
            if exists(&old)? {
                fs::create_dir_all(new.parent().unwrap()).map_err(|e| e.to_string())?;
                metadata.push((file.clone(), comments));
            }
        }
    }
    let calls = super::replay(&session, &root, &journal.moves, &|n| under(n, name).is_some()).into_iter().map(|h| h.id).collect();
    let at = std::time::UNIX_EPOCH.elapsed().map_err(|e| e.to_string())?.as_millis() as u64;
    let change = Move { from: name.into(), to: dest.into(), calls, at };
    journal.pending = Some(Pending { change, metadata, identity: id });
    save(&root, &journal)?;
    if let Err(e) = rename(&source, &target) {
        journal.pending = None;
        save(&root, &journal)?;
        return Err(e);
    }
    Ok(recover(&root, journal)?.moves)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovery_follows_only_a_committed_move_and_never_replaces_a_racing_file() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let base = root.join(ARTIFACTS);
        fs::create_dir_all(base.join("new")).unwrap();
        let old = base.join("a.md");
        let new = base.join("new/a.md");
        fs::write(&old, "old").unwrap();
        let source = sidecar(root, "a.md", true).unwrap();
        let target = sidecar(root, "new/a.md", true).unwrap();
        fs::create_dir_all(source.parent().unwrap()).unwrap();
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        fs::write(&source, "comment").unwrap();
        let journal = Journal {
            moves: Vec::new(),
            pending: Some(Pending {
                change: Move { from: "a.md".into(), to: "new/a.md".into(), at: 0, calls: BTreeSet::new() },
                metadata: vec![("a.md".into(), true)],
                identity: identity(&old).unwrap(),
            }),
        };
        save(root, &journal).unwrap();
        fs::write(&new, "raced").unwrap();
        assert!(rename(&old, &new).is_err());
        assert_eq!(fs::read_to_string(&new).unwrap(), "raced");
        assert!(load(root).unwrap().moves.is_empty());
        assert!(source.exists());
        fs::remove_file(&new).unwrap();
        save(root, &journal).unwrap();
        rename(&old, &new).unwrap();
        assert_eq!(load(root).unwrap().moves.len(), 1);
        assert_eq!(fs::read_to_string(&target).unwrap(), "comment");
        assert!(!source.exists());
        save(root, &journal).unwrap();
        assert_eq!(load(root).unwrap().moves.len(), 1);
        assert_eq!(fs::read_to_string(&new).unwrap(), "old");
    }
}
