use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone)]
pub struct FileNode {
    pub name: String,
    pub path: PathBuf,
    pub is_dir: bool,
    pub children: Vec<FileNode>,
}

#[derive(Debug, Clone)]
pub struct SearchHit {
    pub path: PathBuf,
    pub rel: String,
    pub line: usize,
    pub preview: String,
}

#[derive(Debug, Clone)]
pub struct GitChange {
    pub status: String,
    pub rel_path: String,
}

#[derive(Debug, Clone, Default)]
pub struct GitSnapshot {
    pub is_repo: bool,
    pub branch: String,
    pub changes: Vec<GitChange>,
}

#[derive(Debug, Clone)]
pub struct DetectedTask {
    pub label: String,
    pub command: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PersistedState {
    #[serde(default)]
    pub theme_id: String,
    #[serde(default)]
    pub recent_projects: Vec<String>,
    #[serde(default)]
    pub trusted_workspaces: Vec<String>,
    #[serde(default)]
    pub font_size: f32,
    #[serde(default)]
    pub tab_size: usize,
}

pub fn mcode_data_dir() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("MCode");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn load_state() -> PersistedState {
    // Prefer gpui_state.json, fall back to native_state.json so theme/recents carry over
    let primary = mcode_data_dir().join("gpui_state.json");
    let fallback = mcode_data_dir().join("native_state.json");
    let mut st = fs::read_to_string(&primary)
        .or_else(|_| fs::read_to_string(&fallback))
        .ok()
        .and_then(|s| serde_json::from_str::<PersistedState>(&s).ok())
        .unwrap_or_default();
    if st.theme_id.is_empty() {
        st.theme_id = "mcode-obsidian".to_string();
    }
    if st.font_size < 10.5 || st.font_size > 24.0 {
        st.font_size = 13.0;
    }
    if st.tab_size == 0 {
        st.tab_size = 2;
    }
    st
}

pub fn save_state(state: &PersistedState) {
    let path = mcode_data_dir().join("gpui_state.json");
    if let Ok(json) = serde_json::to_string_pretty(state) {
        let _ = fs::write(path, json);
    }
}

pub fn read_dir_children(dir: &Path) -> Vec<FileNode> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut nodes = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if matches!(name.as_str(), ".git" | "node_modules" | "target") {
            continue;
        }
        let path = entry.path();
        let is_dir = entry.file_type().map_or(false, |t| t.is_dir());
        nodes.push(FileNode { name, path, is_dir, children: Vec::new() });
    }
    nodes.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()),
    });
    nodes
}

pub fn index_workspace_files(root: &Path, limit: usize) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let walker = WalkBuilder::new(root).hidden(false).git_ignore(true).build();
    for entry in walker.flatten() {
        if out.len() >= limit {
            break;
        }
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let s = p.to_string_lossy();
        if s.contains("node_modules") || s.contains("\\target\\") || s.contains("/target/") {
            continue;
        }
        out.push(p.to_path_buf());
    }
    out
}

pub fn search_workspace(root: &Path, query: &str, max_hits: usize) -> Vec<SearchHit> {
    let needle = query.trim().to_ascii_lowercase();
    if needle.is_empty() {
        return Vec::new();
    }
    let mut hits = Vec::new();
    for file in index_workspace_files(root, 1500) {
        if hits.len() >= max_hits {
            break;
        }
        let Ok(meta) = fs::metadata(&file) else { continue };
        if meta.len() > 512 * 1024 {
            continue;
        }
        let Ok(text) = fs::read_to_string(&file) else { continue };
        let rel = file.strip_prefix(root).unwrap_or(&file).to_string_lossy().replace('\\', "/");
        for (idx, line) in text.lines().enumerate() {
            if line.to_ascii_lowercase().contains(&needle) {
                hits.push(SearchHit {
                    path: file.clone(),
                    rel: rel.clone(),
                    line: idx + 1,
                    preview: line.trim().chars().take(120).collect(),
                });
                if hits.len() >= max_hits {
                    break;
                }
            }
        }
    }
    hits
}

pub fn detect_tasks(root: &Path) -> Vec<DetectedTask> {
    let mut out = Vec::new();
    if let Ok(raw) = fs::read_to_string(root.join("package.json")) {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
            let mgr = if root.join("pnpm-lock.yaml").exists() {
                "pnpm"
            } else if root.join("bun.lock").exists() || root.join("bun.lockb").exists() {
                "bun run"
            } else {
                "npm run"
            };
            if let Some(scripts) = val.get("scripts").and_then(|s| s.as_object()) {
                for (name, _) in scripts {
                    let cmd = format!("{mgr} {name}");
                    out.push(DetectedTask { label: cmd.clone(), command: cmd });
                }
            }
        }
    }
    if root.join("Cargo.toml").exists() {
        out.push(DetectedTask { label: "cargo check".into(), command: "cargo check".into() });
        out.push(DetectedTask { label: "cargo run".into(), command: "cargo run".into() });
        out.push(DetectedTask { label: "cargo test".into(), command: "cargo test".into() });
    }
    out
}

fn hidden_cmd(bin: &str) -> Command {
    let mut cmd = Command::new(bin);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd
}

pub fn git_snapshot(root: &Path) -> GitSnapshot {
    let Ok(bo) = hidden_cmd("git").args(["rev-parse", "--abbrev-ref", "HEAD"]).current_dir(root).output() else {
        return GitSnapshot::default();
    };
    if !bo.status.success() {
        return GitSnapshot::default();
    }
    let branch = String::from_utf8_lossy(&bo.stdout).trim().to_string();
    let mut changes = Vec::new();
    if let Ok(so) = hidden_cmd("git").args(["status", "--porcelain"]).current_dir(root).output() {
        for line in String::from_utf8_lossy(&so.stdout).lines() {
            if line.len() < 4 { continue; }
            changes.push(GitChange {
                status: line[..2].trim().to_string(),
                rel_path: line[3..].trim().replace('\\', "/"),
            });
        }
    }
    GitSnapshot { is_repo: true, branch, changes }
}

pub fn git_diff(root: &Path, rel_path: Option<&str>) -> String {
    let mut cmd = hidden_cmd("git");
    cmd.arg("diff").current_dir(root);
    if let Some(p) = rel_path {
        cmd.arg("--").arg(p);
    }
    cmd.output().map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default()
}

pub fn git_stage_all(root: &Path) -> Result<(), String> {
    let o = hidden_cmd("git").args(["add", "-A"]).current_dir(root).output().map_err(|e| e.to_string())?;
    if o.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&o.stderr).to_string()) }
}

pub fn git_commit(root: &Path, msg: &str) -> Result<String, String> {
    let o = hidden_cmd("git").args(["commit", "-m", msg]).current_dir(root).output().map_err(|e| e.to_string())?;
    if o.status.success() {
        Ok(String::from_utf8_lossy(&o.stdout).trim().to_string())
    } else {
        Err(String::from_utf8_lossy(&o.stderr).trim().to_string())
    }
}

pub fn is_trusted(root: &Path, trusted: &[String]) -> bool {
    let norm = root.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
    trusted.iter().any(|t| {
        let nt = t.replace('\\', "/").to_ascii_lowercase();
        norm == nt || norm.starts_with(&format!("{nt}/"))
    })
}
