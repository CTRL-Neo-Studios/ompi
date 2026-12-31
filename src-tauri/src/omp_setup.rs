//! Installing and updating omp for the user (plans/W84-install-omp.md): omp's own installer, and
//! `omp update`. One runs at a time in the whole app; the page asks how it is going, so a reload
//! or a second window sees the same one.

use crate::omp;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, SystemTime};

/// Where omp's installer downloads from; it answers how big the newest omp is.
const BUILDS: &str = "https://build.stencil.so/api/products/omp/latest";
/// What the installer calls its unfinished file, beside the destination.
const PARTIAL: &str = ".omp.download";
/// An unfinished file this old was left behind: the installer gives up on a stalled download
/// after 30 s, so one still being written is newer.
const ABANDONED: Duration = Duration::from_secs(120);

/// `curl … | sh` as omp's page gives it, but failing when the script itself can't be fetched.
#[cfg(unix)]
const INSTALL: &str = r#"exec 2>&1
command -v curl >/dev/null || { echo "omp's installer needs curl, which this computer doesn't have. Install curl, then try again."; exit 1; }
script=$(curl -fsSL --connect-timeout 10 --max-time 60 https://omp.sh/install) || { echo "Couldn't get omp's installer from https://omp.sh."; exit 1; }
printf '%s\n' "$script" | sh"#;
/// Without its progress bar, which slows Windows PowerShell's downloads many times over.
#[cfg(windows)]
const INSTALL: &str = "$ProgressPreference = 'SilentlyContinue'; try { Invoke-RestMethod https://omp.sh/install.ps1 | Invoke-Expression } catch { Write-Output \"$_\"; exit 1 }";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Install,
    Update,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "phase", rename_all = "lowercase")]
pub enum State {
    /// Nothing runs: not started, stopped, or done.
    Idle,
    /// `got` counts the bytes of an install's download; an update doesn't say.
    Running { kind: Kind, got: u64 },
    Failed { kind: Kind, text: String },
}

struct Job {
    state: State,
    pid: Option<u32>,
    stopped: bool,
}

static JOB: Mutex<Job> = Mutex::new(Job { state: State::Idle, pid: None, stopped: false });

#[derive(Serialize)]
pub struct Plan {
    pub dir: String,
    /// `None` when the build service didn't answer.
    pub bytes: Option<u64>,
}

pub fn state() -> State {
    JOB.lock().state.clone()
}

fn running() -> bool {
    matches!(JOB.lock().state, State::Running { .. })
}

/// Where omp will go and how big it is. Also deletes what an install cut off by ompi closing left.
pub async fn plan() -> Result<Plan, String> {
    let dir = install_dir(&omp::login_env().await.unwrap_or_else(|_| std::env::vars().collect())).ok_or("no home folder")?;
    if !running() {
        for p in partials(&dir) {
            let age = p.metadata().and_then(|m| m.modified()).ok().and_then(|t| SystemTime::now().duration_since(t).ok());
            if age.is_some_and(|a| a > ABANDONED) {
                let _ = std::fs::remove_file(p);
            }
        }
    }
    Ok(Plan { dir: dir.to_string_lossy().into_owned(), bytes: size().await })
}

async fn size() -> Option<u64> {
    let os = if cfg!(target_os = "macos") { "macos" } else { std::env::consts::OS };
    let arch = if cfg!(target_arch = "aarch64") { "arm64" } else { std::env::consts::ARCH };
    let client = reqwest::Client::builder().timeout(Duration::from_secs(10)).build().ok()?;
    let body: serde_json::Value = client.get(format!("{BUILDS}/{os}-{arch}?channel=stable")).send().await.ok()?.json().await.ok()?;
    body["file"]["size"].as_u64()
}

/// The installer's own default, which `omp::discover` looks in.
fn install_dir(env: &HashMap<String, String>) -> Option<PathBuf> {
    if cfg!(windows) {
        return env.get("LOCALAPPDATA").map(|d| Path::new(d).join("omp"));
    }
    env.get("HOME").map(|h| Path::new(h).join(".local/bin"))
}

fn partials(dir: &Path) -> Vec<PathBuf> {
    let named = |e: &std::fs::DirEntry| e.file_name().to_string_lossy().starts_with(PARTIAL);
    std::fs::read_dir(dir).map(|d| d.flatten().filter(named).map(|e| e.path()).collect()).unwrap_or_default()
}

/// Start, unless one is running already: then that one goes on.
pub fn start(kind: Kind) {
    {
        let mut job = JOB.lock();
        if matches!(job.state, State::Running { .. }) {
            return;
        }
        *job = Job { state: State::Running { kind, got: 0 }, pid: None, stopped: false };
    }
    tokio::spawn(async move {
        // Its own task, so that a panic ends as a failure instead of "installing" for ever.
        let end = tokio::spawn(work(kind)).await.unwrap_or_else(|e| Err(e.to_string()));
        let mut job = JOB.lock();
        job.pid = None;
        job.state = match end {
            Err(text) if !job.stopped => {
                log::error!("omp {kind:?} failed: {text}");
                State::Failed { kind, text }
            }
            _ => State::Idle,
        };
    });
}

async fn work(kind: Kind) -> Result<(), String> {
    match kind {
        Kind::Install => {
            let mut env = omp::login_env().await.unwrap_or_else(|_| std::env::vars().collect());
            let dir = install_dir(&env).ok_or("no home folder")?;
            env.insert("PI_INSTALL_DIR".into(), dir.to_string_lossy().into_owned());
            #[cfg(unix)]
            let (program, args) = ("sh", ["-c", INSTALL]);
            #[cfg(windows)]
            let (program, args) = ("powershell", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", INSTALL]);
            run(program, &args, env, Some(&dir)).await?;
            omp::redetect().await.map(|_| ())
        }
        Kind::Update => {
            let old = omp::get().await?;
            let said = run(&old.info.path, &["update"], omp::update_env(&old)?, None).await?;
            // It also ends well when it changed nothing, as for an omp another program manages.
            let new = omp::redetect().await?;
            if new.info.version == old.info.version { Err(said) } else { Ok(()) }
        }
    }
}

/// Run to the end and return what it printed; that is the error when it fails. `dir` is where an
/// install's unfinished file grows: its size is the progress, and it is deleted when the run
/// ends early.
async fn run(program: &str, args: &[&str], env: HashMap<String, String>, dir: Option<&Path>) -> Result<String, String> {
    let before = dir.map(partials).unwrap_or_default();
    let ours = || dir.map(partials).unwrap_or_default().into_iter().filter(|p| !before.contains(p));
    let mut cmd = omp::command(omp::resolve(program, &env));
    cmd.args(args).env_clear().envs(env).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    // What it starts is stopped with it: ending only the script leaves its download running.
    #[cfg(unix)]
    cmd.process_group(0);
    let child = {
        let mut job = JOB.lock();
        if job.stopped {
            return Err("stopped".into());
        }
        let child = cmd.spawn().map_err(|e| format!("{program}: {e}"))?;
        job.pid = child.id();
        child
    };
    let done = child.wait_with_output();
    tokio::pin!(done);
    let out = loop {
        tokio::select! {
            out = &mut done => break out.map_err(|e| e.to_string())?,
            () = tokio::time::sleep(Duration::from_millis(300)) => {
                let size = ours().filter_map(|p| p.metadata().ok()).map(|m| m.len()).max();
                if let (Some(size), State::Running { got, .. }) = (size, &mut JOB.lock().state) {
                    *got = size;
                }
            }
        }
    };
    ours().for_each(|p| drop(std::fs::remove_file(p)));
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)).trim().to_string();
    match out.status.success() {
        true => Ok(text),
        false if text.is_empty() => Err(format!("{program} ended with {}", out.status)),
        false => Err(text),
    }
}

/// Stop what runs, with everything it started, and wait until its unfinished file is gone.
pub async fn stop() {
    for force in [false, true] {
        let pid = {
            let mut job = JOB.lock();
            if !matches!(job.state, State::Running { .. }) {
                return;
            }
            job.stopped = true;
            job.pid
        };
        #[cfg(unix)]
        if let Some(pid) = pid {
            // A negative number is the group.
            let _ = omp::command("kill").args([if force { "-KILL" } else { "-TERM" }, "--", &format!("-{pid}")]).stderr(Stdio::null()).status().await;
        }
        #[cfg(windows)]
        {
            let _ = force;
            omp::end_tree(pid).await;
        }
        for _ in 0..30 {
            if !running() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
}

/// The line that makes `omp` work in the user's own shell, when omp is where its installer or a
/// package manager puts it but that folder isn't on PATH. Nothing on Windows, where the
/// installer adds it itself.
pub fn terminal_line(env: &HashMap<String, String>, omp: &Path) -> Option<String> {
    if cfg!(windows) || env.get("PATH").and_then(|p| omp::which("omp", p)).is_some() || !omp::usual(env).iter().any(|p| p == omp) {
        return None;
    }
    let home = Path::new(env.get("HOME")?);
    let dir = omp.parent()?;
    let dir = dir.strip_prefix(home).map_or_else(|_| dir.display().to_string(), |d| format!("$HOME/{}", d.display()));
    let shell = env.get("SHELL").and_then(|s| Path::new(s).file_name()).map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let file = match shell.as_str() {
        "fish" => return Some(format!("fish_add_path \"{dir}\"")),
        "zsh" if env.contains_key("ZDOTDIR") => "\"$ZDOTDIR/.zshrc\"",
        "zsh" => "~/.zshrc",
        // Terminals on macOS start bash as a login shell, which reads only the first of these
        // that exists.
        "bash" if cfg!(target_os = "macos") => [("~/.bash_profile", ".bash_profile"), ("~/.bash_login", ".bash_login"), ("~/.profile", ".profile")]
            .into_iter()
            .find(|(_, f)| home.join(f).is_file())
            .map_or("~/.bash_profile", |(p, _)| p),
        "bash" => "~/.bashrc",
        _ => "~/.profile",
    };
    Some(format!("echo 'export PATH=\"{dir}:$PATH\"' >> {file}"))
}

/// The real thing, for the Windows run on GitHub, which then uses the omp it installs: halfway,
/// stopped, and again to the end. It writes to the home folder it runs in.
#[cfg(test)]
#[tokio::test]
async fn a_real_install_stops_and_finishes() {
    if std::env::var_os("OMPI_REAL_INSTALL").is_none() {
        return;
    }
    let plan = plan().await.unwrap();
    println!("into {}, {:?} bytes", plan.dir, plan.bytes);
    let next = || async {
        tokio::time::sleep(Duration::from_millis(500)).await;
        let now = state();
        println!("{now:?}");
        now
    };
    start(Kind::Install);
    while !matches!(next().await, State::Running { got: 1.., .. }) {
        assert!(running(), "it ended before any progress was seen");
    }
    stop().await;
    assert_eq!(state(), State::Idle);
    assert!(partials(Path::new(&plan.dir)).is_empty(), "the unfinished file is left");
    start(Kind::Install);
    while let State::Running { .. } = next().await {}
    assert_eq!(state(), State::Idle);
    let info = omp::get().await.unwrap().info.clone();
    println!("{} {}", info.path, info.version);
    assert!(info.supported && Path::new(&info.path).starts_with(&plan.dir));
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn env(home: &Path, shell: &str) -> HashMap<String, String> {
        [("HOME", home.to_str().unwrap()), ("SHELL", shell), ("PATH", "/usr/bin:/bin")].map(|(k, v)| (k.to_string(), v.to_string())).into()
    }

    /// One test, in order: the job is one for the whole app.
    #[tokio::test]
    async fn a_run_reports_its_words_and_stops_with_all_it_started() {
        let home = tempfile::tempdir().unwrap();
        let dir = home.path().join("bin");
        std::fs::create_dir(&dir).unwrap();
        let others = dir.join(".omp.download.1");
        std::fs::write(&others, "someone else's").unwrap();
        for (script, want) in [
            ("echo out; echo err >&2; exit 3", Err("out\nerr".to_string())),
            ("exit 3", Err("sh ended with exit status: 3".to_string())),
            ("echo fine", Ok("fine".to_string())),
        ] {
            assert_eq!(run("sh", &["-c", script], env(home.path(), "/bin/zsh"), Some(&dir)).await, want);
        }

        // A child of the script holds the output open, as the installer's download does.
        *JOB.lock() = Job { state: State::Running { kind: Kind::Install, got: 0 }, pid: None, stopped: false };
        let (vars, bin) = (env(home.path(), "/bin/zsh"), dir.clone());
        let work = tokio::spawn(async move {
            let end = run("sh", &["-c", "trap '' TERM; printf 12345 > \"$HOME/bin/.omp.download.2\"; sleep 60; true"], vars, Some(&bin)).await;
            JOB.lock().state = State::Idle;
            end
        });
        while state() != (State::Running { kind: Kind::Install, got: 5 }) {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        start(Kind::Install);
        assert_eq!(state(), State::Running { kind: Kind::Install, got: 5 }, "a second start joins the first");
        tokio::time::timeout(Duration::from_secs(10), stop()).await.unwrap();
        assert!(work.await.unwrap().is_err());
        assert_eq!(partials(&dir), [others], "only its own unfinished file is deleted");
    }

    #[test]
    fn the_terminal_line_is_the_shells_own() {
        let home = tempfile::tempdir().unwrap();
        let omp = home.path().join(".local/bin/omp");
        let line = |shell: &str| terminal_line(&env(home.path(), shell), &omp);
        assert_eq!(line("/bin/zsh").as_deref(), Some("echo 'export PATH=\"$HOME/.local/bin:$PATH\"' >> ~/.zshrc"));
        assert_eq!(line("/usr/bin/fish").as_deref(), Some("fish_add_path \"$HOME/.local/bin\""));
        assert!(line("/bin/dash").unwrap().ends_with(">> ~/.profile"));
        let elsewhere = terminal_line(&env(home.path(), "/bin/zsh"), &home.path().join("build/omp"));
        assert_eq!(elsewhere, None, "an omp the user picked stays theirs to arrange");
        std::fs::create_dir_all(omp.parent().unwrap()).unwrap();
        std::fs::write(&omp, "").unwrap();
        let mut found = env(home.path(), "/bin/zsh");
        found.insert("PATH".into(), omp.parent().unwrap().to_str().unwrap().into());
        assert_eq!(terminal_line(&found, &omp), None);
    }
}
