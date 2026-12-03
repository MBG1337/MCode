use rayon::prelude::*;
use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{ipc::Channel, State};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

struct PendingOAuthProcess {
    child: Child,
    stdin: Option<std::process::ChildStdin>,
}

#[derive(Default)]
pub struct AgentRunnerState {
    active: Mutex<HashMap<String, Arc<Mutex<Child>>>>,
    oauth: Mutex<Option<PendingOAuthProcess>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentInstallProgress {
    pub status: String,
    pub done: bool,
    pub installed: bool,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    pub id: String,
    pub label: String,
    pub binary: String,
    pub installed: bool,
    pub signed_in: bool,
    pub install_cmd: String,
    pub login_cmd: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStreamChunk {
    pub request_id: String,
    pub delta: String,
    pub done: bool,
    pub error: Option<String>,
}

fn home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

const KEYRING_SERVICE: &str = "com.mcode.ide.ai";
const AGY_KEYRING_ENTRY: &str = "antigravity_google";

fn legacy_google_key_path() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir().join(".mcode"));
    base.join("MCode").join("antigravity_google_key.txt")
}

fn load_saved_google_key() -> Option<String> {
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, AGY_KEYRING_ENTRY) {
        if let Ok(val) = entry.get_password() {
            let trimmed = val.trim().to_string();
            if !trimmed.is_empty() {
                return Some(trimmed);
            }
        }
    }
    None
}

fn resolve_cli_executable(bin: &str) -> String {
    if cfg!(target_os = "windows") {
        let mut cmd = Command::new("where.exe");
        cmd.arg(bin);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);
        if let Ok(out) = cmd.output() {
            if out.status.success() {
                let lines: Vec<String> = String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();
                if let Some(exe) = lines.iter().find(|p| p.to_lowercase().ends_with(".exe")) {
                    return exe.clone();
                }
                if let Some(cmd_file) = lines
                    .iter()
                    .find(|p| {
                        let l = p.to_lowercase();
                        l.ends_with(".cmd") || l.ends_with(".bat")
                    })
                {
                    return cmd_file.clone();
                }
                if let Some(com_file) = lines.iter().find(|p| p.to_lowercase().ends_with(".com")) {
                    return com_file.clone();
                }
                if let Some(first) = lines.into_iter().next() {
                    return first;
                }
            }
        }
    }
    bin.to_string()
}

fn build_cli_command(bin_or_path: &str) -> Command {
    if cfg!(target_os = "windows") {
        let lower = bin_or_path.to_lowercase();
        if lower.ends_with(".cmd") || lower.ends_with(".bat") {
            let mut c = Command::new("cmd");
            c.arg("/C").arg(bin_or_path);
            return c;
        }
    }
    Command::new(bin_or_path)
}

fn resolve_agy_binary() -> Option<String> {
    if binary_installed_on_path("agy") {
        return Some(resolve_cli_executable("agy"));
    }
    if cfg!(target_os = "windows") {
        let mut candidates = Vec::new();
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let p = PathBuf::from(local).join("Programs").join("Antigravity");
            candidates.push(p.join("bin").join("agy.cmd"));
            candidates.push(p.join("bin").join("agy.exe"));
            candidates.push(p.join("agy.exe"));
        }
        let home = home_dir();
        candidates.push(home.join(".antigravity").join("bin").join("agy.cmd"));
        candidates.push(home.join(".antigravity").join("bin").join("agy.exe"));
        for c in candidates {
            if c.exists() {
                return Some(c.to_string_lossy().to_string());
            }
        }
    }
    None
}

fn binary_installed_on_path(bin: &str) -> bool {
    let finder = if cfg!(target_os = "windows") {
        "where.exe"
    } else {
        "which"
    };
    let mut cmd = Command::new(finder);
    cmd.arg(bin);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.output().map(|o| o.status.success()).unwrap_or(false)
}

fn binary_installed(bin: &str) -> bool {
    if bin == "agy" {
        return resolve_agy_binary().is_some();
    }
    binary_installed_on_path(bin)
}

fn check_agent_signed_in(id: &str, installed: bool) -> bool {
    if !installed {
        return false;
    }
    let home = home_dir();
    match id {
        "claude" => {
            home.join(".claude").join(".credentials.json").exists()
                || home.join(".claude.json").exists()
        }
        "codex" => {
            home.join(".codex").join("auth.json").exists()
                || std::env::var_os("OPENAI_API_KEY").is_some()
        }
        "gemini" => {
            home.join(".gemini").join("oauth_creds.json").exists()
                || home.join(".gemini").join("settings.json").exists()
                || load_saved_google_key().is_some()
                || std::env::var_os("GEMINI_API_KEY").is_some()
        }
        "agy" => {
            load_saved_google_key().is_some()
                || std::env::var_os("GEMINI_API_KEY").is_some()
                || home.join(".gemini").join("antigravity").exists()
                || home.join(".antigravity").join("auth.json").exists()
        }
        "opencode" => {
            home.join(".local").join("share").join("opencode").exists()
                || home.join(".config").join("opencode").exists()
                || true
        }
        _ => false,
    }
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "Invalid URL".to_string())?;
    if !matches!(parsed.scheme(), "https" | "http") || parsed.host_str().is_none() {
        return Err("Only http/https URLs with a valid host are supported".to_string());
    }
    let safe_url = parsed.as_str();
    if safe_url
        .chars()
        .any(|c| c.is_control() || matches!(c, '"' | '\'' | '`' | '&' | '|' | '^' | '<' | '>'))
    {
        return Err("URL contains disallowed characters".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("rundll32.exe");
        cmd.args(["url.dll,FileProtocolHandler", safe_url]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.spawn().map_err(|e| format!("Failed opening browser: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(safe_url)
            .spawn()
            .map_err(|e| format!("Failed opening browser: {e}"))?;
        return Ok(());
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(safe_url)
            .spawn()
            .map_err(|e| format!("Failed opening browser: {e}"))?;
        return Ok(());
    }
}

#[tauri::command]
pub async fn agent_install_antigravity(
    on_progress: Channel<AgentInstallProgress>,
) -> Result<bool, String> {
    if resolve_agy_binary().is_some() {
        let _ = on_progress.send(AgentInstallProgress {
            status: "Antigravity is already installed.".to_string(),
            done: true,
            installed: true,
            error: None,
        });
        return Ok(true);
    }

    let _ = on_progress.send(AgentInstallProgress {
        status: "Downloading & installing Google Antigravity…".to_string(),
        done: false,
        installed: false,
        error: None,
    });

    let progress_clone = on_progress.clone();
    let result = tokio::task::spawn_blocking(move || -> Result<bool, String> {
        #[cfg(target_os = "windows")]
        {
            let mut cmd = Command::new("winget");
            cmd.args([
                "install",
                "-e",
                "--id",
                "Google.Antigravity",
                "--accept-package-agreements",
                "--accept-source-agreements",
                "--silent",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .creation_flags(CREATE_NO_WINDOW);

            if let Ok(mut child) = cmd.spawn() {
                if let Some(out) = child.stdout.take() {
                    let mut reader = BufReader::new(out);
                    let mut line = String::new();
                    while let Ok(n) = reader.read_line(&mut line) {
                        if n == 0 {
                            break;
                        }
                        let trimmed = line.trim();
                        if !trimmed.is_empty() && !trimmed.chars().all(|c| "-\\|/ ".contains(c)) {
                            let _ = progress_clone.send(AgentInstallProgress {
                                status: trimmed.chars().take(80).collect(),
                                done: false,
                                installed: false,
                                error: None,
                            });
                        }
                        line.clear();
                    }
                }
                let ok = child.wait().map(|s| s.success()).unwrap_or(false);
                if ok || resolve_agy_binary().is_some() {
                    return Ok(true);
                }
            }
        }

        // Fallback to official Antigravity download page if winget is unavailable or package ID differs
        let _ = open_external_url("https://antigravity.google/download".to_string());
        Ok(false)
    })
    .await
    .map_err(|e| e.to_string())??;

    let _ = on_progress.send(AgentInstallProgress {
        status: if result {
            "Antigravity installed.".to_string()
        } else {
            "Finish installation in the opened installer/browser — MCode will auto-detect it."
                .to_string()
        },
        done: true,
        installed: result,
        error: None,
    });

    Ok(result)
}

#[tauri::command]
pub async fn agent_start_agy_oauth(state: State<'_, AgentRunnerState>) -> Result<String, String> {
    let bin = resolve_agy_binary().ok_or_else(|| "Antigravity is not installed yet.".to_string())?;

    // Clean up any previous pending OAuth process
    {
        let mut guard = state.oauth.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mut prev) = guard.take() {
            let _ = prev.child.kill();
        }
    }

    let mut cmd = build_cli_command(&bin);
    cmd.args(["auth", "login"]);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed starting Antigravity sign-in: {e}"))?;
    let stdin = child.stdin.take();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    // Watch stdout/stderr briefly for any Google OAuth URL to open automatically if CLI didn't
    let opened_url = Arc::new(Mutex::new(false));
    let opened_out = Arc::clone(&opened_url);
    if let Some(out) = stdout {
        std::thread::spawn(move || {
            let mut reader = BufReader::new(out);
            let mut line = String::new();
            while let Ok(n) = reader.read_line(&mut line) {
                if n == 0 {
                    break;
                }
                if let Some(idx) = line.find("https://accounts.google.com/") {
                    let url = line[idx..].split_whitespace().next().unwrap_or("").to_string();
                    if !url.is_empty() {
                        let mut flag = opened_out.lock().unwrap_or_else(|e| e.into_inner());
                        if !*flag {
                            *flag = true;
                            let _ = open_external_url(url);
                        }
                    }
                }
                line.clear();
            }
        });
    }
    let opened_err = Arc::clone(&opened_url);
    if let Some(err) = stderr {
        std::thread::spawn(move || {
            let mut reader = BufReader::new(err);
            let mut line = String::new();
            while let Ok(n) = reader.read_line(&mut line) {
                if n == 0 {
                    break;
                }
                if let Some(idx) = line.find("https://accounts.google.com/") {
                    let url = line[idx..].split_whitespace().next().unwrap_or("").to_string();
                    if !url.is_empty() {
                        let mut flag = opened_err.lock().unwrap_or_else(|e| e.into_inner());
                        if !*flag {
                            *flag = true;
                            let _ = open_external_url(url);
                        }
                    }
                }
                line.clear();
            }
        });
    }

    {
        let mut guard = state.oauth.lock().unwrap_or_else(|e| e.into_inner());
        *guard = Some(PendingOAuthProcess { child, stdin });
    }

    Ok("Choose your Google account in the browser, copy the code, and paste it below.".to_string())
}

#[tauri::command]
pub async fn agent_save_google_key(
    state: State<'_, AgentRunnerState>,
    key: String,
) -> Result<(), String> {
    let trimmed = key.trim().to_string();
    if trimmed.is_empty() {
        return Err("Google authentication code cannot be empty".to_string());
    }

    // If `agy auth login` is waiting on stdin for the OAuth code, pipe it in
    let pending = {
        let mut guard = state.oauth.lock().unwrap_or_else(|e| e.into_inner());
        guard.take()
    };
    if let Some(mut proc) = pending {
        let code_for_cli = trimmed.clone();
        let _ = tokio::task::spawn_blocking(move || {
            if let Some(mut stdin) = proc.stdin.take() {
                let _ = writeln!(stdin, "{code_for_cli}");
                let _ = stdin.flush();
            }
            std::thread::sleep(std::time::Duration::from_millis(900));
            let _ = proc.child.try_wait();
        })
        .await;
    }

    let entry = keyring::Entry::new(KEYRING_SERVICE, AGY_KEYRING_ENTRY)
        .map_err(|e| format!("OS keyring unavailable: {e}"))?;
    entry
        .set_password(&trimmed)
        .map_err(|e| format!("Failed saving Google auth code in OS keyring: {e}"))?;
    let legacy = legacy_google_key_path();
    if legacy.exists() {
        let _ = std::fs::remove_file(legacy);
    }
    Ok(())
}

fn agent_specs() -> Vec<(&'static str, &'static str, &'static str, &'static str, &'static str)> {
    vec![
        (
            "claude",
            "Claude Code",
            "claude",
            "npm install -g @anthropic-ai/claude-code",
            "claude login",
        ),
        (
            "codex",
            "Codex",
            "codex",
            "npm install -g @openai/codex",
            "codex login",
        ),
        (
            "gemini",
            "Gemini CLI",
            "gemini",
            "npm install -g @google/gemini-cli",
            "gemini",
        ),
        (
            "agy",
            "Antigravity",
            "agy",
            "Install Antigravity CLI from antigravity.google",
            "agy",
        ),
        (
            "opencode",
            "OpenCode",
            "opencode",
            "npm install -g opencode-ai",
            "opencode auth login",
        ),
    ]
}

#[tauri::command]
pub async fn agent_check_statuses() -> Vec<AgentStatus> {
    tokio::task::spawn_blocking(|| {
        agent_specs()
            .into_par_iter()
            .map(|(id, label, binary, install_cmd, login_cmd)| {
                let installed = binary_installed(binary);
                let signed_in = check_agent_signed_in(id, installed);
                AgentStatus {
                    id: id.to_string(),
                    label: label.to_string(),
                    binary: binary.to_string(),
                    installed,
                    signed_in,
                    install_cmd: install_cmd.to_string(),
                    login_cmd: login_cmd.to_string(),
                }
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub fn agent_cancel_run(state: State<'_, AgentRunnerState>, request_id: String) {
    let mut guard = state.active.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(child_arc) = guard.remove(&request_id) {
        if let Ok(mut child) = child_arc.lock() {
            let _ = child.kill();
        }
    }
}

fn shorten_target(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.contains('\\') || trimmed.contains('/') {
        if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") && !trimmed.contains(' ') {
            if let Some(name) = std::path::Path::new(trimmed).file_name().and_then(|s| s.to_str()) {
                if !name.is_empty() {
                    return name.to_string();
                }
            }
        }
    }
    if trimmed.chars().count() > 90 {
        let short: String = trimmed.chars().take(87).collect();
        format!("{short}...")
    } else {
        trimmed.to_string()
    }
}

fn extract_tool_action(name: &str, input: Option<&serde_json::Value>) -> String {
    let label = match name {
        "read_file" | "view_file" | "list_dir" | "read" | "view" => "Analyzed",
        "edit_file" | "replace_file_content" | "multi_replace_file_content" | "edit" => "Edited",
        "write_file" | "write_to_file" | "create_file" | "write" => "Created",
        "run_command" | "bash" | "shell" | "exec" => "Ran",
        "grep_search" | "find_by_name" | "search_web" | "grep" | "glob" | "search" => "Searched",
        "manage_task" => "Task",
        other => other,
    };

    let parsed_owned: Option<serde_json::Value> = input.and_then(|v| {
        v.as_str()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok())
    });
    let resolved = parsed_owned.as_ref().or(input);
    let obj_val = resolved.and_then(|v| {
        v.get("parameters")
            .or_else(|| v.get("tool_input"))
            .or_else(|| v.get("params"))
            .or_else(|| v.get("args"))
            .or(Some(v))
    });

    let target = obj_val.and_then(|obj| {
        for key in [
            "Path",
            "path",
            "file_path",
            "filePath",
            "TargetFile",
            "file",
            "filename",
            "target",
            "CommandLine",
            "command",
            "cmd",
            "toolSummary",
            "query",
            "pattern",
            "SearchPath",
            "DirectoryPath",
            "Action",
            "TaskId",
            "url",
            "Description",
        ] {
            if let Some(s) = obj.get(key).and_then(|v| v.as_str()) {
                if !s.trim().is_empty() {
                    return Some(shorten_target(s));
                }
            }
        }
        if let Some(map) = obj.as_object() {
            for (k, v) in map {
                if matches!(
                    k.as_str(),
                    "type" | "subtype" | "role" | "name" | "tool" | "tool_name" | "toolName" | "id"
                ) {
                    continue;
                }
                if let Some(s) = v.as_str() {
                    if !s.trim().is_empty() {
                        return Some(shorten_target(s));
                    }
                }
            }
        }
        None
    });

    let line_suffix = obj_val
        .and_then(|obj| {
            let s = obj.get("StartLine").or_else(|| obj.get("start_line")).and_then(|v| v.as_u64());
            let e = obj.get("EndLine").or_else(|| obj.get("end_line")).and_then(|v| v.as_u64());
            match (s, e) {
                (Some(st), Some(en)) => Some(format!(" #L{st}-{en}")),
                (Some(st), None) => Some(format!(" #L{st}")),
                _ => None,
            }
        })
        .unwrap_or_default();

    match target {
        Some(t) if !t.is_empty() => format!("\n{label} {t}{line_suffix}\n"),
        _ => String::new(),
    }
}

fn extract_any_text_recursive(val: &serde_json::Value, out: &mut String, streamed_text: &mut bool) {
    match val {
        serde_json::Value::Object(map) => {
            if let Some(serde_json::Value::String(r)) = map.get("role") {
                if r == "user" {
                    return;
                }
            }
            if map.get("thought").and_then(|v| v.as_bool()) == Some(true) {
                if let Some(t) = map.get("text").or_else(|| map.get("thinking")).and_then(|v| v.as_str()) {
                    let clean = t.trim();
                    if !clean.is_empty() {
                        out.push_str(&format!("\n<thought>{clean}</thought>\n"));
                    }
                    return;
                }
            }
            if let Some(name) = map
                .get("tool_name")
                .or_else(|| map.get("toolName"))
                .and_then(|v| v.as_str())
            {
                let input = map.get("input").or_else(|| map.get("args")).or_else(|| map.get("arguments"));
                out.push_str(&extract_tool_action(name, input));
                return;
            }
            for key in ["delta", "text", "content", "thinking", "reasoning", "result", "response", "message"] {
                if let Some(v) = map.get(key) {
                    if let Some(s) = v.as_str() {
                        if !s.is_empty() {
                            if key == "thinking" || key == "reasoning" {
                                out.push_str(&format!("\n<thought>{}</thought>\n", s.trim()));
                            } else {
                                *streamed_text = true;
                                out.push_str(s);
                            }
                        }
                    } else {
                        extract_any_text_recursive(v, out, streamed_text);
                    }
                }
            }
            for (k, v) in map {
                if !matches!(
                    k.as_str(),
                    "delta"
                        | "text"
                        | "content"
                        | "thinking"
                        | "reasoning"
                        | "result"
                        | "response"
                        | "message"
                        | "type"
                        | "subtype"
                        | "role"
                        | "id"
                        | "model"
                        | "usage"
                        | "session_id"
                        | "timestamp"
                ) && (v.is_object() || v.is_array())
                {
                    extract_any_text_recursive(v, out, streamed_text);
                }
            }
        }
        serde_json::Value::Array(arr) => {
            for item in arr {
                extract_any_text_recursive(item, out, streamed_text);
            }
        }
        _ => {}
    }
}

fn format_agy_stream_line(raw: &str, streamed_text: &mut bool) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
        *streamed_text = true;
        return Some(raw.to_string());
    };

    let kind = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
    let subtype = val.get("subtype").and_then(|v| v.as_str()).unwrap_or("");
    let role = val.get("role").and_then(|v| v.as_str()).unwrap_or("");

    if role == "user" || kind == "init" || kind == "system" || kind == "thread.started" || kind == "turn.started" {
        return None;
    }

    if kind == "error" || val.get("error").is_some() {
        let err_msg = val
            .get("error")
            .and_then(|e| e.as_str().or_else(|| e.get("message").and_then(|m| m.as_str())))
            .or_else(|| val.get("message").and_then(|m| m.as_str()))
            .unwrap_or(trimmed);
        return Some(format!("\nError: {err_msg}\n"));
    }

    if val.get("thought").and_then(|v| v.as_bool()) == Some(true)
        || kind == "thinking"
        || kind == "reasoning"
        || kind == "thought"
        || kind == "response.reasoning_summary_text.delta"
    {
        if let Some(t) = val
            .get("thinking")
            .or_else(|| val.get("reasoning"))
            .or_else(|| val.get("text"))
            .or_else(|| val.get("delta"))
            .and_then(|v| v.as_str())
        {
            let clean = t.trim();
            if !clean.is_empty() {
                return Some(format!("\n<thought>{clean}</thought>\n"));
            }
        }
        return None;
    }

    if kind == "tool_use" || kind == "tool_call" || subtype == "tool_use" {
        let name = val
            .get("name")
            .or_else(|| val.get("tool"))
            .or_else(|| val.get("tool_name"))
            .and_then(|v| v.as_str())
            .unwrap_or("tool");
        let input = val
            .get("input")
            .or_else(|| val.get("args"))
            .or_else(|| val.get("arguments"))
            .or_else(|| val.get("parameters"))
            .or_else(|| val.get("params"));
        return Some(extract_tool_action(name, input));
    }

    if kind == "item.completed" || kind == "item.started" {
        if let Some(item) = val.get("item") {
            let itype = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
            if itype == "reasoning" {
                if let Some(t) = item.get("text").and_then(|v| v.as_str()) {
                    if !t.trim().is_empty() {
                        return Some(format!("\n<thought>{}</thought>\n", t.trim()));
                    }
                }
            } else if itype == "command_execution" {
                if let Some(cmd_str) = item.get("command").and_then(|v| v.as_str()) {
                    return Some(format!("\nRan {cmd_str}\n"));
                }
            } else if itype == "file_change" {
                if let Some(path) = item.get("path").and_then(|v| v.as_str()) {
                    return Some(format!("\nEdited {path}\n"));
                }
            } else if let Some(t) = item.get("text").and_then(|v| v.as_str()) {
                *streamed_text = true;
                return Some(t.to_string());
            }
        }
        return None;
    }

    if kind == "content_block_start" {
        if let Some(cb) = val.get("content_block") {
            let cb_type = cb.get("type").and_then(|v| v.as_str()).unwrap_or("");
            if cb_type == "tool_use" {
                let has_input = cb
                    .get("input")
                    .and_then(|v| v.as_object())
                    .map(|m| !m.is_empty())
                    .unwrap_or(false);
                if has_input {
                    let name = cb.get("name").and_then(|v| v.as_str()).unwrap_or("tool");
                    return Some(extract_tool_action(name, cb.get("input")));
                }
            }
        }
        return None;
    }

    if kind == "content_block_delta" || kind == "response.output_text.delta" {
        if let Some(delta) = val.get("delta") {
            if let Some(s) = delta.as_str() {
                *streamed_text = true;
                return Some(s.to_string());
            }
            let d_type = delta.get("type").and_then(|v| v.as_str()).unwrap_or("");
            if d_type == "thinking_delta" {
                if let Some(t) = delta.get("thinking").and_then(|v| v.as_str()) {
                    return Some(format!("<thought>{t}</thought>"));
                }
            }
            if let Some(t) = delta.get("text").and_then(|v| v.as_str()) {
                *streamed_text = true;
                return Some(t.to_string());
            }
        }
        return None;
    }

    if kind == "assistant" || kind == "message" || role == "assistant" || role == "model" {
        if let Some(msg) = val.get("message").or(Some(&val)) {
            if let Some(arr) = msg.get("content").or_else(|| msg.get("parts")).and_then(|v| v.as_array()) {
                let mut out = String::new();
                for item in arr {
                    let itype = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
                    if itype == "thinking" || item.get("thought").and_then(|v| v.as_bool()) == Some(true) {
                        if let Some(t) = item.get("thinking").or_else(|| item.get("text")).and_then(|v| v.as_str()) {
                            let clean = t.trim();
                            if !clean.is_empty() {
                                out.push_str(&format!("\n<thought>{clean}</thought>\n"));
                            }
                        }
                    } else if itype == "tool_use" || item.get("functionCall").is_some() {
                        let fc = item.get("functionCall").unwrap_or(item);
                        let name = fc.get("name").and_then(|v| v.as_str()).unwrap_or("tool");
                        let input = fc
                            .get("input")
                            .or_else(|| fc.get("args"))
                            .or_else(|| fc.get("arguments"))
                            .or_else(|| fc.get("parameters"))
                            .or_else(|| fc.get("params"))
                            .or(Some(fc));
                        out.push_str(&extract_tool_action(name, input));
                    } else if let Some(t) = item.get("text").and_then(|v| v.as_str()) {
                        *streamed_text = true;
                        out.push_str(t);
                    }
                }
                if !out.is_empty() {
                    return Some(out);
                }
            } else if let Some(t) = msg.get("content").or_else(|| msg.get("text")).and_then(|v| v.as_str()) {
                *streamed_text = true;
                return Some(t.to_string());
            }
        }
    }

    if kind == "result" {
        if !*streamed_text {
            if let Some(r) = val.get("result").or_else(|| val.get("response")).and_then(|v| v.as_str()) {
                if !r.trim().is_empty() {
                    *streamed_text = true;
                    return Some(r.to_string());
                }
            }
        }
        return None;
    }

    let mut fallback_out = String::new();
    extract_any_text_recursive(&val, &mut fallback_out, streamed_text);
    if !fallback_out.is_empty() {
        return Some(fallback_out);
    }

    None
}

#[tauri::command]
pub async fn agent_run_prompt(
    state: State<'_, AgentRunnerState>,
    request_id: String,
    agent_id: String,
    prompt: String,
    workspace_path: Option<String>,
    model: Option<String>,
    on_chunk: Channel<AgentStreamChunk>,
) -> Result<(), String> {
    let bin = match agent_id.as_str() {
        "claude" => resolve_cli_executable("claude"),
        "codex" => resolve_cli_executable("codex"),
        "gemini" => resolve_cli_executable("gemini"),
        "agy" => resolve_agy_binary().unwrap_or_else(|| resolve_cli_executable("agy")),
        "opencode" => resolve_cli_executable("opencode"),
        other => return Err(format!("Unknown agent: {other}")),
    };

    let mut cmd = build_cli_command(&bin);

    if matches!(agent_id.as_str(), "agy" | "gemini") {
        if let Some(google_key) = load_saved_google_key() {
            cmd.env("GEMINI_API_KEY", &google_key);
            cmd.env("GOOGLE_API_KEY", &google_key);
        }
    }

    match agent_id.as_str() {
        "claude" => {
            cmd.args([
                "-p",
                &prompt,
                "--output-format",
                "text",
                "--permission-mode",
                "acceptEdits",
            ]);
        }
        "codex" => {
            cmd.args(["exec", "--full-auto", &prompt]);
        }
        "gemini" => {
            cmd.args(["-p", &prompt, "--yolo"]);
        }
        "opencode" => {
            cmd.args(["run", &prompt]);
        }
        "agy" => {
            cmd.args([
                "-p",
                &prompt,
                "--mode",
                "accept-edits",
                "--dangerously-skip-permissions",
                "--output-format",
                "stream-json",
            ]);
            if let Some(m) = model
                .as_deref()
                .map(str::trim)
                .filter(|m| !m.is_empty() && !m.eq_ignore_ascii_case("default"))
            {
                cmd.args(["--model", m]);
            }
            if let Some(dir) = workspace_path.as_deref().filter(|d| !d.trim().is_empty()) {
                cmd.args(["--add-dir", dir]);
            }
        }
        _ => {}
    }

    if let Some(dir) = workspace_path.filter(|d| !d.trim().is_empty()) {
        cmd.current_dir(dir);
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed launching {bin} (make sure it is installed & signed in): {e}"))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let child_arc = Arc::new(Mutex::new(child));

    {
        let mut guard = state.active.lock().unwrap_or_else(|e| e.into_inner());
        guard.insert(request_id.clone(), Arc::clone(&child_arc));
    }

    let is_agy = agent_id == "agy";
    let req_clone = request_id.clone();
    let chunk_out = on_chunk.clone();
    let stdout_handle = std::thread::spawn(move || {
        if let Some(out) = stdout {
            let mut reader = BufReader::new(out);
            let mut line = String::new();
            let mut streamed_text = false;
            while let Ok(n) = reader.read_line(&mut line) {
                if n == 0 {
                    break;
                }
                let delta = if is_agy {
                    format_agy_stream_line(&line, &mut streamed_text)
                } else {
                    Some(line.clone())
                };
                if let Some(text) = delta {
                    if !text.is_empty() {
                        let _ = chunk_out.send(AgentStreamChunk {
                            request_id: req_clone.clone(),
                            delta: text,
                            done: false,
                            error: None,
                        });
                    }
                }
                line.clear();
            }
        }
    });

    let err_buf = Arc::new(Mutex::new(String::new()));
    let err_clone = Arc::clone(&err_buf);
    let err_req_clone = request_id.clone();
    let err_chunk_out = on_chunk.clone();
    let stderr_handle = std::thread::spawn(move || {
        if let Some(err) = stderr {
            let mut reader = BufReader::new(err);
            let mut line = String::new();
            while let Ok(n) = reader.read_line(&mut line) {
                if n == 0 {
                    break;
                }
                if let Ok(mut b) = err_clone.lock() {
                    b.push_str(&line);
                }
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    let _ = err_chunk_out.send(AgentStreamChunk {
                        request_id: err_req_clone.clone(),
                        delta: format!("\n<thought>{trimmed}</thought>\n"),
                        done: false,
                        error: None,
                    });
                }
                line.clear();
            }
        }
    });

    let status = tokio::task::spawn_blocking(move || {
        let _ = stdout_handle.join();
        let _ = stderr_handle.join();
        child_arc.lock().ok().and_then(|mut c| c.wait().ok())
    })
    .await
    .ok()
    .flatten();

    {
        let mut guard = state.active.lock().unwrap_or_else(|e| e.into_inner());
        guard.remove(&request_id);
    }

    let err_text = err_buf
        .lock()
        .map(|s| s.trim().to_string())
        .unwrap_or_default();

    let ok = status.map(|s| s.success()).unwrap_or(false);
    if !ok && !err_text.is_empty() {
        let _ = on_chunk.send(AgentStreamChunk {
            request_id,
            delta: String::new(),
            done: true,
            error: Some(err_text),
        });
    } else {
        let _ = on_chunk.send(AgentStreamChunk {
            request_id,
            delta: String::new(),
            done: true,
            error: None,
        });
    }

    Ok(())
}

#[tauri::command]
pub fn send_windows_notification(title: String, body: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let esc = |s: &str| {
            s.replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
                .replace('"', "&quot;")
                .replace('\'', "&#39;")
        };
        let t = esc(&title);
        let b = esc(&body);
        let script = format!(
            "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; \
             [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null; \
             $xml = [Windows.Data.Xml.Dom.XmlDocument]::new(); \
             $xml.LoadXml('<toast><visual><binding template=\"ToastText02\"><text id=\"1\">{t}</text><text id=\"2\">{b}</text></binding></visual></toast>'); \
             $toast = [Windows.UI.Notifications.ToastNotification]::new($xml); \
             [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('com.mcode.app').Show($toast)"
        );
        std::thread::spawn(move || {
            let mut cmd = Command::new("powershell");
            cmd.args(["-NoProfile", "-NonInteractive", "-Command", &script]);
            cmd.creation_flags(CREATE_NO_WINDOW);
            let _ = cmd.output();
        });
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (title, body);
    }
    Ok(())
}

#[tauri::command]
pub async fn agy_list_models() -> Result<Vec<String>, String> {
    let fallback = vec![
        "default".to_string(),
        "gemini-4-hydrogen".to_string(),
        "gemini-3.8-flash".to_string(),
        "gemini-3.8-pro".to_string(),
        "claude-sonnet-4-6".to_string(),
        "claude-opus-4-6".to_string(),
    ];

    let Some(bin) = resolve_agy_binary() else {
        return Ok(fallback);
    };

    let mut cmd = build_cli_command(&bin);
    cmd.args(["models"]);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let Ok(out) = cmd.output() else {
        return Ok(fallback);
    };
    if !out.status.success() {
        return Ok(fallback);
    }

    let text = String::from_utf8_lossy(&out.stdout);
    let mut parsed = Vec::new();
    for line in text.lines() {
        let token = line
            .trim()
            .trim_start_matches(|c: char| c == '-' || c == '*' || c == '•')
            .trim()
            .split_whitespace()
            .next()
            .unwrap_or("");
        if !token.is_empty()
            && !token.eq_ignore_ascii_case("model")
            && !token.eq_ignore_ascii_case("models")
            && !token.eq_ignore_ascii_case("available")
            && token.contains('-')
            && !parsed.iter().any(|x| x == token)
        {
            parsed.push(token.to_string());
        }
    }

    if parsed.is_empty() {
        Ok(fallback)
    } else {
        Ok(parsed)
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyConversationSummary {
    pub id: String,
    pub title: String,
    pub updated_at: String,
    pub message_count: usize,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyTranscriptMsg {
    pub role: String,
    pub content: String,
    pub timestamp: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledSkill {
    pub name: String,
    pub description: String,
    pub path: String,
    pub source: String,
    pub instructions: String,
}

fn agy_brain_dir() -> PathBuf {
    home_dir().join(".gemini").join("antigravity").join("brain")
}

fn parse_transcript_messages(transcript_path: &PathBuf) -> Vec<AgyTranscriptMsg> {
    let Ok(raw) = std::fs::read_to_string(transcript_path) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for line in raw.lines() {
        let Ok(val) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        let role = val
            .get("role")
            .and_then(|v| v.as_str())
            .or_else(|| val.get("author").and_then(|v| v.as_str()))
            .unwrap_or("")
            .to_lowercase();
        if role != "user" && role != "assistant" && role != "model" {
            continue;
        }
        let text = val
            .get("content")
            .and_then(|v| v.as_str())
            .or_else(|| val.get("text").and_then(|v| v.as_str()))
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        if text.is_empty() {
            continue;
        }
        let ts = val
            .get("timestamp")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        out.push(AgyTranscriptMsg {
            role: if role == "user" {
                "user".to_string()
            } else {
                "assistant".to_string()
            },
            content: text,
            timestamp: ts,
        });
    }
    out
}

#[tauri::command]
pub async fn agy_list_history() -> Result<Vec<AgyConversationSummary>, String> {
    tokio::task::spawn_blocking(|| {
        let brain = agy_brain_dir();
        if !brain.exists() {
            return Ok(Vec::new());
        }
        let mut items = Vec::new();
        let entries = std::fs::read_dir(&brain).map_err(|e| e.to_string())?;
        for entry in entries.flatten() {
            let dir = entry.path();
            if !dir.is_dir() {
                continue;
            }
            let id = dir
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();
            if id.is_empty() || id.starts_with('.') {
                continue;
            }
            let transcript = dir.join(".system_generated").join("logs").join("transcript.jsonl");
            let msgs = parse_transcript_messages(&transcript);
            if msgs.is_empty() {
                continue;
            }
            let first_user = msgs
                .iter()
                .find(|m| m.role == "user")
                .map(|m| m.content.lines().next().unwrap_or("").trim().to_string())
                .unwrap_or_else(|| id.clone());
            let title: String = first_user.chars().take(54).collect();
            let updated_at = msgs
                .last()
                .map(|m| m.timestamp.clone())
                .unwrap_or_default();
            items.push((
                dir.metadata()
                    .and_then(|m| m.modified())
                    .unwrap_or(std::time::SystemTime::UNIX_EPOCH),
                AgyConversationSummary {
                    id,
                    title: if title.is_empty() {
                        "Antigravity Session".to_string()
                    } else {
                        title
                    },
                    updated_at,
                    message_count: msgs.len(),
                },
            ));
        }
        items.sort_by(|a, b| b.0.cmp(&a.0));
        Ok(items.into_iter().take(40).map(|(_, s)| s).collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn agy_read_history(conversation_id: String) -> Result<Vec<AgyTranscriptMsg>, String> {
    if conversation_id.contains("..") || conversation_id.contains('/') || conversation_id.contains('\\') {
        return Err("Invalid conversation ID".to_string());
    }
    tokio::task::spawn_blocking(move || {
        let transcript = agy_brain_dir()
            .join(&conversation_id)
            .join(".system_generated")
            .join("logs")
            .join("transcript.jsonl");
        if !transcript.exists() {
            return Ok(Vec::new());
        }
        Ok(parse_transcript_messages(&transcript))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn parse_skill_md(skill_md_path: &PathBuf, source: &str) -> Option<InstalledSkill> {
    let raw = std::fs::read_to_string(skill_md_path).ok()?;
    let mut name = skill_md_path
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .unwrap_or("skill")
        .to_string();
    let mut description = String::new();
    let mut body = raw.clone();

    if let Some(rest) = raw.strip_prefix("---") {
        if let Some(end_idx) = rest.find("\n---") {
            let front = &rest[..end_idx];
            body = rest[end_idx + 4..].trim().to_string();
            for line in front.lines() {
                if let Some(val) = line.strip_prefix("name:") {
                    let clean = val.trim().trim_matches('"').trim_matches('\'');
                    if !clean.is_empty() {
                        name = clean.to_string();
                    }
                } else if let Some(val) = line.strip_prefix("description:") {
                    description = val.trim().trim_matches('"').trim_matches('\'').to_string();
                }
            }
        }
    }

    Some(InstalledSkill {
        name,
        description,
        path: skill_md_path.to_string_lossy().to_string(),
        source: source.to_string(),
        instructions: body.chars().take(6000).collect(),
    })
}

fn scan_skills_dir(dir: &PathBuf, source: &str, out: &mut Vec<InstalledSkill>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let skill_md = p.join("SKILL.md");
        if skill_md.exists() {
            if let Some(skill) = parse_skill_md(&skill_md, source) {
                if !out.iter().any(|s| s.name == skill.name) {
                    out.push(skill);
                }
            }
        }
    }
}

#[tauri::command]
pub async fn list_installed_skills(
    workspace_path: Option<String>,
) -> Result<Vec<InstalledSkill>, String> {
    tokio::task::spawn_blocking(move || {
        let mut out = Vec::new();
        if let Some(ws) = workspace_path.filter(|s| !s.trim().is_empty()) {
            scan_skills_dir(&PathBuf::from(ws).join(".agents").join("skills"), "workspace", &mut out);
        }
        let home = home_dir();
        scan_skills_dir(&home.join(".gemini").join("antigravity").join("skills"), "global", &mut out);
        scan_skills_dir(&home.join(".gemini").join("antigravity").join("builtin").join("skills"), "builtin", &mut out);
        out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn copy_dir_recursive(src: &PathBuf, dst: &PathBuf) -> Result<(), String> {
    std::fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in std::fs::read_dir(src).map_err(|e| e.to_string())?.flatten() {
        let p = entry.path();
        let target = dst.join(entry.file_name());
        if p.is_dir() {
            copy_dir_recursive(&p, &target)?;
        } else {
            std::fs::copy(&p, &target).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn install_skill(
    source_path: String,
    workspace_path: Option<String>,
) -> Result<InstalledSkill, String> {
    tokio::task::spawn_blocking(move || {
        let src = PathBuf::from(source_path.trim());
        if !src.exists() {
            return Err("Selected skill path does not exist.".to_string());
        }
        let base_dest = if let Some(ws) = workspace_path.filter(|s| !s.trim().is_empty()) {
            PathBuf::from(ws).join(".agents").join("skills")
        } else {
            home_dir().join(".gemini").join("antigravity").join("skills")
        };
        std::fs::create_dir_all(&base_dest).map_err(|e| e.to_string())?;

        if src.is_dir() {
            let skill_md = src.join("SKILL.md");
            if !skill_md.exists() {
                return Err("Selected folder does not contain a SKILL.md file.".to_string());
            }
            let folder_name = src
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("custom-skill");
            let dst_dir = base_dest.join(folder_name);
            copy_dir_recursive(&src, &dst_dir)?;
            parse_skill_md(&dst_dir.join("SKILL.md"), "workspace")
                .ok_or_else(|| "Failed reading installed SKILL.md".to_string())
        } else {
            if src.file_name().and_then(|n| n.to_str()) != Some("SKILL.md") {
                return Err("Select a SKILL.md file or skill folder.".to_string());
            }
            let parent_name = src
                .parent()
                .and_then(|p| p.file_name())
                .and_then(|n| n.to_str())
                .unwrap_or("custom-skill");
            let dst_dir = base_dest.join(parent_name);
            std::fs::create_dir_all(&dst_dir).map_err(|e| e.to_string())?;
            let dst_md = dst_dir.join("SKILL.md");
            std::fs::copy(&src, &dst_md).map_err(|e| e.to_string())?;
            parse_skill_md(&dst_md, "workspace")
                .ok_or_else(|| "Failed reading installed SKILL.md".to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let clean: String = input.chars().filter(|c| !c.is_whitespace()).collect();
    let table = |c: u8| -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let bytes = clean.as_bytes();
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    for chunk in bytes.chunks(4) {
        if chunk.len() < 4 {
            break;
        }
        let a = table(chunk[0]).ok_or("Invalid base64")?;
        let b = table(chunk[1]).ok_or("Invalid base64")?;
        out.push((a << 2) | (b >> 4));
        if chunk[2] != b'=' {
            let c = table(chunk[2]).ok_or("Invalid base64")?;
            out.push((b << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = table(chunk[3]).ok_or("Invalid base64")?;
                out.push((c << 6) | d);
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn save_pasted_image(base64_data: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let stripped = base64_data
            .split_once(",")
            .map(|(_, rhs)| rhs)
            .unwrap_or(&base64_data);
        let bytes = decode_base64(stripped)?;
        let base = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| home_dir().join(".mcode"));
        let dir = base.join("MCode").join("pasted_images");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let file = dir.join(format!("img_{ts}.png"));
        std::fs::write(&file, &bytes).map_err(|e| e.to_string())?;
        Ok(file.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
