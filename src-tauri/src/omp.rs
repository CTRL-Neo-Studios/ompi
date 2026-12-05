//! Locate the user's omp install and the environment to run it in.
//! Apps launched from Finder get launchd's minimal PATH, so both come from a login shell.

use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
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
}

pub struct Omp {
    pub info: OmpInfo,
    pub env: HashMap<String, String>,
}

/// The last discovery, success or failure. Kept until `redetect`, so a missing omp doesn't
/// rerun the login shell on every call. Holding the lock while discovering makes concurrent
/// callers share one run.
static OMP: Mutex<Option<Result<Arc<Omp>, String>>> = Mutex::const_new(None);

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
    let path = env
        .get("OMPI_OMP_PATH")
        .map(PathBuf::from)
        .or_else(|| which("omp", env.get("PATH")?))
        .ok_or("omp not found on PATH. Install it from https://omp.sh, or set OMPI_OMP_PATH.")?;
    let version_out = run(&path, &["--version"], &env).await?;
    let version = version_out.trim().trim_start_matches("omp/").to_string();
    let agent_dir = run(&path, &["config", "path"], &env).await?.trim().to_string();
    let supported = parse_version(&version).is_some_and(|v| v >= MIN_VERSION);
    let [a, b, c] = MIN_VERSION;
    Ok(Omp {
        info: OmpInfo { path: path.to_string_lossy().into_owned(), version, agent_dir, supported, min_version: format!("{a}.{b}.{c}") },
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

async fn run(bin: &PathBuf, args: &[&str], env: &HashMap<String, String>) -> Result<String, String> {
    let child = tokio::process::Command::new(bin)
        .args(args)
        .env_clear()
        .envs(env)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(OMP_TIMEOUT, child)
        .await
        .map_err(|_| format!("omp {} did not answer within {}s", args.join(" "), OMP_TIMEOUT.as_secs()))?
        .map_err(|e| format!("{}: {e}", bin.display()))?;
    if !out.status.success() {
        return Err(format!("omp {} failed: {}", args.join(" "), String::from_utf8_lossy(&out.stderr).trim()));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn parse_version(v: &str) -> Option<[u32; 3]> {
    let mut it = v.split(['.', '-']).map(|p| p.parse::<u32>().ok());
    Some([it.next()??, it.next()??, it.next()??])
}

#[cfg(test)]
mod tests {
    use super::*;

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
