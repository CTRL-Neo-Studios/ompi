//! omp's plugins, for Settings › Plugins (plans/W21-plugins.md): `omp plugin …` in the agent
//! folder, as `omp config` is run (ompcfg.rs), so omp checks and stores everything itself. After
//! a change the list or the settings are read again rather than taken from what the change
//! printed: `config set` answers in text, and `features --set` prints text before its JSON.

use crate::{omp, ompcfg};
use serde_json::Value;
use std::path::Path;

/// What omp said went wrong, up to the usage hint after a blank line, without the `✘ ` mark and
/// the `Error: ` it repeats ("✘ Failed to enable x: Error: Plugin x not found" reads "Failed to
/// enable x: Plugin x not found"). A failed install gives its reason on the lines after the first.
fn failure(ran: &omp::Ran) -> String {
    let text = if ran.stderr.trim().is_empty() { ran.stdout.trim() } else { ran.stderr.trim() };
    let text = text.split("\n\n").next().unwrap_or("").trim();
    let text = text.strip_prefix("✘ ").unwrap_or(text);
    let text = text.strip_prefix("Error: ").unwrap_or(text).replace(": Error: ", ": ");
    if text.is_empty() { "omp plugin failed".into() } else { text }
}

/// A plugin's name or a setting's key goes to omp as an argument of its own; one that starts with
/// `-` would be read as a flag.
fn checked(what: &str, s: &str) -> Result<(), String> {
    if s.is_empty() || s.starts_with('-') { Err(format!("not a {what}: {s:?}")) } else { Ok(()) }
}

pub(crate) async fn run(args: &[&str]) -> Result<String, String> {
    let ran = ompcfg::cli(args).await?;
    if ran.ok { Ok(ran.stdout) } else { Err(failure(&ran)) }
}

async fn run_json(args: &[&str]) -> Result<Value, String> {
    let out = run(args).await?;
    serde_json::from_str(&out).map_err(|e| format!("omp {}: {e}", args[..2.min(args.len())].join(" ")))
}

/// Installed plugins: `{ npm: [...], marketplace: [...] }` as `omp plugin list --json` gives them,
/// each npm one with its package's `description`, which omp's manifest leaves out, and the views
/// it declares for ompi (`ompi.views`, plans/W24-creator-mode.md §3.4).
pub async fn list() -> Result<Value, String> {
    let mut v = run_json(&["plugin", "list", "--json"]).await?;
    describe(&mut v, |dir| crate::made::package(Path::new(dir)));
    Ok(v)
}

fn describe(v: &mut Value, read: impl Fn(&str) -> Option<Value>) {
    for p in v.get_mut("npm").and_then(Value::as_array_mut).into_iter().flatten() {
        let Some(pkg) = p.get("path").and_then(Value::as_str).and_then(&read) else { continue };
        if let Some(d) = pkg.get("description").and_then(Value::as_str).map(str::trim).filter(|d| !d.is_empty()) {
            p["description"] = Value::String(d.into());
        }
        if let Some(folder) = p.get("path").and_then(Value::as_str).and_then(crate::made::made_folder) {
            p["madeIn"] = Value::String(folder);
        }
        let views = crate::made::views(&pkg);
        if !views.is_empty() {
            p["views"] = serde_json::to_value(views).unwrap_or_default();
        }
    }
}

/// Switch a plugin on or off; a marketplace one also takes its scope. Returns the list afterwards.
pub async fn set_enabled(name: &str, enabled: bool, scope: Option<&str>) -> Result<Value, String> {
    checked("plugin", name)?;
    let mut args = vec!["plugin", if enabled { "enable" } else { "disable" }, name, "--json"];
    if let Some(s) = scope {
        args.extend(["--scope", if s == "project" { "project" } else { "user" }]);
    }
    run(&args).await?;
    list().await
}

/// A plugin's features: `{ plugin, enabledFeatures, availableFeatures }`.
pub async fn features(name: &str) -> Result<Value, String> {
    checked("plugin", name)?;
    run_json(&["plugin", "features", name, "--json"]).await
}

/// Turn on exactly `on` of a plugin's features. omp's `--set` ignores an empty list, so none on
/// is every feature turned off. Returns the features afterwards.
pub async fn set_features(name: &str, on: &[String]) -> Result<Value, String> {
    checked("plugin", name)?;
    if on.is_empty() {
        let all = features(name).await?;
        let names: Vec<&str> = all.get("availableFeatures").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
        if !names.is_empty() {
            run(&["plugin", "features", name, "--disable", &names.join(","), "--json"]).await?;
        }
    } else {
        run(&["plugin", "features", name, "--set", &on.join(","), "--json"]).await?;
    }
    features(name).await
}

/// A plugin's settings and their schema: `{ settings, schema, secretsSet }`. omp prints a stored
/// secret in the clear; ompi never shows one again, so its value is left out and its key listed
/// in `secretsSet` (W21.D8).
pub async fn settings(name: &str) -> Result<Value, String> {
    checked("plugin", name)?;
    let mut v = run_json(&["plugin", "config", "list", name, "--json"]).await?;
    redact(&mut v);
    Ok(v)
}

fn redact(v: &mut Value) {
    let secret: Vec<String> = v
        .get("schema")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(|(_, s)| s.get("secret").and_then(Value::as_bool) == Some(true))
        .map(|(k, _)| k.clone())
        .collect();
    let mut set = Vec::new();
    if let Some(values) = v.get_mut("settings").and_then(Value::as_object_mut) {
        for k in &secret {
            if values.remove(k).is_some() {
                set.push(Value::String(k.clone()));
            }
        }
    }
    v["secretsSet"] = Value::Array(set);
}

/// Set one setting (`value` as typed; omp checks it against the schema), or delete it back to its
/// default with `None`. Returns the settings afterwards.
pub async fn set_setting(name: &str, key: &str, value: Option<&str>) -> Result<Value, String> {
    checked("plugin", name)?;
    checked("setting", key)?;
    match value {
        // `--`: a value such as `-1` would otherwise be read as a flag.
        Some(v) => run(&["plugin", "config", "set", name, key, "--", v]).await?,
        None => run(&["plugin", "config", "delete", name, key]).await?,
    };
    settings(name).await
}

/// omp's checks of the plugins folder and each plugin: `[{ name, status, message }]`; `fix`
/// repairs what omp can.
pub async fn doctor(fix: bool) -> Result<Value, String> {
    run_json(if fix { &["plugin", "doctor", "--fix", "--json"] } else { &["plugin", "doctor", "--json"] }).await
}

/// `{ upgraded, from, to, changed }`.
pub async fn upgrade(name: &str) -> Result<Value, String> {
    checked("plugin", name)?;
    run_json(&["plugin", "upgrade", name, "--json"]).await
}

/// Remove a plugin; a linked one loses only its link. Returns the list afterwards.
pub async fn uninstall(name: &str) -> Result<Value, String> {
    checked("plugin", name)?;
    run(&["plugin", "uninstall", name, "--json"]).await?;
    list().await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn failure_reads_as_omp_meant_it() {
        let ran = |stderr: &str| omp::Ran { ok: false, stdout: String::new(), stderr: stderr.into() };
        assert_eq!(failure(&ran("✘ Failed to enable nope: Error: Plugin nope not found in runtime config\n")), "Failed to enable nope: Plugin nope not found in runtime config");
        assert_eq!(failure(&ran("Must be one of: low, high")), "Must be one of: low, high");
        assert_eq!(failure(&ran("")), "omp plugin failed");
    }

    #[test]
    fn names_that_read_as_flags_are_refused() {
        assert!(checked("plugin", "--scope").is_err());
        assert!(checked("plugin", "").is_err());
        assert!(checked("plugin", "@scope/pkg").is_ok());
    }

    #[test]
    fn descriptions_and_views_join_npm_plugins_only() {
        let mut v = json!({ "npm": [{ "name": "a", "path": "/p/a" }, { "name": "b", "path": "/p/b" }], "marketplace": [{ "id": "c@m" }] });
        describe(&mut v, |p| (p == "/p/a").then(|| json!({ "description": " Does a ", "ompi": { "views": [{ "id": "v", "file": "v.html" }] } })));
        assert_eq!(v["npm"][0]["description"], "Does a");
        assert_eq!(v["npm"][0]["views"][0]["id"], "v");
        assert!(v["npm"][1].get("description").is_none());
        assert!(v["marketplace"][0].get("description").is_none());
    }

    #[test]
    fn secrets_are_never_handed_on() {
        let mut v = json!({ "settings": { "token": "s3cret", "level": "high" }, "schema": { "token": { "type": "string", "secret": true }, "key": { "type": "string", "secret": true }, "level": { "type": "enum" } } });
        redact(&mut v);
        assert_eq!(v["settings"], json!({ "level": "high" }));
        assert_eq!(v["secretsSet"], json!(["token"]));
    }
}
