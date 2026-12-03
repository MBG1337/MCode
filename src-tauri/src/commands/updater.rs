use serde::{Deserialize, Serialize};
use tauri::AppHandle;

const GITHUB_LATEST_URL: &str = "https://api.github.com/repos/MBG1337/MCode/releases/latest";
const GITHUB_RELEASES_URL: &str = "https://api.github.com/repos/MBG1337/MCode/releases?per_page=1";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_name: String,
    pub release_notes: String,
    pub html_url: String,
    pub installer_url: Option<String>,
    pub installer_name: Option<String>,
}

#[derive(Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: Option<String>,
    name: Option<String>,
    body: Option<String>,
    html_url: Option<String>,
    assets: Option<Vec<GitHubAsset>>,
}

fn parse_semver(raw: &str) -> (u64, u64, u64) {
    let cleaned = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let core = cleaned.split('-').next().unwrap_or(cleaned);
    let mut parts = core.split('.');
    let major = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    (major, minor, patch)
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    parse_semver(latest) > parse_semver(current)
}

#[tauri::command]
pub async fn check_for_updates(app: AppHandle) -> Result<UpdateCheckResult, String> {
    let current_version = app.package_info().version.to_string();

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Failed creating HTTP client: {e}"))?;

    let mut release: Option<GitHubRelease> = None;

    if let Ok(resp) = client
        .get(GITHUB_LATEST_URL)
        .header("User-Agent", "MCode-Updater")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(parsed) = resp.json::<GitHubRelease>().await {
                release = Some(parsed);
            }
        }
    }

    if release.is_none() {
        let resp = client
            .get(GITHUB_RELEASES_URL)
            .header("User-Agent", "MCode-Updater")
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| format!("Failed checking GitHub releases: {e}"))?;

        if !resp.status().is_success() {
            return Err(format!("GitHub API returned HTTP {}", resp.status()));
        }
        let list = resp
            .json::<Vec<GitHubRelease>>()
            .await
            .map_err(|e| format!("Failed parsing GitHub releases: {e}"))?;
        release = list.into_iter().next();
    }

    let Some(rel) = release else {
        return Ok(UpdateCheckResult {
            current_version: current_version.clone(),
            latest_version: current_version,
            update_available: false,
            release_name: String::new(),
            release_notes: String::new(),
            html_url: "https://github.com/MBG1337/MCode/releases".to_string(),
            installer_url: None,
            installer_name: None,
        });
    };

    let tag = rel
        .tag_name
        .clone()
        .or_else(|| rel.name.clone())
        .unwrap_or_else(|| current_version.clone());
    let latest_version = tag.trim().trim_start_matches('v').trim_start_matches('V').to_string();
    let update_available = is_newer_version(&latest_version, &current_version);

    let assets = rel.assets.unwrap_or_default();
    let preferred_asset = assets
        .iter()
        .find(|a| a.name.to_lowercase().ends_with("-setup.exe"))
        .or_else(|| assets.iter().find(|a| a.name.to_lowercase().ends_with(".exe")))
        .or_else(|| assets.iter().find(|a| a.name.to_lowercase().ends_with(".msi")));

    Ok(UpdateCheckResult {
        current_version,
        latest_version,
        update_available,
        release_name: rel.name.unwrap_or(tag),
        release_notes: rel.body.unwrap_or_default(),
        html_url: rel
            .html_url
            .unwrap_or_else(|| "https://github.com/MBG1337/MCode/releases/latest".to_string()),
        installer_url: preferred_asset.map(|a| a.browser_download_url.clone()),
        installer_name: preferred_asset.map(|a| a.name.clone()),
    })
}

#[tauri::command]
pub async fn download_and_install_update(
    installer_url: String,
    installer_name: String,
) -> Result<String, String> {
    let allowed = installer_url.starts_with("https://github.com/MBG1337/MCode/releases/download/")
        || installer_url.starts_with("https://objects.githubusercontent.com/");
    if !allowed {
        return Err("Untrusted update download URL".to_string());
    }

    let safe_name = std::path::Path::new(&installer_name)
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Invalid installer filename".to_string())?
        .to_string();

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| format!("Failed creating HTTP client: {e}"))?;

    let resp = client
        .get(&installer_url)
        .header("User-Agent", "MCode-Updater")
        .send()
        .await
        .map_err(|e| format!("Failed downloading update: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Download failed with HTTP {}", resp.status()));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading installer bytes: {e}"))?;

    let dest = std::env::temp_dir().join(&safe_name);
    tokio::fs::write(&dest, &bytes)
        .await
        .map_err(|e| format!("Failed saving installer: {e}"))?;

    #[cfg(target_os = "windows")]
    {
        if safe_name.to_lowercase().ends_with(".msi") {
            std::process::Command::new("msiexec")
                .args(["/i", &dest.to_string_lossy()])
                .spawn()
                .map_err(|e| format!("Failed launching MSI installer: {e}"))?;
        } else {
            std::process::Command::new(&dest)
                .spawn()
                .map_err(|e| format!("Failed launching setup installer: {e}"))?;
        }
    }

    Ok(dest.to_string_lossy().to_string())
}
