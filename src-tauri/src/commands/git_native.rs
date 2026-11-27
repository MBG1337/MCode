use git2::{BlameOptions, DiffFormat, DiffOptions, Repository, StatusOptions};
use serde::Serialize;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitLineMarker {
    pub line: u32,
    pub kind: String, // "added" | "modified" | "deleted"
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBlameInfo {
    pub author: String,
    pub summary: String,
    pub time_ago: String,
    pub short_hash: String,
}

fn rel_to_workdir(repo: &Repository, file_path: &str) -> Option<String> {
    let workdir = repo.workdir()?;
    let abs = Path::new(file_path);
    let rel = abs.strip_prefix(workdir).ok().or_else(|| {
        let w_canon = workdir.canonicalize().ok()?;
        let f_canon = abs.canonicalize().ok()?;
        f_canon.strip_prefix(w_canon).ok().map(|p| {
            // Leak-free path conversion below
            let _ = p;
            abs
        })
    });
    if let Some(r) = rel {
        if let Ok(stripped) = r.strip_prefix(workdir) {
            return Some(stripped.to_string_lossy().replace('\\', "/"));
        }
        return Some(r.to_string_lossy().replace('\\', "/"));
    }
    let w_canon = workdir.canonicalize().ok()?;
    let f_canon = abs.canonicalize().ok()?;
    f_canon
        .strip_prefix(w_canon)
        .ok()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
}

fn format_time_ago(commit_secs: i64) -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(commit_secs);
    let diff = (now - commit_secs).max(0);
    if diff < 60 {
        "just now".to_string()
    } else if diff < 3600 {
        format!("{}m ago", diff / 60)
    } else if diff < 86_400 {
        format!("{}h ago", diff / 3600)
    } else if diff < 2_592_000 {
        format!("{}d ago", diff / 86_400)
    } else {
        format!("{}mo ago", diff / 2_592_000)
    }
}

#[tauri::command]
pub async fn git_line_markers(file_path: String) -> Vec<GitLineMarker> {
    tokio::task::spawn_blocking(move || {
        let Ok(repo) = Repository::discover(&file_path) else {
            return Vec::new();
        };
        let Some(rel) = rel_to_workdir(&repo, &file_path) else {
            return Vec::new();
        };

        let head_tree = repo.head().ok().and_then(|h| h.peel_to_tree().ok());
        let mut opts = DiffOptions::new();
        opts.pathspec(&rel).context_lines(0);

        let Ok(diff) = repo.diff_tree_to_workdir_with_index(head_tree.as_ref(), Some(&mut opts))
        else {
            return Vec::new();
        };

        let mut markers: Vec<GitLineMarker> = Vec::new();
        let _ = diff.foreach(
            &mut |_, _| true,
            None,
            Some(&mut |_, hunk| {
                let new_start = hunk.new_start();
                let new_lines = hunk.new_lines();
                let old_lines = hunk.old_lines();

                if new_lines == 0 && old_lines > 0 {
                    markers.push(GitLineMarker {
                        line: new_start.max(1),
                        kind: "deleted".to_string(),
                    });
                } else {
                    let kind = if old_lines == 0 { "added" } else { "modified" };
                    for offset in 0..new_lines {
                        markers.push(GitLineMarker {
                            line: new_start + offset,
                            kind: kind.to_string(),
                        });
                    }
                }
                true
            }),
            None,
        );

        markers
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn git_blame_line(file_path: String, line: u32) -> Option<GitBlameInfo> {
    if line == 0 {
        return None;
    }
    tokio::task::spawn_blocking(move || {
        let repo = Repository::discover(&file_path).ok()?;
        let rel = rel_to_workdir(&repo, &file_path)?;

        let mut opts = BlameOptions::new();
        opts.min_line(line as usize).max_line(line as usize);
        let blame = repo.blame_file(Path::new(&rel), Some(&mut opts)).ok()?;
        let hunk = blame.get_line(line as usize)?;
        let oid = hunk.final_commit_id();
        if oid.is_zero() {
            return Some(GitBlameInfo {
                author: "You".to_string(),
                summary: "Uncommitted changes".to_string(),
                time_ago: "now".to_string(),
                short_hash: "0000000".to_string(),
            });
        }
        let commit = repo.find_commit(oid).ok()?;
        let author = commit.author().name().unwrap_or("Unknown").to_string();
        let summary = commit.summary().unwrap_or("").to_string();
        let time_ago = format_time_ago(commit.time().seconds());
        let short_hash = oid.to_string().chars().take(7).collect();

        Some(GitBlameInfo {
            author,
            summary,
            time_ago,
            short_hash,
        })
    })
    .await
    .ok()
    .flatten()
}

pub fn git2_overview(repo_path: &str) -> Option<(String, Vec<(String, String)>, Vec<String>)> {
    let repo = Repository::open(repo_path).ok()?;
    let branch = repo
        .head()
        .ok()
        .and_then(|h| h.shorthand().map(|s| s.to_string()))
        .unwrap_or_else(|| "HEAD".to_string());

    let mut status_opts = StatusOptions::new();
    status_opts.include_untracked(true).recurse_untracked_dirs(false);
    let statuses = repo.statuses(Some(&mut status_opts)).ok()?;

    let mut changed = Vec::new();
    for entry in statuses.iter() {
        let st = entry.status();
        let code = if st.is_wt_new() || st.is_index_new() {
            "A"
        } else if st.is_wt_deleted() || st.is_index_deleted() {
            "D"
        } else if st.is_wt_renamed() || st.is_index_renamed() {
            "R"
        } else if st.is_conflicted() {
            "U"
        } else {
            "M"
        };
        if let Some(p) = entry.path() {
            changed.push((code.to_string(), p.to_string()));
        }
    }

    let worktrees = repo
        .worktrees()
        .ok()
        .map(|arr| {
            arr.iter()
                .flatten()
                .map(|s| s.to_string())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    Some((branch, changed, worktrees))
}

pub fn git2_diff_text(repo_path: &str, file_path: Option<&str>) -> Option<String> {
    let repo = Repository::open(repo_path).ok()?;
    let head_tree = repo.head().ok().and_then(|h| h.peel_to_tree().ok());
    let mut opts = DiffOptions::new();
    if let Some(fp) = file_path {
        opts.pathspec(fp);
    }
    let diff = repo
        .diff_tree_to_workdir_with_index(head_tree.as_ref(), Some(&mut opts))
        .ok()?;
    let mut out = String::new();
    let _ = diff.print(DiffFormat::Patch, |_delta, _hunk, line| {
        let origin = line.origin();
        if origin == '+' || origin == '-' || origin == ' ' {
            out.push(origin);
        }
        out.push_str(&String::from_utf8_lossy(line.content()));
        true
    });
    Some(out)
}

fn run_git_cmd(repo_path: &str, args: &[&str]) -> Result<String, String> {
    let mut cmd = std::process::Command::new("git");
    cmd.args(args).current_dir(repo_path);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = cmd
        .output()
        .map_err(|e| format!("Failed launching git: {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if out.status.success() {
        Ok(if stdout.is_empty() { stderr } else { stdout })
    } else {
        Err(if stderr.is_empty() { stdout } else { stderr })
    }
}

#[tauri::command]
pub async fn git_stage_file(repo_path: String, file_path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        if file_path == "*" {
            run_git_cmd(&repo_path, &["add", "-A"])
        } else {
            run_git_cmd(&repo_path, &["add", "--", &file_path])
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_unstage_file(repo_path: String, file_path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        if file_path == "*" {
            run_git_cmd(&repo_path, &["reset", "HEAD"])
        } else {
            run_git_cmd(&repo_path, &["reset", "HEAD", "--", &file_path])
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_discard_file(repo_path: String, file_path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let res = run_git_cmd(&repo_path, &["checkout", "--", &file_path]);
        if res.is_err() {
            let _ = run_git_cmd(&repo_path, &["clean", "-fd", "--", &file_path]);
        }
        Ok("Discarded changes".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_commit(
    repo_path: String,
    message: String,
    amend: bool,
    stage_all: bool,
) -> Result<String, String> {
    let trimmed = message.trim().to_string();
    if trimmed.is_empty() {
        return Err("Commit message cannot be empty".to_string());
    }
    tokio::task::spawn_blocking(move || {
        if stage_all {
            run_git_cmd(&repo_path, &["add", "-A"])?;
        }
        if amend {
            run_git_cmd(&repo_path, &["commit", "--amend", "-m", &trimmed])
        } else {
            run_git_cmd(&repo_path, &["commit", "-m", &trimmed])
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_pull(repo_path: String, rebase: bool) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        if rebase {
            run_git_cmd(&repo_path, &["pull", "--rebase"])
        } else {
            run_git_cmd(&repo_path, &["pull"])
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_push(repo_path: String, force_with_lease: bool) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        if force_with_lease {
            run_git_cmd(&repo_path, &["push", "--force-with-lease"])
        } else {
            run_git_cmd(&repo_path, &["push"])
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_fetch(repo_path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || run_git_cmd(&repo_path, &["fetch", "--all", "--prune"]))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_rebase(repo_path: String, upstream: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let clean = upstream.trim();
        match clean {
            "--abort" => run_git_cmd(&repo_path, &["rebase", "--abort"]),
            "--continue" => run_git_cmd(&repo_path, &["rebase", "--continue"]),
            other => run_git_cmd(&repo_path, &["rebase", other]),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_list_branches(repo_path: String) -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(move || {
        let out = run_git_cmd(
            &repo_path,
            &["branch", "-a", "--format=%(refname:short)"],
        )?;
        let mut branches: Vec<String> = out
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty() && l != "origin/HEAD")
            .collect();
        branches.sort();
        branches.dedup();
        Ok(branches)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_checkout_branch(
    repo_path: String,
    branch: String,
    create: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let clean = branch.trim();
        if clean.is_empty() {
            return Err("Branch name cannot be empty".to_string());
        }
        if create {
            run_git_cmd(&repo_path, &["checkout", "-b", clean])
        } else {
            run_git_cmd(&repo_path, &["checkout", clean])
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_stash(repo_path: String, pop: bool) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        if pop {
            run_git_cmd(&repo_path, &["stash", "pop"])
        } else {
            run_git_cmd(&repo_path, &["stash", "push", "-u"])
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
