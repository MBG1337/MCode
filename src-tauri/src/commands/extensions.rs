use crate::exthost::scan::{
    extensions_root_dir, invalidate_catalog_cache, load_persisted_state, safe_join,
    save_persisted_state, scan_installed_extensions, ExtensionStoreConfig, ScannedExtension,
};
use crate::exthost::session::{ExtensionHostState, ExtensionHostStatus};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::Path;
use tauri::{AppHandle, Emitter, State};
use zip::ZipArchive;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenVsxItem {
    pub id: String,
    pub namespace: String,
    pub name: String,
    pub display_name: String,
    pub description: String,
    pub version: String,
    pub download_url: String,
    pub icon_url: Option<String>,
    pub download_count: u64,
    pub store_name: String,
}

#[derive(Debug, Deserialize)]
struct OpenVsxSearchResponse {
    extensions: Option<Vec<OpenVsxRawExt>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenVsxRawExt {
    namespace: String,
    name: String,
    display_name: Option<String>,
    description: Option<String>,
    version: Option<String>,
    download_count: Option<u64>,
    files: Option<HashMap<String, String>>,
}

fn encode_query_component(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for b in raw.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn has_contributed_themes(manifest: &Value) -> bool {
    manifest
        .get("contributes")
        .and_then(|c| c.get("themes"))
        .and_then(|t| t.as_array())
        .is_some_and(|arr| !arr.is_empty())
}

fn is_proprietary_extension(
    id: &str,
    namespace: &str,
    name: &str,
    display_name: &str,
    description: &str,
) -> bool {
    let id_l = id.to_ascii_lowercase();
    let ns_l = namespace.to_ascii_lowercase();
    let name_l = name.to_ascii_lowercase();
    let disp_l = display_name.to_ascii_lowercase();
    let desc_l = description.to_ascii_lowercase();

    const BLOCKED_NAMESPACES: &[&str] = &[
        "antigravity",
        "anthropic",
        "anysphere",
        "cursor",
        "codeium",
        "windsurf",
        "tabnine",
        "supermaven",
        "augment",
        "ms-vsliveshare",
        "visualstudioexptteam",
    ];
    if BLOCKED_NAMESPACES.iter().any(|b| ns_l == *b) {
        return true;
    }

    const BLOCKED_ID_PREFIXES: &[&str] = &[
        "anthropic.claude-code",
        "openai.chatgpt",
        "github.copilot",
        "github.codespaces",
        "google.antigravity",
        "googlecloudtools.antigravity",
        "sourcegraph.cody",
        "amazonwebservices.amazon-q",
        "ms-vscode.vscode-copilot",
        "ms-vscode-remote.remote-containers",
        "ms-vscode-remote.vscode-remote-extensionpack",
    ];
    if BLOCKED_ID_PREFIXES.iter().any(|p| id_l.starts_with(p)) {
        return true;
    }

    const BLOCKED_KEYWORDS: &[&str] = &[
        "antigravity",
        "claude-code",
        "claude code",
        "github copilot",
        "copilot chat",
        "cursor ai",
        "windsurf",
        "vsliveshare",
        "live share",
    ];
    if BLOCKED_KEYWORDS
        .iter()
        .any(|kw| name_l.contains(kw) || disp_l.contains(kw) || id_l.contains(kw))
    {
        return true;
    }

    if desc_l.contains("requires vs code insiders")
        || desc_l.contains("requires cursor")
        || desc_l.contains("only works in antigravity")
        || desc_l.contains("proprietary vs code api")
    {
        return true;
    }

    false
}

fn extract_vsix_bytes(bytes: &[u8], target_id: Option<&str>) -> Result<ScannedExtension, String> {
    let cursor = std::io::Cursor::new(bytes);
    let mut archive = ZipArchive::new(cursor).map_err(|e| format!("Invalid VSIX archive: {e}"))?;

    let manifest_text = {
        let mut s = String::new();
        let mut loaded = false;
        if let Ok(mut pkg_file) = archive.by_name("extension/package.json") {
            pkg_file
                .read_to_string(&mut s)
                .map_err(|e| format!("Failed reading manifest: {e}"))?;
            loaded = true;
        }
        if !loaded {
            let mut pkg_file = archive
                .by_name("package.json")
                .map_err(|_| "VSIX missing extension/package.json".to_string())?;
            pkg_file
                .read_to_string(&mut s)
                .map_err(|e| format!("Failed reading manifest: {e}"))?;
        }
        s
    };

    let manifest: Value =
        serde_json::from_str(&manifest_text).map_err(|e| format!("Invalid package.json: {e}"))?;
    let has_entry_or_contribs = has_contributed_themes(&manifest)
        || manifest.get("contributes").is_some()
        || manifest.get("main").and_then(Value::as_str).is_some()
        || manifest.get("browser").and_then(Value::as_str).is_some()
        || manifest.get("extensionPack").and_then(Value::as_array).is_some();
    if !has_entry_or_contribs {
        return Err("Invalid VS Code extension: missing contributes, main entry, or extensionPack.".to_string());
    }

    let publisher = manifest
        .get("publisher")
        .and_then(Value::as_str)
        .unwrap_or("local");
    let name = manifest
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("extension");
    let display_name = manifest
        .get("displayName")
        .and_then(Value::as_str)
        .unwrap_or(name);
    let description = manifest
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or("");
    let canonical_id = target_id
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("{publisher}.{name}"));

    if is_proprietary_extension(&canonical_id, publisher, name, display_name, description)
        || manifest
            .get("enabledApiProposals")
            .and_then(Value::as_array)
            .is_some_and(|arr| !arr.is_empty())
    {
        return Err(format!(
            "Extension '{canonical_id}' uses proprietary IDE-internal or proposed APIs not supported in MCode."
        ));
    }

    let safe_id: String = canonical_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();

    let ext_dir = extensions_root_dir()?.join(&safe_id);
    if ext_dir.exists() {
        let _ = fs::remove_dir_all(&ext_dir);
    }
    fs::create_dir_all(&ext_dir).map_err(|e| format!("Failed creating extension dir: {e}"))?;

    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
        let raw_name = file.name().replace('\\', "/");
        let rel = raw_name.strip_prefix("extension/").unwrap_or(&raw_name);
        if rel.is_empty() || raw_name.ends_with('/') {
            continue;
        }
        if !raw_name.starts_with("extension/")
            && (raw_name == "[Content_Types].xml" || raw_name == "extension.vsixmanifest")
        {
            continue;
        }
        let dest = safe_join(&ext_dir, rel)?;
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out_file = fs::File::create(&dest).map_err(|e| e.to_string())?;
        std::io::copy(&mut file, &mut out_file).map_err(|e| e.to_string())?;
    }

    // Re-scan single installed extension via RSCode-style scanner
    invalidate_catalog_cache();
    let scanned = scan_installed_extensions()?
        .into_iter()
        .find(|e| e.id == safe_id)
        .ok_or_else(|| "Extension extracted but failed manifest scan".to_string())?;
    Ok(scanned)
}

#[tauri::command]
pub fn get_extension_stores() -> Vec<ExtensionStoreConfig> {
    load_persisted_state().stores
}

#[tauri::command]
pub fn save_extension_stores(stores: Vec<ExtensionStoreConfig>) -> Result<Vec<ExtensionStoreConfig>, String> {
    let mut state = load_persisted_state();
    state.stores = if stores.is_empty() {
        vec![ExtensionStoreConfig::default()]
    } else {
        stores
    };
    save_persisted_state(&state)?;
    Ok(state.stores)
}

#[tauri::command]
pub async fn search_openvsx(
    query: String,
    category: Option<String>,
    store_id: Option<String>,
) -> Result<Vec<OpenVsxItem>, String> {
    let trimmed = query.trim();
    let cat_param = category
        .as_deref()
        .map(str::trim)
        .filter(|c| !c.is_empty() && !c.eq_ignore_ascii_case("All"))
        .map(|c| format!("&category={}", encode_query_component(c)))
        .unwrap_or_default();

    let state = load_persisted_state();
    let stores: Vec<ExtensionStoreConfig> = state
        .stores
        .into_iter()
        .filter(|s| {
            s.enabled
                && store_id
                    .as_deref()
                    .filter(|id| !id.is_empty() && *id != "all")
                    .is_none_or(|id| s.id == id)
        })
        .collect();
    let stores = if stores.is_empty() {
        vec![ExtensionStoreConfig::default()]
    } else {
        stores
    };

    let client = reqwest::Client::builder()
        .user_agent("MCode/1.3.0")
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;

    let mut all_items = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();
    let mut last_err: Option<String> = None;

    for store in stores {
        let base = store.api_url.trim_end_matches('/');
        let url = if trimmed.is_empty() {
            format!("{base}/-/search?sortBy=downloadCount&sortOrder=desc&size=28{cat_param}")
        } else {
            let encoded = encode_query_component(trimmed);
            format!("{base}/-/search?query={encoded}&sortBy=downloadCount&sortOrder=desc&size=28{cat_param}")
        };

        let response = match client.get(&url).send().await {
            Ok(r) => r,
            Err(e) => {
                last_err = Some(format!("{} request failed: {e}", store.name));
                continue;
            }
        };
        if !response.status().is_success() {
            last_err = Some(format!("{} returned HTTP {}", store.name, response.status()));
            continue;
        }
        let resp: OpenVsxSearchResponse = match response.json().await {
            Ok(r) => r,
            Err(e) => {
                last_err = Some(format!("{} parse failed: {e}", store.name));
                continue;
            }
        };

        for e in resp.extensions.unwrap_or_default() {
            let Some(files) = e.files else { continue };
            let Some(download_url) = files.get("download").cloned() else {
                continue;
            };
            let icon_url = files.get("icon").cloned();
            let id = format!("{}.{}", e.namespace, e.name);
            if !seen_ids.insert(id.clone()) {
                continue;
            }
            let display_name = e.display_name.unwrap_or_else(|| e.name.clone());
            let description = e.description.unwrap_or_default();
            if is_proprietary_extension(&id, &e.namespace, &e.name, &display_name, &description) {
                continue;
            }
            all_items.push(OpenVsxItem {
                id,
                namespace: e.namespace,
                name: e.name,
                display_name,
                description,
                version: e.version.unwrap_or_else(|| "latest".to_string()),
                download_url,
                icon_url,
                download_count: e.download_count.unwrap_or(0),
                store_name: store.name.clone(),
            });
        }
    }

    if all_items.is_empty() {
        if let Some(err) = last_err {
            return Err(err);
        }
    }

    Ok(all_items)
}

#[tauri::command]
pub async fn install_vsix_url(
    app: AppHandle,
    download_url: String,
    extension_id: String,
) -> Result<ScannedExtension, String> {
    let client = reqwest::Client::builder()
        .user_agent("MCode/1.3.0")
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .get(&download_url)
        .send()
        .await
        .map_err(|e| format!("VSIX download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("VSIX download returned HTTP {}", resp.status()));
    }

    let total = resp.content_length().unwrap_or(0);
    let mut downloaded: u64 = 0;
    let mut bytes = Vec::with_capacity(total.min(8 * 1024 * 1024) as usize);
    let mut stream = resp.bytes_stream();
    let mut last_pct: u8 = 0;
    let _ = app.emit(
        "ext-install-progress",
        serde_json::json!({ "id": &extension_id, "percent": 2 }),
    );

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("VSIX read failed: {e}"))?;
        downloaded += chunk.len() as u64;
        bytes.extend_from_slice(&chunk);
        if total > 0 {
            let pct = ((downloaded as f64 / total as f64) * 85.0).round().min(85.0) as u8;
            if pct > last_pct {
                last_pct = pct;
                let _ = app.emit(
                    "ext-install-progress",
                    serde_json::json!({ "id": &extension_id, "percent": pct }),
                );
            }
        }
    }

    let _ = app.emit(
        "ext-install-progress",
        serde_json::json!({ "id": &extension_id, "percent": 90 }),
    );
    let ext_id_clone = extension_id.clone();
    let res = tokio::task::spawn_blocking(move || extract_vsix_bytes(&bytes, Some(&ext_id_clone)))
        .await
        .map_err(|e| e.to_string())?;
    let _ = app.emit(
        "ext-install-progress",
        serde_json::json!({ "id": &extension_id, "percent": 100 }),
    );
    res
}

#[tauri::command]
pub async fn install_local_vsix(vsix_path: String) -> Result<ScannedExtension, String> {
    tokio::task::spawn_blocking(move || {
        let bytes = fs::read(&vsix_path).map_err(|e| format!("Failed reading VSIX: {e}"))?;
        extract_vsix_bytes(&bytes, None)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VsCodeExtensionCandidate {
    pub id: String,
    pub display_name: String,
    pub version: String,
    pub description: String,
    pub dir_name: String,
    pub source_path: String,
    pub already_installed: bool,
    pub blocked: bool,
    pub blocked_reason: Option<String>,
    pub summary: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportVsCodeResult {
    pub imported: Vec<ScannedExtension>,
    pub skipped: Vec<String>,
    pub failed: Vec<String>,
    pub source_dir: Option<String>,
}

fn vscode_extensions_dir() -> Option<std::path::PathBuf> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(std::path::PathBuf::from)?;
    for rel in [
        [".vscode", "extensions"],
        [".vscode-oss", "extensions"],
        [".vscode-insiders", "extensions"],
    ] {
        let candidate = home.join(rel[0]).join(rel[1]);
        if candidate.is_dir() {
            return Some(candidate);
        }
    }
    None
}

fn sanitize_ext_id(raw: &str) -> String {
    raw.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect()
}

fn version_key(ver: &str) -> Vec<u32> {
    ver.split(|c: char| !c.is_ascii_digit())
        .filter(|s| !s.is_empty())
        .filter_map(|s| s.parse::<u32>().ok())
        .collect()
}

fn summarize_manifest(manifest: &Value) -> String {
    let c = manifest.get("contributes");
    let count = |k: &str| {
        c.and_then(|x| x.get(k))
            .and_then(Value::as_array)
            .map_or(0, Vec::len)
    };
    let mut tags = Vec::new();
    let t = count("themes");
    if t > 0 {
        tags.push(format!("{t} themes"));
    }
    let i = count("iconThemes");
    if i > 0 {
        tags.push(format!("{i} icons"));
    }
    let g = count("grammars");
    if g > 0 {
        tags.push(format!("{g} grammars"));
    }
    let s = count("snippets");
    if s > 0 {
        tags.push(format!("{s} snippets"));
    }
    let cmd = count("commands");
    if cmd > 0 {
        tags.push(format!("{cmd} cmds"));
    }
    let has_code = manifest
        .get("main")
        .and_then(Value::as_str)
        .is_some_and(|m| !m.is_empty());
    tags.push(if has_code { "JS plugin" } else { "declarative" }.to_string());
    tags.join(" · ")
}

fn load_obsolete_dirs(vsc_dir: &Path) -> std::collections::HashSet<String> {
    let Ok(raw) = fs::read_to_string(vsc_dir.join(".obsolete")) else {
        return std::collections::HashSet::new();
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return std::collections::HashSet::new();
    };
    val.as_object()
        .map(|obj| {
            obj.iter()
                .filter(|(_, v)| v.as_bool() == Some(true))
                .map(|(k, _)| k.clone())
                .collect()
        })
        .unwrap_or_default()
}

fn scan_vscode_candidates() -> Result<(Option<std::path::PathBuf>, Vec<VsCodeExtensionCandidate>), String> {
    let Some(vsc_dir) = vscode_extensions_dir() else {
        return Ok((None, Vec::new()));
    };
    let mcode_root = extensions_root_dir()?;
    let obsolete = load_obsolete_dirs(&vsc_dir);
    let mut best_by_id: HashMap<String, VsCodeExtensionCandidate> = HashMap::new();

    let entries = fs::read_dir(&vsc_dir)
        .map_err(|e| format!("Failed reading VS Code extensions folder: {e}"))?;

    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let Some(dir_name) = dir.file_name().and_then(|n| n.to_str()).map(str::to_string) else {
            continue;
        };
        if dir_name.starts_with('.') || obsolete.contains(&dir_name) {
            continue;
        }
        let Ok(raw) = fs::read_to_string(dir.join("package.json")) else {
            continue;
        };
        let Ok(manifest) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };

        let publisher = manifest
            .get("publisher")
            .and_then(Value::as_str)
            .unwrap_or("local");
        let name = manifest
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or(&dir_name);
        let display_name = manifest
            .get("displayName")
            .and_then(Value::as_str)
            .filter(|s| !s.starts_with('%'))
            .unwrap_or(name)
            .to_string();
        let version = manifest
            .get("version")
            .and_then(Value::as_str)
            .unwrap_or("0.0.0")
            .to_string();
        let description = manifest
            .get("description")
            .and_then(Value::as_str)
            .filter(|s| !s.starts_with('%'))
            .unwrap_or("")
            .to_string();

        let safe_id = sanitize_ext_id(&format!("{publisher}.{name}"));
        let has_entry_or_contribs = has_contributed_themes(&manifest)
            || manifest.get("contributes").is_some()
            || manifest.get("main").and_then(Value::as_str).is_some()
            || manifest.get("browser").and_then(Value::as_str).is_some()
            || manifest.get("extensionPack").and_then(Value::as_array).is_some();
        if !has_entry_or_contribs {
            continue;
        }

        let has_proposed = manifest
            .get("enabledApiProposals")
            .and_then(Value::as_array)
            .is_some_and(|arr| !arr.is_empty());
        let proprietary = is_proprietary_extension(&safe_id, publisher, name, &display_name, &description);
        let blocked = proprietary || has_proposed;
        let blocked_reason = if proprietary {
            Some("Proprietary IDE-internal extension".to_string())
        } else if has_proposed {
            Some("Requires proposed VS Code APIs".to_string())
        } else {
            None
        };

        let candidate = VsCodeExtensionCandidate {
            already_installed: mcode_root.join(&safe_id).join("package.json").is_file(),
            id: safe_id.clone(),
            display_name,
            version: version.clone(),
            description,
            dir_name,
            source_path: dir.to_string_lossy().to_string(),
            blocked,
            blocked_reason,
            summary: summarize_manifest(&manifest),
        };

        let replace = match best_by_id.get(&safe_id) {
            None => true,
            Some(prev) => version_key(&version) > version_key(&prev.version),
        };
        if replace {
            best_by_id.insert(safe_id, candidate);
        }
    }

    let mut list: Vec<VsCodeExtensionCandidate> = best_by_id.into_values().collect();
    list.sort_by(|a, b| {
        (a.blocked, a.already_installed, a.display_name.to_ascii_lowercase()).cmp(&(
            b.blocked,
            b.already_installed,
            b.display_name.to_ascii_lowercase(),
        ))
    });
    Ok((Some(vsc_dir), list))
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("Failed creating {}: {e}", dst.display()))?;
    let entries = fs::read_dir(src).map_err(|e| format!("Failed reading {}: {e}", src.display()))?;
    for entry in entries.flatten() {
        let ftype = entry.file_type().map_err(|e| e.to_string())?;
        if ftype.is_symlink() {
            continue;
        }
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if ftype.is_dir() {
            copy_dir_recursive(&from, &to)?;
        } else if ftype.is_file() {
            fs::copy(&from, &to)
                .map_err(|e| format!("Failed copying {}: {e}", from.display()))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn list_vscode_extensions() -> Result<Vec<VsCodeExtensionCandidate>, String> {
    let (_, list) = scan_vscode_candidates()?;
    Ok(list)
}

#[tauri::command]
pub async fn import_vscode_extensions(
    app: AppHandle,
    extension_ids: Option<Vec<String>>,
) -> Result<ImportVsCodeResult, String> {
    tokio::task::spawn_blocking(move || {
        let (src_dir, candidates) = scan_vscode_candidates()?;
        let Some(vsc_dir) = src_dir else {
            return Ok(ImportVsCodeResult {
                imported: Vec::new(),
                skipped: Vec::new(),
                failed: Vec::new(),
                source_dir: None,
            });
        };

        let explicit: Option<std::collections::HashSet<String>> = extension_ids
            .filter(|v| !v.is_empty())
            .map(|v| v.into_iter().collect());

        let mcode_root = extensions_root_dir()?;
        let selected: Vec<VsCodeExtensionCandidate> = candidates
            .into_iter()
            .filter(|c| match &explicit {
                Some(set) => set.contains(&c.id),
                None => !c.blocked && !c.already_installed,
            })
            .collect();

        let total = selected.len().max(1);
        let mut imported_ids = Vec::new();
        let mut skipped = Vec::new();
        let mut failed = Vec::new();

        for (idx, cand) in selected.into_iter().enumerate() {
            if cand.blocked {
                skipped.push(format!(
                    "{} ({})",
                    cand.id,
                    cand.blocked_reason.unwrap_or_else(|| "unsupported".into())
                ));
                continue;
            }
            let pct = (((idx + 1) as f64 / total as f64) * 95.0).round() as u8;
            let _ = app.emit(
                "ext-install-progress",
                serde_json::json!({ "id": &cand.id, "percent": pct }),
            );

            let target = match safe_join(&mcode_root, &cand.id) {
                Ok(p) => p,
                Err(e) => {
                    failed.push(format!("{}: {e}", cand.id));
                    continue;
                }
            };
            let src = Path::new(&cand.source_path);
            let temp = mcode_root.join(format!("_importing_{}", cand.id));
            if temp.exists() {
                let _ = fs::remove_dir_all(&temp);
            }
            if let Err(e) = copy_dir_recursive(src, &temp) {
                let _ = fs::remove_dir_all(&temp);
                failed.push(format!("{}: {e}", cand.id));
                continue;
            }
            if target.exists() {
                if let Err(e) = fs::remove_dir_all(&target) {
                    let _ = fs::remove_dir_all(&temp);
                    failed.push(format!("{}: failed replacing existing install: {e}", cand.id));
                    continue;
                }
            }
            if let Err(e) = fs::rename(&temp, &target) {
                let _ = fs::remove_dir_all(&temp);
                failed.push(format!("{}: {e}", cand.id));
                continue;
            }
            imported_ids.push(cand.id);
        }

        invalidate_catalog_cache();
        let all_installed = scan_installed_extensions()?;
        let id_set: std::collections::HashSet<String> = imported_ids.into_iter().collect();
        let imported: Vec<ScannedExtension> = all_installed
            .into_iter()
            .filter(|e| id_set.contains(&e.id))
            .collect();

        let _ = app.emit(
            "ext-install-progress",
            serde_json::json!({ "id": "vscode-import", "percent": 100 }),
        );

        Ok(ImportVsCodeResult {
            imported,
            skipped,
            failed,
            source_dir: Some(vsc_dir.to_string_lossy().to_string()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Returns all installed extensions scanned natively in Rust ("Extensions as Data")
/// — declarative themes/icons/grammars/snippets AND code-carrying JS plugins.
#[tauri::command]
pub fn list_installed_extensions() -> Result<Vec<ScannedExtension>, String> {
    scan_installed_extensions()
}

#[tauri::command]
pub fn set_extension_enabled(extension_id: String, enabled: bool) -> Result<Vec<ScannedExtension>, String> {
    let mut state = load_persisted_state();
    if enabled {
        state.disabled_ids.remove(&extension_id);
    } else {
        state.disabled_ids.insert(extension_id);
    }
    save_persisted_state(&state)?;
    invalidate_catalog_cache();
    scan_installed_extensions()
}

#[tauri::command]
pub fn read_extension_file(ext_dir: String, rel_path: String) -> Result<String, String> {
    let base = Path::new(&ext_dir);
    let clean_rel = rel_path.trim_start_matches("./").trim_start_matches('/');
    let full = safe_join(base, clean_rel)?;
    fs::read_to_string(&full).map_err(|e| format!("Failed reading extension file {clean_rel}: {e}"))
}

#[tauri::command]
pub fn read_extension_file_base64(ext_dir: String, rel_path: String) -> Result<String, String> {
    let base = Path::new(&ext_dir);
    let clean_rel = rel_path.trim_start_matches("./").trim_start_matches('/');
    let full = safe_join(base, clean_rel)?;
    let bytes = fs::read(&full).map_err(|e| format!("Failed reading binary extension file {clean_rel}: {e}"))?;
    Ok(base64_encode(&bytes))
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

#[tauri::command]
pub fn uninstall_extension(extension_id: String) -> Result<(), String> {
    let root = extensions_root_dir()?;
    let target = safe_join(&root, &extension_id)?;
    if target.exists() {
        fs::remove_dir_all(&target).map_err(|e| format!("Failed removing extension: {e}"))?;
    }
    let storage = safe_join(&root.join("_storage"), &extension_id);
    if let Ok(sdir) = storage {
        if sdir.exists() {
            let _ = fs::remove_dir_all(&sdir);
        }
    }
    let mut state = load_persisted_state();
    state.disabled_ids.remove(&extension_id);
    let _ = save_persisted_state(&state);
    invalidate_catalog_cache();
    Ok(())
}

// === Managed RSCode-style Extension Host Commands ===

#[tauri::command]
pub async fn start_node_extension_host(
    app: AppHandle,
    state: State<'_, ExtensionHostState>,
    workspace_path: String,
) -> Result<bool, String> {
    state.ensure_started(&app, &workspace_path).await
}

#[tauri::command]
pub fn send_node_extension_host(
    state: State<'_, ExtensionHostState>,
    payload: String,
) -> Result<(), String> {
    state.send_raw_json(&payload)
}

#[tauri::command]
pub fn get_extension_host_status(
    state: State<'_, ExtensionHostState>,
) -> ExtensionHostStatus {
    state.status()
}

#[tauri::command]
pub async fn activate_extension_event(
    app: AppHandle,
    state: State<'_, ExtensionHostState>,
    event: String,
    workspace_path: String,
) -> Result<Vec<String>, String> {
    state.activate_for_event(&app, &event, &workspace_path).await
}

#[tauri::command]
pub async fn restart_extension_host(
    app: AppHandle,
    state: State<'_, ExtensionHostState>,
    workspace_path: String,
) -> Result<ExtensionHostStatus, String> {
    state.restart(&app, &workspace_path).await
}

#[tauri::command]
pub fn stop_extension_host(
    app: AppHandle,
    state: State<'_, ExtensionHostState>,
) {
    state.stop(&app);
}

#[tauri::command]
pub fn reply_ext_host_rpc(
    state: State<'_, ExtensionHostState>,
    req: u32,
    result: Value,
    error: Option<String>,
) -> Result<(), String> {
    state.send_rpc_reply(req, result, error)
}

#[tauri::command]
pub async fn call_ext_host_rpc(
    state: State<'_, ExtensionHostState>,
    rpc_id: String,
    method: String,
    args: Vec<Value>,
    timeout_ms: Option<u64>,
) -> Result<Value, String> {
    state
        .call_rpc(&rpc_id, &method, args, timeout_ms.unwrap_or(5000))
        .await
}
