use keyring::Entry;
use reqwest::Client;
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const KEYRING_SERVICE: &str = "com.mcode.ide.ai";
const WAKATIME_ENTRY: &str = "wakatime";

#[derive(Default)]
pub struct WakaTimeHeartbeatState {
    last_sent: Mutex<HashMap<String, u64>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WakaTimeStatus {
    pub configured: bool,
    pub source: String,
    pub today_text: Option<String>,
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn read_wakatime_cfg_key() -> Option<String> {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .ok()?;
    let cfg_path = PathBuf::from(home).join(".wakatime.cfg");
    let content = std::fs::read_to_string(cfg_path).ok()?;
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('#') || trimmed.starts_with(';') {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once('=') {
            if k.trim().eq_ignore_ascii_case("api_key") {
                let key = v.trim().trim_matches('"').trim_matches('\'').to_string();
                if !key.is_empty() {
                    return Some(key);
                }
            }
        }
    }
    None
}

fn resolve_api_key() -> Option<(String, String)> {
    if let Ok(entry) = Entry::new(KEYRING_SERVICE, WAKATIME_ENTRY) {
        if let Ok(key) = entry.get_password() {
            let trimmed = key.trim().to_string();
            if !trimmed.is_empty() {
                return Some((trimmed, "keyring".to_string()));
            }
        }
    }
    read_wakatime_cfg_key().map(|k| (k, "wakatime.cfg".to_string()))
}

fn auth_header(api_key: &str) -> String {
    let raw = format!("{api_key}:");
    format!("Basic {}", encode_base64(raw.as_bytes()))
}

async fn fetch_today_text(api_key: &str) -> Result<Option<String>, String> {
    let client = Client::new();
    let resp = client
        .get("https://api.wakatime.com/api/v1/users/current/statusbar/today")
        .header("Authorization", auth_header(api_key))
        .header("User-Agent", "MCode-IDE/0.1.0")
        .send()
        .await
        .map_err(|e| format!("WakaTime request failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("WakaTime auth failed (HTTP {})", resp.status()));
    }

    let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let text = val
        .get("data")
        .and_then(|d| d.get("grand_total"))
        .and_then(|g| g.get("text"))
        .and_then(|t| t.as_str())
        .map(|s| s.to_string());
    Ok(text)
}

#[tauri::command]
pub async fn wakatime_get_status() -> Result<WakaTimeStatus, String> {
    let Some((key, source)) = resolve_api_key() else {
        return Ok(WakaTimeStatus {
            configured: false,
            source: "none".to_string(),
            today_text: None,
        });
    };

    let today_text = fetch_today_text(&key).await.ok().flatten();
    Ok(WakaTimeStatus {
        configured: true,
        source,
        today_text,
    })
}

#[tauri::command]
pub async fn wakatime_save_key(api_key: String) -> Result<WakaTimeStatus, String> {
    let trimmed = api_key.trim().to_string();
    if trimmed.is_empty() {
        return Err("WakaTime API key cannot be empty".to_string());
    }
    let today_text = fetch_today_text(&trimmed).await?;
    let entry = Entry::new(KEYRING_SERVICE, WAKATIME_ENTRY)
        .map_err(|e| format!("Keyring error: {e}"))?;
    entry
        .set_password(&trimmed)
        .map_err(|e| format!("Failed saving WakaTime key: {e}"))?;

    Ok(WakaTimeStatus {
        configured: true,
        source: "keyring".to_string(),
        today_text,
    })
}

#[tauri::command]
pub fn wakatime_remove_key() -> Result<(), String> {
    if let Ok(entry) = Entry::new(KEYRING_SERVICE, WAKATIME_ENTRY) {
        let _ = entry.delete_credential();
    }
    Ok(())
}

#[tauri::command]
pub async fn wakatime_send_heartbeat(
    state: tauri::State<'_, WakaTimeHeartbeatState>,
    entity: String,
    project: String,
    language: Option<String>,
    is_write: bool,
) -> Result<(), String> {
    let Some((key, _)) = resolve_api_key() else {
        return Ok(());
    };

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    if !is_write {
        let mut map = state.last_sent.lock().map_err(|_| "Lock poisoned")?;
        if let Some(&prev) = map.get(&entity) {
            if now.saturating_sub(prev) < 120 {
                return Ok(());
            }
        }
        map.insert(entity.clone(), now);
    } else if let Ok(mut map) = state.last_sent.lock() {
        map.insert(entity.clone(), now);
    }

    let payload = serde_json::json!({
        "entity": entity,
        "type": "file",
        "time": now as f64,
        "project": project,
        "language": language,
        "is_write": is_write,
        "plugin": "mcode/0.1.0"
    });

    let client = Client::new();
    let _ = client
        .post("https://api.wakatime.com/api/v1/users/current/heartbeats")
        .header("Authorization", auth_header(&key))
        .header("User-Agent", "MCode-IDE/0.1.0")
        .json(&payload)
        .send()
        .await;

    Ok(())
}
