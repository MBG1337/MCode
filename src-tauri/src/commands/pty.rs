use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use regex::Regex;
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

struct PtySession {
    tab_key: Option<String>,
    pid: Option<u32>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    master: Arc<Mutex<Box<dyn MasterPty + Send>>>,
    child: Arc<Mutex<Box<dyn Child + Send + Sync>>>,
}

fn kill_process_tree(pid: Option<u32>) {
    let Some(pid) = pid else {
        return;
    };
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = std::process::Command::new("kill")
            .args(["-TERM", &format!("-{pid}")])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }
}

fn terminate_session(session: PtySession) {
    kill_process_tree(session.pid);
    if let Ok(mut child) = session.child.lock() {
        let _ = child.kill();
        let _ = child.try_wait();
    }
    drop(session);
}

#[derive(Default)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, PtySession>>>,
}

impl PtyManager {
    pub fn kill_all(&self) {
        let drained: Vec<PtySession> = match self.sessions.lock() {
            Ok(mut map) => map.drain().map(|(_, s)| s).collect(),
            Err(poisoned) => poisoned.into_inner().drain().map(|(_, s)| s).collect(),
        };
        for session in drained {
            terminate_session(session);
        }
    }
}

impl Drop for PtyManager {
    fn drop(&mut self) {
        self.kill_all();
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyOutputPayload {
    id: String,
    data: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyErrorPayload {
    id: String,
    error_line: String,
    exit_code: Option<i32>,
    recent_lines: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyExitPayload {
    id: String,
}

fn ansi_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)").unwrap()
    })
}

fn error_patterns() -> &'static [Regex] {
    static PATS: OnceLock<Vec<Regex>> = OnceLock::new();
    PATS.get_or_init(|| {
        vec![
            Regex::new(r"error\[E\d+\]").unwrap(),
            Regex::new(r"\b(?:SyntaxError|TypeError|ReferenceError|RangeError|ModuleNotFoundError|ImportError):").unwrap(),
            Regex::new(r"\bFAILED\b").unwrap(),
            Regex::new(r"\berror TS\d+:").unwrap(),
            Regex::new(r"(?i)\b(?:command not found|not recognized as an internal or external command|panicked at|fatal error)\b").unwrap(),
            Regex::new(r"(?i)\bexited? (?:with )?code ([1-9]\d*)\b").unwrap(),
        ]
    })
}

fn strip_ansi(input: &str) -> String {
    ansi_re().replace_all(input, "").to_string()
}

fn detect_error_line(line: &str) -> Option<(String, Option<i32>)> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    for re in error_patterns() {
        if let Some(caps) = re.captures(trimmed) {
            let code = caps.get(1).and_then(|m| m.as_str().parse::<i32>().ok());
            return Some((trimmed.to_string(), code));
        }
    }
    None
}

#[tauri::command]
pub fn spawn_pty(
    app: AppHandle,
    state: State<'_, PtyManager>,
    cwd: Option<String>,
    shell: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
    tab_id: Option<String>,
) -> Result<String, String> {
    let tab_key = tab_id.filter(|t| !t.trim().is_empty());

    // Ensure duplicate sessions for the same tab are cleaned up before spawning a new one
    if let Some(ref tk) = tab_key {
        let stale: Vec<PtySession> = {
            let mut map = state.sessions.lock().map_err(|e| e.to_string())?;
            let keys: Vec<String> = map
                .iter()
                .filter(|(_, s)| s.tab_key.as_deref() == Some(tk.as_str()))
                .map(|(k, _)| k.clone())
                .collect();
            keys.into_iter().filter_map(|k| map.remove(&k)).collect()
        };
        for old in stale {
            terminate_session(old);
        }
    }

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.unwrap_or(24),
            cols: cols.unwrap_or(100),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Failed to open PTY: {e}"))?;

    let default_shell = if cfg!(target_os = "windows") {
        "powershell.exe"
    } else {
        "bash"
    };
    let requested = shell.unwrap_or_else(|| default_shell.to_string());
    let allowed = [
        "powershell.exe",
        "powershell",
        "pwsh.exe",
        "pwsh",
        "cmd.exe",
        "bash",
        "zsh",
        "sh",
    ];
    let shell_cmd = if allowed.contains(&requested.to_lowercase().as_str()) {
        requested
    } else {
        return Err(format!("Disallowed shell binary: {requested}"));
    };
    let mut cmd = CommandBuilder::new(shell_cmd);
    cmd.env("TERM", "xterm-256color");

    if let Some(dir) = cwd {
        if !dir.is_empty() {
            cmd.cwd(dir);
        }
    }

    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Failed spawning shell: {e}"))?;
    let pid = child.process_id();

    let reader = match pair.master.try_clone_reader() {
        Ok(r) => r,
        Err(e) => {
            kill_process_tree(pid);
            let _ = child.kill();
            return Err(format!("Failed cloning PTY reader: {e}"));
        }
    };
    let writer = match pair.master.take_writer() {
        Ok(w) => w,
        Err(e) => {
            kill_process_tree(pid);
            let _ = child.kill();
            return Err(format!("Failed taking PTY writer: {e}"));
        }
    };

    let id = Uuid::new_v4().to_string();
    let session = PtySession {
        tab_key,
        pid,
        writer: Arc::new(Mutex::new(writer)),
        master: Arc::new(Mutex::new(pair.master)),
        child: Arc::new(Mutex::new(child)),
    };

    state
        .sessions
        .lock()
        .map_err(|e| e.to_string())?
        .insert(id.clone(), session);

    let emit_id = id.clone();
    let sessions_ref = Arc::clone(&state.sessions);
    std::thread::spawn(move || {
        let mut reader = reader;
        let mut buf = [0u8; 4096];
        let mut recent_lines: VecDeque<String> = VecDeque::with_capacity(32);
        let mut partial_line = String::new();
        let mut last_error_emit: Option<Instant> = None;

        loop {
            match reader.read(&mut buf) {
                Ok(n) if n > 0 => {
                    let data = String::from_utf8_lossy(&buf[..n]).to_string();
                    let stripped = strip_ansi(&data);
                    partial_line.push_str(&stripped);

                    let mut detected: Option<(String, Option<i32>)> = None;
                    while let Some(pos) = partial_line.find('\n') {
                        let line = partial_line[..pos].trim_end_matches('\r').to_string();
                        partial_line.drain(..=pos);
                        if !line.trim().is_empty() {
                            if recent_lines.len() >= 25 {
                                recent_lines.pop_front();
                            }
                            recent_lines.push_back(line.clone());
                            if detected.is_none() {
                                detected = detect_error_line(&line);
                            }
                        }
                    }

                    let _ = app.emit(
                        "pty-output",
                        PtyOutputPayload {
                            id: emit_id.clone(),
                            data,
                        },
                    );

                    if let Some((error_line, exit_code)) = detected {
                        let should_emit = last_error_emit
                            .map(|t| t.elapsed() >= Duration::from_millis(1200))
                            .unwrap_or(true);
                        if should_emit {
                            last_error_emit = Some(Instant::now());
                            let _ = app.emit(
                                "pty-error",
                                PtyErrorPayload {
                                    id: emit_id.clone(),
                                    error_line,
                                    exit_code,
                                    recent_lines: recent_lines.iter().cloned().collect(),
                                },
                            );
                        }
                    }
                }
                _ => break,
            }
        }
        if let Ok(mut map) = sessions_ref.lock() {
            map.remove(&emit_id);
        }
        let _ = app.emit("pty-exit", PtyExitPayload { id: emit_id });
    });

    Ok(id)
}

#[tauri::command]
pub fn write_pty(state: State<'_, PtyManager>, id: String, data: String) -> Result<(), String> {
    let sessions = state.sessions.lock().map_err(|e| e.to_string())?;
    let session = sessions
        .get(&id)
        .ok_or_else(|| format!("Unknown PTY session: {id}"))?;
    let mut writer = session.writer.lock().map_err(|e| e.to_string())?;
    writer
        .write_all(data.as_bytes())
        .map_err(|e| format!("Failed writing to PTY: {e}"))?;
    writer.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn resize_pty(
    state: State<'_, PtyManager>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let sessions = state.sessions.lock().map_err(|e| e.to_string())?;
    let session = sessions
        .get(&id)
        .ok_or_else(|| format!("Unknown PTY session: {id}"))?;
    let master = session.master.lock().map_err(|e| e.to_string())?;
    master
        .resize(PtySize {
            rows: rows.max(2),
            cols: cols.max(10),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Failed resizing PTY: {e}"))
}

#[tauri::command]
pub fn kill_pty(state: State<'_, PtyManager>, id: String) -> Result<(), String> {
    let removed = {
        let mut sessions = state.sessions.lock().map_err(|e| e.to_string())?;
        sessions.remove(&id)
    };
    if let Some(session) = removed {
        terminate_session(session);
    }
    Ok(())
}

#[tauri::command]
pub fn kill_pty_by_tab(state: State<'_, PtyManager>, tab_id: String) -> Result<(), String> {
    if tab_id.trim().is_empty() {
        return Ok(());
    }
    let removed: Vec<PtySession> = {
        let mut sessions = state.sessions.lock().map_err(|e| e.to_string())?;
        let keys: Vec<String> = sessions
            .iter()
            .filter(|(_, s)| s.tab_key.as_deref() == Some(tab_id.as_str()))
            .map(|(k, _)| k.clone())
            .collect();
        keys.into_iter().filter_map(|k| sessions.remove(&k)).collect()
    };
    for session in removed {
        terminate_session(session);
    }
    Ok(())
}

#[tauri::command]
pub fn kill_all_ptys(state: State<'_, PtyManager>) -> Result<(), String> {
    state.kill_all();
    Ok(())
}
