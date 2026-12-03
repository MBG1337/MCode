use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::path::Path;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc, Mutex,
};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

const IGNORED_SEGMENTS: &[&str] = &[".git", "node_modules", "target", "dist", "build"];

struct ActiveWatcher {
    _watcher: RecommendedWatcher,
    stop: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct FsWatcherState {
    inner: Mutex<Option<ActiveWatcher>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FsChangedPayload {
    root: String,
}

fn is_ignored_path(path: &Path) -> bool {
    path.components().any(|c| {
        c.as_os_str()
            .to_str()
            .is_some_and(|s| IGNORED_SEGMENTS.contains(&s))
    })
}

#[tauri::command]
pub fn watch_workspace(
    app: AppHandle,
    state: State<'_, FsWatcherState>,
    root: String,
) -> Result<(), String> {
    let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
    if let Some(prev) = guard.take() {
        prev.stop.store(true, Ordering::Relaxed);
    }

    let root_path = Path::new(&root);
    if !root_path.exists() {
        return Ok(());
    }

    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
    let mut watcher = RecommendedWatcher::new(
        move |res| {
            let _ = tx.send(res);
        },
        Config::default(),
    )
    .map_err(|e| format!("Failed creating watcher: {e}"))?;

    watcher
        .watch(root_path, RecursiveMode::Recursive)
        .map_err(|e| format!("Failed watching {root}: {e}"))?;

    let stop = Arc::new(AtomicBool::new(false));
    let stop_clone = Arc::clone(&stop);
    let emit_root = root.clone();

    std::thread::spawn(move || {
        let mut first_event: Option<Instant> = None;
        let mut last_event: Option<Instant> = None;
        loop {
            if stop_clone.load(Ordering::Relaxed) {
                break;
            }
            match rx.recv_timeout(Duration::from_millis(60)) {
                Ok(Ok(event)) => {
                    let relevant = event.paths.iter().any(|p| !is_ignored_path(p));
                    if relevant {
                        let now = Instant::now();
                        if first_event.is_none() {
                            first_event = Some(now);
                        }
                        last_event = Some(now);
                    }
                }
                Ok(Err(_)) => {}
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
            let should_emit = match (first_event, last_event) {
                (Some(first), Some(last)) => {
                    last.elapsed() >= Duration::from_millis(90)
                        || first.elapsed() >= Duration::from_millis(180)
                }
                _ => false,
            };
            if should_emit {
                first_event = None;
                last_event = None;
                let _ = app.emit(
                    "fs-changed",
                    FsChangedPayload {
                        root: emit_root.clone(),
                    },
                );
            }
        }
    });

    *guard = Some(ActiveWatcher {
        _watcher: watcher,
        stop,
    });
    Ok(())
}
