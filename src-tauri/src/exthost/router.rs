//! 3-path `MainThread*` RPC router mirroring `rokartur/rscode`'s `app/src/main_thread_commands.rs::route`.
//!
//! - `RoutePath::Session`   : executed directly on the `exthost-session` Rust task (zero UI blocking).
//! - `RoutePath::Blocking`  : state-sensitive calls forwarded synchronously to workbench with immediate reply slot.
//! - `RoutePath::Forwarded` : async UI/editor/language calls pushed to the React/CodeMirror workbench.

use crate::exthost::rpc::{main_context, RpcEnvelope};
use crate::exthost::scan::{extensions_root_dir, mcode_data_dir, safe_join};
use ignore::WalkBuilder;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RoutePath {
    Session,
    Blocking,
    Forwarded,
}

pub fn classify_route(rpc_id: &str, method: &str) -> RoutePath {
    match rpc_id {
        main_context::TELEMETRY
        | main_context::LOGGER
        | main_context::STORAGE
        | main_context::SECRET_STATE
        | main_context::CONFIGURATION
        | main_context::ERRORS => RoutePath::Session,
        main_context::FILE_SYSTEM => RoutePath::Session,
        main_context::WORKSPACE if method == "$findFiles" => RoutePath::Session,
        main_context::DOCUMENTS
            if matches!(
                method,
                "$tryOpenDocument" | "$trySaveDocument" | "$tryCreateDocument"
            ) =>
        {
            RoutePath::Blocking
        }
        main_context::BULK_EDITS => RoutePath::Blocking,
        main_context::CLIPBOARD => RoutePath::Blocking,
        _ => RoutePath::Forwarded,
    }
}

pub struct SessionServices {
    pub workspace_path: String,
    pub logs: Arc<Mutex<VecDeque<String>>>,
}

impl SessionServices {
    pub fn push_log(&self, line: impl Into<String>) {
        if let Ok(mut logs) = self.logs.lock() {
            if logs.len() >= 250 {
                logs.pop_front();
            }
            logs.push_back(line.into());
        }
    }

    pub async fn handle_session_rpc(&self, env: &RpcEnvelope) -> RpcEnvelope {
        let rpc_id = env.rpc_id.as_deref().unwrap_or("");
        let method = env.method.as_deref().unwrap_or("");
        let args = env.args.as_deref().unwrap_or(&[]);

        let result = match rpc_id {
            // RSCode-style inert telemetry: drop silently, zero outbound leaks
            main_context::TELEMETRY => Ok(Value::Null),

            main_context::LOGGER => {
                if let Some(msg) = args.first().and_then(Value::as_str) {
                    self.push_log(format!("[ext] {msg}"));
                }
                Ok(Value::Null)
            }

            main_context::ERRORS => {
                let msg = args
                    .first()
                    .and_then(Value::as_str)
                    .unwrap_or("Unknown extension error");
                self.push_log(format!("[ext-error] {msg}"));
                Ok(Value::Null)
            }

            main_context::STORAGE => self.handle_storage(method, args),
            main_context::SECRET_STATE => self.handle_secret_state(method, args),
            main_context::CONFIGURATION => self.handle_configuration(method, args),
            main_context::FILE_SYSTEM => self.handle_filesystem(method, args).await,
            main_context::WORKSPACE if method == "$findFiles" => self.handle_find_files(args).await,

            _ => Ok(Value::Null),
        };

        match result {
            Ok(val) => RpcEnvelope::reply_ok(env.req, val),
            Err(err) => RpcEnvelope::reply_err(env.req, err),
        }
    }

    fn storage_file(&self, shared: bool, ext_id: &str) -> Result<PathBuf, String> {
        let safe_id: String = ext_id
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        let dir = extensions_root_dir()?.join("_storage").join(safe_id);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let filename = if shared {
            "globalState.json".to_string()
        } else {
            let ws_hash = simple_hash(&self.workspace_path);
            format!("workspaceState-{ws_hash:x}.json")
        };
        Ok(dir.join(filename))
    }

    fn handle_storage(&self, method: &str, args: &[Value]) -> Result<Value, String> {
        let shared = args.first().and_then(Value::as_bool).unwrap_or(true);
        let ext_id = args.get(1).and_then(Value::as_str).unwrap_or("default");
        let file = self.storage_file(shared, ext_id)?;

        match method {
            "$getValue" => {
                let raw = fs::read_to_string(&file).unwrap_or_else(|_| "{}".to_string());
                let parsed: Value = serde_json::from_str(&raw).unwrap_or_else(|_| json!({}));
                Ok(parsed)
            }
            "$setValue" => {
                let data = args.get(2).cloned().unwrap_or_else(|| json!({}));
                let text = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
                fs::write(&file, text).map_err(|e| e.to_string())?;
                Ok(Value::Null)
            }
            _ => Ok(Value::Null),
        }
    }

    fn handle_secret_state(&self, method: &str, args: &[Value]) -> Result<Value, String> {
        let ext_id = args.first().and_then(Value::as_str).unwrap_or("default");
        let key = args.get(1).and_then(Value::as_str).unwrap_or("");
        if key.is_empty() {
            return Ok(Value::Null);
        }
        let service = format!("mcode-ext:{ext_id}");
        let entry = keyring::Entry::new(&service, key).map_err(|e| e.to_string())?;
        match method {
            "$getPassword" => match entry.get_password() {
                Ok(pw) => Ok(Value::String(pw)),
                Err(keyring::Error::NoEntry) => Ok(Value::Null),
                Err(err) => Err(err.to_string()),
            },
            "$setPassword" => {
                let value = args.get(2).and_then(Value::as_str).unwrap_or("");
                entry.set_password(value).map_err(|e| e.to_string())?;
                Ok(Value::Null)
            }
            "$deletePassword" => {
                let _ = entry.delete_credential();
                Ok(Value::Null)
            }
            _ => Ok(Value::Null),
        }
    }

    fn settings_file(&self, scope: &str) -> Result<PathBuf, String> {
        if scope == "workspace" && !self.workspace_path.is_empty() {
            let dir = Path::new(&self.workspace_path).join(".vscode");
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            Ok(dir.join("settings.json"))
        } else {
            Ok(mcode_data_dir()?.join("settings.json"))
        }
    }

    fn read_json_object(path: &Path) -> Value {
        fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({}))
    }

    fn handle_configuration(&self, method: &str, args: &[Value]) -> Result<Value, String> {
        let user_path = self.settings_file("user")?;
        let ws_path = if !self.workspace_path.is_empty() {
            Some(Path::new(&self.workspace_path).join(".vscode").join("settings.json"))
        } else {
            None
        };

        match method {
            "$getAll" => {
                let mut merged = Self::read_json_object(&user_path);
                if let Some(wp) = ws_path {
                    let ws_obj = Self::read_json_object(&wp);
                    if let (Some(base), Some(over)) = (merged.as_object_mut(), ws_obj.as_object()) {
                        for (k, v) in over {
                            base.insert(k.clone(), v.clone());
                        }
                    }
                }
                Ok(merged)
            }
            "$updateConfigurationOption" => {
                let target = args.first().and_then(Value::as_str).unwrap_or("user");
                let key = args.get(1).and_then(Value::as_str).unwrap_or("");
                let value = args.get(2).cloned().unwrap_or(Value::Null);
                if key.is_empty() {
                    return Ok(Value::Null);
                }
                let path = self.settings_file(target)?;
                let mut obj = Self::read_json_object(&path);
                if let Some(map) = obj.as_object_mut() {
                    if value.is_null() {
                        map.remove(key);
                    } else {
                        map.insert(key.to_string(), value);
                    }
                }
                let text = serde_json::to_string_pretty(&obj).map_err(|e| e.to_string())?;
                fs::write(&path, text).map_err(|e| e.to_string())?;
                Ok(Value::Null)
            }
            _ => Ok(Value::Null),
        }
    }

    async fn handle_filesystem(&self, method: &str, args: &[Value]) -> Result<Value, String> {
        let raw_path = args.first().and_then(Value::as_str).unwrap_or("");
        if raw_path.is_empty() {
            return Err("Missing path".to_string());
        }
        let target = PathBuf::from(raw_path);
        match method {
            "$stat" => {
                let meta = tokio::fs::metadata(&target)
                    .await
                    .map_err(|e| format!("FileNotFound: {e}"))?;
                let file_type = if meta.is_dir() { 2 } else { 1 };
                let mtime = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_millis() as u64);
                let ctime = meta
                    .created()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_millis() as u64);
                Ok(json!({ "type": file_type, "size": meta.len(), "mtime": mtime, "ctime": ctime }))
            }
            "$readdir" => {
                let mut entries = tokio::fs::read_dir(&target)
                    .await
                    .map_err(|e| e.to_string())?;
                let mut out = Vec::new();
                while let Some(e) = entries.next_entry().await.map_err(|e| e.to_string())? {
                    let ft = e.file_type().await.ok();
                    let kind = if ft.is_some_and(|t| t.is_dir()) { 2 } else { 1 };
                    out.push(json!([e.file_name().to_string_lossy().to_string(), kind]));
                }
                Ok(Value::Array(out))
            }
            "$readFile" => {
                let bytes = tokio::fs::read(&target).await.map_err(|e| e.to_string())?;
                Ok(json!({ "utf8": String::from_utf8_lossy(&bytes).to_string() }))
            }
            "$writeFile" => {
                let content = args.get(1).and_then(Value::as_str).unwrap_or("");
                if let Some(parent) = target.parent() {
                    let _ = tokio::fs::create_dir_all(parent).await;
                }
                tokio::fs::write(&target, content.as_bytes())
                    .await
                    .map_err(|e| e.to_string())?;
                Ok(Value::Null)
            }
            "$mkdir" => {
                tokio::fs::create_dir_all(&target)
                    .await
                    .map_err(|e| e.to_string())?;
                Ok(Value::Null)
            }
            "$delete" => {
                let recursive = args.get(1).and_then(Value::as_bool).unwrap_or(false);
                let meta = tokio::fs::metadata(&target).await;
                if let Ok(m) = meta {
                    if m.is_dir() {
                        if recursive {
                            tokio::fs::remove_dir_all(&target).await.map_err(|e| e.to_string())?;
                        } else {
                            tokio::fs::remove_dir(&target).await.map_err(|e| e.to_string())?;
                        }
                    } else {
                        tokio::fs::remove_file(&target).await.map_err(|e| e.to_string())?;
                    }
                }
                Ok(Value::Null)
            }
            "$rename" => {
                let dst = args.get(1).and_then(Value::as_str).unwrap_or("");
                if dst.is_empty() {
                    return Err("Missing destination path".to_string());
                }
                tokio::fs::rename(&target, dst)
                    .await
                    .map_err(|e| e.to_string())?;
                Ok(Value::Null)
            }
            _ => Ok(Value::Null),
        }
    }

    async fn handle_find_files(&self, args: &[Value]) -> Result<Value, String> {
        let include = args
            .first()
            .and_then(Value::as_str)
            .unwrap_or("**/*")
            .to_string();
        let exclude = args
            .get(1)
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let max_results = args
            .get(2)
            .and_then(Value::as_u64)
            .unwrap_or(500)
            .min(5000) as usize;
        let root = if self.workspace_path.is_empty() {
            return Ok(json!([]));
        } else {
            self.workspace_path.clone()
        };

        let found = tokio::task::spawn_blocking(move || {
            let mut results = Vec::new();
            let inc_regex = glob_to_simple_regex(&include);
            let exc_regex = if exclude.is_empty() {
                None
            } else {
                Some(glob_to_simple_regex(&exclude))
            };
            let base = PathBuf::from(&root);
            let walker = WalkBuilder::new(&base)
                .hidden(false)
                .git_ignore(true)
                .build();
            for entry in walker.flatten() {
                if results.len() >= max_results {
                    break;
                }
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let Ok(rel) = p.strip_prefix(&base) else {
                    continue;
                };
                let rel_str = rel.to_string_lossy().replace('\\', "/");
                if rel_str.contains("/node_modules/") || rel_str.starts_with("node_modules/") {
                    continue;
                }
                if let Some(ref re) = exc_regex {
                    if re.is_match(&rel_str) {
                        continue;
                    }
                }
                if inc_regex.is_match(&rel_str) {
                    results.push(p.to_string_lossy().to_string());
                }
            }
            results
        })
        .await
        .map_err(|e| e.to_string())?;

        Ok(json!(found))
    }
}

fn simple_hash(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn glob_to_simple_regex(glob: &str) -> regex::Regex {
    let mut out = String::from("(?i)^");
    let chars: Vec<char> = glob.replace('\\', "/").chars().collect();
    let mut i = 0;
    while i < chars.len() {
        match chars[i] {
            '*' => {
                if i + 1 < chars.len() && chars[i + 1] == '*' {
                    out.push_str(".*");
                    i += 2;
                    if i < chars.len() && chars[i] == '/' {
                        i += 1;
                    }
                } else {
                    out.push_str("[^/]*");
                    i += 1;
                }
            }
            '?' => {
                out.push_str("[^/]");
                i += 1;
            }
            '.' | '+' | '(' | ')' | '|' | '^' | '$' | '[' | ']' => {
                out.push('\\');
                out.push(chars[i]);
                i += 1;
            }
            '{' => {
                out.push('(');
                i += 1;
            }
            '}' => {
                out.push(')');
                i += 1;
            }
            ',' => {
                out.push('|');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    out.push('$');
    regex::Regex::new(&out).unwrap_or_else(|_| regex::Regex::new(".*").unwrap())
}

#[allow(dead_code)]
pub fn resolve_ext_path(ext_dir: &str, rel_path: &str) -> Result<PathBuf, String> {
    safe_join(Path::new(ext_dir), rel_path.trim_start_matches("./").trim_start_matches('/'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_three_paths_correctly() {
        assert_eq!(classify_route(main_context::TELEMETRY, "$publicLog2"), RoutePath::Session);
        assert_eq!(classify_route(main_context::STORAGE, "$getValue"), RoutePath::Session);
        assert_eq!(classify_route(main_context::SECRET_STATE, "$getPassword"), RoutePath::Session);
        assert_eq!(classify_route(main_context::FILE_SYSTEM, "$stat"), RoutePath::Session);
        assert_eq!(classify_route(main_context::WORKSPACE, "$findFiles"), RoutePath::Session);
        assert_eq!(classify_route(main_context::BULK_EDITS, "$tryApplyWorkspaceEdit"), RoutePath::Blocking);
        assert_eq!(classify_route(main_context::DOCUMENTS, "$tryOpenDocument"), RoutePath::Blocking);
        assert_eq!(classify_route(main_context::CLIPBOARD, "$readText"), RoutePath::Blocking);
        assert_eq!(classify_route(main_context::LANGUAGE_FEATURES, "$registerHoverProvider"), RoutePath::Forwarded);
        assert_eq!(classify_route(main_context::WEBVIEWS, "$setHtml"), RoutePath::Forwarded);
    }

    #[test]
    fn glob_matches_nested_files() {
        let re = glob_to_simple_regex("**/*.{ts,tsx}");
        assert!(re.is_match("src/App.tsx"));
        assert!(re.is_match("index.ts"));
        assert!(!re.is_match("src/main.rs"));
    }
}
