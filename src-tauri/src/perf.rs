//! Performance runs (plans/PERFORMANCE.md M0): `test/perf/run.ts` launches the app with
//! `OMPI_PERF` set to a run config, the page's probe reads it with `perf_config`, writes one
//! report per run with `perf_report` and quits with `perf_exit`. Without the variable every
//! command but `perf_config` refuses, so a normal launch can't write files through them.

use serde_json::Value;
use std::path::PathBuf;
use std::sync::LazyLock;
use tauri::Manager;

/// `OMPI_PERF` parsed once: `None` when unset; an error when it names no readable JSON, so a
/// broken config fails the probe's first call instead of leaving the run to time out silently.
static CONFIG: LazyLock<Option<Result<Value, String>>> =
    LazyLock::new(|| std::env::var("OMPI_PERF").ok().filter(|v| !v.trim().is_empty()).map(|v| parse(&v)));

/// The variable holds the config inline (`{…}`) or the path to a JSON file.
fn parse(raw: &str) -> Result<Value, String> {
    let raw = raw.trim();
    let text = if raw.starts_with('{') { raw.to_string() } else { std::fs::read_to_string(raw).map_err(|e| format!("OMPI_PERF {raw}: {e}"))? };
    serde_json::from_str(&text).map_err(|e| format!("OMPI_PERF: {e}"))
}

/// Run names become file names: anything outside `[A-Za-z0-9._@-]` turns into `_`, so a name
/// can't leave the results folder.
fn file_name(name: &str) -> String {
    let safe: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || "._@-".contains(c) { c } else { '_' }).collect();
    format!("{safe}.json")
}

fn enabled() -> Result<&'static Value, String> {
    match CONFIG.as_ref() {
        Some(c) => c.as_ref().map_err(Clone::clone),
        None => Err("perf runs are off (OMPI_PERF is not set)".into()),
    }
}

#[tauri::command]
pub fn perf_config() -> Result<Option<Value>, String> {
    CONFIG.clone().transpose()
}

#[tauri::command]
pub fn perf_report(name: String, report: Value) -> Result<(), String> {
    let out = enabled()?.get("out").and_then(Value::as_str).ok_or("OMPI_PERF has no \"out\" folder")?;
    let out = PathBuf::from(out);
    std::fs::create_dir_all(&out).map_err(|e| format!("{}: {e}", out.display()))?;
    let path = out.join(file_name(&name));
    let text = serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| format!("{}: {e}", path.display()))
}

#[tauri::command]
pub fn perf_exit(app: tauri::AppHandle) -> Result<(), String> {
    enabled()?;
    app.exit(0);
    Ok(())
}

/// Resize the main window (the `resize` workload), in logical pixels like the config's 1280×820.
#[tauri::command]
pub fn perf_resize(app: tauri::AppHandle, width: f64, height: f64) -> Result<(), String> {
    enabled()?;
    let window = app.get_webview_window("main").ok_or("no main window")?;
    window.set_size(tauri::LogicalSize::new(width, height)).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::{file_name, parse};

    #[test]
    fn perf_names_stay_in_the_results_folder() {
        assert_eq!(file_name("prose-200@t40"), "prose-200@t40.json");
        assert_eq!(file_name("../../etc/passwd"), ".._.._etc_passwd.json");
        assert_eq!(file_name("a\\b c:d"), "a_b_c_d.json");
    }

    #[test]
    fn perf_config_is_inline_json_or_a_file() {
        assert_eq!(parse(r#" {"out": "/r", "runs": []} "#).unwrap()["out"], "/r");
        let path = std::env::temp_dir().join(format!("ompi-perf-test-{}.json", std::process::id()));
        std::fs::write(&path, r#"{"label": "x"}"#).unwrap();
        assert_eq!(parse(path.to_str().unwrap()).unwrap()["label"], "x");
        std::fs::remove_file(&path).unwrap();
        assert!(parse("/no/such/ompi-perf.json").is_err());
        assert!(parse("{not json").is_err());
    }
}
