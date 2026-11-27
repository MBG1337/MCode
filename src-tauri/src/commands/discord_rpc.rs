use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
use serde::Serialize;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

struct RpcConnection {
    client_id: String,
    client: DiscordIpcClient,
    started_at: i64,
}

#[derive(Default)]
pub struct DiscordRpcState {
    conn: Arc<Mutex<Option<RpcConnection>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordRpcStatus {
    pub enabled: bool,
    pub connected: bool,
    pub message: String,
}

fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn build_activity<'a>(
    details: &'a str,
    state_text: &'a str,
    started_at: i64,
    show_elapsed: bool,
    large_image: Option<&'a str>,
    large_text: Option<&'a str>,
    small_image: Option<&'a str>,
    small_text: Option<&'a str>,
) -> activity::Activity<'a> {
    let mut payload = activity::Activity::new()
        .details(details)
        .state(state_text);

    if show_elapsed {
        payload = payload.timestamps(activity::Timestamps::new().start(started_at));
    }

    let mut assets = activity::Assets::new();
    let mut has_assets = false;
    if let Some(li) = large_image.filter(|s| !s.trim().is_empty()) {
        assets = assets.large_image(li);
        has_assets = true;
    }
    if let Some(lt) = large_text.filter(|s| !s.trim().is_empty()) {
        assets = assets.large_text(lt);
        has_assets = true;
    }
    if let Some(si) = small_image.filter(|s| !s.trim().is_empty()) {
        assets = assets.small_image(si);
        has_assets = true;
    }
    if let Some(st) = small_text.filter(|s| !s.trim().is_empty()) {
        assets = assets.small_text(st);
        has_assets = true;
    }

    if has_assets {
        payload = payload.assets(assets);
    }
    payload
}

#[tauri::command]
pub async fn update_discord_rpc(
    state: State<'_, DiscordRpcState>,
    enabled: bool,
    client_id: String,
    details: String,
    state_text: String,
    large_image: Option<String>,
    large_text: Option<String>,
    small_image: Option<String>,
    small_text: Option<String>,
    show_elapsed: Option<bool>,
) -> Result<DiscordRpcStatus, String> {
    let conn_arc = Arc::clone(&state.conn);
    tokio::task::spawn_blocking(move || {
        let mut guard = match conn_arc.lock() {
            Ok(g) => g,
            Err(e) => {
                return DiscordRpcStatus {
                    enabled,
                    connected: false,
                    message: format!("RPC lock failed: {e}"),
                }
            }
        };

        let clean_id = client_id.trim().to_string();
        if !enabled {
            if let Some(mut existing) = guard.take() {
                let _ = existing.client.close();
            }
            return DiscordRpcStatus {
                enabled: false,
                connected: false,
                message: "Off".to_string(),
            };
        }

        if clean_id.is_empty() {
            if let Some(mut existing) = guard.take() {
                let _ = existing.client.close();
            }
            return DiscordRpcStatus {
                enabled: true,
                connected: false,
                message: "Client ID required".to_string(),
            };
        }

        let needs_reconnect = guard
            .as_ref()
            .map(|c| c.client_id != clean_id)
            .unwrap_or(true);

        if needs_reconnect {
            if let Some(mut old) = guard.take() {
                let _ = old.client.close();
            }
            let mut client = DiscordIpcClient::new(&clean_id);
            if let Err(err) = client.connect() {
                return DiscordRpcStatus {
                    enabled: true,
                    connected: false,
                    message: format!("Waiting for Discord ({err})"),
                };
            }
            *guard = Some(RpcConnection {
                client_id: clean_id,
                client,
                started_at: now_unix(),
            });
        }

        if let Some(conn) = guard.as_mut() {
            let elapsed = show_elapsed.unwrap_or(true);
            let payload = build_activity(
                &details,
                &state_text,
                conn.started_at,
                elapsed,
                large_image.as_deref(),
                large_text.as_deref(),
                small_image.as_deref(),
                small_text.as_deref(),
            );

            if conn.client.set_activity(payload).is_err() {
                if conn.client.reconnect().is_ok() {
                    let retry_payload = build_activity(
                        &details,
                        &state_text,
                        conn.started_at,
                        elapsed,
                        large_image.as_deref(),
                        large_text.as_deref(),
                        small_image.as_deref(),
                        small_text.as_deref(),
                    );
                    if conn.client.set_activity(retry_payload).is_ok() {
                        return DiscordRpcStatus {
                            enabled: true,
                            connected: true,
                            message: "Connected".to_string(),
                        };
                    }
                }
                *guard = None;
                return DiscordRpcStatus {
                    enabled: true,
                    connected: false,
                    message: "Discord IPC unavailable".to_string(),
                };
            }

            return DiscordRpcStatus {
                enabled: true,
                connected: true,
                message: "Connected".to_string(),
            };
        }

        DiscordRpcStatus {
            enabled: true,
            connected: false,
            message: "Disconnected".to_string(),
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_discord_rpc_status(state: State<'_, DiscordRpcState>) -> DiscordRpcStatus {
    match state.conn.lock() {
        Ok(guard) => {
            if guard.is_some() {
                DiscordRpcStatus {
                    enabled: true,
                    connected: true,
                    message: "Connected".to_string(),
                }
            } else {
                DiscordRpcStatus {
                    enabled: false,
                    connected: false,
                    message: "Off".to_string(),
                }
            }
        }
        Err(_) => DiscordRpcStatus {
            enabled: false,
            connected: false,
            message: "Unavailable".to_string(),
        },
    }
}
