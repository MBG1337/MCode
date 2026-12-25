//! Managed Extension Host process lifecycle mirroring `rokartur/rscode`'s
//! `exthost/src/lib.rs::ExtensionHost` and `exthost/src/session.rs::Session`.
//!
//! Key performance & reliability properties:
//! - Prefers **Bun** runtime when installed (fast startup, lower memory), falling back to **Node.js**.
//! - Communicates over a Windows named pipe / Unix domain socket (`VSCODE_EXTHOST_IPC_HOOK`)
//!   using `PersistentProtocol` 13-byte binary framing and typed RPC envelopes.
//! - Spawns **lazily** only when an extension with code matches an activation event.
//! - Owns the child handle and terminates it cleanly in `Drop`.
//! - Supports clean restart and bounded crash recovery.

use crate::exthost::frame::{read_frame, write_frame, Frame, FrameType};
use crate::exthost::pipe::{make_ipc_hook_path, IpcListener};
use crate::exthost::router::{classify_route, RoutePath, SessionServices};
use crate::exthost::rpc::RpcEnvelope;
use crate::exthost::scan::{
    extensions_root_dir, matches_activation_event, resolve_activation_order,
    scan_installed_extensions, ScannedExtension,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::io::{split, WriteHalf};
use tokio::sync::{mpsc, oneshot};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionHostStatus {
    pub state: String, // "stopped" | "starting" | "ready" | "crashed"
    pub runtime: Option<String>, // "bun" | "node"
    pub runtime_path: Option<String>,
    pub runtime_version: Option<String>,
    pub pid: Option<u32>,
    pub ipc_hook: Option<String>,
    pub workspace_path: String,
    pub active_extensions: Vec<String>,
    pub pending_extensions: Vec<String>,
    pub declarative_count: usize,
    pub uptime_ms: u64,
    pub restart_count: u32,
    pub logs: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExtHostEvent {
    line: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExtHostRpcEvent {
    req: u32,
    rpc_id: String,
    method: String,
    args: Vec<Value>,
    blocking: bool,
}

#[derive(Debug, Clone)]
pub struct DetectedRuntime {
    pub kind: String, // "bun" | "node"
    pub path: String,
    pub version: String,
}

pub fn detect_js_runtime() -> Result<DetectedRuntime, String> {
    // Match RSCode: prefer Bun (significantly faster cold-start & lower RSS), fall back to Node.js.
    let mut candidates: Vec<(&str, String)> = vec![("bun", "bun".to_string())];
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let bun_path = std::path::PathBuf::from(home).join(".bun").join("bin").join(if cfg!(windows) { "bun.exe" } else { "bun" });
        if bun_path.is_file() {
            candidates.push(("bun", bun_path.to_string_lossy().to_string()));
        }
    }
    candidates.push(("node", "node".to_string()));

    for (kind, bin) in candidates {
        let mut cmd = Command::new(&bin);
        cmd.arg("--version")
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        if let Ok(out) = cmd.output() {
            if out.status.success() {
                let ver = String::from_utf8_lossy(&out.stdout).trim().to_string();
                return Ok(DetectedRuntime {
                    kind: kind.to_string(),
                    path: bin,
                    version: ver,
                });
            }
        }
    }
    Err("No JS runtime found. Install Bun (recommended) or Node.js to run code extensions.".to_string())
}

struct RunningHost {
    child: Child,
    pid: u32,
    runtime: DetectedRuntime,
    ipc_hook: String,
    workspace_path: String,
    started_at: Instant,
    frame_tx: mpsc::Sender<Frame>,
    next_frame_id: Arc<AtomicU32>,
    next_req_id: Arc<AtomicU32>,
    pending_replies: Arc<Mutex<HashMap<u32, oneshot::Sender<Result<Value, String>>>>>,
}

impl Drop for RunningHost {
    fn drop(&mut self) {
        let _ = self.frame_tx.try_send(Frame::disconnect(0));
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub struct ExtensionHostState {
    activation: tokio::sync::Mutex<()>,
    inner: Arc<Mutex<Option<RunningHost>>>,
    status_state: Arc<Mutex<String>>,
    workspace_path: Arc<Mutex<String>>,
    active_extensions: Arc<Mutex<HashSet<String>>>,
    logs: Arc<Mutex<VecDeque<String>>>,
    restart_count: Arc<AtomicU32>,
}

impl Default for ExtensionHostState {
    fn default() -> Self {
        Self {
            activation: tokio::sync::Mutex::new(()),
            inner: Arc::new(Mutex::new(None)),
            status_state: Arc::new(Mutex::new("stopped".to_string())),
            workspace_path: Arc::new(Mutex::new(String::new())),
            active_extensions: Arc::new(Mutex::new(HashSet::new())),
            logs: Arc::new(Mutex::new(VecDeque::with_capacity(128))),
            restart_count: Arc::new(AtomicU32::new(0)),
        }
    }
}

fn truncate_utf8(s: &str, max_bytes: usize) -> String {
    if s.len() <= max_bytes {
        return s.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &s[..end])
}

impl ExtensionHostState {
    fn push_log(&self, line: impl Into<String>) {
        if let Ok(mut logs) = self.logs.lock() {
            if logs.len() >= 120 {
                logs.pop_front();
            }
            let s: String = line.into();
            logs.push_back(truncate_utf8(&s, 280));
        }
    }

    pub fn is_running(&self) -> bool {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(host) = guard.as_mut() {
                return host.child.try_wait().ok().flatten().is_none();
            }
        }
        false
    }

    pub fn status(&self) -> ExtensionHostStatus {
        let catalog = scan_installed_extensions().unwrap_or_default();
        let active: Vec<String> = self
            .active_extensions
            .lock()
            .map(|s| {
                let mut v: Vec<String> = s.iter().cloned().collect();
                v.sort();
                v
            })
            .unwrap_or_default();
        let active_set: HashSet<&str> = active.iter().map(String::as_str).collect();
        let pending_extensions: Vec<String> = catalog
            .iter()
            .filter(|e| e.enabled && e.has_code && !active_set.contains(e.id.as_str()))
            .map(|e| e.id.clone())
            .collect();
        let declarative_count = catalog.iter().filter(|e| e.is_declarative_only).count();

        let state = self
            .status_state
            .lock()
            .map(|s| s.clone())
            .unwrap_or_else(|_| "stopped".to_string());
        let workspace_path = self
            .workspace_path
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default();
        let logs = self
            .logs
            .lock()
            .map(|l| l.iter().cloned().collect())
            .unwrap_or_default();

        let (runtime, runtime_path, runtime_version, pid, ipc_hook, uptime_ms) =
            if let Ok(guard) = self.inner.lock() {
                if let Some(h) = guard.as_ref() {
                    (
                        Some(h.runtime.kind.clone()),
                        Some(h.runtime.path.clone()),
                        Some(h.runtime.version.clone()),
                        Some(h.pid),
                        Some(h.ipc_hook.clone()),
                        h.started_at.elapsed().as_millis() as u64,
                    )
                } else {
                    (None, None, None, None, None, 0)
                }
            } else {
                (None, None, None, None, None, 0)
            };

        ExtensionHostStatus {
            state,
            runtime,
            runtime_path,
            runtime_version,
            pid,
            ipc_hook,
            workspace_path,
            active_extensions: active,
            pending_extensions,
            declarative_count,
            uptime_ms,
            restart_count: self.restart_count.load(Ordering::Relaxed),
            logs,
        }
    }

    fn emit_status(&self, app: &AppHandle) {
        let _ = app.emit("ext-host-status", self.status());
    }

    pub fn stop(&self, app: &AppHandle) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.take(); // Drop kills child cleanly
        }
        if let Ok(mut s) = self.status_state.lock() {
            *s = "stopped".to_string();
        }
        if let Ok(mut active) = self.active_extensions.lock() {
            active.clear();
        }
        self.push_log("[exthost] stopped");
        self.emit_status(app);
    }

    pub async fn ensure_started(&self, app: &AppHandle, workspace_path: &str) -> Result<bool, String> {
        let _guard = self.activation.lock().await;
        self.start_locked(app, workspace_path).await
    }

    async fn start_locked(&self, app: &AppHandle, workspace_path: &str) -> Result<bool, String> {
        {
            let mut ws = self.workspace_path.lock().map_err(|e| e.to_string())?;
            if !workspace_path.is_empty() {
                *ws = workspace_path.to_string();
            }
        }
        {
            let mut guard = self.inner.lock().map_err(|e| e.to_string())?;
            if let Some(existing) = guard.as_mut() {
                if existing.child.try_wait().ok().flatten().is_none()
                    && (workspace_path.is_empty() || existing.workspace_path == workspace_path)
                {
                    return Ok(true);
                }
                guard.take();
            }
        }

        let runtime = detect_js_runtime()?;
        let root = extensions_root_dir()?;
        let host_script_path = root.join("_mcode_ext_host.mjs");
        let host_script = include_str!("../../ext-host/host.mjs");
        fs::write(&host_script_path, host_script)
            .map_err(|e| format!("Failed writing extension host script: {e}"))?;

        let ipc_hook = make_ipc_hook_path();
        let listener = IpcListener::bind(ipc_hook.clone())
            .map_err(|e| format!("Failed binding exthost IPC pipe ({ipc_hook}): {e}"))?;

        if let Ok(mut s) = self.status_state.lock() {
            *s = "starting".to_string();
        }
        self.push_log(format!(
            "[exthost] spawning {} ({}) over {}",
            runtime.kind, runtime.version, ipc_hook
        ));
        self.emit_status(app);

        let mut cmd = Command::new(&runtime.path);
        // Lean memory flags: Bun `--smol` enforces tighter JSC heap + aggressive GC;
        // Node fallback caps V8 old-space to 192 MB and optimizes for size.
        if runtime.kind == "bun" {
            cmd.arg("--smol");
        } else {
            cmd.arg("--max-old-space-size=192").arg("--optimize-for-size");
        }
        cmd.arg(&host_script_path)
            .arg(workspace_path)
            .arg(&root)
            .env("VSCODE_EXTHOST_IPC_HOOK", &ipc_hook)
            .env("VSCODE_PID", std::process::id().to_string())
            .env("MCODE_EXTHOST_RUNTIME", &runtime.kind)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed spawning {} extension host: {e}", runtime.kind))?;
        let pid = child.id();

        if let Some(stderr) = child.stderr.take() {
            let app_err = app.clone();
            let logs = self.logs.clone();
            std::thread::spawn(move || {
                let reader = BufReader::new(stderr);
                for line in reader.lines().map_while(Result::ok) {
                    let capped = truncate_utf8(&line, 280);
                    if let Ok(mut buf) = logs.lock() {
                        if buf.len() >= 120 {
                            buf.pop_front();
                        }
                        buf.push_back(format!("[stderr] {capped}"));
                    }
                    let _ = app_err.emit("ext-host-err", ExtHostEvent { line: capped });
                }
            });
        }

        // Wait for the child extension host to connect to the named pipe / Unix socket
        let stream = tokio::time::timeout(std::time::Duration::from_secs(8), listener.accept())
            .await
            .map_err(|_| {
                let _ = child.kill();
                "Timed out waiting for extension host IPC pipe connection".to_string()
            })?
            .map_err(|e| {
                let _ = child.kill();
                format!("Failed accepting extension host IPC connection: {e}")
            })?;

        let (mut reader, writer) = split(stream);
        // Bounded IPC channel (256 frames) prevents runaway extensions from growing RSS unboundedly.
        let (frame_tx, mut frame_rx) = mpsc::channel::<Frame>(256);
        let next_frame_id = Arc::new(AtomicU32::new(1));
        let next_req_id = Arc::new(AtomicU32::new(1));
        let pending_replies: Arc<Mutex<HashMap<u32, oneshot::Sender<Result<Value, String>>>>> =
            Arc::new(Mutex::new(HashMap::new()));

        // Writer task
        let mut writer_half: WriteHalf<_> = writer;
        tokio::spawn(async move {
            while let Some(frame) = frame_rx.recv().await {
                if write_frame(&mut writer_half, &frame).await.is_err() {
                    break;
                }
                if frame.frame_type == FrameType::Disconnect {
                    break;
                }
            }
        });

        // Reader + 3-path MainThread router task
        let app_reader = app.clone();
        let services = Arc::new(SessionServices {
            workspace_path: workspace_path.to_string(),
            logs: self.logs.clone(),
        });
        let frame_tx_reader = frame_tx.clone();
        let next_frame_id_reader = next_frame_id.clone();
        let pending_replies_reader = pending_replies.clone();
        let status_state_reader = self.status_state.clone();
        let active_exts_reader = self.active_extensions.clone();
        let inner_reader = self.inner.clone();
        let logs_reader = self.logs.clone();

        tokio::spawn(async move {
            let mut last_ack: u32 = 0;
            loop {
                match read_frame(&mut reader).await {
                    Ok(Some(frame)) => {
                        if frame.id > last_ack {
                            last_ack = frame.id;
                        }
                        match frame.frame_type {
                            FrameType::KeepAlive => {
                                let _ = frame_tx_reader.try_send(Frame::ack(last_ack));
                            }
                            FrameType::Disconnect => break,
                            FrameType::Ack => {}
                            FrameType::Control => {
                                if let Ok(text) = String::from_utf8(frame.payload) {
                                    if let Ok(v) = serde_json::from_str::<Value>(&text) {
                                        if v.get("type").and_then(Value::as_str) == Some("ready") {
                                            if let Ok(mut s) = status_state_reader.lock() {
                                                *s = "ready".to_string();
                                            }
                                        }
                                        let _ = app_reader.emit("ext-host-msg", ExtHostEvent { line: text });
                                    }
                                }
                            }
                            FrameType::Regular => {
                                // Fast path: try decoding binary-prefixed RPC envelope first,
                                // else fall back to legacy JSON event payload.
                                if let Ok(env) = RpcEnvelope::decode(&frame.payload) {
                                    if env.is_reply() {
                                        if let Ok(mut map) = pending_replies_reader.lock() {
                                            if let Some(tx) = map.remove(&env.req) {
                                                let outcome = if let Some(err) = env.err {
                                                    Err(err.message)
                                                } else {
                                                    Ok(env.res.unwrap_or(Value::Null))
                                                };
                                                let _ = tx.send(outcome);
                                            }
                                        }
                                    } else if env.is_request() {
                                        let rpc_id = env.rpc_id.clone().unwrap_or_default();
                                        let method = env.method.clone().unwrap_or_default();
                                        match classify_route(&rpc_id, &method) {
                                            RoutePath::Session => {
                                                let reply = services.handle_session_rpc(&env).await;
                                                if let Ok(encoded) = reply.encode() {
                                                    let fid = next_frame_id_reader.fetch_add(1, Ordering::Relaxed);
                                                    let _ = frame_tx_reader.try_send(Frame::regular(fid, last_ack, encoded));
                                                }
                                            }
                                            RoutePath::Blocking => {
                                                let _ = app_reader.emit(
                                                    "ext-host-rpc",
                                                    ExtHostRpcEvent {
                                                        req: env.req,
                                                        rpc_id,
                                                        method,
                                                        args: env.args.unwrap_or_default(),
                                                        blocking: true,
                                                    },
                                                );
                                            }
                                            RoutePath::Forwarded => {
                                                let _ = app_reader.emit(
                                                    "ext-host-rpc",
                                                    ExtHostRpcEvent {
                                                        req: env.req,
                                                        rpc_id,
                                                        method,
                                                        args: env.args.unwrap_or_default(),
                                                        blocking: false,
                                                    },
                                                );
                                            }
                                        }
                                    }
                                } else if let Ok(text) = String::from_utf8(frame.payload) {
                                    // Legacy event envelope (`{ type, payload }`)
                                    if let Ok(val) = serde_json::from_str::<Value>(&text) {
                                        if val.get("type").and_then(Value::as_str) == Some("activated") {
                                            if let Some(id) = val
                                                .get("payload")
                                                .and_then(|p| p.get("id"))
                                                .and_then(Value::as_str)
                                            {
                                                if let Ok(mut set) = active_exts_reader.lock() {
                                                    set.insert(id.to_string());
                                                }
                                            }
                                        } else if val.get("type").and_then(Value::as_str) == Some("ready") {
                                            if let Ok(mut s) = status_state_reader.lock() {
                                                *s = "ready".to_string();
                                            }
                                        }
                                    }
                                    let _ = app_reader.emit("ext-host-msg", ExtHostEvent { line: text });
                                }
                            }
                            _ => {}
                        }
                    }
                    Ok(None) | Err(_) => break,
                }
            }

            // Host disconnected — fail any pending RPC callers immediately
            if let Ok(mut map) = pending_replies_reader.lock() {
                for (_, tx) in map.drain() {
                    let _ = tx.send(Err("Extension host disconnected".to_string()));
                }
            }
            let was_still_current = inner_reader
                .lock()
                .ok()
                .map(|g| g.as_ref().is_some_and(|h| h.pid == pid))
                .unwrap_or(false);
            if was_still_current {
                if let Ok(mut s) = status_state_reader.lock() {
                    if *s != "stopped" {
                        *s = "crashed".to_string();
                    }
                }
                if let Ok(mut buf) = logs_reader.lock() {
                    buf.push_back(format!("[exthost] process {pid} exited"));
                }
            }
        });

        let running = RunningHost {
            child,
            pid,
            runtime,
            ipc_hook,
            workspace_path: workspace_path.to_string(),
            started_at: Instant::now(),
            frame_tx,
            next_frame_id,
            next_req_id,
            pending_replies,
        };

        {
            let mut guard = self.inner.lock().map_err(|e| e.to_string())?;
            *guard = Some(running);
        }
        if let Ok(mut s) = self.status_state.lock() {
            *s = "ready".to_string();
        }
        // Push slim extension metadata (no giant manifest blobs) so `vscode.extensions.all` stays lean.
        let catalog = scan_installed_extensions().unwrap_or_default();
        let catalog_payload: Vec<Value> = catalog
            .iter()
            .filter(|e| e.enabled)
            .map(|e| {
                json!({
                    "id": e.id,
                    "dir": e.dir,
                    "name": e.name,
                    "publisher": e.publisher,
                    "version": e.version,
                    "hasCode": e.has_code,
                    "activationEvents": e.activation_events,
                })
            })
            .collect();
        let _ = self.send_raw_json(
            &json!({
                "type": "catalog-sync",
                "workspacePath": workspace_path,
                "extensions": catalog_payload,
                "timestamp": SystemTime::now().duration_since(UNIX_EPOCH).ok().map_or(0, |d| d.as_secs()),
            })
            .to_string(),
        );
        self.emit_status(app);
        Ok(true)
    }

    pub fn send_raw_json(&self, payload: &str) -> Result<(), String> {
        let guard = self.inner.lock().map_err(|e| e.to_string())?;
        let host = guard
            .as_ref()
            .ok_or_else(|| "Extension host not started".to_string())?;
        let fid = host.next_frame_id.fetch_add(1, Ordering::Relaxed);
        host.frame_tx
            .try_send(Frame::regular(fid, 0, payload.as_bytes().to_vec()))
            .map_err(|e| format!("Exthost IPC queue full or closed: {e}"))
    }

    pub fn send_rpc_reply(&self, req: u32, result: Value, error: Option<String>) -> Result<(), String> {
        let guard = self.inner.lock().map_err(|e| e.to_string())?;
        let host = guard
            .as_ref()
            .ok_or_else(|| "Extension host not started".to_string())?;
        let env = match error {
            Some(msg) => RpcEnvelope::reply_err(req, msg),
            None => RpcEnvelope::reply_ok(req, result),
        };
        let bytes = env.encode().map_err(|e| e.to_string())?;
        let fid = host.next_frame_id.fetch_add(1, Ordering::Relaxed);
        host.frame_tx
            .try_send(Frame::regular(fid, 0, bytes))
            .map_err(|e| format!("Failed sending RPC reply: {e}"))
    }

    pub async fn call_rpc(
        &self,
        rpc_id: &str,
        method: &str,
        args: Vec<Value>,
        timeout_ms: u64,
    ) -> Result<Value, String> {
        let (req, rx) = {
            let guard = self.inner.lock().map_err(|e| e.to_string())?;
            let host = guard
                .as_ref()
                .ok_or_else(|| "Extension host not started".to_string())?;
            let req = host.next_req_id.fetch_add(1, Ordering::Relaxed);
            let env = RpcEnvelope::request(req, rpc_id, method, args);
            let bytes = env.encode().map_err(|e| e.to_string())?;
            let (tx, rx) = oneshot::channel();
            if let Ok(mut map) = host.pending_replies.lock() {
                map.insert(req, tx);
            }
            let fid = host.next_frame_id.fetch_add(1, Ordering::Relaxed);
            host.frame_tx
                .try_send(Frame::regular(fid, 0, bytes))
                .map_err(|e| e.to_string())?;
            (req, rx)
        };

        match tokio::time::timeout(std::time::Duration::from_millis(timeout_ms), rx).await {
            Ok(Ok(res)) => res,
            Ok(Err(_)) => Err("Extension host reply channel closed".to_string()),
            Err(_) => {
                if let Ok(guard) = self.inner.lock() {
                    if let Some(host) = guard.as_ref() {
                        if let Ok(mut map) = host.pending_replies.lock() {
                            map.remove(&req);
                        }
                    }
                }
                Err(format!("RPC call {rpc_id}.{method} timed out"))
            }
        }
    }

    /// RSCode-style lazy event-driven activation:
    /// Only spawns the JS runtime when at least one enabled code extension matches `event`.
    pub async fn activate_for_event(
        &self,
        app: &AppHandle,
        event: &str,
        workspace_path: &str,
    ) -> Result<Vec<String>, String> {
        // Concurrent language and startup events must share one child and
        // observe completed activations before deciding what to start.
        let _guard = self.activation.lock().await;
        let catalog = scan_installed_extensions()?;
        let active_snapshot: HashSet<String> = self
            .active_extensions
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default();

        let matching_ids: Vec<String> = catalog
            .iter()
            .filter(|e| !active_snapshot.contains(&e.id) && matches_activation_event(e, event, workspace_path))
            .map(|e| e.id.clone())
            .collect();

        if matching_ids.is_empty() {
            return Ok(Vec::new());
        }

        let ordered: Vec<ScannedExtension> = resolve_activation_order(&matching_ids, &catalog)
            .into_iter()
            .filter(|e| !active_snapshot.contains(&e.id))
            .collect();
        if ordered.is_empty() {
            return Ok(Vec::new());
        }

        let effective_ws = if workspace_path.is_empty() {
            self.workspace_path
                .lock()
                .map(|s| s.clone())
                .unwrap_or_default()
        } else {
            workspace_path.to_string()
        };
        drop(catalog);
        self.start_locked(app, &effective_ws).await?;

        let mut activated = Vec::new();
        for ext in ordered {
            let msg = json!({
                "type": "activate",
                "extDir": ext.dir,
                "reason": event,
            })
            .to_string();
            if self.send_raw_json(&msg).is_ok() {
                if let Ok(mut set) = self.active_extensions.lock() {
                    set.insert(ext.id.clone());
                }
                activated.push(ext.id);
            }
        }
        self.emit_status(app);
        Ok(activated)
    }

    pub async fn restart(&self, app: &AppHandle, workspace_path: &str) -> Result<ExtensionHostStatus, String> {
        let ws = if workspace_path.is_empty() {
            self.workspace_path
                .lock()
                .map(|s| s.clone())
                .unwrap_or_default()
        } else {
            workspace_path.to_string()
        };
        self.stop(app);
        self.restart_count.fetch_add(1, Ordering::Relaxed);
        let _ = self.activate_for_event(app, "onStartupFinished", &ws).await;
        Ok(self.status())
    }
}
