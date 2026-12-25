//! Lightweight zero-tokio RSCode-style extension scanner & lazy Bun `--smol` bridge.
//! Shares `%LOCALAPPDATA%\MCode\extensions` with MCode Tauri.

use crate::workspace::mcode_data_dir;
use std::collections::HashSet;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone)]
pub struct ScannedExt {
    pub id: String,
    pub dir: String,
    pub display_name: String,
    pub version: String,
    pub has_code: bool,
    pub enabled: bool,
    pub summary: String,
}

#[derive(Default)]
pub struct NativeExtHost {
    pub catalog: Vec<ScannedExt>,
    pub disabled_ids: HashSet<String>,
    pub runtime_label: Option<String>,
    pub logs: Arc<Mutex<Vec<String>>>,
    child: Option<Child>,
    stdin: Option<ChildStdin>,
}

impl Drop for NativeExtHost {
    fn drop(&mut self) {
        self.stop();
    }
}

impl NativeExtHost {
    pub fn extensions_dir() -> PathBuf {
        let dir = mcode_data_dir().join("extensions");
        let _ = fs::create_dir_all(&dir);
        dir
    }

    pub fn scan(&mut self) {
        self.catalog.clear();
        let Ok(entries) = fs::read_dir(Self::extensions_dir()) else { return };
        for entry in entries.flatten() {
            let dir = entry.path();
            if !dir.is_dir() { continue; }
            let id = dir.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
            if id.starts_with('_') { continue; }
            let Ok(raw) = fs::read_to_string(dir.join("package.json")) else { continue };
            let Ok(m) = serde_json::from_str::<serde_json::Value>(&raw) else { continue };
            let display_name = m
                .get("displayName").and_then(|v| v.as_str()).filter(|s| !s.starts_with('%'))
                .or_else(|| m.get("name").and_then(|v| v.as_str()))
                .unwrap_or(&id).to_string();
            let version = m.get("version").and_then(|v| v.as_str()).unwrap_or("0.0.0").to_string();
            let has_code = m.get("main").and_then(|v| v.as_str()).is_some_and(|s| !s.is_empty());
            let c = m.get("contributes");
            let count = |k: &str| c.and_then(|x| x.get(k)).and_then(|v| v.as_array()).map_or(0, Vec::len);
            let mut tags = Vec::new();
            let t = count("themes"); if t > 0 { tags.push(format!("{t} themes")); }
            let i = count("iconThemes"); if i > 0 { tags.push(format!("{i} icons")); }
            let g = count("grammars"); if g > 0 { tags.push(format!("{g} grammars")); }
            let cmd = count("commands"); if cmd > 0 { tags.push(format!("{cmd} cmds")); }
            tags.push(if has_code { "lazy JS".into() } else { "declarative".into() });
            self.catalog.push(ScannedExt {
                id: id.clone(),
                dir: dir.to_string_lossy().to_string(),
                display_name,
                version,
                has_code,
                enabled: !self.disabled_ids.contains(&id),
                summary: tags.join(" · "),
            });
        }
        self.catalog.sort_by(|a, b| a.id.cmp(&b.id));
    }

    pub fn is_running(&mut self) -> bool {
        self.child.as_mut().is_some_and(|c| c.try_wait().ok().flatten().is_none())
    }

    fn detect_runtime() -> Option<(String, String)> {
        let mut cands = vec![("bun", "bun".to_string())];
        if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
            let p = PathBuf::from(home).join(".bun").join("bin").join(if cfg!(windows) { "bun.exe" } else { "bun" });
            if p.is_file() {
                cands.push(("bun", p.to_string_lossy().to_string()));
            }
        }
        cands.push(("node", "node".to_string()));
        for (kind, bin) in cands {
            let mut cmd = Command::new(&bin);
            cmd.arg("--version").stdout(Stdio::piped()).stderr(Stdio::null());
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x08000000);
            }
            if let Ok(out) = cmd.output() {
                if out.status.success() {
                    return Some((bin, format!("{kind} {}", String::from_utf8_lossy(&out.stdout).trim())));
                }
            }
        }
        None
    }

    pub fn activate_code_extensions(&mut self, workspace_path: &str) {
        let targets: Vec<String> = self.catalog.iter().filter(|e| e.enabled && e.has_code).map(|e| e.dir.clone()).collect();
        if targets.is_empty() {
            self.push_log("[exthost] No active JS extensions — keeping host stopped (0 MB)");
            return;
        }
        if !self.is_running() {
            let Some((bin, label)) = Self::detect_runtime() else {
                self.push_log("[exthost] No Bun or Node.js runtime found");
                return;
            };
            let root = Self::extensions_dir();
            let script_path = root.join("_mcode_ext_host.mjs");
            if fs::write(&script_path, include_str!("../../../src-tauri/ext-host/host.mjs")).is_err() {
                self.push_log("[exthost] Failed writing host script");
                return;
            }
            let mut cmd = Command::new(&bin);
            if label.starts_with("bun") { cmd.arg("--smol"); } else { cmd.arg("--max-old-space-size=192"); }
            cmd.arg(&script_path).arg(workspace_path).arg(&root)
                .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x08000000);
            }
            match cmd.spawn() {
                Ok(mut child) => {
                    self.stdin = child.stdin.take();
                    if let Some(out) = child.stdout.take() {
                        let logs = self.logs.clone();
                        std::thread::spawn(move || {
                            for line in BufReader::new(out).lines().map_while(Result::ok) {
                                if let Ok(mut v) = logs.lock() {
                                    if v.len() >= 100 { v.remove(0); }
                                    v.push(line);
                                }
                            }
                        });
                    }
                    if let Some(err) = child.stderr.take() {
                        let logs = self.logs.clone();
                        std::thread::spawn(move || {
                            for line in BufReader::new(err).lines().map_while(Result::ok) {
                                if let Ok(mut v) = logs.lock() {
                                    if v.len() >= 100 { v.remove(0); }
                                    v.push(format!("[stderr] {line}"));
                                }
                            }
                        });
                    }
                    self.child = Some(child);
                    self.runtime_label = Some(label.clone());
                    self.push_log(format!("[exthost] Started {label}"));
                }
                Err(e) => {
                    self.push_log(format!("[exthost] Spawn error: {e}"));
                    return;
                }
            }
        }
        if let Some(stdin) = self.stdin.as_mut() {
            for dir in targets {
                let msg = serde_json::json!({ "type": "activate", "extDir": dir }).to_string();
                let _ = writeln!(stdin, "{msg}");
            }
            let _ = stdin.flush();
        }
    }

    pub fn stop(&mut self) {
        self.stdin.take();
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        self.runtime_label = None;
    }

    pub fn import_from_vscode(&mut self) -> Result<(usize, usize, usize), String> {
        let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from) else {
            return Err("Could not resolve home directory".into());
        };
        let vsc_dir = [
            home.join(".vscode").join("extensions"),
            home.join(".vscode-oss").join("extensions"),
            home.join(".vscode-insiders").join("extensions"),
        ]
        .into_iter()
        .find(|p| p.is_dir())
        .ok_or_else(|| "No VS Code extensions folder found".to_string())?;

        let obsolete: HashSet<String> = fs::read_to_string(vsc_dir.join(".obsolete"))
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|v| v.as_object().cloned())
            .map(|m| m.into_iter().filter(|(_, v)| v.as_bool() == Some(true)).map(|(k, _)| k).collect())
            .unwrap_or_default();

        let dest_root = Self::extensions_dir();
        let mut imported = 0usize;
        let mut skipped = 0usize;
        let mut failed = 0usize;

        for entry in fs::read_dir(&vsc_dir).map_err(|e| e.to_string())?.flatten() {
            let src = entry.path();
            if !src.is_dir() { continue; }
            let Some(dir_name) = src.file_name().and_then(|n| n.to_str()).map(str::to_string) else { continue };
            if dir_name.starts_with('.') || obsolete.contains(&dir_name) { continue; }
            let Ok(raw) = fs::read_to_string(src.join("package.json")) else { continue };
            let Ok(m) = serde_json::from_str::<serde_json::Value>(&raw) else { continue };

            let publisher = m.get("publisher").and_then(|v| v.as_str()).unwrap_or("local");
            let name = m.get("name").and_then(|v| v.as_str()).unwrap_or(&dir_name);
            let id_raw = format!("{publisher}.{name}");
            let id_l = id_raw.to_ascii_lowercase();
            let ns_l = publisher.to_ascii_lowercase();
            let disp_l = m.get("displayName").and_then(|v| v.as_str()).unwrap_or(name).to_ascii_lowercase();
            let has_proposed = m.get("enabledApiProposals").and_then(|v| v.as_array()).is_some_and(|a| !a.is_empty());
            let blocked = has_proposed
                || matches!(ns_l.as_str(), "antigravity" | "anthropic" | "anysphere" | "cursor" | "codeium" | "windsurf" | "tabnine" | "supermaven" | "augment" | "ms-vsliveshare" | "visualstudioexptteam")
                || ["antigravity", "claude-code", "claude code", "github copilot", "copilot chat", "cursor ai", "windsurf", "vsliveshare", "live share", "openai.chatgpt", "github.copilot", "github.codespaces"]
                    .iter()
                    .any(|kw| id_l.contains(kw) || disp_l.contains(kw));
            if blocked {
                skipped += 1;
                continue;
            }
            let safe_id: String = id_raw
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' })
                .collect();
            let dst = dest_root.join(&safe_id);
            if dst.join("package.json").is_file() {
                skipped += 1;
                continue;
            }
            let temp = dest_root.join(format!("_importing_{safe_id}"));
            let _ = fs::remove_dir_all(&temp);
            if copy_dir(&src, &temp).is_ok() && fs::rename(&temp, &dst).is_ok() {
                imported += 1;
            } else {
                let _ = fs::remove_dir_all(&temp);
                failed += 1;
            }
        }
        self.scan();
        Ok((imported, skipped, failed))
    }

    fn push_log(&self, line: impl Into<String>) {
        if let Ok(mut v) = self.logs.lock() {
            if v.len() >= 100 { v.remove(0); }
            v.push(line.into());
        }
    }
}

fn copy_dir(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)?.flatten() {
        let ft = entry.file_type()?;
        if ft.is_symlink() { continue; }
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if ft.is_dir() {
            copy_dir(&from, &to)?;
        } else if ft.is_file() {
            fs::copy(&from, &to)?;
        }
    }
    Ok(())
}
