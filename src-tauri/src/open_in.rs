//! Open a folder, never a command or executable supplied by the webview.
use std::path::{Path, PathBuf};

#[cfg(target_os = "macos")]
const EDITORS: &[(&str, &[&str])] = &[
    ("VS Code", &["com.microsoft.VSCode", "com.microsoft.VSCodeInsiders"]),
    ("Zed", &["dev.zed.Zed", "dev.zed.Zed-Preview"]),
    ("Cursor", &["com.todesktop.230313mzl4w4u92"]),
    ("WebStorm", &["com.jetbrains.WebStorm"]),
    ("Rider", &["com.jetbrains.rider"]),
    ("IntelliJ IDEA", &["com.jetbrains.intellij", "com.jetbrains.intellij.ce"]),
    ("PyCharm", &["com.jetbrains.pycharm", "com.jetbrains.pycharm.ce"]),
    ("GoLand", &["com.jetbrains.goland"]),
    ("Sublime Text", &["com.sublimetext.4", "com.sublimetext.3"]),
    ("Xcode", &["com.apple.dt.Xcode"]),
];

#[cfg(windows)]
const EDITORS: &[(&str, &[&str])] = &[
    ("VS Code", &["Microsoft VS Code/Code.exe", "Code.exe"]),
    ("Zed", &["Zed/Zed.exe", "zed.exe"]),
    ("Cursor", &["cursor/Cursor.exe", "Cursor.exe"]),
    ("WebStorm", &["webstorm64.exe"]),
    ("Rider", &["rider64.exe"]),
    ("IntelliJ IDEA", &["idea64.exe"]),
    ("PyCharm", &["pycharm64.exe"]),
    ("GoLand", &["goland64.exe"]),
    ("Sublime Text", &["Sublime Text/sublime_text.exe", "sublime_text.exe"]),
];

#[cfg(not(any(windows, target_os = "macos")))]
const EDITORS: &[(&str, &[&str])] = &[
    ("VS Code", &["code", "code-insiders", "codium"]),
    ("Zed", &["zed", "zeditor"]),
    ("Cursor", &["cursor"]),
    ("WebStorm", &["webstorm"]),
    ("Rider", &["rider"]),
    ("IntelliJ IDEA", &["idea", "intellij-idea-ultimate", "intellij-idea-community"]),
    ("PyCharm", &["pycharm", "pycharm-professional", "pycharm-community"]),
    ("GoLand", &["goland"]),
    ("Sublime Text", &["subl"]),
];

#[cfg(target_os = "macos")]
fn installed() -> impl Fn(&[&str]) -> Option<PathBuf> {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::NSString;
    let workspace = NSWorkspace::sharedWorkspace();
    move |ids| {
        ids.iter().find_map(|id| {
            workspace.URLForApplicationWithBundleIdentifier(&NSString::from_str(id)).map(|_| PathBuf::from(id))
        })
    }
}

#[cfg(not(target_os = "macos"))]
fn installed() -> impl Fn(&[&str]) -> Option<PathBuf> {
    let mut dirs: Vec<_> = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).filter(|p| p.is_absolute()).collect();
    #[cfg(windows)]
    {
        // Standalone JetBrains installs include the version in the directory name. Toolbox
        // defaults to per-user Programs. Never run a shell shim (.cmd) with a project path.
        let programs = std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("Programs"));
        for root in [programs, std::env::var_os("ProgramFiles").map(PathBuf::from)].into_iter().flatten() {
            for parent in [&root, &root.join("JetBrains")] {
                if let Ok(entries) = parent.read_dir() {
                    for entry in entries.flatten() {
                        let folder = entry.file_name().to_string_lossy().to_lowercase();
                        if ["webstorm", "rider", "intellij", "idea", "pycharm", "goland"].iter().any(|name| folder.starts_with(name)) {
                            dirs.push(entry.path().join("bin"));
                        }
                    }
                }
            }
            dirs.push(root);
        }
    }
    #[cfg(unix)]
    if let Some(home) = std::env::home_dir() {
        dirs.push(home.join(".local/bin"));
        dirs.push(home.join(".local/share/JetBrains/Toolbox/scripts"));
    }
    move |names| {
        dirs.iter().flat_map(|dir| names.iter().map(move |name| dir.join(name))).find(|path| {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                path.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
            }
            #[cfg(windows)]
            path.is_file()
        })
    }
}

#[tauri::command]
pub async fn folder_editors() -> Vec<&'static str> {
    let find = installed();
    EDITORS.iter().filter_map(|&(label, names)| find(names).map(|_| label)).collect()
}

fn launch(path: &Path, editor: Option<&str>) -> Result<tokio::process::Command, String> {
    if !path.is_absolute() || !path.is_dir() {
        return Err(format!("Folder not found: {}", path.display()));
    }
    let app = match editor {
        Some(label) => {
            let (_, names) = EDITORS.iter().find(|(name, _)| *name == label).ok_or("Unknown editor")?;
            installed()(names).ok_or_else(|| format!("{label} is not installed"))?
        }
        None => {
            #[cfg(target_os = "macos")]
            let manager = PathBuf::from("com.apple.finder");
            #[cfg(windows)]
            let manager = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows directory not found")?).join("explorer.exe");
            #[cfg(not(any(target_os = "macos", windows)))]
            let manager = PathBuf::from("xdg-open");
            manager
        }
    };
    #[cfg(target_os = "macos")]
    let mut cmd = crate::omp::command("/usr/bin/open");
    #[cfg(target_os = "macos")]
    cmd.arg("-b").arg(app);
    #[cfg(not(target_os = "macos"))]
    let mut cmd = crate::omp::command(app);
    cmd.arg(path);
    Ok(cmd)
}

#[tauri::command]
pub async fn open_folder(path: PathBuf, editor: Option<String>) -> Result<(), String> {
    let mut cmd = launch(&path, editor.as_deref())?;
    #[cfg(target_os = "macos")]
    {
        let output = cmd.output().await.map_err(|e| e.to_string())?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }
    }
    // An editor process can live until the user quits it.
    #[cfg(not(target_os = "macos"))]
    cmd.spawn().map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_apps_and_absolute_folders() {
        let root = std::env::temp_dir();
        assert!(launch(&root, Some("/bin/sh")).is_err());
        assert!(launch(Path::new("."), None).is_err());
        assert!(launch(&std::env::current_exe().unwrap(), None).is_err());
        assert!(launch(&root.join("ompi-nonexistent-project-dir"), None).is_err());
    }

    #[tokio::test]
    async fn folder_is_one_argument_even_with_spaces_and_shell_syntax() {
        let path = std::env::temp_dir().join(format!("ompi & project {}", std::process::id()));
        std::fs::create_dir(&path).unwrap();
        for editor in std::iter::once(None).chain(folder_editors().await.into_iter().map(Some)) {
            let cmd = launch(&path, editor).unwrap();
            assert_eq!(cmd.as_std().get_args().last(), Some(path.as_os_str()));
        }
        std::fs::remove_dir(path).unwrap();
    }
}
