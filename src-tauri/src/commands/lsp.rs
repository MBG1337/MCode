use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::Instant;
use tauri::{AppHandle, Emitter, State};

const MAX_CONCURRENT_LSPS: usize = 2;

struct LspServerEntry {
    child: Child,
    stdin: ChildStdin,
    last_used: Instant,
    next_id: i64,
}

pub struct LspManager {
    eco_mode: Arc<AtomicBool>,
    servers: Arc<Mutex<HashMap<String, LspServerEntry>>>,
}

impl Default for LspManager {
    fn default() -> Self {
        Self {
            eco_mode: Arc::new(AtomicBool::new(false)),
            servers: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LspStatus {
    pub eco_mode: bool,
    pub active_servers: Vec<String>,
    pub message: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LspDiagnosticPayload {
    uri: String,
    diagnostics: serde_json::Value,
}

fn lang_server_spec(file_path: &str) -> Option<(&'static str, &'static str, &'static [&'static str])> {
    let lower = file_path.to_lowercase();
    if lower.ends_with(".rs") {
        Some(("rust", "rust-analyzer", &[]))
    } else if lower.ends_with(".ts")
        || lower.ends_with(".tsx")
        || lower.ends_with(".js")
        || lower.ends_with(".jsx")
    {
        Some(("typescript", "typescript-language-server", &["--stdio"]))
    } else if lower.ends_with(".c")
        || lower.ends_with(".cpp")
        || lower.ends_with(".h")
        || lower.ends_with(".hpp")
    {
        Some(("cpp", "clangd", &[]))
    } else {
        None
    }
}

fn binary_exists(name: &str) -> bool {
    let finder = if cfg!(target_os = "windows") {
        "where.exe"
    } else {
        "which"
    };
    Command::new(finder)
        .arg(name)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn send_lsp_message(stdin: &mut ChildStdin, body: &serde_json::Value) -> Result<(), String> {
    let json_bytes = serde_json::to_vec(body).map_err(|e| e.to_string())?;
    let header = format!("Content-Length: {}\r\n\r\n", json_bytes.len());
    stdin.write_all(header.as_bytes()).map_err(|e| e.to_string())?;
    stdin.write_all(&json_bytes).map_err(|e| e.to_string())?;
    stdin.flush().map_err(|e| e.to_string())
}

fn current_status(eco_mode: bool, servers: &HashMap<String, LspServerEntry>, msg: &str) -> LspStatus {
    let mut active: Vec<String> = servers.keys().cloned().collect();
    active.sort();
    LspStatus {
        eco_mode,
        active_servers: active,
        message: msg.to_string(),
    }
}

#[tauri::command]
pub fn set_eco_mode(state: State<'_, LspManager>, enabled: bool) -> LspStatus {
    state.eco_mode.store(enabled, Ordering::Relaxed);
    let mut guard = state.servers.lock().unwrap_or_else(|e| e.into_inner());
    if enabled {
        for (_, mut srv) in guard.drain() {
            let _ = srv.child.kill();
        }
        return current_status(true, &guard, "Eco Mode active (zero LSP daemons)");
    }
    current_status(false, &guard, "Lazy LSP enabled")
}

#[tauri::command]
pub fn get_lsp_status(state: State<'_, LspManager>) -> LspStatus {
    let eco = state.eco_mode.load(Ordering::Relaxed);
    let guard = state.servers.lock().unwrap_or_else(|e| e.into_inner());
    let msg = if eco {
        "Eco Mode"
    } else if guard.is_empty() {
        "LSP idle"
    } else {
        "LSP active"
    };
    current_status(eco, &guard, msg)
}

#[tauri::command]
pub async fn ensure_lsp_for_file(
    app: AppHandle,
    state: State<'_, LspManager>,
    root_path: String,
    file_path: String,
) -> Result<LspStatus, String> {
    let eco_arc = Arc::clone(&state.eco_mode);
    let servers_arc = Arc::clone(&state.servers);
    tokio::task::spawn_blocking(move || {
        let eco = eco_arc.load(Ordering::Relaxed);
        let mut guard = servers_arc.lock().unwrap_or_else(|e| e.into_inner());

        if eco {
            return current_status(true, &guard, "Eco Mode (syntax only)");
        }

        let Some((lang, bin, args)) = lang_server_spec(&file_path) else {
            return current_status(false, &guard, "No LSP needed");
        };

        if let Some(existing) = guard.get_mut(lang) {
            if existing.child.try_wait().ok().flatten().is_none() {
                existing.last_used = Instant::now();
                return current_status(false, &guard, &format!("{bin} running"));
            }
            guard.remove(lang);
        }

        if !binary_exists(bin) {
            return current_status(false, &guard, &format!("{bin} not installed"));
        }

        // Enforce concurrent LSP cap (evict least recently used)
        if guard.len() >= MAX_CONCURRENT_LSPS {
            if let Some(oldest_key) = guard
                .iter()
                .min_by_key(|(_, v)| v.last_used)
                .map(|(k, _)| k.clone())
            {
                if let Some(mut old) = guard.remove(&oldest_key) {
                    let _ = old.child.kill();
                }
            }
        }

        let bin_cmd = if cfg!(target_os = "windows") && bin == "typescript-language-server" {
            "typescript-language-server.cmd"
        } else {
            bin
        };

        let mut cmd = Command::new(bin_cmd);
        cmd.args(args)
            .current_dir(&root_path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let Ok(mut child) = cmd.spawn() else {
            return current_status(false, &guard, &format!("Failed launching {bin}"));
        };

        let Some(mut stdin) = child.stdin.take() else {
            let _ = child.kill();
            return current_status(false, &guard, "LSP stdin unavailable");
        };
        let stdout = child.stdout.take();

        let root_uri = format!(
            "file:///{}",
            Path::new(&root_path)
                .to_string_lossy()
                .replace('\\', "/")
                .trim_start_matches('/')
        );
        let init_req = serde_json::json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "processId": std::process::id(),
                "rootUri": root_uri,
                "capabilities": {}
            }
        });
        let _ = send_lsp_message(&mut stdin, &init_req);
        let _ = send_lsp_message(
            &mut stdin,
            &serde_json::json!({ "jsonrpc": "2.0", "method": "initialized", "params": {} }),
        );

        if let Some(out) = stdout {
            std::thread::spawn(move || {
                let mut reader = BufReader::new(out);
                loop {
                    let mut content_len: usize = 0;
                    loop {
                        let mut line = String::new();
                        match reader.read_line(&mut line) {
                            Ok(0) | Err(_) => return,
                            Ok(_) => {
                                let trimmed = line.trim();
                                if trimmed.is_empty() {
                                    break;
                                }
                                if let Some(rest) = trimmed.strip_prefix("Content-Length:") {
                                    content_len = rest.trim().parse().unwrap_or(0);
                                }
                            }
                        }
                    }
                    if content_len == 0 {
                        continue;
                    }
                    let mut buf = vec![0u8; content_len];
                    if reader.read_exact(&mut buf).is_err() {
                        return;
                    }
                    if let Ok(msg) = serde_json::from_slice::<serde_json::Value>(&buf) {
                        if msg.get("method").and_then(|m| m.as_str())
                            == Some("textDocument/publishDiagnostics")
                        {
                            if let Some(params) = msg.get("params") {
                                let uri = params
                                    .get("uri")
                                    .and_then(|u| u.as_str())
                                    .unwrap_or("")
                                    .to_string();
                                let diags = params
                                    .get("diagnostics")
                                    .cloned()
                                    .unwrap_or(serde_json::Value::Array(vec![]));
                                let _ = app.emit(
                                    "lsp-diagnostics",
                                    LspDiagnosticPayload {
                                        uri,
                                        diagnostics: diags,
                                    },
                                );
                            }
                        }
                    }
                }
            });
        }

        guard.insert(
            lang.to_string(),
            LspServerEntry {
                child,
                stdin,
                last_used: Instant::now(),
                next_id: 2,
            },
        );

        current_status(false, &guard, &format!("{bin} started lazily"))
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn lsp_did_open(
    state: State<'_, LspManager>,
    file_path: String,
    language_id: String,
    text: String,
) -> Result<(), String> {
    if state.eco_mode.load(Ordering::Relaxed) {
        return Ok(());
    }
    let Some((lang, _, _)) = lang_server_spec(&file_path) else {
        return Ok(());
    };
    let servers_arc = Arc::clone(&state.servers);
    let lang_owned = lang.to_string();
    tokio::task::spawn_blocking(move || {
        let mut guard = servers_arc.lock().unwrap_or_else(|e| e.into_inner());
        let Some(srv) = guard.get_mut(&lang_owned) else {
            return;
        };
        srv.last_used = Instant::now();
        srv.next_id += 1;
        let uri = format!(
            "file:///{}",
            file_path.replace('\\', "/").trim_start_matches('/')
        );
        let _ = send_lsp_message(
            &mut srv.stdin,
            &serde_json::json!({
                "jsonrpc": "2.0",
                "method": "textDocument/didOpen",
                "params": {
                    "textDocument": {
                        "uri": uri,
                        "languageId": language_id,
                        "version": 1,
                        "text": text
                    }
                }
            }),
        );
    })
    .await
    .map_err(|e| e.to_string())
}
