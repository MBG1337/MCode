use ignore::WalkBuilder;
use nucleo_matcher::{
    pattern::{CaseMatching, Normalization, Pattern},
    Config, Matcher, Utf32Str,
};
use regex::Regex;
use serde::Serialize;
use std::fs;
use std::path::Path;
use std::sync::OnceLock;

const SKIP_DIRS: &[&str] = &[".git", "node_modules", "target", "dist", "build"];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FuzzyFileResult {
    pub path: String,
    pub rel_path: String,
    pub name: String,
    pub score: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSymbolItem {
    pub name: String,
    pub kind: String,
    pub line: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTask {
    pub id: String,
    pub label: String,
    pub command: String,
    pub source: String,
}

fn should_skip(entry: &ignore::DirEntry) -> bool {
    if let Some(name) = entry.file_name().to_str() {
        if entry.file_type().is_some_and(|ft| ft.is_dir()) && SKIP_DIRS.contains(&name) {
            return false;
        }
    }
    true
}

#[tauri::command]
pub async fn fuzzy_search_files(
    root: String,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<FuzzyFileResult>, String> {
    tokio::task::spawn_blocking(move || {
        let root_path = Path::new(&root);
        if !root_path.exists() {
            return Vec::new();
        }
        let max_items = limit.unwrap_or(60).min(200);
        let walker = WalkBuilder::new(root_path)
            .hidden(false)
            .git_ignore(true)
            .filter_entry(should_skip)
            .max_depth(Some(8))
            .build();

        let trimmed = query.trim();
        let mut matcher = Matcher::new(Config::DEFAULT.match_paths());
        let pattern = Pattern::parse(trimmed, CaseMatching::Smart, Normalization::Smart);
        let mut buf = Vec::new();
        let mut results: Vec<FuzzyFileResult> = Vec::new();

        for entry in walker.flatten().take(12_000) {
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

            if trimmed.is_empty() {
                results.push(FuzzyFileResult {
                    path: p.to_string_lossy().to_string(),
                    rel_path,
                    name,
                    score: 1,
                });
                if results.len() >= max_items {
                    break;
                }
            } else {
                let haystack = Utf32Str::new(&rel_path, &mut buf);
                if let Some(score) = pattern.score(haystack, &mut matcher) {
                    results.push(FuzzyFileResult {
                        path: p.to_string_lossy().to_string(),
                        rel_path,
                        name,
                        score,
                    });
                }
            }
        }

        if !trimmed.is_empty() {
            results.sort_by(|a, b| b.score.cmp(&a.score));
            results.truncate(max_items);
        }
        results
    })
    .await
    .map_err(|e| e.to_string())
}

fn symbol_regexes() -> &'static [(&'static str, Regex)] {
    static SYMS: OnceLock<Vec<(&'static str, Regex)>> = OnceLock::new();
    SYMS.get_or_init(|| {
        vec![
            ("function", Regex::new(r"^\s*(?:export\s+)?(?:async\s+)?(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|function|def|func)\s+([A-Za-z_][A-Za-z0-9_]*)").unwrap()),
            ("class", Regex::new(r"^\s*(?:export\s+)?(?:pub(?:\([^)]*\))?\s+)?(?:class|struct|enum|trait|interface)\s+([A-Za-z_][A-Za-z0-9_]*)").unwrap()),
            ("type", Regex::new(r"^\s*(?:export\s+)?(?:pub(?:\([^)]*\))?\s+)?type\s+([A-Za-z_][A-Za-z0-9_]*)").unwrap()),
            ("const", Regex::new(r"^\s*(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::|=)").unwrap()),
        ]
    })
}

#[tauri::command]
pub fn extract_file_symbols(file_path: String) -> Vec<FileSymbolItem> {
    let Ok(text) = fs::read_to_string(&file_path) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (idx, line) in text.lines().take(5000).enumerate() {
        for (kind, re) in symbol_regexes() {
            if let Some(caps) = re.captures(line) {
                if let Some(name) = caps.get(1) {
                    out.push(FileSymbolItem {
                        name: name.as_str().to_string(),
                        kind: (*kind).to_string(),
                        line: (idx + 1) as u32,
                    });
                    break;
                }
            }
        }
    }
    out
}

#[tauri::command]
pub fn detect_workspace_tasks(root: String) -> Vec<WorkspaceTask> {
    let root_path = Path::new(&root);
    let mut tasks = Vec::new();

    if root_path.join("Cargo.toml").exists() {
        tasks.push(WorkspaceTask {
            id: "cargo-run".to_string(),
            label: "Cargo Run".to_string(),
            command: "cargo run\r".to_string(),
            source: "Cargo.toml".to_string(),
        });
        tasks.push(WorkspaceTask {
            id: "cargo-test".to_string(),
            label: "Cargo Test".to_string(),
            command: "cargo test\r".to_string(),
            source: "Cargo.toml".to_string(),
        });
    }

    let pkg_path = root_path.join("package.json");
    if pkg_path.exists() {
        let runner = if root_path.join("pnpm-lock.yaml").exists() {
            "pnpm"
        } else if root_path.join("bun.lockb").exists() || root_path.join("bun.lock").exists() {
            "bun"
        } else {
            "npm run"
        };
        if let Ok(raw) = fs::read_to_string(&pkg_path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(scripts) = val.get("scripts").and_then(|s| s.as_object()) {
                    let priority = ["dev", "start", "preview", "build", "test", "lint"];
                    for key in priority {
                        if scripts.contains_key(key) {
                            tasks.push(WorkspaceTask {
                                id: format!("pkg-{key}"),
                                label: format!("{runner} {key}"),
                                command: format!("{runner} {key}\r"),
                                source: "package.json".to_string(),
                            });
                        }
                    }
                    for key in scripts.keys() {
                        if priority.contains(&key.as_str()) {
                            continue;
                        }
                        tasks.push(WorkspaceTask {
                            id: format!("pkg-{key}"),
                            label: format!("{runner} {key}"),
                            command: format!("{runner} {key}\r"),
                            source: "package.json".to_string(),
                        });
                    }
                }
            }
        }
    }

    if root_path.join("CMakeLists.txt").exists() {
        tasks.push(WorkspaceTask {
            id: "cmake-build".to_string(),
            label: "CMake Build".to_string(),
            command: "cmake -B build && cmake --build build\r".to_string(),
            source: "CMakeLists.txt".to_string(),
        });
    }

    if root_path.join("Makefile").exists() {
        tasks.push(WorkspaceTask {
            id: "make".to_string(),
            label: "Make".to_string(),
            command: "make\r".to_string(),
            source: "Makefile".to_string(),
        });
    }

    if root_path.join("pyproject.toml").exists() {
        tasks.push(WorkspaceTask {
            id: "pytest".to_string(),
            label: "Pytest".to_string(),
            command: "python -m pytest\r".to_string(),
            source: "pyproject.toml".to_string(),
        });
    }

    tasks
}
