use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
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
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledExtension {
    pub id: String,
    pub dir: String,
    pub manifest: serde_json::Value,
    pub files: Vec<String>,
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

pub fn extensions_root_dir() -> Result<PathBuf, String> {
    let base = std::env::var_os("LOCALAPPDATA")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("MCode").join("extensions");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating extensions dir: {e}"))?;
    Ok(dir)
}

fn collect_relative_files(base: &Path, cur: &Path, out: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(cur) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            if p.file_name().is_some_and(|n| n == "node_modules") {
                continue;
            }
            collect_relative_files(base, &p, out);
        } else if let Ok(rel) = p.strip_prefix(base) {
            out.push(rel.to_string_lossy().replace('\\', "/"));
        }
    }
}

fn safe_join(base: &Path, rel: &str) -> Result<PathBuf, String> {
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

fn has_contributed_themes(manifest: &serde_json::Value) -> bool {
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

fn extract_vsix_bytes(bytes: &[u8], target_id: Option<&str>) -> Result<InstalledExtension, String> {
    let cursor = std::io::Cursor::new(bytes);
    let mut archive = ZipArchive::new(cursor).map_err(|e| format!("Invalid VSIX archive: {e}"))?;

    // Find extension/package.json first to derive canonical publisher.name id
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

    let manifest: serde_json::Value =
        serde_json::from_str(&manifest_text).map_err(|e| format!("Invalid package.json: {e}"))?;
    let has_entry_or_contribs = has_contributed_themes(&manifest)
        || manifest.get("contributes").is_some()
        || manifest.get("main").and_then(|v| v.as_str()).is_some()
        || manifest.get("browser").and_then(|v| v.as_str()).is_some();
    if !has_entry_or_contribs {
        return Err("Invalid VS Code extension: missing contributes or main entry.".to_string());
    }
    let publisher = manifest
        .get("publisher")
        .and_then(|v| v.as_str())
        .unwrap_or("local");
    let name = manifest
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("extension");
    let display_name = manifest
        .get("displayName")
        .and_then(|v| v.as_str())
        .unwrap_or(name);
    let description = manifest
        .get("description")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let canonical_id = target_id
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("{publisher}.{name}"));
    if is_proprietary_extension(&canonical_id, publisher, name, display_name, description)
        || manifest
            .get("enabledApiProposals")
            .and_then(|v| v.as_array())
            .is_some_and(|arr| !arr.is_empty())
    {
        return Err(format!(
            "Extension '{canonical_id}' uses proprietary IDE-internal or proposed APIs not supported in MCode."
        ));
    }

    let safe_id = canonical_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect::<String>();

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
        // Only unpack extension payload (skip [Content_Types].xml, extension.vsixmanifest)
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

    let mut files = Vec::new();
    collect_relative_files(&ext_dir, &ext_dir, &mut files);

    Ok(InstalledExtension {
        id: safe_id,
        dir: ext_dir.to_string_lossy().to_string(),
        manifest,
        files,
    })
}

#[tauri::command]
pub async fn search_openvsx(
    query: String,
    category: Option<String>,
) -> Result<Vec<OpenVsxItem>, String> {
    let trimmed = query.trim();
    let cat_param = category
        .as_deref()
        .map(str::trim)
        .filter(|c| !c.is_empty() && !c.eq_ignore_ascii_case("All"))
        .map(|c| format!("&category={}", c.replace(' ', "+")))
        .unwrap_or_default();

    let url = if trimmed.is_empty() {
        format!(
            "https://open-vsx.org/api/-/search?sortBy=downloadCount&sortOrder=desc&size=24{cat_param}"
        )
    } else {
        let encoded = trimmed.replace(' ', "+");
        format!(
            "https://open-vsx.org/api/-/search?query={encoded}&sortBy=downloadCount&sortOrder=desc&size=24{cat_param}"
        )
    };

    let client = reqwest::Client::builder()
        .user_agent("MCode/0.1.0")
        .build()
        .map_err(|e| e.to_string())?;

    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Open VSX request failed: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("Open VSX returned HTTP {}", response.status()));
    }
    let resp: OpenVsxSearchResponse = response
        .json()
        .await
        .map_err(|e| format!("Open VSX parse failed: {e}"))?;

    let items = resp
        .extensions
        .unwrap_or_default()
        .into_iter()
        .filter_map(|e| {
            let files = e.files?;
            let download_url = files.get("download")?.clone();
            let icon_url = files.get("icon").cloned();
            let id = format!("{}.{}", e.namespace, e.name);
            let display_name = e.display_name.unwrap_or_else(|| e.name.clone());
            let description = e.description.unwrap_or_default();
            if is_proprietary_extension(&id, &e.namespace, &e.name, &display_name, &description) {
                return None;
            }
            Some(OpenVsxItem {
                id,
                namespace: e.namespace.clone(),
                name: e.name.clone(),
                display_name,
                description,
                version: e.version.unwrap_or_else(|| "latest".to_string()),
                download_url,
                icon_url,
                download_count: e.download_count.unwrap_or(0),
            })
        })
        .collect();

    Ok(items)
}

#[tauri::command]
pub async fn install_vsix_url(
    app: AppHandle,
    download_url: String,
    extension_id: String,
) -> Result<InstalledExtension, String> {
    let client = reqwest::Client::builder()
        .user_agent("MCode/0.1.0")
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
pub async fn install_local_vsix(vsix_path: String) -> Result<InstalledExtension, String> {
    tokio::task::spawn_blocking(move || {
        let bytes = fs::read(&vsix_path).map_err(|e| format!("Failed reading VSIX: {e}"))?;
        extract_vsix_bytes(&bytes, None)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn list_installed_extensions() -> Result<Vec<InstalledExtension>, String> {
    let root = extensions_root_dir()?;
    let entries = fs::read_dir(&root).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let pkg_path = dir.join("package.json");
        let Ok(pkg_raw) = fs::read_to_string(&pkg_path) else {
            continue;
        };
        let Ok(manifest) = serde_json::from_str::<serde_json::Value>(&pkg_raw) else {
            continue;
        };
        if !has_contributed_themes(&manifest) {
            continue;
        }
        let id = dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("unknown")
            .to_string();
        let mut files = Vec::new();
        collect_relative_files(&dir, &dir, &mut files);
        out.push(InstalledExtension {
            id,
            dir: dir.to_string_lossy().to_string(),
            manifest,
            files,
        });
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(out)
}

#[tauri::command]
pub fn read_extension_file(ext_dir: String, rel_path: String) -> Result<String, String> {
    let base = PathBuf::from(&ext_dir);
    let clean_rel = rel_path.trim_start_matches("./").trim_start_matches('/');
    let full = safe_join(&base, clean_rel)?;
    fs::read_to_string(&full).map_err(|e| format!("Failed reading extension file {clean_rel}: {e}"))
}

#[tauri::command]
pub fn uninstall_extension(extension_id: String) -> Result<(), String> {
    let root = extensions_root_dir()?;
    let target = safe_join(&root, &extension_id)?;
    if target.exists() {
        fs::remove_dir_all(&target).map_err(|e| format!("Failed removing extension: {e}"))?;
    }
    Ok(())
}

// Node.js Extension Host Sidecar Manager
struct NodeHostProcess {
    stdin: ChildStdin,
    child: Child,
}

#[derive(Default)]
pub struct NodeExtensionHostState {
    host: Arc<Mutex<Option<NodeHostProcess>>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExtHostEvent {
    line: String,
}

#[tauri::command]
pub fn start_node_extension_host(
    app: AppHandle,
    state: State<'_, NodeExtensionHostState>,
    workspace_path: String,
) -> Result<bool, String> {
    let mut guard = state.host.lock().map_err(|e| e.to_string())?;
    if let Some(existing) = guard.as_mut() {
        if existing.child.try_wait().ok().flatten().is_none() {
            return Ok(true);
        }
    }

    let root = extensions_root_dir()?;
    let host_script_path = root.join("_mcode_ext_host.mjs");
    let host_script = include_str!("../../ext-host/host.mjs");
    fs::write(&host_script_path, host_script)
        .map_err(|e| format!("Failed writing node extension host: {e}"))?;

    let mut child = Command::new("node")
        .arg(&host_script_path)
        .arg(&workspace_path)
        .arg(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed spawning Node extension host: {e}"))?;

    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Missing Node extension host stdin".to_string())?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    if let Some(out) = stdout {
        let app_clone = app.clone();
        std::thread::spawn(move || {
            let reader = BufReader::new(out);
            for line in reader.lines().map_while(Result::ok) {
                let _ = app_clone.emit("ext-host-msg", ExtHostEvent { line });
            }
        });
    }

    if let Some(err) = stderr {
        let app_clone = app.clone();
        std::thread::spawn(move || {
            let reader = BufReader::new(err);
            for line in reader.lines().map_while(Result::ok) {
                let _ = app_clone.emit("ext-host-err", ExtHostEvent { line });
            }
        });
    }

    *guard = Some(NodeHostProcess { stdin, child });
    Ok(true)
}

#[tauri::command]
pub fn send_node_extension_host(
    state: State<'_, NodeExtensionHostState>,
    payload: String,
) -> Result<(), String> {
    let mut guard = state.host.lock().map_err(|e| e.to_string())?;
    let host = guard
        .as_mut()
        .ok_or_else(|| "Node extension host not started".to_string())?;
    writeln!(host.stdin, "{payload}").map_err(|e| format!("Failed writing to ext host: {e}"))?;
    host.stdin.flush().map_err(|e| e.to_string())
}
