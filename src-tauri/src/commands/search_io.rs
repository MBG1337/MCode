use ignore::WalkBuilder;
use rayon::prelude::*;
use serde::Serialize;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use tauri::ipc::Channel;

const SKIP_DIRS: &[&str] = &[".git", "node_modules", "target", "dist", "build"];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexedFileItem {
    pub path: String,
    pub rel_path: String,
    pub name: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileIndexBatch {
    pub items: Vec<IndexedFileItem>,
    pub done: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatchItem {
    pub path: String,
    pub rel_path: String,
    pub line: usize,
    pub column: usize,
    pub preview: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatchBatch {
    pub items: Vec<SearchMatchItem>,
    pub total_files_scanned: usize,
    pub done: bool,
}

fn should_skip_entry(entry: &ignore::DirEntry) -> bool {
    if let Some(name) = entry.file_name().to_str() {
        if entry.file_type().is_some_and(|ft| ft.is_dir()) && SKIP_DIRS.contains(&name) {
            return false;
        }
    }
    true
}

#[tauri::command]
pub async fn stream_workspace_files(
    root: String,
    on_chunk: Channel<FileIndexBatch>,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let root_path = Path::new(&root);
        let walker = WalkBuilder::new(root_path)
            .hidden(false)
            .git_ignore(true)
            .filter_entry(should_skip_entry)
            .max_depth(Some(8))
            .build();

        let mut batch: Vec<IndexedFileItem> = Vec::with_capacity(200);
        let mut total = 0usize;

        for entry in walker.flatten() {
            if !entry.file_type().is_some_and(|ft| ft.is_file()) {
                continue;
            }
            let p = entry.path();
            let rel_path = p
                .strip_prefix(root_path)
                .unwrap_or(p)
                .to_string_lossy()
                .replace('\\', "/");
            let name = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();

            batch.push(IndexedFileItem {
                path: p.to_string_lossy().to_string(),
                rel_path,
                name,
            });
            total += 1;

            if batch.len() >= 200 {
                let send_items = std::mem::replace(&mut batch, Vec::with_capacity(200));
                if on_chunk
                    .send(FileIndexBatch {
                        items: send_items,
                        done: false,
                    })
                    .is_err()
                {
                    return Ok(());
                }
            }

            if total >= 15_000 {
                break;
            }
        }

        let _ = on_chunk.send(FileIndexBatch {
            items: batch,
            done: true,
        });
        Ok(())
    })
    .await
    .map_err(|e| format!("File stream task failed: {e}"))?
}

#[tauri::command]
pub async fn search_workspace_text(
    root: String,
    query: String,
    case_sensitive: bool,
    max_results: Option<usize>,
    on_chunk: Channel<SearchMatchBatch>,
) -> Result<(), String> {
    let trimmed = query.trim().to_string();
    if trimmed.is_empty() {
        let _ = on_chunk.send(SearchMatchBatch {
            items: Vec::new(),
            total_files_scanned: 0,
            done: true,
        });
        return Ok(());
    }

    tokio::task::spawn_blocking(move || {
        let root_path = Path::new(&root);
        let limit = max_results.unwrap_or(400).min(1000);
        let needle = if case_sensitive {
            trimmed.clone()
        } else {
            trimmed.to_lowercase()
        };

        let files: Vec<_> = WalkBuilder::new(root_path)
            .hidden(false)
            .git_ignore(true)
            .filter_entry(should_skip_entry)
            .build()
            .flatten()
            .filter(|e| e.file_type().is_some_and(|ft| ft.is_file()))
            .filter(|e| {
                e.metadata()
                    .map(|m| m.len() <= 1024 * 1024)
                    .unwrap_or(false)
            })
            .map(|e| e.into_path())
            .collect();

        let total_files = files.len();
        let match_count = AtomicUsize::new(0);

        let all_matches: Vec<SearchMatchItem> = files
            .par_iter()
            .flat_map_iter(|path| {
                if match_count.load(Ordering::Relaxed) >= limit {
                    return Vec::new();
                }
                let Ok(bytes) = fs::read(path) else {
                    return Vec::new();
                };
                // Quick binary check on first 1024 bytes
                if bytes.iter().take(1024).any(|&b| b == 0) {
                    return Vec::new();
                }
                let Ok(text) = String::from_utf8(bytes) else {
                    return Vec::new();
                };
                let rel_path = path
                    .strip_prefix(root_path)
                    .unwrap_or(path)
                    .to_string_lossy()
                    .replace('\\', "/");
                let full_path = path.to_string_lossy().to_string();

                let mut hits = Vec::new();
                for (idx, line_str) in text.lines().enumerate() {
                    if match_count.load(Ordering::Relaxed) >= limit {
                        break;
                    }
                    let col = if case_sensitive {
                        line_str.find(&needle)
                    } else {
                        line_str.to_lowercase().find(&needle)
                    };
                    if let Some(c) = col {
                        match_count.fetch_add(1, Ordering::Relaxed);
                        hits.push(SearchMatchItem {
                            path: full_path.clone(),
                            rel_path: rel_path.clone(),
                            line: idx + 1,
                            column: c + 1,
                            preview: line_str.trim().chars().take(180).collect(),
                        });
                    }
                }
                hits
            })
            .collect();

        for chunk in all_matches.chunks(40) {
            if on_chunk
                .send(SearchMatchBatch {
                    items: chunk.to_vec(),
                    total_files_scanned: total_files,
                    done: false,
                })
                .is_err()
            {
                return Ok(());
            }
        }

        let _ = on_chunk.send(SearchMatchBatch {
            items: Vec::new(),
            total_files_scanned: total_files,
            done: true,
        });
        Ok(())
    })
    .await
    .map_err(|e| format!("Search task failed: {e}"))?
}
