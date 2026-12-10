//! Locate the user's omp install and the environment to run it in.
//! Apps launched from Finder get launchd's minimal PATH, so both come from a login shell.
//! Which omp: `OMPI_OMP_PATH` if set, else the one chosen in Settings (`choice`), else the first
//! on the login shell's PATH. Several can be installed at once (bun, Homebrew, npm, a build).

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

/// Use `path` from now on (`None`: the first on PATH again). The binary must answer `--version`.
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
    /// The first `omp` on the login shell's PATH: what runs when nothing is chosen.
    pub on_path: bool,
}

/// Places omp is often installed besides PATH, relative to the home folder or absolute.
const USUAL: &[&str] = &["~/.bun/bin/omp", "~/.local/bin/omp", "/opt/homebrew/bin/omp", "/usr/local/bin/omp", "~/.npm-global/bin/omp", "~/.cargo/bin/omp"];

/// Every omp found: each `omp` on the login shell's PATH, in order, then the usual places. Two
/// paths to the same file (a symlink) count once, under the first.
pub async fn candidates() -> Vec<Candidate> {
    let env = login_env().await.unwrap_or_else(|_| std::env::vars().collect());
    let home = env.get("HOME").cloned().unwrap_or_default();
    let mut paths: Vec<PathBuf> = env.get("PATH").map(|p| std::env::split_paths(p).map(|d| d.join("omp")).filter(|p| p.is_file()).collect()).unwrap_or_default();
    let first = paths.first().cloned();
    paths.extend(USUAL.iter().map(|u| PathBuf::from(u.replacen('~', &home, 1))).filter(|p| p.is_file()));
    let mut seen = std::collections::HashSet::new();
    paths.retain(|p| seen.insert(std::fs::canonicalize(p).unwrap_or_else(|_| p.clone())));
    let mut out = Vec::new();
    for p in paths {
        let version = run(&p, &["--version"], &env).await.ok().map(|v| v.trim().trim_start_matches("omp/").to_string());
        out.push(Candidate { source: source_of(&p, &home), version, on_path: Some(&p) == first.as_ref(), path: p.to_string_lossy().into_owned() });
    }
    out
}

/// A short name for where an omp came from, by its path and what it links to.
fn source_of(path: &Path, home: &str) -> String {
    let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let both = format!("{}|{}", path.display(), real.display());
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
        .or_else(|| which("omp", env.get("PATH")?).map(|p| (p, "path")))
        .ok_or("omp not found on PATH. Install it from https://omp.sh, or set OMPI_OMP_PATH.")?;
    let version_out = run(&path, &["--version"], &env).await?;
    let version = version_out.trim().trim_start_matches("omp/").to_string();
    let agent_dir = run(&path, &["config", "path"], &env).await?.trim().to_string();
    let supported = parse_version(&version).is_some_and(|v| v >= MIN_VERSION);
    let [a, b, c] = MIN_VERSION;
    Ok(Omp {
        info: OmpInfo { path: path.to_string_lossy().into_owned(), version, agent_dir, supported, min_version: format!("{a}.{b}.{c}"), picked_by: picked_by.into() },
        env,
    })
}

async fn login_env() -> Result<HashMap<String, String>, String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let child = tokio::process::Command::new(&shell)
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

fn which(bin: &str, path: &str) -> Option<PathBuf> {
    std::env::split_paths(path).map(|d| d.join(bin)).find(|p| p.is_file())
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
    let mut cmd = tokio::process::Command::new(bin);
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

fn parse_version(v: &str) -> Option<[u32; 3]> {
    let mut it = v.split(['.', '-']).map(|p| p.parse::<u32>().ok());
    Some([it.next()??, it.next()??, it.next()??])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn input_reaches_stdin_and_ends() {
        let ran = exec(Path::new("/bin/cat"), &[], &HashMap::new(), None, Some("sk-secret")).await.unwrap();
        assert!(ran.ok);
        assert_eq!(ran.stdout, "sk-secret");
    }

    #[test]
    fn sources_are_named_by_where_omp_lives() {
        let d = std::env::temp_dir().join(format!("ompi-src-{}", std::process::id()));
        for (rel, want) in [(".bun/bin/omp", "bun"), ("opt/homebrew/bin/omp", "Homebrew"), ("tools/bin/omp", "~/tools/bin")] {
            let p = d.join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, "").unwrap();
            assert_eq!(source_of(&p, &d.to_string_lossy()), want, "{rel}");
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
