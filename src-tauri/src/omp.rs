//! Locate the user's omp install and the environment to run it in.
//! Apps launched from Finder get launchd's minimal PATH, so both come from a login shell; on
//! Windows from the process itself (`login_env`). Which omp: `OMPI_OMP_PATH` if set, else the
//! one chosen in Settings (`choice`), else the first on PATH, else in the usual places.
//! Several can be installed at once (bun, Homebrew, npm, a build).

use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Mutex;

pub const MIN_VERSION: [u32; 3] = [19, 4, 0];
const MARKER: &str = "__OMPI_ENV__";
/// A login shell that hangs (a prompt waiting for input, a slow plugin manager) must not stall
/// every omp call: past this, the process environment is used instead.
const SHELL_TIMEOUT: Duration = Duration::from_secs(10);
const OMP_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OmpInfo {
    pub path: String,
    pub version: String,
    pub agent_dir: String,
    pub supported: bool,
    /// `MIN_VERSION`, so the UI never hard-codes it.
    pub min_version: String,
    /// How this omp was picked: `env` (OMPI_OMP_PATH), `chosen` (Settings) or `path`.
    pub picked_by: String,
    /// The line that makes `omp` work in the user's terminal, when it doesn't yet.
    pub terminal_line: Option<String>,
}

pub struct Omp {
    pub info: OmpInfo,
    pub env: HashMap<String, String>,
}

/// The last discovery, success or failure. Kept until `redetect`, so a missing omp doesn't
/// rerun the login shell on every call. Holding the lock while discovering makes concurrent
/// callers share one run.
static OMP: Mutex<Option<Result<Arc<Omp>, String>>> = Mutex::const_new(None);

/// Where the choice made in Settings is kept (`<app data>/omp.json`). Unset in the e2e host and in
/// tests, which use the environment only.
static CHOICE_FILE: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

pub fn use_choice_file(path: PathBuf) {
    let _ = CHOICE_FILE.set(path);
}

#[derive(Serialize, serde::Deserialize, Default)]
struct Choice {
    path: Option<String>,
}

/// The omp chosen in Settings, if one is chosen and still there.
pub fn choice() -> Option<PathBuf> {
    let file = CHOICE_FILE.get()?;
    let c: Choice = serde_json::from_slice(&std::fs::read(file).ok()?).ok()?;
    c.path.map(PathBuf::from).filter(|p| p.is_file())
}

/// Use `path` from now on (`None`: the one `automatic` finds again). The binary must answer `--version`.
/// New sessions use it; running ones keep the omp they started with.
pub async fn choose(path: Option<String>) -> Result<Arc<Omp>, String> {
    let file = CHOICE_FILE.get().ok_or("ompi has no settings folder")?;
    if let Some(p) = &path {
        let env = login_env().await.unwrap_or_else(|_| std::env::vars().collect());
        let v = run(&PathBuf::from(p), &["--version"], &env).await?;
        if !v.trim().starts_with("omp/") && parse_version(v.trim()).is_none() {
            return Err(format!("{p} doesn't look like omp: it printed {:?}", v.trim()));
        }
    }
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    let body = serde_json::to_vec_pretty(&Choice { path }).map_err(|e| e.to_string())?;
    std::fs::write(file, body).map_err(|e| format!("{}: {e}", file.display()))?;
    redetect().await
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub path: String,
    /// What installed it, guessed from where it lives: bun, Homebrew, npm, Cargo, or the folder.
    pub source: String,
    pub version: Option<String>,
    /// What runs when nothing is chosen: the first on the login shell's PATH, else in the usual places.
    pub automatic: bool,
}

/// Places omp is often installed besides PATH, relative to the home folder or absolute.
const USUAL: &[&str] = &["~/.bun/bin/omp", "~/.local/bin/omp", "/opt/homebrew/bin/omp", "/usr/local/bin/omp", "~/.npm-global/bin/omp", "~/.cargo/bin/omp"];

/// The usual places on this system. On Windows: omp's installer, bun, npm.
pub(crate) fn usual(env: &HashMap<String, String>) -> Vec<PathBuf> {
    if cfg!(windows) {
        let at = |var: &str, rel: &str| env.get(var).map(|base| Path::new(base).join(rel));
        return [at("LOCALAPPDATA", r"omp\omp.exe"), at("USERPROFILE", r".bun\bin\omp.exe"), at("APPDATA", r"npm\omp.cmd")].into_iter().flatten().collect();
    }
    let home = home(env);
    USUAL.iter().map(|u| PathBuf::from(u.replacen('~', &home, 1))).collect()
}

/// The omp that runs when none is chosen. The usual places count too: omp's installer doesn't put
/// its folder on PATH on macOS and Linux, and on Windows a running ompi doesn't see the change.
fn automatic(env: &HashMap<String, String>) -> Option<PathBuf> {
    env.get("PATH").and_then(|path| which("omp", path)).or_else(|| usual(env).into_iter().find(|p| p.is_file()))
}

/// The user's home folder: `HOME`, which Windows doesn't set, else `USERPROFILE`.
pub(crate) fn home(env: &HashMap<String, String>) -> String {
    env.get("HOME").or_else(|| env.get("USERPROFILE")).cloned().unwrap_or_default()
}

/// The file names a program goes by: on Windows `omp.exe`, or `omp.cmd` from npm.
fn exe_names(bin: &str) -> Vec<String> {
    if cfg!(windows) { vec![format!("{bin}.exe"), format!("{bin}.cmd")] } else { vec![bin.to_string()] }
}

/// Every omp found: each `omp` on the login shell's PATH, in order, then the usual places. Two
/// paths to the same file (a symlink) count once, under the first.
pub async fn candidates() -> Vec<Candidate> {
    let env = login_env().await.unwrap_or_else(|_| std::env::vars().collect());
    let home = home(&env);
    let mut paths: Vec<PathBuf> = env
        .get("PATH")
        .map(|p| std::env::split_paths(p).flat_map(|d| exe_names("omp").into_iter().map(move |n| d.join(n))).filter(|p| p.is_file()).collect())
        .unwrap_or_default();
    let first = automatic(&env);
    paths.extend(usual(&env).into_iter().filter(|p| p.is_file()));
    let mut seen = std::collections::HashSet::new();
    paths.retain(|p| seen.insert(std::fs::canonicalize(p).unwrap_or_else(|_| p.clone())));
    let mut out = Vec::new();
    for p in paths {
        let version = run(&p, &["--version"], &env).await.ok().map(|v| v.trim().trim_start_matches("omp/").to_string());
        out.push(Candidate { source: source_of(&p, &home), version, automatic: Some(&p) == first.as_ref(), path: p.to_string_lossy().into_owned() });
    }
    out
}

/// A short name for where an omp came from, by its path and what it links to.
fn source_of(path: &Path, home: &str) -> String {
    let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    // Windows spells the folders with `\`; the markers below are written with `/`.
    let both = format!("{}|{}", path.display(), real.display()).replace('\\', "/");
    let known = [("/.bun/", "bun"), ("/Cellar/", "Homebrew"), ("/homebrew/", "Homebrew"), ("/node_modules/", "npm"), ("/.npm", "npm"), ("/.cargo/", "Cargo")];
    if let Some((_, name)) = known.iter().find(|(k, _)| both.contains(k)) {
        return (*name).to_string();
    }
    let dir = path.parent().map(|d| d.display().to_string()).unwrap_or_default();
    if !home.is_empty() && dir.starts_with(home) { format!("~{}", &dir[home.len()..]) } else { dir }
}

pub async fn get() -> Result<Arc<Omp>, String> {
    let mut slot = OMP.lock().await;
    if slot.is_none() {
        *slot = Some(discover().await.map(Arc::new));
    }
    slot.clone().expect("set above")
}

/// Forget the cached result and look again: after installing or updating omp, or changing the
/// login shell's PATH. Running sessions keep the binary they started with.
pub async fn redetect() -> Result<Arc<Omp>, String> {
    let mut slot = OMP.lock().await;
    let found = discover().await.map(Arc::new);
    *slot = Some(found.clone());
    found
}

async fn discover() -> Result<Omp, String> {
    let env = login_env().await.unwrap_or_else(|e| {
        log::warn!("login shell environment unavailable ({e}); using the process environment");
        std::env::vars().collect()
    });
    let (path, picked_by) = env
        .get("OMPI_OMP_PATH")
        .map(|p| (PathBuf::from(p), "env"))
        .or_else(|| choice().map(|p| (p, "chosen")))
        .or_else(|| automatic(&env).map(|p| (p, "path")))
        .ok_or(if cfg!(windows) {
            "omp not found. Install it in PowerShell with `irm https://omp.sh/install.ps1 | iex` (https://omp.sh), or set OMPI_OMP_PATH."
        } else {
            "omp not found. Install it from https://omp.sh, or set OMPI_OMP_PATH."
        })?;
    let version_out = run(&path, &["--version"], &env).await?;
    let version = version_out.trim().trim_start_matches("omp/").to_string();
    let agent_dir = run(&path, &["config", "path"], &env).await?.trim().to_string();
    let supported = parse_version(&version).is_some_and(|v| v >= MIN_VERSION);
    let terminal_line = crate::omp_setup::terminal_line(&env, &path);
    let [a, b, c] = MIN_VERSION;
    Ok(Omp {
        info: OmpInfo { path: path.to_string_lossy().into_owned(), version, agent_dir, supported, min_version: format!("{a}.{b}.{c}"), picked_by: picked_by.into(), terminal_line },
        env,
    })
}

pub(crate) async fn login_env() -> Result<HashMap<String, String>, String> {
    // Windows has no login shell to ask, and needs none: a program started from the Start menu
    // gets the user's environment. Its names are case-insensitive (`Path`); they are kept in
    // capitals, as this file looks them up, which Windows reads the same.
    if cfg!(windows) {
        return Ok(std::env::vars().map(|(k, v)| (k.to_uppercase(), v)).collect());
    }
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let child = command(&shell)
        .args(["-l", "-i", "-c", &format!("printf '{MARKER}\\0'; env -0")])
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(SHELL_TIMEOUT, child)
        .await
        .map_err(|_| format!("{shell} took longer than {}s to start", SHELL_TIMEOUT.as_secs()))?
        .map_err(|e| format!("{shell}: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    let (_, body) = text.split_once(&format!("{MARKER}\0")).ok_or("login shell printed no environment")?;
    let env: HashMap<_, _> = body
        .split('\0')
        .filter_map(|kv| kv.split_once('='))
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
    if env.contains_key("PATH") { Ok(env) } else { Err("login shell environment has no PATH".into()) }
}

/// The first `bin` on `path`, by the names it goes by here.
pub(crate) fn which(bin: &str, path: &str) -> Option<PathBuf> {
    std::env::split_paths(path).find_map(|d| exe_names(bin).into_iter().map(|n| d.join(n)).find(|p| p.is_file()))
}

/// `bin` as it is started here: on Windows a bare name is looked up on the environment's PATH
/// as `.exe`, then `.cmd` (`npx` is `npx.cmd`), which the standard library's lookup leaves out.
/// Elsewhere, and when not found, as given.
pub(crate) fn resolve(bin: &str, env: &HashMap<String, String>) -> PathBuf {
    let bare = Path::new(bin).extension().is_none() && !bin.contains(['/', '\\']);
    if cfg!(windows) && bare {
        if let Some(p) = env.get("PATH").and_then(|path| which(bin, path)) {
            return p;
        }
    }
    PathBuf::from(bin)
}

/// Windows' `CREATE_NO_WINDOW`.
#[cfg(windows)]
const NO_WINDOW: u32 = 0x0800_0000;

/// A child process as ompi starts every one: on Windows without a console window, which each
/// child of a built app would otherwise open.
pub(crate) fn command(program: impl AsRef<std::ffi::OsStr>) -> tokio::process::Command {
    #[allow(unused_mut)]
    let mut cmd = tokio::process::Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(NO_WINDOW);
    cmd
}

/// On Windows, end process `pid` and what it started: ending a process there leaves its
/// children running, and an npm install's omp is `cmd.exe` running omp. Elsewhere nothing.
pub(crate) async fn end_tree(pid: Option<u32>) {
    #[cfg(windows)]
    if let Some(pid) = pid {
        let _ = command("taskkill").args(["/T", "/F", "/PID", &pid.to_string()]).status().await;
    }
    #[cfg(not(windows))]
    let _ = pid;
}

/// Stop a child, and on Windows what it started.
pub(crate) async fn kill(child: &mut tokio::process::Child) {
    end_tree(child.id()).await;
    let _ = child.start_kill();
}

/// What one omp run printed and whether it exited 0.
pub(crate) struct Ran {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
}

/// Run omp to the end and keep both streams, whatever the exit code: `omp config set` reports a
/// bad value on stderr with exit 1, and Settings reads that text. `cwd` set means "run there".
/// `input` goes to stdin, for what must never be an argument (a key: other users' `ps` shows
/// arguments).
pub(crate) async fn exec(bin: &Path, args: &[&str], env: &HashMap<String, String>, cwd: Option<&Path>, input: Option<&str>) -> Result<Ran, String> {
    use std::process::Stdio;
    use tokio::io::AsyncWriteExt;
    let mut cmd = command(bin);
    cmd.args(args)
        .env_clear()
        .envs(env)
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(dir) = cwd.filter(|d| d.is_dir()) {
        cmd.current_dir(dir);
    }
    let run = async {
        let mut child = cmd.spawn()?;
        if let (Some(text), Some(mut stdin)) = (input, child.stdin.take()) {
            stdin.write_all(text.as_bytes()).await?;
            // Dropping stdin closes it, so omp reads to the end.
        }
        child.wait_with_output().await
    };
    let out = tokio::time::timeout(OMP_TIMEOUT, run)
        .await
        .map_err(|_| format!("omp {} did not answer within {}s", args.join(" "), OMP_TIMEOUT.as_secs()))?
        .map_err(|e| format!("{}: {e}", bin.display()))?;
    Ok(Ran { ok: out.status.success(), stdout: String::from_utf8_lossy(&out.stdout).into_owned(), stderr: String::from_utf8_lossy(&out.stderr).into_owned() })
}

async fn run(bin: &PathBuf, args: &[&str], env: &HashMap<String, String>) -> Result<String, String> {
    let ran = exec(bin, args, env, None, None).await?;
    if !ran.ok {
        return Err(format!("omp {} failed: {}", args.join(" "), ran.stderr.trim()));
    }
    Ok(ran.stdout)
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum UpdateCheck {
    Current,
    Available { version: String },
    Managed { manager: String, latest: String },
}

/// The environment `omp update` runs in: omp looks itself up on PATH to decide which installer or
/// manager owns the update.
pub(crate) fn update_env(omp: &Omp) -> Result<HashMap<String, String>, String> {
    let mut env = omp.env.clone();
    if let Some(dir) = Path::new(&omp.info.path).parent().filter(|d| !d.as_os_str().is_empty()) {
        let paths = env.get("PATH").into_iter().flat_map(std::env::split_paths);
        let path = std::env::join_paths(std::iter::once(dir.to_owned()).chain(paths)).map_err(|e| e.to_string())?;
        env.insert("PATH".into(), path.to_string_lossy().into_owned());
    }
    env.remove("FORCE_COLOR");
    env.insert("NO_COLOR".into(), "1".into());
    Ok(env)
}

pub async fn check_update() -> Result<UpdateCheck, String> {
    let omp = get().await?;
    let ran = exec(Path::new(&omp.info.path), &["update", "--check"], &update_env(&omp)?, None, None).await?;
    // Tern owns its binary: omp reports the manager instead of looking up a release.
    if let Some(manager) = update_manager(&ran.stdout).filter(|_| ran.ok) {
        let package = crate::market::package("@oh-my-pi/pi-coding-agent").await.map_err(|e| format!("Managed by {manager}. {e}"))?;
        let latest = package["version"].as_str().filter(|v| parse_version(v).is_some()).ok_or("npm returned no stable omp version")?;
        return Ok(UpdateCheck::Managed { manager: manager.into(), latest: latest.into() });
    }
    update_result(ran)
}

fn update_manager(output: &str) -> Option<&str> {
    let (_, managed) = output.split_once(" is installed and kept up to date by ")?;
    managed.split_once("; update it from ").map(|(name, _)| name)
}

fn update_result(ran: Ran) -> Result<UpdateCheck, String> {
    let output = ran.stdout.trim();
    let error = ran.stderr.trim();
    if ran.ok {
        for line in output.lines().map(str::trim) {
            if line.ends_with("Already up to date") {
                return Ok(UpdateCheck::Current);
            }
            if let Some(version) = line.strip_prefix("New version available: ").filter(|v| parse_version(v).is_some()) {
                return Ok(UpdateCheck::Available { version: version.to_owned() });
            }
        }
    }
    if !error.is_empty() {
        Err(error.to_owned())
    } else if !output.is_empty() {
        Err(format!("No update result from omp: {output}"))
    } else {
        Err("omp update --check returned no output.".into())
    }
}

pub(crate) fn parse_version(v: &str) -> Option<[u32; 3]> {
    let mut it = v.split(['.', '-']).map(|p| p.parse::<u32>().ok());
    Some([it.next()??, it.next()??, it.next()??])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn update_check_reads_the_offer_not_the_version_header() {
        let check = |stdout: &str| update_result(Ran { ok: true, stdout: stdout.into(), stderr: String::new() });
        assert_eq!(check("Current version: 19.8.2\n✓ Already up to date"), Ok(UpdateCheck::Current));
        assert_eq!(
            check("Current version: 19.4.0\r\nCurrent channel: canary\r\nNew version available: 19.8.2-canary.1\r\n"),
            Ok(UpdateCheck::Available { version: "19.8.2-canary.1".into() })
        );
        let reason = "/bin/omp is installed and kept up to date by Tern; update it from Tern.";
        assert_eq!(update_manager(reason), Some("Tern"));
        assert!(check(reason).is_err());
        assert!(check("Current version: 19.8.2").is_err());
        assert!(check("").is_err());
    }

    #[test]
    fn update_check_surfaces_errors_even_after_a_version_line() {
        let ran = Ran { ok: false, stdout: "Current version: 19.4.0".into(), stderr: "Failed to check for updates: offline\n".into() };
        assert_eq!(update_result(ran), Err("Failed to check for updates: offline".into()));
    }

    /// omp is `omp.exe` from its installer and bun, `omp.cmd` from npm; the first folder on PATH
    /// that has either wins, and in one folder the `.exe` does.
    #[cfg(windows)]
    #[test]
    fn windows_finds_omp_as_exe_or_cmd() {
        let d = std::env::temp_dir().join(format!("ompi-which-{}", std::process::id()));
        let (npm, bun) = (d.join("npm"), d.join("bun"));
        for (dir, name) in [(&npm, "omp.cmd"), (&bun, "omp.exe"), (&bun, "omp.cmd")] {
            std::fs::create_dir_all(dir).unwrap();
            std::fs::write(dir.join(name), "").unwrap();
        }
        let path = |dirs: &[&PathBuf]| std::env::join_paths(dirs).unwrap().into_string().unwrap();
        assert_eq!(which("omp", &path(&[&npm, &bun])), Some(npm.join("omp.cmd")));
        assert_eq!(which("omp", &path(&[&bun])), Some(bun.join("omp.exe")));
        let env = HashMap::from([("PATH".to_string(), path(&[&npm]))]);
        assert_eq!(resolve("omp", &env), npm.join("omp.cmd"));
        assert_eq!(resolve("node", &env), PathBuf::from("node"), "not found: as given");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// omp's installer leaves its folder off PATH on macOS and Linux.
    #[cfg(unix)]
    #[test]
    fn omp_is_found_off_path_after_path() {
        let d = std::env::temp_dir().join(format!("ompi-usual-{}", std::process::id()));
        let (installed, on_path) = (d.join(".local/bin/omp"), d.join("tools/omp"));
        for p in [&installed, &on_path] {
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, "").unwrap();
        }
        let env = |path: &str| HashMap::from([("HOME".to_string(), d.to_string_lossy().into_owned()), ("PATH".to_string(), path.to_string())]);
        assert_eq!(automatic(&env("/nowhere")), Some(installed));
        assert_eq!(automatic(&env(&d.join("tools").to_string_lossy())), Some(on_path));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[tokio::test]
    async fn input_reaches_stdin_and_ends() {
        // Something that copies stdin to stdout: `findstr` matching every line on Windows.
        let (bin, args): (&str, &[&str]) = if cfg!(windows) { ("findstr", &["^"]) } else { ("/bin/cat", &[]) };
        let ran = exec(Path::new(bin), args, &HashMap::new(), None, Some("sk-secret")).await.unwrap();
        assert!(ran.ok);
        assert_eq!(ran.stdout.trim_end(), "sk-secret");
    }

    #[test]
    fn sources_are_named_by_where_omp_lives() {
        let d = std::env::temp_dir().join(format!("ompi-src-{}", std::process::id()));
        for (rel, want) in [(".bun/bin/omp", "bun"), ("opt/homebrew/bin/omp", "Homebrew"), ("tools/bin/omp", "~/tools/bin")] {
            let p = rel.split('/').fold(d.clone(), |p, part| p.join(part));
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, "").unwrap();
            assert_eq!(source_of(&p, &d.to_string_lossy()), want.replace('/', std::path::MAIN_SEPARATOR_STR), "{rel}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn version_gate() {
        assert!(parse_version("19.4.0").unwrap() >= MIN_VERSION);
        assert!(parse_version("19.10.0").unwrap() >= MIN_VERSION);
        assert!(parse_version("20.0.0").unwrap() >= MIN_VERSION);
        assert!(parse_version("19.3.9").unwrap() < MIN_VERSION, "no form asks or native tree RPC before 19.4");
        assert!(parse_version("18.8.9").unwrap() < MIN_VERSION);
        assert!(parse_version("garbage").is_none());
    }
}
