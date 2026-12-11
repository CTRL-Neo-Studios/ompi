//! Finding and installing plugins (plans/W22-marketplace.md): pi's own catalog through npm's
//! public registry (packages tagged `pi-package`), and the marketplaces omp keeps. omp's CLI
//! changes marketplaces and installs; what it prints about them is text, so their lists are read
//! from omp's own files, in the layout its docs give (`docs/marketplace.md`).

use crate::{ompcfg, plugins};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

const NPM: &str = "https://registry.npmjs.org";
/// Results per page of a search.
const PAGE: usize = 50;

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent(concat!("ompi/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())
}

async fn get_json(url: reqwest::Url) -> Result<Value, String> {
    let reply = client()?.get(url).header("Accept", "application/json").send().await.map_err(|e| format!("npm: {e}"))?;
    if !reply.status().is_success() {
        return Err(format!("npm answered {}", reply.status()));
    }
    reply.json().await.map_err(|e| format!("npm: {e}"))
}

// ── pi's catalog ──────────────────────────────────────────────────────────────────────────────

/// A page of pi packages matching `text` (the most used first when it is empty), from `from`.
pub async fn search(text: &str, from: usize) -> Result<Value, String> {
    let query = format!("keywords:pi-package {}", text.trim());
    let url = reqwest::Url::parse_with_params(&format!("{NPM}/-/v1/search"), &[("text", query.trim()), ("size", &PAGE.to_string()), ("from", &from.to_string())]).map_err(|e| e.to_string())?;
    Ok(search_results(&get_json(url).await?))
}

fn search_results(body: &Value) -> Value {
    let objects = body.get("objects").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    let results: Vec<Value> = objects
        .iter()
        .filter_map(|o| {
            let p = o.get("package")?;
            let links = p.get("links");
            let link = |k: &str| links.and_then(|l| l.get(k)).and_then(Value::as_str).map(repo_url);
            Some(json!({
                "name": p.get("name")?.as_str()?,
                "version": p.get("version"),
                "description": p.get("description"),
                "date": p.get("date"),
                "publisher": p.pointer("/publisher/username"),
                "downloads": o.pointer("/downloads/monthly"),
                "npm": link("npm"),
                "repository": link("repository"),
                "homepage": link("homepage"),
            }))
        })
        .collect();
    json!({ "more": objects.len() == PAGE, "results": results })
}

/// A web address for a repository as npm records it (`git+https://….git`, `git@github.com:o/r`).
fn repo_url(s: &str) -> String {
    let s = s.strip_prefix("git+").unwrap_or(s);
    let s = s.strip_suffix(".git").unwrap_or(s);
    if let Some(rest) = s.strip_prefix("git@github.com:") {
        return format!("https://github.com/{rest}");
    }
    s.replace("git://", "https://").replace("ssh://git@", "https://")
}

/// npm's rule for a package name, so the name can go into a URL path as it is.
fn npm_name(name: &str) -> bool {
    let ok = |part: &str| !part.is_empty() && !part.starts_with('.') && part.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "-._~".contains(c));
    match name.strip_prefix('@').and_then(|n| n.split_once('/')) {
        Some((scope, rest)) => ok(scope) && ok(rest),
        None => !name.starts_with('@') && ok(name),
    }
}

/// What the install dialog says about an npm package before it is installed: who published it,
/// what it adds by its manifest, and whether it is built on pi's terminal interface, which omp
/// no longer provides (W22.0: every such package failed to install).
pub async fn package(name: &str) -> Result<Value, String> {
    if !npm_name(name) {
        return Err(format!("not an npm package name: {name:?}"));
    }
    let url = reqwest::Url::parse(&format!("{NPM}/{name}/latest")).map_err(|e| e.to_string())?;
    Ok(package_info(&get_json(url).await?))
}

fn package_info(body: &Value) -> Value {
    let manifest = body.get("omp").filter(|m| m.is_object()).or_else(|| body.get("pi")).and_then(Value::as_object);
    // Only what a package adds: pi's manifest also holds gallery media (`image`, `video`).
    const PARTS: [&str; 7] = ["skills", "extensions", "prompts", "themes", "tools", "hooks", "commands"];
    let parts: Vec<&str> = manifest.map(|m| PARTS.into_iter().filter(|k| m.get(*k).is_some_and(|v| !v.is_null())).collect()).unwrap_or_default();
    let depends = |key: &str| body.get(key).and_then(Value::as_object).is_some_and(|d| d.contains_key("@earendil-works/pi-tui"));
    let repository = body.pointer("/repository/url").or_else(|| body.get("repository")).and_then(Value::as_str).map(repo_url);
    json!({
        "name": body.get("name"),
        "version": body.get("version"),
        "description": body.get("description"),
        "publisher": body.pointer("/_npmUser/name"),
        "repository": repository,
        "parts": parts,
        "usesPiTui": depends("dependencies") || depends("peerDependencies"),
        "size": body.pointer("/dist/unpackedSize"),
    })
}

/// Install an npm package, a Git source or `name@marketplace` (omp's `plugin install`). Returns
/// the installed list afterwards.
pub async fn install(spec: &str) -> Result<Value, String> {
    if spec.is_empty() || spec.starts_with('-') {
        return Err(format!("not something to install: {spec:?}"));
    }
    plugins::run(&["plugin", "install", spec]).await?;
    plugins::list().await
}

// ── Marketplaces ──────────────────────────────────────────────────────────────────────────────

/// omp's user data folder, the parent of its plugins folder, which `omp plugin doctor` names
/// ("Found at <path>"). `marketplaces.json` lives there whatever the profile or XDG setup.
async fn data_root() -> Result<PathBuf, String> {
    let checks = plugins::doctor(false).await?;
    let dir = checks
        .as_array()
        .into_iter()
        .flatten()
        .find(|c| c.get("name").and_then(Value::as_str) == Some("plugins_directory"))
        .and_then(|c| c.get("message")?.as_str()?.strip_prefix("Found at ").map(PathBuf::from))
        .ok_or("omp didn't say where its plugins folder is")?;
    dir.parent().map(Path::to_path_buf).ok_or_else(|| "omp's plugins folder has no parent".into())
}

/// The marketplaces added, each with its catalog: `[{ name, sourceType, sourceUri, updatedAt,
/// description, owner, plugins: [...] }]`, in the order they were added.
pub async fn marketplaces() -> Result<Value, String> {
    let root = data_root().await?;
    tokio::task::spawn_blocking(move || read_marketplaces(&root)).await.map_err(|e| e.to_string())?
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

fn read_marketplaces(root: &Path) -> Result<Value, String> {
    let Some(registry) = read_json(&root.join("marketplaces.json")) else { return Ok(json!([])) };
    let list = registry.get("marketplaces").and_then(Value::as_array).cloned().unwrap_or_default();
    Ok(Value::Array(
        list.iter()
            .map(|m| {
                let s = |k: &str| m.get(k).and_then(Value::as_str);
                let catalog_path = s("catalogPath").map(PathBuf::from);
                let catalog = catalog_path.as_deref().and_then(read_json).unwrap_or(Value::Null);
                // Where a plugin kept inside the marketplace lives: the folder added, or omp's clone.
                let base = if s("sourceType") == Some("local") { s("sourceUri").map(PathBuf::from) } else { catalog_path.as_deref().and_then(Path::parent).map(Path::to_path_buf) };
                let plugin_root = catalog.pointer("/metadata/pluginRoot").and_then(Value::as_str);
                let plugins: Vec<Value> = catalog.get("plugins").and_then(Value::as_array).into_iter().flatten().filter_map(|e| plugin_entry(e, base.as_deref(), plugin_root)).collect();
                json!({
                    "name": s("name"),
                    "sourceType": s("sourceType"),
                    "sourceUri": s("sourceUri"),
                    "updatedAt": s("updatedAt"),
                    "description": catalog.pointer("/metadata/description"),
                    "owner": catalog.pointer("/owner/name"),
                    "plugins": plugins,
                })
            })
            .collect(),
    ))
}

/// One plugin of a catalog, with where its files come from: `here` (inside the marketplace, so
/// what it adds can be read now) or the repository it is fetched from.
fn plugin_entry(e: &Value, base: Option<&Path>, plugin_root: Option<&str>) -> Option<Value> {
    let name = e.get("name")?.as_str()?;
    let source = e.get("source")?;
    let (from, dir) = match source {
        Value::String(rel) => {
            let dir = base.and_then(|b| {
                let direct = b.join(rel.trim_start_matches("./"));
                let under = plugin_root.map(|r| b.join(r.trim_start_matches("./")).join(rel.trim_start_matches("./")));
                [Some(direct), under].into_iter().flatten().find(|d| d.is_dir())
            });
            (Value::String("here".into()), dir)
        }
        Value::Object(o) => {
            let s = |k: &str| o.get(k).and_then(Value::as_str);
            let url = match s("source") {
                Some("github") => s("repo").map(|r| format!("https://github.com/{r}")),
                _ => s("url").map(repo_url),
            };
            (url.map(Value::String).unwrap_or(Value::Null), None)
        }
        _ => (Value::Null, None),
    };
    let parts = dir.as_deref().map(parts_of);
    Some(json!({
        "name": name,
        "displayName": e.get("displayName"),
        "description": e.get("description"),
        "version": e.get("version"),
        "category": e.get("category"),
        "author": e.pointer("/author/name"),
        "homepage": e.get("homepage"),
        "from": from,
        "parts": parts.as_ref().map(|p| &p.0),
        "claudeHooks": parts.as_ref().map(|p| p.1),
    }))
}

/// What a plugin folder adds, as words, and whether it has Claude Code's `hooks/hooks.json`,
/// which omp doesn't run (W22 §6: omp reads hooks from `hooks/pre` and `hooks/post`).
fn parts_of(dir: &Path) -> (Vec<&'static str>, bool) {
    let has = |p: &str| dir.join(p).exists();
    let mut parts = Vec::new();
    for (path, word) in [("skills", "skills"), ("commands", "commands"), ("agents", "agents"), ("rules", "rules"), ("tools", "tools")] {
        if has(path) {
            parts.push(word);
        }
    }
    if has("hooks/pre") || has("hooks/post") {
        parts.push("hooks");
    }
    if has(".mcp.json") {
        parts.push("MCP servers");
    }
    let pkg = read_json(&dir.join("package.json"));
    if pkg.as_ref().and_then(|p| p.pointer("/omp/extensions").or_else(|| p.pointer("/pi/extensions"))).is_some() {
        parts.push("extensions");
    }
    (parts, has("hooks/hooks.json"))
}

fn checked(what: &str, s: &str) -> Result<(), String> {
    if s.is_empty() || s.starts_with('-') { Err(format!("not a {what}: {s:?}")) } else { Ok(()) }
}

/// Add a marketplace by `owner/repo`, URL or folder. Returns the marketplaces afterwards.
pub async fn add(source: &str) -> Result<Value, String> {
    checked("marketplace source", source)?;
    plugins::run(&["plugin", "marketplace", "add", source]).await?;
    marketplaces().await
}

/// Fetch a marketplace's catalog again, or every one's. Returns the marketplaces afterwards.
pub async fn refresh(name: Option<&str>) -> Result<Value, String> {
    match name {
        Some(n) => {
            checked("marketplace", n)?;
            plugins::run(&["plugin", "marketplace", "update", n]).await?
        }
        None => plugins::run(&["plugin", "marketplace", "update"]).await?,
    };
    marketplaces().await
}

/// Remove a marketplace; its installed plugins stay. Returns the marketplaces afterwards.
pub async fn remove(name: &str) -> Result<Value, String> {
    checked("marketplace", name)?;
    plugins::run(&["plugin", "marketplace", "remove", name]).await?;
    marketplaces().await
}

/// Upgrade a marketplace plugin to its catalog's version. Returns the installed list afterwards.
pub async fn upgrade(id: &str) -> Result<Value, String> {
    checked("plugin", id)?;
    plugins::run(&["plugin", "upgrade", id]).await?;
    plugins::list().await
}

// ── Updates ───────────────────────────────────────────────────────────────────────────────────

/// Plugins with a newer version: `[{ id, from, to }]`. Marketplaces' catalogs are fetched again
/// first; an npm plugin is compared with npm's newest. A linked plugin has nothing to compare.
pub async fn updates() -> Result<Value, String> {
    let mut found = Vec::new();
    let installed = plugins::list().await?;
    if installed.get("marketplace").and_then(Value::as_array).is_some_and(|m| !m.is_empty()) {
        // A catalog that can't be fetched leaves the one cached; the comparison still runs.
        let _ = plugins::run(&["plugin", "marketplace", "update"]).await;
        let ran = ompcfg::cli(&["plugin", "upgrade", "--dry-run"]).await?;
        found.extend(parse_upgrades(&ran.stdout).into_iter().map(|(id, from, to)| json!({ "id": id, "from": from, "to": to })));
    }
    for p in installed.get("npm").and_then(Value::as_array).into_iter().flatten() {
        let (Some(name), Some(path), Some(have)) = (p.get("name").and_then(Value::as_str), p.get("path").and_then(Value::as_str), p.get("version").and_then(Value::as_str)) else { continue };
        if leads_elsewhere(std::path::Path::new(path)) || !npm_name(name) {
            continue;
        }
        let Ok(url) = reqwest::Url::parse(&format!("{NPM}/{name}/latest")) else { continue };
        if let Some(newest) = get_json(url).await.ok().and_then(|v| v.get("version")?.as_str().map(String::from)) {
            if newest != have {
                found.push(json!({ "id": name, "from": have, "to": newest }));
            }
        }
    }
    Ok(Value::Array(found))
}

/// The entry itself is a link (a symlink, or on Windows a junction, which isn't one): it resolves
/// to somewhere other than its own folder's resolved path plus its name. Comparing both sides
/// resolved keeps Windows' `\\?\` prefix and links further up out of it.
fn leads_elsewhere(path: &std::path::Path) -> bool {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else { return false };
    matches!((path.canonicalize(), parent.canonicalize()), (Ok(real), Ok(dir)) if real != dir.join(name))
}

/// `omp plugin upgrade --dry-run`'s lines: "[dry-run] Would upgrade a@m (user): 1.0.0 -> 1.1.0",
/// or the same without the prefix, one per plugin and scope.
fn parse_upgrades(text: &str) -> Vec<(String, String, String)> {
    text.lines()
        .filter_map(|l| {
            let l = l.trim();
            let l = l.strip_prefix("[dry-run] Would upgrade ").unwrap_or(l);
            let (head, versions) = l.split_once("): ")?;
            let (id, _scope) = head.split_once(" (")?;
            let (from, to) = versions.split_once(" -> ")?;
            Some((id.to_string(), from.trim().to_string(), to.trim().to_string()))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_replies_become_rows() {
        let body = json!({ "objects": [{ "package": { "name": "pi-x", "version": "1.0.0", "description": "Does x", "date": "2026-11-04", "publisher": { "username": "nico" }, "links": { "npm": "https://www.npmjs.com/package/pi-x", "repository": "git+https://github.com/n/pi-x.git" } }, "downloads": { "monthly": 12 } }, { "nothing": true }] });
        let v = search_results(&body);
        assert_eq!(v["results"][0], json!({ "name": "pi-x", "version": "1.0.0", "description": "Does x", "date": "2026-11-04", "publisher": "nico", "downloads": 12, "npm": "https://www.npmjs.com/package/pi-x", "repository": "https://github.com/n/pi-x", "homepage": null }));
        assert_eq!(v["results"].as_array().unwrap().len(), 1);
        assert_eq!(v["more"], false);
    }

    #[test]
    fn a_package_says_what_it_adds_and_whether_it_needs_pis_terminal() {
        let tui = json!({ "name": "pi-mcp-adapter", "version": "7.0.1", "pi": { "extensions": ["./index.ts"], "video": "x" }, "dependencies": { "@earendil-works/pi-tui": "^1" }, "_npmUser": { "name": "nico" }, "repository": { "url": "git+https://github.com/n/a.git" } });
        let v = package_info(&tui);
        assert_eq!(v["parts"], json!(["extensions"]));
        assert_eq!(v["usesPiTui"], true);
        assert_eq!(v["publisher"], "nico");
        assert_eq!(v["repository"], "https://github.com/n/a");
        let plain = json!({ "name": "p", "omp": { "skills": ["./s"], "version": "1" }, "pi": { "extensions": [] }, "peerDependencies": { "react": "1" } });
        assert_eq!(package_info(&plain)["parts"], json!(["skills"]));
        assert_eq!(package_info(&plain)["usesPiTui"], false);
    }

    #[test]
    fn only_npm_names_reach_a_url() {
        assert!(npm_name("pi-x") && npm_name("@dietrichgebert/ponytail"));
        assert!(!npm_name("../etc") && !npm_name("@a/b/c") && !npm_name("A") && !npm_name("@x") && !npm_name(""));
    }

    #[test]
    fn upgrade_lines_parse() {
        let text = "[dry-run] Would upgrade hello@w22 (user): 1.0.0 -> 1.1.0\n  other@m (project): 2 -> 3\n[dry-run] All marketplace plugins are up to date\n";
        assert_eq!(parse_upgrades(text), vec![("hello@w22".into(), "1.0.0".into(), "1.1.0".into()), ("other@m".into(), "2".into(), "3".into())]);
    }

    #[test]
    fn catalogs_read_with_where_each_plugin_comes_from() {
        let root = std::env::temp_dir().join(format!("ompi-market-{}", std::process::id()));
        let market = root.join("market");
        std::fs::create_dir_all(market.join("plugins/cmds/commands")).unwrap();
        std::fs::create_dir_all(market.join("plugins/hooky/hooks")).unwrap();
        std::fs::write(market.join("plugins/hooky/hooks/hooks.json"), "{}").unwrap();
        let catalog = root.join("marketplace.json");
        std::fs::write(&catalog, json!({ "name": "m", "owner": { "name": "O" }, "metadata": { "description": "D" }, "plugins": [
            { "name": "cmds", "source": "./plugins/cmds", "category": "development", "author": { "name": "A" } },
            { "name": "hooky", "source": "./plugins/hooky" },
            { "name": "far", "source": { "source": "github", "repo": "o/r" } },
            { "nameless": true },
        ] }).to_string()).unwrap();
        std::fs::write(root.join("marketplaces.json"), json!({ "version": 1, "marketplaces": [{ "name": "m", "sourceType": "local", "sourceUri": market, "catalogPath": catalog }] }).to_string()).unwrap();
        let v = read_marketplaces(&root).unwrap();
        std::fs::remove_dir_all(&root).unwrap();
        let m = &v[0];
        assert_eq!((m["name"].as_str(), m["description"].as_str(), m["owner"].as_str()), (Some("m"), Some("D"), Some("O")));
        let p = m["plugins"].as_array().unwrap();
        assert_eq!(p.len(), 3);
        assert_eq!((p[0]["from"].as_str(), p[0]["parts"].clone(), p[0]["author"].as_str()), (Some("here"), json!(["commands"]), Some("A")));
        assert_eq!((p[1]["parts"].clone(), p[1]["claudeHooks"].clone()), (json!([]), json!(true)));
        assert_eq!((p[2]["from"].as_str(), p[2]["parts"].clone()), (Some("https://github.com/o/r"), Value::Null));
        assert_eq!(read_marketplaces(&root.join("none")).unwrap(), json!([]));
    }

    #[test]
    fn a_linked_plugin_is_told_from_an_installed_one() {
        let d = std::env::temp_dir().join(format!("ompi-market-link-{}", std::process::id()));
        let (real, link) = (d.join("real"), d.join("link"));
        std::fs::create_dir_all(&real).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&real, &link).unwrap();
        // A junction, as a link made without Developer Mode is.
        #[cfg(windows)]
        assert!(std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(&link).arg(&real).output().unwrap().status.success());
        assert!(leads_elsewhere(&link));
        assert!(!leads_elsewhere(&real), "a plain folder, under a temp folder that may itself be a link");
        let _ = std::fs::remove_dir_all(&d);
    }
}
