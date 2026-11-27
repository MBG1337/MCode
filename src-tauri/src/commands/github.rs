use keyring::Entry;
use reqwest::Client;
use serde::Serialize;
use std::process::Command;

const KEYRING_SERVICE: &str = "com.mcode.ide.ai";
const GITHUB_ENTRY: &str = "github";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubProfile {
    pub login: String,
    pub name: Option<String>,
    pub avatar_url: String,
    pub source: String,
}

async fn fetch_github_user(token: &str) -> Result<GitHubProfile, String> {
    let client = Client::new();
    let resp = client
        .get("https://api.github.com/user")
        .header("User-Agent", "MCode-IDE")
        .header("Accept", "application/vnd.github+json")
        .bearer_auth(token.trim())
        .send()
        .await
        .map_err(|e| format!("GitHub request failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub auth failed (HTTP {})", resp.status()));
    }

    let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let login = val
        .get("login")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Invalid GitHub user response".to_string())?
        .to_string();
    let name = val
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let avatar_url = val
        .get("avatar_url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    Ok(GitHubProfile {
        login,
        name,
        avatar_url,
        source: "keyring".to_string(),
    })
}

fn try_gh_cli_user() -> Option<GitHubProfile> {
    let out = Command::new("gh").args(["api", "user"]).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let val: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    let login = val.get("login").and_then(|v| v.as_str())?.to_string();
    let name = val.get("name").and_then(|v| v.as_str()).map(|s| s.to_string());
    let avatar_url = val
        .get("avatar_url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    Some(GitHubProfile {
        login,
        name,
        avatar_url,
        source: "gh-cli".to_string(),
    })
}

#[tauri::command]
pub async fn github_get_profile() -> Result<Option<GitHubProfile>, String> {
    if let Ok(entry) = Entry::new(KEYRING_SERVICE, GITHUB_ENTRY) {
        if let Ok(token) = entry.get_password() {
            if !token.trim().is_empty() {
                if let Ok(profile) = fetch_github_user(&token).await {
                    return Ok(Some(profile));
                }
            }
        }
    }
    Ok(try_gh_cli_user())
}

#[tauri::command]
pub async fn github_sign_in_token(token: String) -> Result<GitHubProfile, String> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return Err("GitHub token cannot be empty".to_string());
    }
    let profile = fetch_github_user(trimmed).await?;
    let entry = Entry::new(KEYRING_SERVICE, GITHUB_ENTRY)
        .map_err(|e| format!("Keyring error: {e}"))?;
    entry
        .set_password(trimmed)
        .map_err(|e| format!("Failed saving GitHub token: {e}"))?;
    Ok(profile)
}

#[tauri::command]
pub fn github_sign_out() -> Result<(), String> {
    if let Ok(entry) = Entry::new(KEYRING_SERVICE, GITHUB_ENTRY) {
        let _ = entry.delete_credential();
    }
    Ok(())
}
