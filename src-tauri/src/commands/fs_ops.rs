use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use tauri::State;

#[derive(Default)]
pub struct WorkspaceRegistry(pub Mutex<Vec<PathBuf>>);

fn normalize_for_check(p: &Path) -> PathBuf {
    fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

fn check_path_in_workspaces(registry: &WorkspaceRegistry, path: &Path) -> Result<(), String> {
    let guard = registry.0.lock().unwrap_or_else(|e| e.into_inner());
    if guard.is_empty() {
        return Err("No workspace folder is open".to_string());
    }
    let check_target = if path.exists() {
        normalize_for_check(path)
    } else if let Some(parent) = path.parent() {
        let base = normalize_for_check(parent);
        if let Some(name) = path.file_name() {
            base.join(name)
        } else {
            base
        }
    } else {
        path.to_path_buf()
    };

    if guard.iter().any(|root| check_target.starts_with(root)) {
        Ok(())
    } else {
        Err(format!(
            "Access denied: {} is outside open workspace folders",
            path.display()
        ))
    }
}

#[tauri::command]
pub fn register_workspace_root(
    state: State<'_, WorkspaceRegistry>,
    root: String,
) -> Result<(), String> {
    let p = PathBuf::from(&root);
    if !p.exists() || !p.is_dir() {
        return Err("Workspace path must be an existing directory".to_string());
    }
    let canon = normalize_for_check(&p);
    let mut guard = state.0.lock().unwrap_or_else(|e| e.into_inner());
    if !guard.iter().any(|existing| existing == &canon) {
        guard.push(canon);
    }
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub children: Option<Vec<FileNode>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContent {
    pub path: String,
    pub content: String,
    pub bytes: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChangedFile {
    pub status: String,
    pub path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitOverview {
    pub is_repo: bool,
    pub branch: String,
    pub changed_files: Vec<GitChangedFile>,
    pub worktrees: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitNode {
    pub hash: String,
    pub short_hash: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    pub relative_time: String,
    pub refs: Vec<String>,
    pub subject: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitDetail {
    pub hash: String,
    pub author: String,
    pub email: String,
    pub date: String,
    pub subject: String,
    pub body: String,
    pub files: Vec<GitChangedFile>,
    pub diff: String,
}

const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".turbo",
    ".vite",
    "__pycache__",
];

fn walk_dir(dir: &Path, depth: usize, max_depth: usize) -> Result<Vec<FileNode>, String> {
    if depth > max_depth {
        return Ok(Vec::new());
    }

    let entries = fs::read_dir(dir).map_err(|e| format!("Failed to read {}: {e}", dir.display()))?;
    let mut dirs = Vec::new();
    let mut files = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let is_dir = entry
            .file_type()
            .map(|ft| ft.is_dir())
            .unwrap_or_else(|_| path.is_dir());

        if is_dir && IGNORED_DIRS.contains(&name.as_str()) {
            continue;
        }

        let node = if is_dir {
            let children = if depth < max_depth {
                Some(walk_dir(&path, depth + 1, max_depth)?)
            } else {
                Some(Vec::new())
            };
            FileNode {
                name,
                path: path.to_string_lossy().to_string(),
                is_dir: true,
                children,
            }
        } else {
            FileNode {
                name,
                path: path.to_string_lossy().to_string(),
                is_dir: false,
                children: None,
            }
        };

        if is_dir {
            dirs.push(node);
        } else {
            files.push(node);
        }
    }

    dirs.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    files.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    dirs.extend(files);
    Ok(dirs)
}

#[tauri::command]
pub async fn list_dir_tree(root: String, max_depth: Option<usize>) -> Result<Vec<FileNode>, String> {
    tokio::task::spawn_blocking(move || {
        let root_path = PathBuf::from(&root);
        if !root_path.exists() {
            return Err(format!("Directory does not exist: {root}"));
        }
        walk_dir(&root_path, 0, max_depth.unwrap_or(0))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn list_dir_children(dir_path: String) -> Result<Vec<FileNode>, String> {
    tokio::task::spawn_blocking(move || {
        let target = PathBuf::from(&dir_path);
        if !target.exists() {
            return Err(format!("Directory does not exist: {dir_path}"));
        }
        walk_dir(&target, 0, 0)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_text_file(
    state: State<'_, WorkspaceRegistry>,
    path: String,
) -> Result<FileContent, String> {
    check_path_in_workspaces(&state, Path::new(&path))?;
    tokio::task::spawn_blocking(move || {
        let file_path = PathBuf::from(&path);
        let metadata = fs::metadata(&file_path).map_err(|e| format!("Cannot stat file: {e}"))?;
        if metadata.len() > 2 * 1024 * 1024 {
            return Err("File exceeds 2MB preview limit".to_string());
        }
        let bytes = fs::read(&file_path).map_err(|e| format!("Cannot read file: {e}"))?;
        let byte_len = bytes.len();
        let content = String::from_utf8(bytes)
            .map_err(|_| "Binary or non-UTF-8 file cannot be opened in text editor".to_string())?;
        Ok(FileContent {
            path,
            content,
            bytes: byte_len,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_binary_file(
    state: State<'_, WorkspaceRegistry>,
    path: String,
) -> Result<Vec<u8>, String> {
    check_path_in_workspaces(&state, Path::new(&path))?;
    tokio::task::spawn_blocking(move || {
        let file_path = PathBuf::from(&path);
        let metadata = fs::metadata(&file_path).map_err(|e| format!("Cannot stat file: {e}"))?;
        if metadata.len() > 100 * 1024 * 1024 {
            return Err("File exceeds 100MB 3D viewer limit".to_string());
        }
        fs::read(&file_path).map_err(|e| format!("Cannot read binary file: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn write_text_file(
    state: State<'_, WorkspaceRegistry>,
    path: String,
    content: String,
) -> Result<(), String> {
    check_path_in_workspaces(&state, Path::new(&path))?;
    tokio::task::spawn_blocking(move || {
        if let Some(parent) = Path::new(&path).parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Failed creating parent dirs: {e}"))?;
        }
        fs::write(&path, content).map_err(|e| format!("Failed saving file: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn create_entry(
    state: State<'_, WorkspaceRegistry>,
    path: String,
    is_dir: bool,
) -> Result<(), String> {
    check_path_in_workspaces(&state, Path::new(&path))?;
    tokio::task::spawn_blocking(move || {
        let target = PathBuf::from(&path);
        if is_dir {
            fs::create_dir_all(&target).map_err(|e| format!("Failed creating directory: {e}"))
        } else {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("Failed creating parent dirs: {e}"))?;
            }
            fs::write(&target, "").map_err(|e| format!("Failed creating file: {e}"))
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn rename_entry(
    state: State<'_, WorkspaceRegistry>,
    old_path: String,
    new_path: String,
) -> Result<(), String> {
    check_path_in_workspaces(&state, Path::new(&old_path))?;
    check_path_in_workspaces(&state, Path::new(&new_path))?;
    tokio::task::spawn_blocking(move || {
        let src = PathBuf::from(&old_path);
        let dst = PathBuf::from(&new_path);
        if dst.exists() {
            return Err("Target path already exists".to_string());
        }
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Failed creating parent dirs: {e}"))?;
        }
        fs::rename(&src, &dst).map_err(|e| format!("Failed renaming entry: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn delete_entry(
    state: State<'_, WorkspaceRegistry>,
    path: String,
) -> Result<(), String> {
    check_path_in_workspaces(&state, Path::new(&path))?;
    tokio::task::spawn_blocking(move || {
        let target = PathBuf::from(&path);
        if !target.exists() {
            return Ok(());
        }
        if target.is_dir() {
            fs::remove_dir_all(&target).map_err(|e| format!("Failed deleting directory: {e}"))
        } else {
            fs::remove_file(&target).map_err(|e| format!("Failed deleting file: {e}"))
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn reveal_in_explorer(
    state: State<'_, WorkspaceRegistry>,
    path: String,
) -> Result<(), String> {
    check_path_in_workspaces(&state, Path::new(&path))?;
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(format!("/select,{}", path.replace('/', "\\")))
            .spawn()
            .map_err(|e| format!("Failed opening Explorer: {e}"))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
    }
    Ok(())
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("Failed creating directory: {e}"))?;
    let entries = fs::read_dir(src).map_err(|e| format!("Failed reading directory: {e}"))?;
    for entry in entries.flatten() {
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if from.is_dir() {
            copy_dir_recursive(&from, &to)?;
        } else {
            fs::copy(&from, &to).map_err(|e| format!("Failed copying file: {e}"))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn copy_entry(
    state: State<'_, WorkspaceRegistry>,
    src_path: String,
    dst_path: String,
) -> Result<(), String> {
    check_path_in_workspaces(&state, Path::new(&src_path))?;
    check_path_in_workspaces(&state, Path::new(&dst_path))?;
    tokio::task::spawn_blocking(move || {
        let src = PathBuf::from(&src_path);
        let dst = PathBuf::from(&dst_path);
        if !src.exists() {
            return Err("Source path does not exist".to_string());
        }
        if dst.exists() {
            return Err("Target path already exists".to_string());
        }
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Failed creating parent dirs: {e}"))?;
        }
        if src.is_dir() {
            copy_dir_recursive(&src, &dst)
        } else {
            fs::copy(&src, &dst)
                .map(|_| ())
                .map_err(|e| format!("Failed copying file: {e}"))
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_git_overview(repo_path: String) -> Result<GitOverview, String> {
    tokio::task::spawn_blocking(move || {
        if let Some((branch, changed, worktrees)) = super::git_native::git2_overview(&repo_path) {
            let changed_files = changed
                .into_iter()
                .map(|(status, path)| GitChangedFile { status, path })
                .collect();
            return Ok(GitOverview {
                is_repo: true,
                branch,
                changed_files,
                worktrees,
            });
        }

        Ok(GitOverview {
            is_repo: false,
            branch: "no-git".to_string(),
            changed_files: Vec::new(),
            worktrees: Vec::new(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_git_diff(repo_path: String, file_path: Option<String>) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        if let Some(patch) = super::git_native::git2_diff_text(&repo_path, file_path.as_deref()) {
            if patch.trim().is_empty() {
                return Ok("No unstaged or staged diff for this target.".to_string());
            }
            return Ok(patch);
        }
        Ok("Not a Git repository.".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn create_git_worktree(repo_path: String, branch_name: String) -> Result<String, String> {
    let clean_branch = branch_name
        .trim()
        .replace(' ', "-")
        .replace("..", "");
    if clean_branch.is_empty() {
        return Err("Branch name cannot be empty".to_string());
    }

    let repo = PathBuf::from(&repo_path);
    let parent = repo.parent().unwrap_or(&repo);
    let folder_slug = clean_branch.replace('/', "-");
    let worktree_dir = parent.join(format!(
        "{}-{}",
        repo.file_name().and_then(|n| n.to_str()).unwrap_or("wt"),
        folder_slug
    ));

    let out = Command::new("git")
        .args([
            "worktree",
            "add",
            "-b",
            &clean_branch,
            &worktree_dir.to_string_lossy(),
        ])
        .current_dir(&repo_path)
        .output()
        .map_err(|e| format!("Failed launching git worktree: {e}"))?;

    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(worktree_dir.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn get_git_history(
    repo_path: String,
    limit: Option<usize>,
) -> Result<Vec<GitCommitNode>, String> {
    tokio::task::spawn_blocking(move || {
        let max_count = limit.unwrap_or(60).min(250).to_string();
        let mut cmd = Command::new("git");
        cmd.args([
            "log",
            "--all",
            "--topo-order",
            "--parents",
            "-n",
            &max_count,
            "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%ar%x1f%D%x1f%s",
        ])
        .current_dir(&repo_path);
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let out = cmd
            .output()
            .map_err(|e| format!("Failed launching git log: {e}"))?;

        if !out.status.success() {
            return Ok(Vec::new());
        }

        let stdout = String::from_utf8_lossy(&out.stdout);
        let mut commits = Vec::new();
        for line in stdout.lines() {
            let parts: Vec<&str> = line.split('\x1f').collect();
            if parts.len() < 7 {
                continue;
            }
            let hash = parts[0].trim().to_string();
            let short_hash = hash.chars().take(7).collect();
            let parents = parts[1]
                .split_whitespace()
                .map(|s| s.to_string())
                .collect();
            let refs = parts[5]
                .split(',')
                .map(|r| r.trim().to_string())
                .filter(|r| !r.is_empty())
                .collect();

            commits.push(GitCommitNode {
                hash,
                short_hash,
                parents,
                author: parts[2].trim().to_string(),
                email: parts[3].trim().to_string(),
                relative_time: parts[4].trim().to_string(),
                refs,
                subject: parts[6].trim().to_string(),
            });
        }
        Ok(commits)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn get_commit_details(repo_path: String, hash: String) -> Result<GitCommitDetail, String> {
    let meta_out = Command::new("git")
        .args([
            "show",
            "--no-patch",
            "--format=%H%x1f%an%x1f%ae%x1f%ad%x1f%s%x1f%b",
            "--date=short",
            &hash,
        ])
        .current_dir(&repo_path)
        .output()
        .map_err(|e| format!("Failed launching git show: {e}"))?;

    if !meta_out.status.success() {
        return Err(String::from_utf8_lossy(&meta_out.stderr).trim().to_string());
    }

    let meta_text = String::from_utf8_lossy(&meta_out.stdout);
    let parts: Vec<&str> = meta_text.splitn(6, '\x1f').collect();

    let status_out = Command::new("git")
        .args(["show", "--name-status", "--format=", &hash])
        .current_dir(&repo_path)
        .output()
        .map_err(|e| e.to_string())?;
    let files = String::from_utf8_lossy(&status_out.stdout)
        .lines()
        .filter_map(|line| {
            let mut split = line.splitn(2, '\t');
            let status = split.next()?.trim().to_string();
            let path = split.next()?.trim().to_string();
            Some(GitChangedFile { status, path })
        })
        .collect();

    let diff_out = Command::new("git")
        .args(["show", "--no-color", "--format=", &hash])
        .current_dir(&repo_path)
        .output()
        .map_err(|e| e.to_string())?;
    let diff = String::from_utf8_lossy(&diff_out.stdout).to_string();

    Ok(GitCommitDetail {
        hash: parts.first().unwrap_or(&"").trim().to_string(),
        author: parts.get(1).unwrap_or(&"").trim().to_string(),
        email: parts.get(2).unwrap_or(&"").trim().to_string(),
        date: parts.get(3).unwrap_or(&"").trim().to_string(),
        subject: parts.get(4).unwrap_or(&"").trim().to_string(),
        body: parts.get(5).unwrap_or(&"").trim().to_string(),
        files,
        diff,
    })
}
