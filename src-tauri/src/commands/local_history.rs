use flate2::{read::GzDecoder, write::GzEncoder, Compression};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const MAX_SNAPSHOTS_PER_FILE: usize = 30;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistorySnapshotMeta {
    pub id: String,
    pub timestamp_ms: u64,
    pub size_bytes: u64,
}

fn file_history_dir(app: &AppHandle, file_path: &str) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir unavailable: {e}"))?;
    let mut hasher = Sha256::new();
    hasher.update(file_path.as_bytes());
    let digest = format!("{:x}", hasher.finalize());
    let short = &digest[..16];
    let dir = base.join("local_history").join(short);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

#[tauri::command]
pub fn save_history_snapshot(
    app: AppHandle,
    file_path: String,
    content: String,
) -> Result<(), String> {
    let dir = file_history_dir(&app, &file_path)?;
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let snap_path = dir.join(format!("{ts}.gz"));
    let file = fs::File::create(&snap_path).map_err(|e| e.to_string())?;
    let mut encoder = GzEncoder::new(file, Compression::fast());
    encoder
        .write_all(content.as_bytes())
        .map_err(|e| e.to_string())?;
    encoder.finish().map_err(|e| e.to_string())?;

    // Prune oldest snapshots beyond cap
    if let Ok(entries) = fs::read_dir(&dir) {
        let mut names: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|ext| ext == "gz"))
            .collect();
        if names.len() > MAX_SNAPSHOTS_PER_FILE {
            names.sort();
            for old in names.iter().take(names.len() - MAX_SNAPSHOTS_PER_FILE) {
                let _ = fs::remove_file(old);
            }
        }
    }

    Ok(())
}

#[tauri::command]
pub fn list_file_history(app: AppHandle, file_path: String) -> Vec<HistorySnapshotMeta> {
    let Ok(dir) = file_history_dir(&app, &file_path) else {
        return Vec::new();
    };
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.extension().is_some_and(|e| e == "gz") {
            continue;
        }
        let id = p
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();
        let timestamp_ms = id.parse::<u64>().unwrap_or(0);
        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
        out.push(HistorySnapshotMeta {
            id,
            timestamp_ms,
            size_bytes,
        });
    }
    out.sort_by(|a, b| b.timestamp_ms.cmp(&a.timestamp_ms));
    out
}

#[tauri::command]
pub fn read_history_snapshot(
    app: AppHandle,
    file_path: String,
    snapshot_id: String,
) -> Result<String, String> {
    let dir = file_history_dir(&app, &file_path)?;
    let safe_id: String = snapshot_id
        .chars()
        .filter(|c| c.is_ascii_digit())
        .collect();
    let snap_path = dir.join(format!("{safe_id}.gz"));
    let file = fs::File::open(&snap_path).map_err(|e| format!("Snapshot missing: {e}"))?;
    let mut decoder = GzDecoder::new(file);
    let mut out = String::new();
    decoder
        .read_to_string(&mut out)
        .map_err(|e| format!("Failed decompressing snapshot: {e}"))?;
    Ok(out)
}
