//! Native Rust extension manifest scanner ("Extensions as Data"),
//! mirroring `rokartur/rscode`'s `exthost/src/scan.rs`.
//!
//! Reads every installed extension's `package.json` natively in Rust without spawning JS.
//! Declarative extensions (themes, icon themes, grammars, snippets, language configs)
//! work immediately with zero JS startup or memory cost. Code-carrying extensions are
//! activated lazily when a matching activation event fires.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, OnceLock};

static CATALOG_CACHE: OnceLock<Mutex<Option<Vec<ScannedExtension>>>> = OnceLock::new();

pub fn invalidate_catalog_cache() {
    if let Some(lock) = CATALOG_CACHE.get() {
        if let Ok(mut guard) = lock.lock() {
            *guard = None;
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionStoreConfig {
    pub id: String,
    pub name: String,
    /// Open VSX API root (e.g. `https://open-vsx.org/api`).
    pub api_url: String,
    pub enabled: bool,
    pub kind: String, // "openvsx" | "vsix-gallery"
}

impl Default for ExtensionStoreConfig {
    fn default() -> Self {
        Self {
            id: "openvsx".to_string(),
            name: "Open VSX".to_string(),
            api_url: "https://open-vsx.org/api".to_string(),
            enabled: true,
            kind: "openvsx".to_string(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionPersistedState {
    #[serde(default)]
    pub disabled_ids: HashSet<String>,
    #[serde(default)]
    pub stores: Vec<ExtensionStoreConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedContributionsSummary {
    pub themes: usize,
    pub icon_themes: usize,
    pub product_icon_themes: usize,
    pub languages: usize,
    pub grammars: usize,
    pub snippets: usize,
    pub commands: usize,
    pub keybindings: usize,
    pub debuggers: usize,
    pub views: usize,
    pub menus: usize,
    pub configurations: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedExtension {
    pub id: String,
    pub dir: String,
    pub publisher: String,
    pub name: String,
    pub display_name: String,
    pub description: String,
    pub version: String,
    pub main: Option<String>,
    pub browser: Option<String>,
    pub has_code: bool,
    pub is_declarative_only: bool,
    pub enabled: bool,
    pub activation_events: Vec<String>,
    pub extension_dependencies: Vec<String>,
    pub extension_pack: Vec<String>,
    pub summary: ScannedContributionsSummary,
    pub manifest: serde_json::Value,
    pub files: Vec<String>,
}

pub fn mcode_data_dir() -> Result<PathBuf, String> {
    let base = std::env::var_os("LOCALAPPDATA")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("MCode");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating MCode data dir: {e}"))?;
    Ok(dir)
}

pub fn extensions_root_dir() -> Result<PathBuf, String> {
    let dir = mcode_data_dir()?.join("extensions");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating extensions dir: {e}"))?;
    Ok(dir)
}

pub fn state_file_path() -> Result<PathBuf, String> {
    Ok(extensions_root_dir()?.join("_mcode_state.json"))
}

pub fn load_persisted_state() -> ExtensionPersistedState {
    let Ok(path) = state_file_path() else {
        return ExtensionPersistedState {
            disabled_ids: HashSet::new(),
            stores: vec![ExtensionStoreConfig::default()],
        };
    };
    let mut state = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<ExtensionPersistedState>(&s).ok())
        .unwrap_or_default();
    if state.stores.is_empty() {
        state.stores.push(ExtensionStoreConfig::default());
    }
    state
}

pub fn save_persisted_state(state: &ExtensionPersistedState) -> Result<(), String> {
    let path = state_file_path()?;
    let json = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| format!("Failed saving extension state: {e}"))
}

pub fn safe_join(base: &Path, rel: &str) -> Result<PathBuf, String> {
    let mut parts: Vec<std::ffi::OsString> = Vec::new();
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(seg) => parts.push(seg.to_os_string()),
            Component::CurDir => {}
            Component::ParentDir => {
                if parts.pop().is_none() {
                    return Err("Invalid relative path".to_string());
                }
            }
            _ => return Err("Invalid relative path".to_string()),
        }
    }
    let mut out = base.to_path_buf();
    for part in parts {
        out.push(part);
    }
    Ok(out)
}

fn collect_relative_files(base: &Path, cur: &Path, out: &mut Vec<String>, limit: usize) {
    if out.len() >= limit {
        return;
    }
    let Ok(entries) = fs::read_dir(cur) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= limit {
            return;
        }
        let p = entry.path();
        if p.is_dir() {
            if p.file_name().is_some_and(|n| n == "node_modules" || n == ".git") {
                continue;
            }
            collect_relative_files(base, &p, out, limit);
        } else if let Ok(rel) = p.strip_prefix(base) {
            out.push(rel.to_string_lossy().replace('\\', "/"));
        }
    }
}

fn arr_len(obj: Option<&serde_json::Value>, key: &str) -> usize {
    obj.and_then(|c| c.get(key))
        .and_then(|v| v.as_array())
        .map_or(0, Vec::len)
}

fn count_views(contribs: Option<&serde_json::Value>) -> usize {
    contribs
        .and_then(|c| c.get("views"))
        .and_then(|v| v.as_object())
        .map_or(0, |m| {
            m.values()
                .filter_map(|v| v.as_array())
                .map(Vec::len)
                .sum()
        })
}

fn count_menus(contribs: Option<&serde_json::Value>) -> usize {
    contribs
        .and_then(|c| c.get("menus"))
        .and_then(|v| v.as_object())
        .map_or(0, |m| {
            m.values()
                .filter_map(|v| v.as_array())
                .map(Vec::len)
                .sum()
        })
}

fn count_configs(contribs: Option<&serde_json::Value>) -> usize {
    match contribs.and_then(|c| c.get("configuration")) {
        Some(serde_json::Value::Array(arr)) => arr.len(),
        Some(serde_json::Value::Object(_)) => 1,
        _ => 0,
    }
}

/// Derive both explicit and VS Code 1.74+ implicit activation events from a manifest.
pub fn derive_activation_events(manifest: &serde_json::Value) -> Vec<String> {
    let mut events = Vec::new();
    let mut seen = HashSet::new();
    let mut push = |ev: String| {
        if seen.insert(ev.clone()) {
            events.push(ev);
        }
    };

    if let Some(arr) = manifest.get("activationEvents").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(s) = item.as_str() {
                push(s.to_string());
            }
        }
    }

    // VS Code 1.74+ implicit activation events derived from contributes
    let has_main = manifest
        .get("main")
        .and_then(|v| v.as_str())
        .is_some_and(|s| !s.trim().is_empty());
    if has_main {
        if let Some(contribs) = manifest.get("contributes") {
            if let Some(langs) = contribs.get("languages").and_then(|v| v.as_array()) {
                for l in langs {
                    if let Some(id) = l.get("id").and_then(|v| v.as_str()) {
                        push(format!("onLanguage:{id}"));
                    }
                }
            }
            if let Some(cmds) = contribs.get("commands").and_then(|v| v.as_array()) {
                for c in cmds {
                    if let Some(id) = c.get("command").and_then(|v| v.as_str()) {
                        push(format!("onCommand:{id}"));
                    }
                }
            }
            if let Some(views) = contribs.get("views").and_then(|v| v.as_object()) {
                for list in views.values() {
                    if let Some(arr) = list.as_array() {
                        for v in arr {
                            if let Some(id) = v.get("id").and_then(|x| x.as_str()) {
                                push(format!("onView:{id}"));
                            }
                        }
                    }
                }
            }
            if let Some(dbgs) = contribs.get("debuggers").and_then(|v| v.as_array()) {
                if !dbgs.is_empty() {
                    push("onDebug".to_string());
                }
                for d in dbgs {
                    if let Some(t) = d.get("type").and_then(|x| x.as_str()) {
                        push(format!("onDebugResolve:{t}"));
                    }
                }
            }
            if let Some(tasks) = contribs.get("taskDefinitions").and_then(|v| v.as_array()) {
                for t in tasks {
                    if let Some(kind) = t.get("type").and_then(|x| x.as_str()) {
                        push(format!("onTaskType:{kind}"));
                    }
                }
            }
        }
        // If an extension declares `main` and no explicit/implicit events, default to startup
        drop(push);
        if events.is_empty() {
            events.push("onStartupFinished".to_string());
        }
    }

    events
}

fn string_vec_field(manifest: &serde_json::Value, field: &str) -> Vec<String> {
    manifest
        .get(field)
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// Scan all installed extensions natively from disk without touching JS.
/// Results are cached in memory and invalidated only on install/uninstall/toggle.
pub fn scan_installed_extensions() -> Result<Vec<ScannedExtension>, String> {
    let lock = CATALOG_CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(guard) = lock.lock() {
        if let Some(ref cached) = *guard {
            return Ok(cached.clone());
        }
    }

    let root = extensions_root_dir()?;
    let state = load_persisted_state();
    let entries = fs::read_dir(&root).map_err(|e| e.to_string())?;
    let mut out = Vec::new();

    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let dir_name = dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();
        // Skip internal directories (`_storage`, `_logs`, etc.)
        if dir_name.starts_with('_') {
            continue;
        }

        let pkg_path = dir.join("package.json");
        let Ok(pkg_raw) = fs::read_to_string(&pkg_path) else {
            continue;
        };
        let Ok(manifest) = serde_json::from_str::<serde_json::Value>(&pkg_raw) else {
            continue;
        };

        let publisher = manifest
            .get("publisher")
            .and_then(|v| v.as_str())
            .unwrap_or("local")
            .to_string();
        let name = manifest
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or(&dir_name)
            .to_string();
        let display_name = manifest
            .get("displayName")
            .and_then(|v| v.as_str())
            .filter(|s| !s.starts_with('%'))
            .unwrap_or(&name)
            .to_string();
        let description = manifest
            .get("description")
            .and_then(|v| v.as_str())
            .filter(|s| !s.starts_with('%'))
            .unwrap_or("")
            .to_string();
        let version = manifest
            .get("version")
            .and_then(|v| v.as_str())
            .unwrap_or("0.0.0")
            .to_string();
        let main = manifest
            .get("main")
            .and_then(|v| v.as_str())
            .map(str::to_string);
        let browser = manifest
            .get("browser")
            .and_then(|v| v.as_str())
            .map(str::to_string);

        let contribs = manifest.get("contributes");
        let summary = ScannedContributionsSummary {
            themes: arr_len(contribs, "themes"),
            icon_themes: arr_len(contribs, "iconThemes"),
            product_icon_themes: arr_len(contribs, "productIconThemes"),
            languages: arr_len(contribs, "languages"),
            grammars: arr_len(contribs, "grammars"),
            snippets: arr_len(contribs, "snippets"),
            commands: arr_len(contribs, "commands"),
            keybindings: arr_len(contribs, "keybindings"),
            debuggers: arr_len(contribs, "debuggers"),
            views: count_views(contribs),
            menus: count_menus(contribs),
            configurations: count_configs(contribs),
        };

        let has_code = main.is_some();
        let activation_events = derive_activation_events(&manifest);
        let extension_dependencies = string_vec_field(&manifest, "extensionDependencies");
        let extension_pack = string_vec_field(&manifest, "extensionPack");
        let enabled = !state.disabled_ids.contains(&dir_name);
        // Zero-crawl fast scan: MCode reads extension files lazily on demand instead of walking disk at boot.
        let _ = collect_relative_files;
        let files = Vec::new();

        out.push(ScannedExtension {
            id: dir_name,
            dir: dir.to_string_lossy().to_string(),
            publisher,
            name,
            display_name,
            description,
            version,
            main,
            browser,
            has_code,
            is_declarative_only: !has_code,
            enabled,
            activation_events,
            extension_dependencies,
            extension_pack,
            summary,
            manifest,
            files,
        });
    }

    out.sort_by(|a, b| a.id.cmp(&b.id));
    if let Ok(mut guard) = lock.lock() {
        *guard = Some(out.clone());
    }
    Ok(out)
}

/// Match an extension's activation events against an incoming event (e.g. `"onLanguage:rust"`).
pub fn matches_activation_event(ext: &ScannedExtension, event: &str, workspace_path: &str) -> bool {
    if !ext.enabled || !ext.has_code {
        return false;
    }
    for ae in &ext.activation_events {
        if ae == "*" || ae == event {
            return true;
        }
        if ae == "onLanguage" && event.starts_with("onLanguage:") {
            return true;
        }
        if ae == "onDebug" && event.starts_with("onDebug") {
            return true;
        }
        if ae == "onStartupFinished" && event == "onStartupFinished" {
            return true;
        }
        if let Some(rel_glob) = ae.strip_prefix("workspaceContains:") {
            if !workspace_path.is_empty() && workspace_contains_simple(workspace_path, rel_glob) {
                if event == "onStartupFinished" || event == "*" || event == "workspaceContains" {
                    return true;
                }
            }
        }
    }
    false
}

fn workspace_contains_simple(workspace_path: &str, pattern: &str) -> bool {
    let clean = pattern.trim().trim_start_matches("**/");
    let root = Path::new(workspace_path);
    if !clean.contains('*') {
        return root.join(clean).exists();
    }
    if let Some(ext) = clean.strip_prefix("*.") {
        if let Ok(entries) = fs::read_dir(root) {
            for e in entries.flatten().take(200) {
                if e.path()
                    .extension()
                    .and_then(|x| x.to_str())
                    .is_some_and(|x| x.eq_ignore_ascii_case(ext))
                {
                    return true;
                }
            }
        }
    }
    false
}

/// Resolve activation order so `extensionDependencies` always activate before dependents.
pub fn resolve_activation_order(
    targets: &[String],
    catalog: &[ScannedExtension],
) -> Vec<ScannedExtension> {
    let by_id: HashMap<String, &ScannedExtension> = catalog
        .iter()
        .map(|e| (e.id.to_ascii_lowercase(), e))
        .collect();
    let mut visited = HashSet::new();
    let mut ordered = Vec::new();

    fn visit<'a>(
        id_lower: &str,
        by_id: &HashMap<String, &'a ScannedExtension>,
        visited: &mut HashSet<String>,
        ordered: &mut Vec<ScannedExtension>,
    ) {
        if !visited.insert(id_lower.to_string()) {
            return;
        }
        if let Some(ext) = by_id.get(id_lower) {
            if !ext.enabled || !ext.has_code {
                return;
            }
            for dep in &ext.extension_dependencies {
                visit(&dep.to_ascii_lowercase(), by_id, visited, ordered);
            }
            ordered.push((*ext).clone());
        }
    }

    for id in targets {
        visit(&id.to_ascii_lowercase(), &by_id, &mut visited, &mut ordered);
    }
    ordered
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn derives_implicit_activation_events() {
        let manifest = json!({
            "name": "demo-lang",
            "publisher": "acme",
            "main": "./dist/ext.js",
            "activationEvents": [],
            "contributes": {
                "languages": [{ "id": "zig" }],
                "commands": [{ "command": "zig.build" }],
                "views": { "explorer": [{ "id": "zigView" }] },
                "debuggers": [{ "type": "zigdbg" }]
            }
        });
        let events = derive_activation_events(&manifest);
        assert!(events.contains(&"onLanguage:zig".to_string()));
        assert!(events.contains(&"onCommand:zig.build".to_string()));
        assert!(events.contains(&"onView:zigView".to_string()));
        assert!(events.contains(&"onDebug".to_string()));
        assert!(events.contains(&"onDebugResolve:zigdbg".to_string()));
    }

    #[test]
    fn declarative_extension_has_no_js_activation() {
        let manifest = json!({
            "name": "my-theme",
            "publisher": "acme",
            "contributes": {
                "themes": [{ "label": "Cool", "path": "./cool.json" }]
            }
        });
        let events = derive_activation_events(&manifest);
        assert!(events.is_empty());
    }
}
