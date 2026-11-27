use futures_util::StreamExt;
use keyring::Entry;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::{ipc::Channel, AppHandle, Manager, State};

const KEYRING_SERVICE: &str = "com.mcode.ide.ai";

pub struct AiState {
    client: Client,
    active_streams: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl Default for AiState {
    fn default() -> Self {
        Self {
            client: Client::builder()
                .timeout(std::time::Duration::from_secs(120))
                .build()
                .unwrap_or_else(|_| Client::new()),
            active_streams: Mutex::new(HashMap::new()),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiMessageDto {
    pub role: String,
    pub content: String,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatRequest {
    pub request_id: String,
    pub provider: String,
    pub model: String,
    pub base_url: Option<String>,
    pub temperature: Option<f32>,
    pub system_prompt: Option<String>,
    pub messages: Vec<AiMessageDto>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStreamChunk {
    pub request_id: String,
    pub delta: String,
    pub done: bool,
    pub error: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AiCustomSettings {
    pub custom_base_url: String,
    pub custom_models: Vec<String>,
    pub ollama_base_url: String,
}

fn keyring_entry(provider: &str) -> Result<Entry, String> {
    Entry::new(KEYRING_SERVICE, provider).map_err(|e| format!("Keyring error: {e}"))
}

#[tauri::command]
pub fn ai_set_api_key(provider: String, api_key: String) -> Result<(), String> {
    let entry = keyring_entry(&provider)?;
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        let _ = entry.delete_credential();
        return Ok(());
    }
    entry
        .set_password(trimmed)
        .map_err(|e| format!("Failed storing key in OS keyring: {e}"))
}

#[tauri::command]
pub fn ai_has_api_key(provider: String) -> Result<bool, String> {
    let entry = keyring_entry(&provider)?;
    match entry.get_password() {
        Ok(val) => Ok(!val.trim().is_empty()),
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(e) => Err(format!("Failed reading OS keyring: {e}")),
    }
}

#[tauri::command]
pub fn ai_delete_api_key(provider: String) -> Result<(), String> {
    let entry = keyring_entry(&provider)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Failed deleting key: {e}")),
    }
}

fn read_key(provider: &str) -> Result<String, String> {
    let entry = keyring_entry(provider)?;
    entry
        .get_password()
        .map_err(|_| format!("No API key saved in OS keyring for '{provider}'"))
}

fn config_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Config dir unavailable: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating config dir: {e}"))?;
    Ok(dir.join("ai_settings.json"))
}

#[tauri::command]
pub fn ai_load_settings(app: AppHandle) -> Result<AiCustomSettings, String> {
    let path = config_file_path(&app)?;
    if !path.exists() {
        return Ok(AiCustomSettings {
            custom_base_url: String::new(),
            custom_models: Vec::new(),
            ollama_base_url: "http://localhost:11434".to_string(),
        });
    }
    let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn ai_save_settings(app: AppHandle, settings: AiCustomSettings) -> Result<(), String> {
    let path = config_file_path(&app)?;
    let raw = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(path, raw).map_err(|e| e.to_string())
}

#[derive(Deserialize)]
struct OllamaTagsResp {
    models: Option<Vec<OllamaTagItem>>,
}

#[derive(Deserialize)]
struct OllamaTagItem {
    name: String,
}

fn validate_base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "Invalid base URL".to_string())?;
    let host = parsed.host_str().unwrap_or("");
    let is_local = matches!(host, "localhost" | "127.0.0.1" | "::1" | "[::1]");
    if parsed.scheme() != "https" && !(parsed.scheme() == "http" && is_local) {
        return Err("Non-localhost AI endpoints must use https://".to_string());
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub async fn ai_list_ollama_models(
    state: State<'_, AiState>,
    base_url: Option<String>,
) -> Result<Vec<String>, String> {
    let base = validate_base_url(base_url.as_deref().unwrap_or("http://localhost:11434"))?;
    let url = format!("{base}/api/tags");
    let resp = state
        .client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Ollama unreachable at {base}: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Ollama returned HTTP {}", resp.status()));
    }
    let parsed: OllamaTagsResp = resp
        .json()
        .await
        .map_err(|e| format!("Invalid Ollama response: {e}"))?;
    Ok(parsed
        .models
        .unwrap_or_default()
        .into_iter()
        .map(|m| m.name)
        .collect())
}

#[tauri::command]
pub async fn ai_list_models(
    state: State<'_, AiState>,
    provider: String,
    base_url: Option<String>,
) -> Result<Vec<String>, String> {
    match provider.as_str() {
        "ollama" => ai_list_ollama_models(state, base_url).await,
        "gemini" => {
            let api_key = read_key("gemini")?;
            let resp = state
                .client
                .get("https://generativelanguage.googleapis.com/v1beta/models")
                .header("x-goog-api-key", api_key)
                .send()
                .await
                .map_err(|e| format!("Gemini models request failed: {e}"))?;
            if !resp.status().is_success() {
                return Err(format!("Gemini HTTP {}", resp.status()));
            }
            let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
            let mut models: Vec<String> = val
                .get("models")
                .and_then(|m| m.as_array())
                .into_iter()
                .flatten()
                .filter(|m| {
                    m.get("supportedGenerationMethods")
                        .and_then(|s| s.as_array())
                        .map(|arr| {
                            arr.iter()
                                .any(|v| v.as_str() == Some("generateContent"))
                        })
                        .unwrap_or(true)
                })
                .filter_map(|m| m.get("name").and_then(|n| n.as_str()))
                .map(|s| s.strip_prefix("models/").unwrap_or(s).to_string())
                .collect();
            models.sort();
            models.dedup();
            Ok(models)
        }
        "anthropic" => {
            let api_key = read_key("anthropic")?;
            let resp = state
                .client
                .get("https://api.anthropic.com/v1/models")
                .header("x-api-key", api_key)
                .header("anthropic-version", "2023-06-01")
                .send()
                .await
                .map_err(|e| format!("Anthropic models request failed: {e}"))?;
            if !resp.status().is_success() {
                return Err(format!("Anthropic HTTP {}", resp.status()));
            }
            let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
            let mut models: Vec<String> = val
                .get("data")
                .and_then(|d| d.as_array())
                .into_iter()
                .flatten()
                .filter_map(|m| m.get("id").and_then(|n| n.as_str()))
                .map(|s| s.to_string())
                .collect();
            models.sort();
            models.dedup();
            Ok(models)
        }
        other => {
            let base = openai_base_url(other, base_url.as_deref())?;
            let api_key = read_key(other).unwrap_or_default();
            let mut builder = state.client.get(format!("{base}/models"));
            if !api_key.trim().is_empty() {
                builder = builder.bearer_auth(api_key);
            }
            let resp = builder
                .send()
                .await
                .map_err(|e| format!("{other} models request failed: {e}"))?;
            if !resp.status().is_success() {
                return Err(format!("{other} HTTP {}", resp.status()));
            }
            let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
            let mut models: Vec<String> = val
                .get("data")
                .and_then(|d| d.as_array())
                .into_iter()
                .flatten()
                .filter_map(|m| m.get("id").and_then(|n| n.as_str()))
                .filter(|id| {
                    if other == "openai" {
                        let low = id.to_lowercase();
                        !low.contains("embedding")
                            && !low.contains("whisper")
                            && !low.contains("tts")
                            && !low.contains("dall-e")
                            && !low.contains("moderation")
                    } else {
                        true
                    }
                })
                .map(|s| s.to_string())
                .collect();
            models.sort();
            models.dedup();
            Ok(models)
        }
    }
}

#[tauri::command]
pub fn ai_cancel_stream(state: State<'_, AiState>, request_id: String) {
    let guard = state
        .active_streams
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    if let Some(flag) = guard.get(&request_id) {
        flag.store(true, Ordering::Relaxed);
    }
}

fn openai_base_url(provider: &str, custom_base: Option<&str>) -> Result<String, String> {
    let raw = match provider {
        "openai" => "https://api.openai.com/v1",
        "groq" => "https://api.groq.com/openai/v1",
        "openrouter" => "https://openrouter.ai/api/v1",
        "deepseek" => "https://api.deepseek.com/v1",
        "ollama" => {
            let validated =
                validate_base_url(custom_base.unwrap_or("http://localhost:11434"))?;
            return Ok(format!("{validated}/v1"));
        }
        "custom" => custom_base
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| "Custom OpenAI-compatible base URL is empty".to_string())?,
        other => return Err(format!("Unsupported provider: {other}")),
    };
    validate_base_url(raw)
}

#[tauri::command]
pub async fn ai_stream_chat(
    state: State<'_, AiState>,
    request: AiChatRequest,
    on_chunk: Channel<AiStreamChunk>,
) -> Result<(), String> {
    let req_id = request.request_id.clone();
    let cancel_flag = Arc::new(AtomicBool::new(false));
    {
        let mut guard = state
            .active_streams
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        guard.insert(req_id.clone(), Arc::clone(&cancel_flag));
    }

    let result = run_stream(&state.client, &request, &cancel_flag, &on_chunk).await;

    {
        let mut guard = state
            .active_streams
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        guard.remove(&req_id);
    }

    if let Err(err_msg) = result {
        let _ = on_chunk.send(AiStreamChunk {
            request_id: req_id,
            delta: String::new(),
            done: true,
            error: Some(err_msg.clone()),
        });
        return Err(err_msg);
    }

    let _ = on_chunk.send(AiStreamChunk {
        request_id: req_id,
        delta: String::new(),
        done: true,
        error: None,
    });
    Ok(())
}

async fn run_stream(
    client: &Client,
    req: &AiChatRequest,
    cancel_flag: &AtomicBool,
    on_chunk: &Channel<AiStreamChunk>,
) -> Result<(), String> {
    let temp = req.temperature.unwrap_or(0.2);

    let resp = match req.provider.as_str() {
        "anthropic" => {
            let api_key = read_key("anthropic")?;
            let mut body = serde_json::json!({
                "model": req.model,
                "max_tokens": 4096,
                "temperature": temp,
                "stream": true,
                "messages": req.messages.iter().map(|m| serde_json::json!({
                    "role": if m.role == "assistant" { "assistant" } else { "user" },
                    "content": m.content,
                })).collect::<Vec<_>>(),
            });
            if let Some(sys) = &req.system_prompt {
                if !sys.trim().is_empty() {
                    body["system"] = serde_json::json!(sys);
                }
            }
            client
                .post("https://api.anthropic.com/v1/messages")
                .header("x-api-key", api_key)
                .header("anthropic-version", "2023-06-01")
                .json(&body)
                .send()
                .await
                .map_err(|e| format!("Anthropic request failed: {e}"))?
        }
        "gemini" => {
            let api_key = read_key("gemini")?;
            let url = format!(
                "https://generativelanguage.googleapis.com/v1beta/models/{}:streamGenerateContent?alt=sse",
                req.model
            );
            let mut body = serde_json::json!({
                "contents": req.messages.iter().map(|m| serde_json::json!({
                    "role": if m.role == "assistant" { "model" } else { "user" },
                    "parts": [{ "text": m.content }],
                })).collect::<Vec<_>>(),
                "generationConfig": { "temperature": temp },
            });
            if let Some(sys) = &req.system_prompt {
                if !sys.trim().is_empty() {
                    body["systemInstruction"] = serde_json::json!({
                        "parts": [{ "text": sys }]
                    });
                }
            }
            client
                .post(&url)
                .header("x-goog-api-key", api_key)
                .json(&body)
                .send()
                .await
                .map_err(|e| format!("Gemini request failed: {e}"))?
        }
        other => {
            let base = openai_base_url(other, req.base_url.as_deref())?;
            let api_key = if other == "ollama" {
                read_key("ollama").unwrap_or_default()
            } else {
                read_key(other)?
            };
            let mut msgs: Vec<serde_json::Value> = Vec::new();
            if let Some(sys) = &req.system_prompt {
                if !sys.trim().is_empty() {
                    msgs.push(serde_json::json!({ "role": "system", "content": sys }));
                }
            }
            for m in &req.messages {
                msgs.push(serde_json::json!({
                    "role": if m.role == "assistant" { "assistant" } else { "user" },
                    "content": m.content,
                }));
            }
            let body = serde_json::json!({
                "model": req.model,
                "temperature": temp,
                "stream": true,
                "messages": msgs,
            });
            let mut builder = client.post(format!("{base}/chat/completions")).json(&body);
            if !api_key.trim().is_empty() {
                builder = builder.bearer_auth(api_key);
            }
            builder
                .send()
                .await
                .map_err(|e| format!("{other} request failed: {e}"))?
        }
    };

    if !resp.status().is_success() {
        let status = resp.status();
        let err_text = resp.text().await.unwrap_or_default();
        let snippet: String = err_text.chars().take(320).collect();
        return Err(format!("HTTP {status}: {snippet}"));
    }

    let mut byte_stream = resp.bytes_stream();
    let mut line_buf = String::new();

    while let Some(chunk_res) = byte_stream.next().await {
        if cancel_flag.load(Ordering::Relaxed) {
            return Ok(());
        }
        let bytes = chunk_res.map_err(|e| format!("Stream read error: {e}"))?;
        let text = String::from_utf8_lossy(&bytes);
        line_buf.push_str(&text);

        while let Some(nl_pos) = line_buf.find('\n') {
            let line = line_buf[..nl_pos].trim_end_matches('\r').to_string();
            line_buf.drain(..=nl_pos);

            if let Some(payload) = line.strip_prefix("data:") {
                let data = payload.trim();
                if data.is_empty() || data == "[DONE]" {
                    continue;
                }
                if let Some(delta) = extract_sse_delta(&req.provider, data) {
                    if !delta.is_empty()
                        && on_chunk
                            .send(AiStreamChunk {
                                request_id: req.request_id.clone(),
                                delta,
                                done: false,
                                error: None,
                            })
                            .is_err()
                    {
                        return Ok(());
                    }
                }
            }
        }
    }

    Ok(())
}

fn extract_sse_delta(provider: &str, json_str: &str) -> Option<String> {
    let val: serde_json::Value = serde_json::from_str(json_str).ok()?;
    match provider {
        "anthropic" => {
            if val.get("type").and_then(|t| t.as_str()) == Some("content_block_delta") {
                return val
                    .get("delta")
                    .and_then(|d| d.get("text"))
                    .and_then(|t| t.as_str())
                    .map(|s| s.to_string());
            }
            None
        }
        "gemini" => {
            let parts = val
                .get("candidates")?
                .get(0)?
                .get("content")?
                .get("parts")?
                .as_array()?;
            let mut out = String::new();
            for p in parts {
                if let Some(t) = p.get("text").and_then(|x| x.as_str()) {
                    out.push_str(t);
                }
            }
            if out.is_empty() {
                None
            } else {
                Some(out)
            }
        }
        _ => val
            .get("choices")?
            .get(0)?
            .get("delta")?
            .get("content")
            .and_then(|c| c.as_str())
            .map(|s| s.to_string()),
    }
}
