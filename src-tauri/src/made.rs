//! Plugins made in Creator Mode (plans/W24-creator-mode.md): a folder each under
//! `<app data>/made-plugins/`, beside ompi's guide (`GUIDE.md`), linked into omp with
//! `omp plugin link` when the user turns one on. Also what any plugin declares under `ompi` in
//! its `package.json`: its views (§3.4).

use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};

const GUIDE: &str = include_str!("../resources/creator-guide.md");

/// The root as ompi writes it and as the file system names it, once known: omp lists a linked
/// plugin by its link in omp's plugins folder, which leads here (W24.0).
static ROOTS: std::sync::OnceLock<(PathBuf, PathBuf)> = std::sync::OnceLock::new();

/// Where made plugins live, made if missing, with the guide as this ompi wrote it. Not
/// canonicalized, as omp's `plugin link` keeps the path it is given (W24.0).
pub fn root(app_data: &Path) -> Result<PathBuf, String> {
    let dir: PathBuf = app_data.join("made-plugins").components().collect();
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let guide = dir.join("GUIDE.md");
    if std::fs::read_to_string(&guide).ok().as_deref() != Some(GUIDE) {
        std::fs::write(&guide, GUIDE).map_err(|e| format!("{}: {e}", guide.display()))?;
    }
    if let Ok(real) = dir.canonicalize() {
        let _ = ROOTS.set((dir.clone(), real));
    }
    Ok(dir)
}

/// The folder, under the root as ompi writes it, of the plugin omp lists at `path`, if it was
/// made here: its folder, links followed, is one in the root.
pub fn made_folder(path: &str) -> Option<String> {
    let (root, real_root) = ROOTS.get()?;
    let real = Path::new(path).canonicalize().ok()?;
    let name = real.file_name()?;
    (real.parent() == Some(real_root.as_path())).then(|| root.join(name).to_string_lossy().into_owned())
}

/// Whether two paths name the same folder, links followed.
fn same(a: &str, b: &str) -> bool {
    matches!((Path::new(a).canonicalize(), Path::new(b).canonicalize()), (Ok(x), Ok(y)) if x == y)
}

/// The plugin folder `path` names, if it is directly inside the root.
fn owned(app_data: &Path, path: &str) -> Result<PathBuf, String> {
    let root = root(app_data)?;
    let p: PathBuf = Path::new(path).components().collect();
    if p.parent() == Some(root.as_path()) && p.is_dir() {
        Ok(p)
    } else {
        Err(format!("{path} is not a plugin folder in {}", root.display()))
    }
}

/// A view a plugin declares: `ompi.views[]` in its `package.json`.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct View {
    pub id: String,
    pub title: String,
    pub icon: Option<String>,
    pub file: String,
}

/// The views a package declares; ones with a bad id or a file outside the folder are left out.
pub fn views(pkg: &Value) -> Vec<View> {
    let id_ok = |s: &str| !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    let file_ok = |f: &str| {
        let lower = f.to_ascii_lowercase();
        (lower.ends_with(".html") || lower.ends_with(".htm")) && Path::new(f).components().all(|c| matches!(c, std::path::Component::Normal(_)))
    };
    pkg.pointer("/ompi/views")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|v| {
            let id = v.get("id")?.as_str()?;
            let file = v.get("file")?.as_str()?;
            (id_ok(id) && file_ok(file)).then(|| View {
                id: id.into(),
                title: v.get("title").and_then(Value::as_str).filter(|t| !t.trim().is_empty()).unwrap_or(id).trim().into(),
                icon: v.get("icon").and_then(Value::as_str).filter(|i| i.starts_with("i-lucide-")).map(String::from),
                file: file.into(),
            })
        })
        .collect()
}

pub fn package(dir: &Path) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(dir.join("package.json")).ok()?).ok()
}

/// What the offer card says about a made plugin (§3.3).
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Made {
    pub name: String,
    pub version: String,
    pub description: Option<String>,
    pub path: String,
    pub extensions: Vec<String>,
    pub skills: Vec<String>,
    pub views: Vec<View>,
    /// Its files, relative, at most `FILES`.
    pub files: Vec<String>,
    pub more_files: usize,
}

const FILES: usize = 40;

pub fn read(app_data: &Path, path: &str) -> Result<Made, String> {
    let dir = owned(app_data, path)?;
    let text = std::fs::read_to_string(dir.join("package.json")).map_err(|_| format!("{} has no package.json", dir.display()))?;
    let pkg: Value = serde_json::from_str(&text).map_err(|e| format!("its package.json isn't valid JSON ({e})"))?;
    let name = pkg.get("name").and_then(Value::as_str).unwrap_or_default();
    if name.is_empty() || name.starts_with('-') {
        return Err("its package.json needs a name".into());
    }
    let manifest = pkg.get("omp").or_else(|| pkg.get("pi"));
    let strings = |v: Option<&Value>| v.and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(String::from).collect::<Vec<_>>();
    let mut skills: Vec<String> = std::fs::read_dir(dir.join("skills")).into_iter().flatten().flatten().filter(|e| e.path().join("SKILL.md").is_file()).map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    skills.sort();
    let mut files = Vec::new();
    walk(&dir, &dir, 0, &mut files);
    files.sort();
    let more_files = files.len().saturating_sub(FILES);
    files.truncate(FILES);
    Ok(Made {
        name: name.into(),
        version: pkg.get("version").and_then(Value::as_str).unwrap_or("0.0.0").into(),
        description: pkg.get("description").and_then(Value::as_str).map(str::trim).filter(|d| !d.is_empty()).map(String::from),
        path: dir.to_string_lossy().into_owned(),
        extensions: strings(manifest.and_then(|m| m.get("extensions"))),
        skills,
        views: views(&pkg),
        files,
        more_files,
    })
}

fn walk(root: &Path, dir: &Path, depth: usize, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        let name = e.file_name();
        if name == "node_modules" || name == ".git" {
            continue;
        }
        if p.is_dir() {
            if depth < 4 {
                walk(root, &p, depth + 1, out);
            }
        } else if let Ok(rel) = p.strip_prefix(root) {
            // With `/` on every system, as the page shows them.
            out.push(rel.to_string_lossy().replace('\\', "/"));
        }
    }
}

/// Remove a made plugin's folder (after omp let go of it).
pub fn remove(app_data: &Path, path: &str) -> Result<(), String> {
    let dir = owned(app_data, path)?;
    std::fs::remove_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))
}

/// Link a made plugin into omp, unless omp already has it from that folder. Returns the list.
pub async fn link(app_data: &Path, path: &str) -> Result<Value, String> {
    let made = read(app_data, path)?;
    let list = crate::plugins::list().await?;
    let linked = list.get("npm").and_then(Value::as_array).into_iter().flatten().find(|p| p.get("name").and_then(Value::as_str) == Some(made.name.as_str()));
    match linked {
        Some(p) if p.get("path").and_then(Value::as_str).is_some_and(|listed| same(listed, &made.path)) => Ok(list),
        Some(_) => Err(format!("A plugin named {} is already installed from somewhere else; give this one another name", made.name)),
        None => {
            crate::plugins::run(&["plugin", "link", &made.path, "--json"]).await?;
            crate::plugins::list().await
        }
    }
}

/// The file of view `id` of the plugin in `dir`, inside that folder.
pub fn view_file(dir: &str, id: &str) -> Result<PathBuf, String> {
    let dir = Path::new(dir);
    let pkg = package(dir).ok_or_else(|| format!("{} has no readable package.json", dir.display()))?;
    let v = views(&pkg).into_iter().find(|v| v.id == id).ok_or_else(|| format!("no view {id} in {}", dir.display()))?;
    let file = dir.join(&v.file);
    let (real_dir, real_file) = (dir.canonicalize().map_err(|e| e.to_string())?, file.canonicalize().map_err(|e| format!("{}: {e}", file.display()))?);
    if real_file.starts_with(&real_dir) { Ok(real_file) } else { Err(format!("{} is outside its plugin", v.file)) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn views_keep_only_safe_ids_and_files() {
        let pkg = json!({ "ompi": { "views": [
            { "id": "board", "title": "Board", "icon": "i-lucide-kanban", "file": "board.html" },
            { "id": "Bad Id", "file": "x.html" },
            { "id": "up", "file": "../x.html" },
            { "id": "abs", "file": "/etc/x.html" },
            { "id": "js", "file": "x.js" },
            { "id": "plain", "file": "views/p.htm", "icon": "javascript:x" },
        ] } });
        let v = views(&pkg);
        assert_eq!(v.iter().map(|v| v.id.as_str()).collect::<Vec<_>>(), ["board", "plain"]);
        assert_eq!(v[1].title, "plain");
        assert_eq!(v[1].icon, None);
        assert!(views(&json!({})).is_empty());
    }

    #[test]
    fn a_made_plugin_is_read_and_removed_only_inside_the_root() {
        let data = std::env::temp_dir().join(format!("ompi-made-{}", std::process::id()));
        let root = root(&data).unwrap();
        assert!(root.join("GUIDE.md").is_file());
        let dir = root.join("coin");
        std::fs::create_dir_all(dir.join("skills/flip")).unwrap();
        std::fs::write(dir.join("skills/flip/SKILL.md"), "x").unwrap();
        std::fs::write(dir.join("index.ts"), "x").unwrap();
        std::fs::write(dir.join("v.html"), "<p>v").unwrap();
        std::fs::write(dir.join("package.json"), r#"{"name":"coin","version":"0.1.0","description":" Flips ","omp":{"extensions":["index.ts"]},"ompi":{"views":[{"id":"v","file":"v.html"}]}}"#).unwrap();
        let m = read(&data, dir.to_str().unwrap()).unwrap();
        assert_eq!((m.name.as_str(), m.description.as_deref(), m.extensions.clone(), m.skills.clone()), ("coin", Some("Flips"), vec!["index.ts".to_string()], vec!["flip".to_string()]));
        assert_eq!(m.files, ["index.ts", "package.json", "skills/flip/SKILL.md", "v.html"]);
        // omp lists a linked plugin by its link; it leads back to the folder as ompi names it.
        let link = data.join("node_modules-coin");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&dir, &link).unwrap();
        // A junction: a symbolic link needs Developer Mode on Windows.
        #[cfg(windows)]
        assert!(std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(&link).arg(&dir).output().unwrap().status.success());
        assert_eq!(made_folder(link.to_str().unwrap()).as_deref(), Some(dir.to_str().unwrap()));
        assert!(same(link.to_str().unwrap(), dir.to_str().unwrap()));
        assert_eq!(made_folder(data.to_str().unwrap()), None);
        assert_eq!(view_file(dir.to_str().unwrap(), "v").unwrap(), dir.join("v.html").canonicalize().unwrap());
        assert!(view_file(dir.to_str().unwrap(), "nope").is_err());
        // Never the root, the guide, a folder below a plugin, or anything outside.
        for bad in [root.clone(), root.join("GUIDE.md"), dir.join("skills"), data.clone(), root.join("../x")] {
            assert!(read(&data, bad.to_str().unwrap()).is_err(), "{bad:?}");
            assert!(remove(&data, bad.to_str().unwrap()).is_err(), "{bad:?}");
        }
        remove(&data, dir.to_str().unwrap()).unwrap();
        assert!(!dir.exists() && root.join("GUIDE.md").exists());
        std::fs::remove_dir_all(&data).unwrap();
    }
}
