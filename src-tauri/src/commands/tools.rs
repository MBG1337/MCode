use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolAvailability {
    pub name: String,
    pub available: bool,
    pub path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentInfo {
    pub agents: Vec<ToolAvailability>,
    pub runtimes: Vec<ToolAvailability>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LintDiagnostic {
    pub file_path: String,
    pub line: u32,
    pub column: u32,
    pub severity: u8,
    pub message: String,
    pub rule_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EslintFileResult {
    file_path: String,
    messages: Vec<EslintMessage>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EslintMessage {
    line: Option<u32>,
    column: Option<u32>,
    severity: u8,
    message: String,
    rule_id: Option<String>,
}

fn find_binary(name: &str) -> ToolAvailability {
    let finder = if cfg!(target_os = "windows") {
        "where.exe"
    } else {
        "which"
    };
    let mut cmd = Command::new(finder);
    cmd.arg(name);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let output = cmd.output();
    if let Ok(out) = output {
        if out.status.success() {
            let first = String::from_utf8_lossy(&out.stdout)
                .lines()
                .next()
                .map(|s| s.trim().to_string());
            return ToolAvailability {
                name: name.to_string(),
                available: first.is_some(),
                path: first,
            };
        }
    }
    ToolAvailability {
        name: name.to_string(),
        available: false,
        path: None,
    }
}

#[tauri::command]
pub async fn detect_environment() -> EnvironmentInfo {
    tokio::task::spawn_blocking(|| {
        let agents: Vec<ToolAvailability> = ["opencode", "claude", "codex", "gemini"]
            .par_iter()
            .map(|n| find_binary(n))
            .collect();
        let runtimes: Vec<ToolAvailability> = ["git", "node", "pnpm", "cargo", "rustc"]
            .par_iter()
            .map(|n| find_binary(n))
            .collect();
        EnvironmentInfo { agents, runtimes }
    })
    .await
    .unwrap_or(EnvironmentInfo {
        agents: Vec::new(),
        runtimes: Vec::new(),
    })
}

#[tauri::command]
pub fn get_default_workspace() -> String {
    std::env::current_dir()
        .map(|p| {
            // If launched from src-tauri during `tauri dev`, walk up to workspace root
            if p.file_name().is_some_and(|n| n == "src-tauri") {
                p.parent().unwrap_or(&p).to_path_buf()
            } else {
                p
            }
        })
        .unwrap_or_else(|_| PathBuf::from("."))
        .to_string_lossy()
        .to_string()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VsCodeImportData {
    pub found: bool,
    pub settings_path: Option<String>,
    pub color_theme: Option<String>,
    pub font_size: Option<u16>,
    pub is_light_theme: bool,
    pub extensions: Vec<String>,
}

fn strip_json_comments(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    let mut in_str = false;
    let mut escaped = false;

    while let Some(c) = chars.next() {
        if in_str {
            out.push(c);
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_str = false;
            }
            continue;
        }
        if c == '"' {
            in_str = true;
            out.push(c);
            continue;
        }
        if c == '/' && chars.peek() == Some(&'/') {
            while let Some(n) = chars.next() {
                if n == '\n' {
                    out.push('\n');
                    break;
                }
            }
            continue;
        }
        if c == '/' && chars.peek() == Some(&'*') {
            chars.next();
            while let Some(n) = chars.next() {
                if n == '*' && chars.peek() == Some(&'/') {
                    chars.next();
                    break;
                }
            }
            continue;
        }
        out.push(c);
    }
    out
}

#[tauri::command]
pub fn import_vscode_settings() -> VsCodeImportData {
    let settings_path = if cfg!(target_os = "windows") {
        std::env::var_os("APPDATA").map(|d| PathBuf::from(d).join("Code").join("User").join("settings.json"))
    } else if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|h| {
            PathBuf::from(h)
                .join("Library")
                .join("Application Support")
                .join("Code")
                .join("User")
                .join("settings.json")
        })
    } else {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config").join("Code").join("User").join("settings.json"))
    };

    let mut color_theme: Option<String> = None;
    let mut font_size: Option<u16> = None;
    let mut found = false;
    let mut resolved_path: Option<String> = None;

    if let Some(p) = settings_path {
        if p.exists() {
            found = true;
            resolved_path = Some(p.to_string_lossy().to_string());
            if let Ok(raw) = std::fs::read_to_string(&p) {
                let clean = strip_json_comments(&raw);
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&clean) {
                    color_theme = val
                        .get("workbench.colorTheme")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());
                    font_size = val
                        .get("editor.fontSize")
                        .and_then(|v| v.as_u64())
                        .map(|n| n.clamp(11, 20) as u16);
                }
            }
        }
    }

    let ext_dir = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(|h| PathBuf::from(h).join(".vscode").join("extensions"));

    let mut extensions = Vec::new();
    if let Some(dir) = ext_dir {
        if let Ok(entries) = std::fs::read_dir(dir) {
            for entry in entries.flatten() {
                if entry.file_type().is_ok_and(|ft| ft.is_dir()) {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if !name.starts_with('.') {
                        extensions.push(name);
                    }
                }
            }
        }
    }
    extensions.sort();

    let is_light_theme = color_theme
        .as_deref()
        .map(|t| {
            let low = t.to_lowercase();
            low.contains("light") || low.contains("day")
        })
        .unwrap_or(false);

    VsCodeImportData {
        found: found || !extensions.is_empty(),
        settings_path: resolved_path,
        color_theme,
        font_size,
        is_light_theme,
        extensions,
    }
}

#[tauri::command]
pub async fn run_eslint(project_path: String) -> Result<Vec<LintDiagnostic>, String> {
    tokio::task::spawn_blocking(move || {
        let local_bin = if cfg!(target_os = "windows") {
            PathBuf::from(&project_path).join("node_modules/.bin/eslint.cmd")
        } else {
            PathBuf::from(&project_path).join("node_modules/.bin/eslint")
        };

        let output = if local_bin.exists() {
            Command::new(local_bin)
                .args([".", "--format", "json", "--no-error-on-unmatched-pattern"])
                .current_dir(&project_path)
                .output()
        } else {
            let npx = if cfg!(target_os = "windows") {
                "npx.cmd"
            } else {
                "npx"
            };
            Command::new(npx)
                .args(["--no-install", "eslint", ".", "--format", "json", "--no-error-on-unmatched-pattern"])
                .current_dir(&project_path)
                .output()
        }
        .map_err(|e| format!("Failed launching eslint: {e}"))?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if stdout.is_empty() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            if stderr.is_empty() {
                return Ok(Vec::new());
            }
            return Err(stderr);
        }

        let parsed: Vec<EslintFileResult> = serde_json::from_str(&stdout)
            .map_err(|e| format!("Could not parse ESLint JSON output: {e}"))?;

        let mut diagnostics = Vec::new();
        for file in parsed {
            for msg in file.messages {
                diagnostics.push(LintDiagnostic {
                    file_path: file.file_path.clone(),
                    line: msg.line.unwrap_or(1),
                    column: msg.column.unwrap_or(1),
                    severity: msg.severity,
                    message: msg.message,
                    rule_id: msg.rule_id,
                });
            }
        }
        Ok(diagnostics)
    })
    .await
    .map_err(|e| format!("ESLint task failed: {e}"))?
}

fn find_gpui_binary() -> Option<PathBuf> {
    let exe_name = if cfg!(target_os = "windows") {
        "mcode-gpui.exe"
    } else {
        "mcode-gpui"
    };
    let mut candidates = Vec::new();
    if let Ok(cur) = std::env::current_exe() {
        if let Some(dir) = cur.parent() {
            candidates.push(dir.join(exe_name));
            candidates.push(dir.join("bin").join(exe_name));
            candidates.push(dir.join("resources").join(exe_name));
            // Dev mode: target/debug/mcode.exe -> ../../../crates/mcode-gpui/target/release/mcode-gpui.exe
            if let Some(root) = dir.ancestors().nth(3) {
                candidates.push(
                    root.join("crates")
                        .join("mcode-gpui")
                        .join("target")
                        .join("release")
                        .join(exe_name),
                );
            }
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        candidates.push(local.join("MCode").join(exe_name));
        candidates.push(local.join("MCode").join("bin").join(exe_name));
    }
    candidates.into_iter().find(|p| p.is_file())
}

#[tauri::command]
pub fn is_gpui_available() -> bool {
    find_gpui_binary().is_some()
}

#[tauri::command]
pub fn switch_to_gpui_mode(
    app: tauri::AppHandle,
    workspace_path: Option<String>,
) -> Result<String, String> {
    use tauri::Manager;
    let gpui_exe = find_gpui_binary().ok_or_else(|| {
        "Low Usage Mode renderer (mcode-gpui.exe) was not found alongside MCode.".to_string()
    })?;

    let mut cmd = Command::new(&gpui_exe);
    if let Some(ws) = workspace_path.filter(|s| !s.trim().is_empty()) {
        cmd.arg("--workspace").arg(ws);
    }
    cmd.spawn()
        .map_err(|e| format!("Failed launching GPUI renderer: {e}"))?;

    // Tear down PTYs and extension host before closing WebView2 so RAM frees immediately.
    app.state::<crate::commands::pty::PtyManager>().kill_all();
    app.state::<crate::exthost::session::ExtensionHostState>().stop(&app);
    let launched = gpui_exe.to_string_lossy().to_string();
    app.exit(0);
    Ok(launched)
}
