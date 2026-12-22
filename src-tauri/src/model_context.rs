//! One exact model's input windows in the active omp profile. Never return parser diagnostics,
//! command output or configuration fragments: even a syntax error can contain a credential.
use crate::omp;
use oneyaml::{path, Document, NodeRef};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::hash::{BuildHasher, RandomState};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

const MAX_SAFE: u64 = 9_007_199_254_740_991;
const INVALID: &str = "The models file is invalid or uses unsupported YAML. Fix it in omp before editing windows.";
const CHANGED: &str = "The profile or models file changed. Reopen Context and review the new values.";
const UNSAFE: &str = "Cannot edit this models file without losing settings or comments.";
const VERIFY: &str = "Could not check this install's model policy. Window editing is unavailable.";
const WRITE_FAILED: &str = "Cannot save the models file. Check the profile's permissions and available space.";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelWindow {
    #[serde(skip_serializing_if = "Option::is_none")]
    context_window: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_context_window: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelOverride {
    provider: String,
    model_id: String,
    file: PathBuf,
    revision: String,
    exact: ModelWindow,
    inherited: ModelWindow,
    rules: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ceiling: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    read_only: Option<&'static str>,
}

impl ModelOverride {
    fn validate(&self, next: ModelWindow) -> Result<(), &'static str> {
        if let Some(reason) = self.read_only {
            return Err(reason);
        }
        if next == ModelWindow::default() {
            return Ok(());
        }
        let standard = next.context_window.ok_or("A standard input window is required.")?;
        let largest = next.max_context_window.unwrap_or(standard);
        if standard == 0 || largest > MAX_SAFE || next.max_context_window.is_some_and(|n| n <= standard) {
            return Err("Use positive whole input counts, with extended larger than standard.");
        }
        if self.ceiling.is_some_and(|limit| largest > limit) {
            return Err("This exceeds the input ceiling reported by omp.");
        }
        // omp merges exact fields over wildcards. Omitting a max does not erase a wildcard max.
        if next.max_context_window.is_none() && self.inherited.max_context_window.is_some_and(|n| n > standard) {
            return Err("A wildcard would still select a larger extended window. Use Standard + extended instead.");
        }
        Ok(())
    }
}

// Only '*' is special in omp's modelOverrides keys. In particular, it can span '/'.
fn matches_rule(pattern: &str, id: &str) -> bool {
    let mut parts = pattern.split('*');
    let Some(rest) = id.strip_prefix(parts.next().unwrap()) else { return false };
    let Some(mut rest) = parts.next_back().and_then(|tail| rest.strip_suffix(tail)) else { return false };
    for part in parts.filter(|p| !p.is_empty()) {
        let Some((_, suffix)) = rest.split_once(part) else { return false };
        rest = suffix;
    }
    true
}

// Reject shared nodes, merge keys and duplicate keys rather than relying on two YAML readers
// choosing the same target. This also checks keys outside the edited subtree.
fn unambiguous(node: NodeRef<'_>) -> bool {
    if node.anchor().is_some() || node.alias_name().is_some() || !matches!(node.tag(), Ok(None)) {
        return false;
    }
    if let Some(map) = node.as_mapping() {
        let mut seen = HashSet::with_capacity(map.len());
        return map.iter().all(|(k, v)| unambiguous(k) && k.as_str().is_some_and(|s| s != "<<" && seen.insert(s)) && unambiguous(v));
    }
    node.as_sequence().is_none_or(|seq| seq.iter().all(unambiguous))
}

fn window(node: NodeRef<'_>) -> Result<ModelWindow, &'static str> {
    let fields = node.as_mapping().ok_or(INVALID)?;
    let count = |key: &str| fields.get(key).map(|n| n.as_u64().filter(|v| (1..=MAX_SAFE).contains(v)).ok_or(INVALID)).transpose();
    Ok(ModelWindow { context_window: count("contextWindow")?, max_context_window: count("maxContextWindow")? })
}

fn inspect(doc: &Document, info: &mut ModelOverride) -> Result<(), &'static str> {
    let root = doc.root().ok_or(INVALID)?;
    if doc.has_errors() || !unambiguous(root) {
        return Err(INVALID);
    }
    let Some(providers) = root.as_mapping().ok_or(INVALID)?.get("providers") else { return Ok(()) };
    for (key, provider) in providers.as_mapping().ok_or(INVALID)?.iter() {
        let fields = provider.as_mapping().ok_or(INVALID)?;
        let selected = key.as_str().as_deref() == Some(info.provider.as_str());
        if let Some(models) = fields.get("models") {
            let mut ids = HashSet::new();
            for model in models.as_sequence().ok_or(INVALID)?.iter() {
                let id = model.get("id").and_then(|id| id.as_str()).ok_or(INVALID)?;
                if id.is_empty() || !ids.insert(id) {
                    return Err(INVALID);
                }
                window(model)?;
            }
        }
        let Some(overrides) = fields.get("modelOverrides") else { continue };
        for (k, v) in overrides.as_mapping().ok_or(INVALID)?.iter() {
            let key = k.as_str().ok_or(INVALID)?;
            let layer = window(v)?;
            if !selected || layer == ModelWindow::default() {
                continue;
            }
            if key == info.model_id {
                info.exact = layer;
            } else if matches_rule(&key, &info.model_id) {
                info.rules.push(key.into_owned());
                info.inherited.context_window = layer.context_window.or(info.inherited.context_window);
                info.inherited.max_context_window = layer.max_context_window.or(info.inherited.max_context_window);
            }
        }
    }
    Ok(())
}

fn edit(mut doc: Document, info: &ModelOverride, next: ModelWindow) -> Result<String, &'static str> {
    let provider = info.provider.as_str();
    let id = info.model_id.as_str();
    let comments = doc.comment_ids().len();
    let mut detached = Vec::new();
    for (field, count) in [("contextWindow", next.context_window), ("maxContextWindow", next.max_context_window)] {
        let target = path!["providers", provider, "modelOverrides", id, field];
        if let Some(n) = count {
            doc.set_path(&target, n).map_err(|_| UNSAFE)?;
        } else if let Some(node) = doc.id_of(&target) {
            let removed = doc.remove_node(node).map_err(|_| UNSAFE)?;
            detached.extend(removed.comments().iter().cloned());
        }
    }
    // An empty provider (including only an empty modelOverrides) fails omp's validation.
    if next == ModelWindow::default() {
        for target in [path!["providers", provider, "modelOverrides", id], path!["providers", provider, "modelOverrides"], path!["providers", provider]] {
            let Some(node) = doc.get_path(&target) else { break };
            if !node.as_mapping().is_some_and(|m| m.is_empty()) {
                break;
            }
            let removed = doc.remove_node(node.id()).map_err(|_| UNSAFE)?;
            detached.extend(removed.comments().iter().cloned());
        }
    }
    // A comment on a removed field cannot stay inline. Keep it as a standalone comment.
    let mut text = doc.to_string();
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    for comment in detached {
        if !text.ends_with('\n') {
            text.push_str(newline);
        }
        text.push_str(&comment);
        text.push_str(newline);
    }
    let parsed = Document::parse(&text).map_err(|_| UNSAFE)?;
    if parsed.has_errors() || parsed.comment_ids().len() != comments {
        return Err(UNSAFE);
    }
    Ok(text)
}

struct Snapshot {
    file: PathBuf,
    source: Option<String>,
    permissions: Option<fs::Permissions>,
}

fn snapshot(dir: &Path) -> Result<Snapshot, &'static str> {
    let mut found = None;
    for name in ["models.yml", "models.yaml", "models.json", "models.jsonc"] {
        let file = dir.join(name);
        let meta = match fs::symlink_metadata(&file) {
            Ok(m) => m,
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(_) => return Err("Cannot check the active profile's models file."),
        };
        if found.is_some() || name.starts_with("models.json") {
            return Err("Multiple or legacy models files. Resolve the profile in omp first.");
        }
        if !meta.is_file() || meta.permissions().readonly() {
            return Err("The models file is not a writable regular file.");
        }
        #[cfg(unix)]
        if std::os::unix::fs::MetadataExt::nlink(&meta) != 1 {
            return Err("Cannot replace a hard-linked models file.");
        }
        let text = fs::read_to_string(&file).map_err(|_| "Cannot read the models file as UTF-8.")?;
        found = Some(Snapshot { file, source: Some(text), permissions: Some(meta.permissions()) });
    }
    Ok(found.unwrap_or_else(|| Snapshot { file: dir.join("models.yml"), source: None, permissions: None }))
}

fn load(dir: &Path, info: &mut ModelOverride) -> Result<(Document, Snapshot), &'static str> {
    let current = snapshot(dir)?;
    info.file.clone_from(&current.file);
    // A process-private revision, not a stable fingerprint of a file containing secrets.
    static KEY: LazyLock<RandomState> = LazyLock::new(RandomState::new);
    let hash = KEY.hash_one((&current.file, &current.source, &info.provider, &info.model_id));
    info.revision = format!("{hash:016x}");
    let source = current.source.as_deref().unwrap_or("");
    let mut doc = Document::parse(source).map_err(|_| INVALID)?;
    if source.lines().all(|l| l.trim().is_empty() || l.trim_start().starts_with('#')) {
        doc.set_root(json!({})).map_err(|_| UNSAFE)?;
    }
    inspect(&doc, info)?;
    Ok((doc, current))
}

fn persist(dir: &Path, current: Snapshot, text: &str) -> Result<(), &'static str> {
    fs::create_dir_all(dir).map_err(|_| WRITE_FAILED)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|_| WRITE_FAILED)?;
    tmp.write_all(text.as_bytes()).map_err(|_| WRITE_FAILED)?;
    if let Some(mode) = &current.permissions {
        tmp.as_file().set_permissions(mode.clone()).map_err(|_| WRITE_FAILED)?;
    }
    tmp.as_file().sync_all().map_err(|_| WRITE_FAILED)?;
    let latest = snapshot(dir)?;
    if latest.file != current.file || latest.source != current.source || latest.permissions != current.permissions {
        return Err(CHANGED);
    }
    if current.source.is_some() {
        tmp.persist(&current.file).map_err(|_| WRITE_FAILED)?;
    } else {
        tmp.persist_noclobber(&current.file).map_err(|_| CHANGED)?;
    }
    Ok(())
}

// An isolated catalog lookup, not a provider request. Never copy the user's profile, credentials,
// settings, URLs or extensions. A catalog maxContextWindow is not an override ceiling.
async fn catalog_ceiling(omp: &omp::Omp, provider: &str, id: &str) -> Result<Option<u64>, &'static str> {
    let home = tempfile::tempdir().map_err(|_| VERIFY)?;
    let path = home.path().to_str().ok_or(VERIFY)?;
    let mut env: HashMap<_, _> = omp.env.iter().filter(|(k, _)| matches!(k.as_str(), "PATH" | "SYSTEMROOT" | "SystemRoot" | "PATHEXT" | "COMSPEC")).map(|(k, v)| (k.clone(), v.clone())).collect();
    for key in ["HOME", "USERPROFILE", "PI_CODING_AGENT_DIR"] {
        env.insert(key.into(), path.into());
    }
    let local = "http://127.0.0.1:1";
    for key in ["HTTP_PROXY", "HTTPS_PROXY"] {
        env.insert(key.into(), local.into());
    }
    let fixture = json!({"providers": { (provider): {"apiKey":"fixture", "baseUrl":local, "modelOverrides":{(id):{"contextWindow":MAX_SAFE}}}}});
    fs::write(home.path().join("models.yml"), fixture.to_string()).map_err(|_| VERIFY)?;
    let args = ["models", "find", "--no-extensions", "--json", "--", id];
    let ran = omp::exec(Path::new(&omp.info.path), &args, &env, Some(home.path()), None).await.map_err(|_| VERIFY)?;
    if !ran.ok || ran.stderr.contains("validation failed") {
        return Err(VERIFY);
    }
    let response: Value = serde_json::from_str(&ran.stdout).map_err(|_| VERIFY)?;
    let row = response["models"].as_array().ok_or(VERIFY)?.iter().find(|m| m["provider"] == provider && m["id"] == id);
    Ok(row.and_then(|m| m["contextWindow"].as_u64()).filter(|n| *n < MAX_SAFE))
}

fn transact(dir: &Path, mut info: ModelOverride, save: Option<(&str, ModelWindow)>) -> Result<ModelOverride, &'static str> {
    // Serialize saves even when two windows present the same revision.
    static WRITER: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
    let _guard = save.map(|_| WRITER.lock());
    let (doc, current) = match load(dir, &mut info) {
        Ok(result) => result,
        Err(reason) if save.is_none() => {
            info.read_only = Some(reason);
            return Ok(info);
        }
        Err(reason) => return Err(reason),
    };
    let Some((revision, next)) = save else { return Ok(info) };
    info.validate(next)?;
    if revision != info.revision {
        return Err(CHANGED);
    }
    if next == info.exact {
        return Ok(info);
    }
    let text = edit(doc, &info, next)?;
    persist(dir, current, &text)?;
    info.exact = ModelWindow::default();
    info.inherited = ModelWindow::default();
    info.rules.clear();
    let (_, saved) = load(dir, &mut info)?;
    if saved.source.as_deref() != Some(text.as_str()) || info.exact != next {
        return Err("The models file changed during save. Reopen Context to check what was saved.");
    }
    Ok(info)
}

pub async fn access(provider: &str, model_id: &str, save: Option<(&str, ModelWindow)>) -> Result<ModelOverride, String> {
    if [provider, model_id].iter().any(|s| s.is_empty() || s.trim() != *s || s.contains('*') || s.chars().any(char::is_control) || *s == "__proto__") {
        return Err("Choose an exact provider and model ID.".into());
    }
    let omp = omp::get().await?;
    let dir = PathBuf::from(&omp.info.agent_dir);
    if !dir.is_absolute() {
        return Err("Could not resolve the active omp profile.".into());
    }
    let policy = if omp::parse_version(&omp.info.version).is_some_and(|v| v >= [19, 8, 9]) {
        catalog_ceiling(&omp, provider, model_id).await
    } else {
        Err("Window editing requires omp 19.8.9 or newer.")
    };
    let info = ModelOverride {
        provider: provider.into(), model_id: model_id.into(), file: dir.join("models.yml"), revision: String::new(),
        exact: ModelWindow::default(), inherited: ModelWindow::default(), rules: Vec::new(), ceiling: policy.unwrap_or(None), read_only: policy.err(),
    };
    let update = save.map(|(revision, next)| (revision.to_owned(), next));
    tokio::task::spawn_blocking(move || transact(&dir, info, update.as_ref().map(|(r, n)| (r.as_str(), *n))))
        .await.map_err(|_| "Cannot access the models file.")?.map_err(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> ModelOverride {
        ModelOverride {
            provider: "fixture".into(), model_id: "org/two:main".into(), file: PathBuf::new(), revision: String::new(),
            exact: ModelWindow::default(), inherited: ModelWindow::default(), rules: Vec::new(), ceiling: None, read_only: None,
        }
    }

    const FIXED: ModelWindow = ModelWindow { context_window: Some(140000), max_context_window: None };
    const PAIR: ModelWindow = ModelWindow { context_window: Some(81000), max_context_window: Some(160000) };

    #[test]
    fn creates_only_the_requested_model_then_resets_without_empty_provider() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        let initial = transact(dir, request(), None).unwrap();
        assert!(!initial.file.exists());
        let fixed = transact(dir, request(), Some((&initial.revision, FIXED))).unwrap();
        assert_eq!(fixed.exact, FIXED);
        #[cfg(unix)]
        assert_eq!(std::os::unix::fs::PermissionsExt::mode(&fs::metadata(&fixed.file).unwrap().permissions()) & 0o777, 0o600);
        let paired = transact(dir, request(), Some((&fixed.revision, PAIR))).unwrap();
        assert_eq!(paired.exact, PAIR);
        let reset = transact(dir, request(), Some((&paired.revision, ModelWindow::default()))).unwrap();
        let root: Value = oneyaml::from_str(&fs::read_to_string(reset.file).unwrap()).unwrap();
        assert_eq!(root, json!({"providers": {}}));
    }

    #[test]
    fn preserves_other_routes_fields_comments_order_and_permissions() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("models.yaml");
        let source = r#"# my settings
providers:
  other: {modelOverrides: {"org/two:main": {contextWindow: 222}}}
  fixture:
    apiKey: private-value # keep credential
    modelOverrides:
      '*': {contextWindow: 60000, maxContextWindow: 120000}
      "org/two:main":
        contextWindow: 83000  # normal
        maxTokens: 330
        headers: {X-Key: private-header}
      'o*g/*:main': # nested
        contextWindow: 62000
"#;
        fs::write(&file, source).unwrap();
        #[cfg(unix)]
        fs::set_permissions(&file, std::os::unix::fs::PermissionsExt::from_mode(0o640)).unwrap();
        let mode = fs::metadata(&file).unwrap().permissions();
        let view = transact(dir.path(), request(), None).unwrap();
        assert_eq!(view.file, file);
        assert_eq!(view.rules, ["*", "o*g/*:main"]);
        assert_eq!(view.inherited, ModelWindow { context_window: Some(62000), max_context_window: Some(120000) });
        assert_eq!(view.exact.context_window, Some(83000));
        assert!(!serde_json::to_string(&view).unwrap().contains("private"));
        let save = |r: &str, window| transact(dir.path(), request(), Some((r, window)));
        assert!(save(&view.revision, ModelWindow { context_window: Some(80000), max_context_window: None }).is_err());
        let fixed = save(&view.revision, FIXED).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), source.replace("83000", "140000"));
        assert!(save(&view.revision, PAIR).is_err());
        let paired = save(&fixed.revision, PAIR).unwrap();
        let reset = save(&paired.revision, ModelWindow::default()).unwrap();
        assert_eq!(reset.inherited, view.inherited);
        let text = fs::read_to_string(&file).unwrap();
        assert!(text.contains("# normal"));
        assert!(text.contains("headers: {X-Key: private-header}"));
        assert!(text.contains("apiKey: private-value # keep credential"));
        assert!(text.contains("contextWindow: 222"));
        assert_eq!(mode, fs::metadata(&file).unwrap().permissions());
    }

    #[test]
    fn flow_json_external_edits_and_invalid_values() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("models.yml");
        let source = r#"{"providers":{"fixture":{"apiKey":"secret","models":[{"id":"org/two:main","contextWindow":72000,"maxContextWindow":128000}]}}}"#;
        fs::write(&file, source).unwrap();
        let info = transact(dir.path(), request(), None).unwrap();
        let save = |n| transact(dir.path(), request(), Some((&info.revision, n)));
        for bad in [
            ModelWindow { context_window: Some(0), ..FIXED },
            ModelWindow { context_window: Some(MAX_SAFE + 1), ..FIXED },
            ModelWindow { context_window: Some(160000), ..PAIR },
            ModelWindow { context_window: None, ..PAIR },
        ] {
            assert!(save(bad).is_err());
        }
        let mut capped = request();
        capped.ceiling = Some(150000);
        assert!(transact(dir.path(), capped, Some((&info.revision, PAIR))).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), source);
        let fixed = save(FIXED).unwrap();
        assert!(fs::read_to_string(&file).unwrap().contains(r#""contextWindow":72000,"maxContextWindow":128000"#));
        fs::write(&file, "{}").unwrap();
        assert!(transact(dir.path(), request(), Some((&fixed.revision, PAIR))).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "{}");
    }

    #[test]
    fn refuses_ambiguous_and_malformed_files_without_leaking_their_contents() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("models.yml");
        for bad in ["providers: [secret", "providers: {fixture: {}, fixture: {}}", "providers: &x {fixture: {apiKey: secret}}\nother: *x", "providers: {fixture: {modelOverrides: {id: {contextWindow: secret}}}}"] {
            fs::write(&file, bad).unwrap();
            let view = transact(dir.path(), request(), None).unwrap();
            assert!(view.read_only.is_some());
            assert!(!serde_json::to_string(&view).unwrap().contains("secret"));
            assert!(transact(dir.path(), request(), Some((&view.revision, FIXED))).is_err());
            assert_eq!(fs::read_to_string(&file).unwrap(), bad);
        }
        fs::write(&file, "{}").unwrap();
        fs::write(dir.path().join("models.yaml"), "{}").unwrap();
        assert!(transact(dir.path(), request(), None).unwrap().read_only.is_some());
        assert_eq!(fs::read_to_string(&file).unwrap(), "{}");
    }
}
