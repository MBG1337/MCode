#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod assets;
mod exthost_bridge;
mod syntax;
mod theme;
mod workspace;

use assets::MCodeAssets;
use exthost_bridge::NativeExtHost;
use gpui::{
    div, prelude::*, px, rgb, rgba, size, svg, App, Bounds, ClipboardItem, Context, FocusHandle,
    Focusable, FontWeight, Hsla, KeyDownEvent, MouseButton, SharedString, StyledText,
    TitlebarOptions, Window, WindowBounds, WindowDecorations, WindowOptions,
};
use gpui_platform::application;
use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use theme::{lerp_hsla, MCodeTheme};
use workspace::{
    detect_tasks, git_commit, git_diff, git_snapshot, git_stage_all, index_workspace_files,
    is_trusted, load_state, read_dir_children, save_state, search_workspace, DetectedTask,
    FileNode, GitSnapshot, PersistedState, SearchHit,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LeftTab {
    Explorer,
    Search,
    Git,
    Plugins,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BottomTab {
    Terminal,
    Debug,
    Output,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FocusedField {
    None,
    Editor,
    Palette,
    Search,
    Terminal,
    Find,
    Commit,
    NewEntry,
}

struct EditorTab {
    path: PathBuf,
    name: String,
    lang: &'static str,
    lines: Vec<String>,
    saved_text: String,
    is_dirty: bool,
    cursor_line: usize,
    cursor_col: usize,
    breakpoints: BTreeSet<usize>,
}

impl EditorTab {
    fn new(path: PathBuf, name: String, content: String) -> Self {
        let lang = syntax::detect_language(&name);
        let normalized = content.replace("\r\n", "\n");
        let lines: Vec<String> = if normalized.is_empty() {
            vec![String::new()]
        } else {
            normalized.split('\n').map(|s| s.to_string()).collect()
        };
        Self {
            path,
            name,
            lang,
            lines,
            saved_text: normalized,
            is_dirty: false,
            cursor_line: 0,
            cursor_col: 0,
            breakpoints: BTreeSet::new(),
        }
    }

    fn full_text(&self) -> String {
        self.lines.join("\n")
    }

    fn mark_saved(&mut self) {
        self.saved_text = self.full_text();
        self.is_dirty = false;
    }

    fn sync_dirty(&mut self) {
        self.is_dirty = self.full_text() != self.saved_text;
    }
}

struct MCodeGpui {
    focus_handle: FocusHandle,
    focused: FocusedField,

    themes: Vec<MCodeTheme>,
    theme_idx: usize,
    state: PersistedState,

    project_root: Option<PathBuf>,
    file_tree: Vec<FileNode>,
    expanded_dirs: HashSet<PathBuf>,
    indexed_files: Vec<PathBuf>,

    tabs: Vec<EditorTab>,
    active_tab: Option<usize>,
    diff_view: Option<(String, String)>,

    left_open: bool,
    left_tab: LeftTab,
    bottom_open: bool,
    bottom_tab: BottomTab,

    palette_open: bool,
    palette_query: String,
    settings_open: bool,
    open_menu: Option<&'static str>,
    run_menu_open: bool,
    find_open: bool,
    find_query: String,

    search_query: String,
    search_hits: Vec<SearchHit>,
    new_entry_name: String,
    creating_dir: Option<bool>,

    git: GitSnapshot,
    commit_msg: String,

    tasks: Vec<DetectedTask>,
    selected_task_idx: usize,

    term_cmd: String,
    term_output: Arc<Mutex<String>>,
    term_running: Arc<AtomicBool>,

    ext_host: NativeExtHost,
    toast: Option<(String, Instant)>,
}

impl Focusable for MCodeGpui {
    fn focus_handle(&self, _cx: &App) -> FocusHandle {
        self.focus_handle.clone()
    }
}

impl MCodeGpui {
    fn new(cx: &mut Context<Self>) -> Self {
        let themes = theme::presets();
        let state = load_state();
        let theme_idx = themes
            .iter()
            .position(|t| t.id == state.theme_id)
            .unwrap_or(0);
        let mut ext_host = NativeExtHost::default();
        // Zero-spawn manifest scan on startup
        ext_host.scan();

        Self {
            focus_handle: cx.focus_handle(),
            focused: FocusedField::None,
            themes,
            theme_idx,
            state,
            project_root: None,
            file_tree: Vec::new(),
            expanded_dirs: HashSet::new(),
            indexed_files: Vec::new(),
            tabs: Vec::new(),
            active_tab: None,
            diff_view: None,
            left_open: false,
            left_tab: LeftTab::Explorer,
            bottom_open: false,
            bottom_tab: BottomTab::Terminal,
            palette_open: false,
            palette_query: String::new(),
            settings_open: false,
            open_menu: None,
            run_menu_open: false,
            find_open: false,
            find_query: String::new(),
            search_query: String::new(),
            search_hits: Vec::new(),
            new_entry_name: String::new(),
            creating_dir: None,
            git: GitSnapshot::default(),
            commit_msg: String::new(),
            tasks: Vec::new(),
            selected_task_idx: 0,
            term_cmd: String::new(),
            term_output: Arc::new(Mutex::new(String::new())),
            term_running: Arc::new(AtomicBool::new(false)),
            ext_host,
            toast: None,
        }
    }

    fn t(&self) -> MCodeTheme {
        self.themes[self.theme_idx].clone()
    }

    fn set_toast(&mut self, msg: impl Into<String>, cx: &mut Context<Self>) {
        self.toast = Some((msg.into(), Instant::now()));
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(Duration::from_secs(3)).await;
            let _ = this.update(cx, |app, cx| {
                if app
                    .toast
                    .as_ref()
                    .is_some_and(|(_, at)| at.elapsed() >= Duration::from_millis(2900))
                {
                    app.toast = None;
                    cx.notify();
                }
            });
        })
        .detach();
        cx.notify();
    }

    fn set_theme(&mut self, idx: usize, cx: &mut Context<Self>) {
        if idx >= self.themes.len() {
            return;
        }
        self.theme_idx = idx;
        self.state.theme_id = self.themes[idx].id.to_string();
        save_state(&self.state);
        self.set_toast(format!("Theme: {}", self.themes[idx].name), cx);
    }

    fn pick_folder(&mut self, cx: &mut Context<Self>) {
        if let Some(dir) = rfd::FileDialog::new().pick_folder() {
            self.open_workspace(dir, cx);
        }
    }

    fn open_workspace(&mut self, root: PathBuf, cx: &mut Context<Self>) {
        if !root.is_dir() {
            self.set_toast("Folder no longer exists", cx);
            return;
        }
        let s = root.to_string_lossy().to_string();
        self.state.recent_projects.retain(|p| p != &s);
        self.state.recent_projects.insert(0, s);
        self.state.recent_projects.truncate(8);
        save_state(&self.state);

        self.project_root = Some(root.clone());
        self.expanded_dirs.clear();
        self.tabs.clear();
        self.active_tab = None;
        self.diff_view = None;
        self.search_hits.clear();
        self.refresh_workspace();
        self.left_open = true;
        self.left_tab = LeftTab::Explorer;
        let name = root.file_name().and_then(|n| n.to_str()).unwrap_or("workspace").to_string();
        self.set_toast(format!("Opened {name}"), cx);
    }

    fn close_folder(&mut self, cx: &mut Context<Self>) {
        self.project_root = None;
        self.file_tree.clear();
        self.indexed_files.clear();
        self.tabs.clear();
        self.active_tab = None;
        self.diff_view = None;
        self.tasks.clear();
        self.git = GitSnapshot::default();
        self.left_open = false;
        cx.notify();
    }

    fn refresh_workspace(&mut self) {
        let Some(root) = self.project_root.clone() else { return };
        let mut nodes = read_dir_children(&root);
        self.reload_expanded(&mut nodes);
        self.file_tree = nodes;
        self.indexed_files = index_workspace_files(&root, 2000);
        self.git = git_snapshot(&root);
        self.tasks = detect_tasks(&root);
        if self.selected_task_idx >= self.tasks.len() {
            self.selected_task_idx = 0;
        }
    }

    fn reload_expanded(&self, nodes: &mut [FileNode]) {
        for n in nodes.iter_mut() {
            if n.is_dir && self.expanded_dirs.contains(&n.path) {
                n.children = read_dir_children(&n.path);
                self.reload_expanded(&mut n.children);
            }
        }
    }

    fn open_file(&mut self, path: PathBuf, line: Option<usize>, cx: &mut Context<Self>) {
        self.diff_view = None;
        if let Some(pos) = self.tabs.iter().position(|t| t.path == path) {
            self.active_tab = Some(pos);
            if let Some(ln) = line {
                self.tabs[pos].cursor_line = ln.saturating_sub(1).min(self.tabs[pos].lines.len().saturating_sub(1));
                self.tabs[pos].cursor_col = 0;
            }
            self.focused = FocusedField::Editor;
            cx.notify();
            return;
        }
        let Ok(content) = fs::read_to_string(&path) else {
            self.set_toast("Cannot read file (binary or inaccessible)", cx);
            return;
        };
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("untitled").to_string();
        let mut tab = EditorTab::new(path, name, content);
        if let Some(ln) = line {
            tab.cursor_line = ln.saturating_sub(1).min(tab.lines.len().saturating_sub(1));
        }
        self.tabs.push(tab);
        self.active_tab = Some(self.tabs.len() - 1);
        self.focused = FocusedField::Editor;
        cx.notify();
    }

    fn close_tab(&mut self, idx: usize, cx: &mut Context<Self>) {
        if idx >= self.tabs.len() { return; }
        self.tabs.remove(idx);
        if self.tabs.is_empty() {
            self.active_tab = None;
            self.focused = FocusedField::None;
        } else if let Some(active) = self.active_tab {
            self.active_tab = Some(active.min(self.tabs.len() - 1));
        }
        cx.notify();
    }

    fn save_active_tab(&mut self, cx: &mut Context<Self>) {
        let Some(idx) = self.active_tab else { return };
        let path = self.tabs[idx].path.clone();
        let text = self.tabs[idx].full_text();
        match fs::write(&path, &text) {
            Ok(()) => {
                self.tabs[idx].mark_saved();
                if let Some(root) = self.project_root.clone() {
                    self.git = git_snapshot(&root);
                }
                let name = self.tabs[idx].name.clone();
                self.set_toast(format!("Saved {name}"), cx);
            }
            Err(e) => self.set_toast(format!("Save failed: {e}"), cx),
        }
    }

    fn is_ws_trusted(&self) -> bool {
        match &self.project_root {
            Some(r) => is_trusted(r, &self.state.trusted_workspaces),
            None => true,
        }
    }

    fn toggle_trust(&mut self, cx: &mut Context<Self>) {
        let Some(root) = self.project_root.clone() else { return };
        let s = root.to_string_lossy().to_string();
        if self.is_ws_trusted() {
            let low = s.replace('\\', "/").to_ascii_lowercase();
            self.state.trusted_workspaces.retain(|t| {
                let tl = t.replace('\\', "/").to_ascii_lowercase();
                tl != low && !low.starts_with(&format!("{tl}/"))
            });
            self.set_toast("Workspace set to Restricted Mode", cx);
        } else {
            self.state.trusted_workspaces.push(s);
            self.set_toast("Workspace trusted", cx);
        }
        save_state(&self.state);
    }

    fn switch_to_full_mode(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let exe_name = if cfg!(target_os = "windows") { "mcode.exe" } else { "mcode" };
        let mut cands = Vec::new();
        if let Ok(cur) = std::env::current_exe() {
            if let Some(dir) = cur.parent() {
                cands.push(dir.join(exe_name));
                if let Some(parent) = dir.parent() {
                    cands.push(parent.join(exe_name));
                }
                if let Some(root) = dir.ancestors().nth(4) {
                    cands.push(root.join("src-tauri").join("target").join("release").join(exe_name));
                }
            }
        }
        if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
            cands.push(local.join("MCode").join(exe_name));
            cands.push(local.join("Programs").join("MCode").join(exe_name));
        }
        let Some(full_exe) = cands.into_iter().find(|p| p.is_file()) else {
            self.set_toast("Full Mode executable (mcode.exe) not found", cx);
            return;
        };
        if let Err(e) = Command::new(&full_exe).spawn() {
            self.set_toast(format!("Failed launching Full Mode: {e}"), cx);
            return;
        }
        self.ext_host.stop();
        window.remove_window();
    }

    fn open_in_browser(&mut self, cx: &mut Context<Self>) {
        let url = if let Some(active) = self.active_tab {
            let p = &self.tabs[active].path;
            if p.extension().and_then(|e| e.to_str()) == Some("html") {
                format!("file:///{}", p.to_string_lossy().replace('\\', "/"))
            } else {
                "http://localhost:5173".to_string()
            }
        } else {
            "http://localhost:5173".to_string()
        };
        if let Err(e) = open::that(&url) {
            self.set_toast(format!("Browser open failed: {e}"), cx);
        } else {
            self.set_toast(format!("Opened {url}"), cx);
        }
    }

    fn create_entry(&mut self, cx: &mut Context<Self>) {
        let Some(is_dir) = self.creating_dir else { return };
        let Some(root) = self.project_root.clone() else { return };
        let name = self.new_entry_name.trim().to_string();
        if name.is_empty() {
            self.creating_dir = None;
            cx.notify();
            return;
        }
        let target = root.join(&name);
        let res = if is_dir {
            fs::create_dir_all(&target)
        } else {
            if let Some(p) = target.parent() { let _ = fs::create_dir_all(p); }
            fs::write(&target, "")
        };
        match res {
            Ok(()) => {
                self.new_entry_name.clear();
                self.creating_dir = None;
                self.refresh_workspace();
                if !is_dir {
                    self.open_file(target, None, cx);
                } else {
                    self.set_toast(format!("Created {name}"), cx);
                }
            }
            Err(e) => self.set_toast(format!("Create failed: {e}"), cx),
        }
    }

    fn run_command(&mut self, cmd_str: String, cx: &mut Context<Self>) {
        let trimmed = cmd_str.trim().to_string();
        if trimmed.is_empty() { return; }
        if !self.is_ws_trusted() {
            self.set_toast("Trust this workspace before running commands", cx);
            return;
        }
        self.bottom_open = true;
        self.bottom_tab = BottomTab::Terminal;
        let cwd = self.project_root.clone().unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
        {
            if let Ok(mut out) = self.term_output.lock() {
                if !out.is_empty() { out.push('\n'); }
                out.push_str(&format!("$ {trimmed}\n"));
            }
        }
        let out_arc = self.term_output.clone();
        let running = self.term_running.clone();
        running.store(true, Ordering::Relaxed);
        cx.notify();

        std::thread::spawn(move || {
            let mut cmd = if cfg!(windows) {
                let mut c = Command::new("cmd");
                c.args(["/C", &trimmed]);
                c
            } else {
                let mut c = Command::new("sh");
                c.args(["-c", &trimmed]);
                c
            };
            cmd.current_dir(&cwd).stdout(Stdio::piped()).stderr(Stdio::piped());
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x08000000);
            }
            match cmd.spawn() {
                Ok(mut child) => {
                    let h1 = child.stdout.take().map(|stdout| {
                        let b = out_arc.clone();
                        std::thread::spawn(move || {
                            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                                append_term(&b, &line);
                            }
                        })
                    });
                    let h2 = child.stderr.take().map(|stderr| {
                        let b = out_arc.clone();
                        std::thread::spawn(move || {
                            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                                append_term(&b, &line);
                            }
                        })
                    });
                    if let Some(h) = h1 { let _ = h.join(); }
                    if let Some(h) = h2 { let _ = h.join(); }
                    let code = child.wait().ok().and_then(|s| s.code()).unwrap_or(-1);
                    append_term(&out_arc, &format!("[exited with code {code}]"));
                }
                Err(e) => append_term(&out_arc, &format!("[spawn error] {e}")),
            }
            running.store(false, Ordering::Relaxed);
        });

        // Poll UI while command is actively running (zero polling once finished)
        cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(Duration::from_millis(120)).await;
                let still = this.update(cx, |app, cx| {
                    cx.notify();
                    app.term_running.load(Ordering::Relaxed)
                });
                match still {
                    Ok(true) => continue,
                    _ => break,
                }
            }
        })
        .detach();
    }

    fn on_key_down(&mut self, ev: &KeyDownEvent, _window: &mut Window, cx: &mut Context<Self>) {
        let ks = &ev.keystroke;
        let ctrl = ks.modifiers.control || ks.modifiers.platform;
        let key = ks.key.as_str();

        // Global IDE shortcuts
        if ctrl && !ks.modifiers.alt {
            match key {
                "p" | "P" => {
                    self.palette_open = !self.palette_open;
                    if self.palette_open {
                        self.palette_query.clear();
                        self.focused = FocusedField::Palette;
                    } else {
                        self.focused = FocusedField::None;
                    }
                    cx.notify();
                    return;
                }
                "s" | "S" => {
                    self.save_active_tab(cx);
                    return;
                }
                "f" | "F" => {
                    if self.active_tab.is_some() {
                        self.find_open = true;
                        self.focused = FocusedField::Find;
                        cx.notify();
                    }
                    return;
                }
                "b" | "B" => {
                    self.left_open = !self.left_open;
                    cx.notify();
                    return;
                }
                "`" => {
                    self.bottom_open = !self.bottom_open;
                    if self.bottom_open {
                        self.bottom_tab = BottomTab::Terminal;
                        self.focused = FocusedField::Terminal;
                    }
                    cx.notify();
                    return;
                }
                "," => {
                    self.settings_open = !self.settings_open;
                    cx.notify();
                    return;
                }
                "w" | "W" => {
                    if let Some(idx) = self.active_tab {
                        self.close_tab(idx, cx);
                    }
                    return;
                }
                "v" | "V" => {
                    if let Some(text) = cx.read_from_clipboard().and_then(|i| i.text()) {
                        self.insert_text_into_focused(&text, cx);
                    }
                    return;
                }
                "c" | "C" => {
                    if self.focused == FocusedField::Editor {
                        if let Some(tab) = self.active_tab.and_then(|i| self.tabs.get(i)) {
                            if let Some(line) = tab.lines.get(tab.cursor_line) {
                                cx.write_to_clipboard(ClipboardItem::new_string(line.clone()));
                                self.set_toast("Copied line", cx);
                            }
                        }
                    }
                    return;
                }
                _ => {}
            }
        }

        if key == "escape" {
            self.palette_open = false;
            self.settings_open = false;
            self.open_menu = None;
            self.run_menu_open = false;
            self.find_open = false;
            self.creating_dir = None;
            if self.active_tab.is_some() {
                self.focused = FocusedField::Editor;
            }
            cx.notify();
            return;
        }

        match self.focused {
            FocusedField::None => {}
            FocusedField::Palette => {
                edit_singleline(&mut self.palette_query, ev);
                cx.notify();
            }
            FocusedField::Find => {
                edit_singleline(&mut self.find_query, ev);
                cx.notify();
            }
            FocusedField::Commit => {
                edit_singleline(&mut self.commit_msg, ev);
                cx.notify();
            }
            FocusedField::NewEntry => {
                if key == "enter" {
                    self.create_entry(cx);
                } else {
                    edit_singleline(&mut self.new_entry_name, ev);
                    cx.notify();
                }
            }
            FocusedField::Search => {
                if key == "enter" {
                    if let Some(root) = &self.project_root {
                        self.search_hits = search_workspace(root, &self.search_query, 120);
                    }
                    cx.notify();
                } else {
                    edit_singleline(&mut self.search_query, ev);
                    cx.notify();
                }
            }
            FocusedField::Terminal => {
                if key == "enter" {
                    let cmd = std::mem::take(&mut self.term_cmd);
                    self.run_command(cmd, cx);
                } else {
                    edit_singleline(&mut self.term_cmd, ev);
                    cx.notify();
                }
            }
            FocusedField::Editor => {
                let Some(idx) = self.active_tab else { return };
                let tab = &mut self.tabs[idx];
                match key {
                    "up" => {
                        tab.cursor_line = tab.cursor_line.saturating_sub(1);
                        let max_c = tab.lines[tab.cursor_line].chars().count();
                        tab.cursor_col = tab.cursor_col.min(max_c);
                    }
                    "down" => {
                        if tab.cursor_line + 1 < tab.lines.len() {
                            tab.cursor_line += 1;
                            let max_c = tab.lines[tab.cursor_line].chars().count();
                            tab.cursor_col = tab.cursor_col.min(max_c);
                        }
                    }
                    "left" => {
                        if tab.cursor_col > 0 {
                            tab.cursor_col -= 1;
                        } else if tab.cursor_line > 0 {
                            tab.cursor_line -= 1;
                            tab.cursor_col = tab.lines[tab.cursor_line].chars().count();
                        }
                    }
                    "right" => {
                        let max_c = tab.lines[tab.cursor_line].chars().count();
                        if tab.cursor_col < max_c {
                            tab.cursor_col += 1;
                        } else if tab.cursor_line + 1 < tab.lines.len() {
                            tab.cursor_line += 1;
                            tab.cursor_col = 0;
                        }
                    }
                    "home" => tab.cursor_col = 0,
                    "end" => tab.cursor_col = tab.lines[tab.cursor_line].chars().count(),
                    "backspace" => {
                        if tab.cursor_col > 0 {
                            let line = &mut tab.lines[tab.cursor_line];
                            let b0 = char_to_byte(line, tab.cursor_col - 1);
                            let b1 = char_to_byte(line, tab.cursor_col);
                            line.replace_range(b0..b1, "");
                            tab.cursor_col -= 1;
                            tab.sync_dirty();
                        } else if tab.cursor_line > 0 {
                            let cur = tab.lines.remove(tab.cursor_line);
                            tab.cursor_line -= 1;
                            tab.cursor_col = tab.lines[tab.cursor_line].chars().count();
                            tab.lines[tab.cursor_line].push_str(&cur);
                            tab.sync_dirty();
                        }
                    }
                    "delete" => {
                        let max_c = tab.lines[tab.cursor_line].chars().count();
                        if tab.cursor_col < max_c {
                            let line = &mut tab.lines[tab.cursor_line];
                            let b0 = char_to_byte(line, tab.cursor_col);
                            let b1 = char_to_byte(line, tab.cursor_col + 1);
                            line.replace_range(b0..b1, "");
                            tab.sync_dirty();
                        } else if tab.cursor_line + 1 < tab.lines.len() {
                            let next = tab.lines.remove(tab.cursor_line + 1);
                            tab.lines[tab.cursor_line].push_str(&next);
                            tab.sync_dirty();
                        }
                    }
                    "enter" => {
                        let line = &mut tab.lines[tab.cursor_line];
                        let byte = char_to_byte(line, tab.cursor_col);
                        let rest = line.split_off(byte);
                        tab.cursor_line += 1;
                        tab.lines.insert(tab.cursor_line, rest);
                        tab.cursor_col = 0;
                        tab.sync_dirty();
                    }
                    "tab" => {
                        let spaces = " ".repeat(self.state.tab_size);
                        let line = &mut tab.lines[tab.cursor_line];
                        let byte = char_to_byte(line, tab.cursor_col);
                        line.insert_str(byte, &spaces);
                        tab.cursor_col += self.state.tab_size;
                        tab.sync_dirty();
                    }
                    _ => {
                        if let Some(ch) = printable_from_event(ev) {
                            let line = &mut tab.lines[tab.cursor_line];
                            let byte = char_to_byte(line, tab.cursor_col);
                            line.insert_str(byte, &ch);
                            tab.cursor_col += ch.chars().count();
                            tab.sync_dirty();
                        }
                    }
                }
                cx.notify();
            }
        }
    }

    fn insert_text_into_focused(&mut self, text: &str, cx: &mut Context<Self>) {
        let clean = text.replace("\r\n", "\n");
        match self.focused {
            FocusedField::Palette => self.palette_query.push_str(&clean.replace('\n', "")),
            FocusedField::Find => self.find_query.push_str(&clean.replace('\n', "")),
            FocusedField::Search => self.search_query.push_str(&clean.replace('\n', "")),
            FocusedField::Terminal => self.term_cmd.push_str(&clean.replace('\n', "")),
            FocusedField::Commit => self.commit_msg.push_str(&clean.replace('\n', "")),
            FocusedField::NewEntry => self.new_entry_name.push_str(&clean.replace('\n', "")),
            FocusedField::Editor => {
                if let Some(tab) = self.active_tab.and_then(|i| self.tabs.get_mut(i)) {
                    let parts: Vec<&str> = clean.split('\n').collect();
                    if parts.len() == 1 {
                        let line = &mut tab.lines[tab.cursor_line];
                        let b = char_to_byte(line, tab.cursor_col);
                        line.insert_str(b, parts[0]);
                        tab.cursor_col += parts[0].chars().count();
                    } else {
                        let line = &mut tab.lines[tab.cursor_line];
                        let b = char_to_byte(line, tab.cursor_col);
                        let tail = line.split_off(b);
                        line.push_str(parts[0]);
                        for mid in &parts[1..parts.len() - 1] {
                            tab.cursor_line += 1;
                            tab.lines.insert(tab.cursor_line, (*mid).to_string());
                        }
                        let last = parts[parts.len() - 1];
                        tab.cursor_line += 1;
                        tab.cursor_col = last.chars().count();
                        tab.lines.insert(tab.cursor_line, format!("{last}{tail}"));
                    }
                    tab.sync_dirty();
                }
            }
            FocusedField::None => {}
        }
        cx.notify();
    }

    // ---------- Rendering Helpers ----------

    fn render_logo(&self, t: &MCodeTheme, size_px: f32) -> impl IntoElement {
        let bg = lerp_hsla(t.base, t.accent, 0.16);
        let light_dot = lerp_hsla(t.accent, gpui::white(), 0.55);
        let dark_bar = lerp_hsla(t.accent, gpui::black(), 0.38);
        let r = (size_px * 0.22).round().max(3.0);
        div()
            .relative()
            .size(px(size_px))
            .rounded(px(r))
            .bg(bg)
            .flex_none()
            .child(svg().path("logo/dots.svg").absolute().inset_0().size_full().text_color(light_dot))
            .child(svg().path("logo/bar1.svg").absolute().inset_0().size_full().text_color(t.accent))
            .child(svg().path("logo/bar2.svg").absolute().inset_0().size_full().text_color(dark_bar))
    }

    fn render_titlebar(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        let ws_label = self
            .project_root
            .as_ref()
            .and_then(|p| p.file_name().and_then(|n| n.to_str()))
            .unwrap_or("Open folder")
            .to_string();
        let run_label = self
            .tasks
            .get(self.selected_task_idx)
            .map(|tk| tk.label.clone())
            .unwrap_or_else(|| "Run".into());

        let menus = ["File", "Edit", "View", "Go", "Run", "Terminal", "Help"];

        div()
            .h(px(40.))
            .w_full()
            .flex()
            .items_center()
            .justify_between()
            .bg(t.shell)
            .border_b_1()
            .border_color(t.border)
            .on_mouse_down(MouseButton::Left, |_, window, _| {
                window.start_window_move();
            })
            // Left: Brand + menus + workspace pill
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .pl(px(12.))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .pr(px(8.))
                            .child(self.render_logo(t, 18.))
                            .child(
                                div()
                                    .text_size(px(13.))
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .text_color(t.text_primary)
                                    .child("MCode"),
                            ),
                    )
                    .child(div().w(px(1.)).h(px(15.)).bg(t.border).mr(px(4.)))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(1.))
                            .children(menus.into_iter().map(|name| {
                                let is_open = self.open_menu == Some(name);
                                div()
                                    .id(SharedString::from(format!("menu-{name}")))
                                    .h(px(26.))
                                    .px(px(8.))
                                    .rounded(px(6.))
                                    .flex()
                                    .items_center()
                                    .text_size(px(12.))
                                    .text_color(if is_open { t.text_primary } else { t.text_secondary })
                                    .bg(if is_open { t.elevated } else { rgba(0x00000000).into() })
                                    .hover(|s| s.bg(t.hover).text_color(t.text_primary))
                                    .cursor_pointer()
                                    .child(name)
                                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                                    .on_click(cx.listener(move |app, _, _, cx| {
                                        app.open_menu = if app.open_menu == Some(name) { None } else { Some(name) };
                                        app.run_menu_open = false;
                                        cx.notify();
                                    }))
                            })),
                    )
                    .child(
                        div()
                            .id("ws-pill")
                            .ml(px(8.))
                            .h(px(26.))
                            .px(px(10.))
                            .rounded(px(8.))
                            .border_1()
                            .border_color(t.border)
                            .bg(lerp_hsla(t.shell, t.card, 0.55))
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .text_size(px(11.8))
                            .text_color(t.text_secondary)
                            .hover(|s| s.bg(t.hover).border_color(t.border_strong).text_color(t.text_primary))
                            .cursor_pointer()
                            .child(svg().path("icons/folder-plus.svg").size(px(13.)).text_color(t.text_muted))
                            .child(ws_label)
                            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                            .on_click(cx.listener(|app, _, _, cx| app.pick_folder(cx))),
                    ),
            )
            // Center: Search pill
            .child(
                div()
                    .id("hdr-search")
                    .w(px(360.))
                    .h(px(26.))
                    .px(px(10.))
                    .rounded(px(8.))
                    .border_1()
                    .border_color(t.border)
                    .bg(lerp_hsla(t.shell, t.base, 0.7))
                    .flex()
                    .items_center()
                    .justify_between()
                    .hover(|s| s.bg(t.hover).border_color(t.border_strong))
                    .cursor_pointer()
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .on_click(cx.listener(|app, _, _, cx| {
                        app.palette_open = true;
                        app.palette_query.clear();
                        app.focused = FocusedField::Palette;
                        cx.notify();
                    }))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(7.))
                            .child(svg().path("icons/search.svg").size(px(12.5)).text_color(t.text_muted))
                            .child(div().text_size(px(11.8)).text_color(t.text_muted).child("Search files or commands")),
                    )
                    .child(keycap("Ctrl+P", t)),
            )
            // Right: Run split pill, Browser, panel icons, window controls
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    // Run split pill
                    .child(
                        div()
                            .h(px(26.))
                            .rounded(px(8.))
                            .border_1()
                            .border_color(t.accent_border)
                            .bg(t.accent_soft)
                            .flex()
                            .items_center()
                            .overflow_hidden()
                            .child(
                                div()
                                    .id("hdr-run-play")
                                    .h_full()
                                    .px(px(9.))
                                    .flex()
                                    .items_center()
                                    .gap(px(5.))
                                    .text_size(px(11.5))
                                    .font_weight(FontWeight::MEDIUM)
                                    .text_color(t.accent)
                                    .hover(|s| s.bg(rgba(0xffffff1a)))
                                    .cursor_pointer()
                                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                                    .on_click(cx.listener(|app, _, _, cx| {
                                        if let Some(cmd) = app.tasks.get(app.selected_task_idx).map(|tk| tk.command.clone()) {
                                            app.run_command(cmd, cx);
                                        } else {
                                            app.run_menu_open = !app.run_menu_open;
                                            cx.notify();
                                        }
                                    }))
                                    .child(svg().path("icons/play.svg").size(px(10.5)).text_color(t.accent))
                                    .child(run_label),
                            )
                            .child(div().w(px(1.)).h_full().bg(t.accent_border))
                            .child(
                                div()
                                    .id("hdr-run-drop")
                                    .h_full()
                                    .px(px(6.))
                                    .flex()
                                    .items_center()
                                    .hover(|s| s.bg(rgba(0xffffff1a)))
                                    .cursor_pointer()
                                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                                    .on_click(cx.listener(|app, _, _, cx| {
                                        app.run_menu_open = !app.run_menu_open;
                                        app.open_menu = None;
                                        cx.notify();
                                    }))
                                    .child(svg().path("icons/chevron-down.svg").size(px(10.)).text_color(t.accent)),
                            ),
                    )
                    // Switch back to full Tauri WebView2 mode
                    .child(
                        div()
                            .id("hdr-full-mode")
                            .h(px(26.))
                            .px(px(9.))
                            .rounded(px(8.))
                            .border_1()
                            .border_color(t.border)
                            .bg(lerp_hsla(t.shell, t.card, 0.55))
                            .flex()
                            .items_center()
                            .gap(px(5.))
                            .text_size(px(11.5))
                            .text_color(t.text_secondary)
                            .hover(|s| s.bg(t.hover).text_color(t.text_primary))
                            .cursor_pointer()
                            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                            .on_click(cx.listener(|app, _, window, cx| app.switch_to_full_mode(window, cx)))
                            .child(svg().path("icons/sparkle.svg").size(px(12.)).text_color(t.accent))
                            .child("Full Mode"),
                    )
                    // Browser button
                    .child(
                        div()
                            .id("hdr-browser")
                            .h(px(26.))
                            .px(px(9.))
                            .rounded(px(8.))
                            .border_1()
                            .border_color(t.border)
                            .bg(lerp_hsla(t.shell, t.card, 0.55))
                            .flex()
                            .items_center()
                            .gap(px(5.))
                            .text_size(px(11.5))
                            .text_color(t.text_secondary)
                            .hover(|s| s.bg(t.hover).text_color(t.text_primary))
                            .cursor_pointer()
                            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                            .on_click(cx.listener(|app, _, _, cx| app.open_in_browser(cx)))
                            .child(svg().path("icons/globe.svg").size(px(12.5)).text_color(t.text_muted))
                            .child("Browser"),
                    )
                    .child(div().w(px(1.)).h(px(15.)).bg(t.border).mx(px(2.)))
                    // Sidebar / Terminal icon toggles
                    .child(hdr_icon_btn("hdr-sb", "icons/sidebar.svg", self.left_open, t, cx.listener(|app, _, _, cx| {
                        app.left_open = !app.left_open;
                        cx.notify();
                    })))
                    .child(hdr_icon_btn("hdr-tm", "icons/terminal.svg", self.bottom_open, t, cx.listener(|app, _, _, cx| {
                        app.bottom_open = !app.bottom_open;
                        cx.notify();
                    })))
                    // Window controls
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .ml(px(4.))
                            .child(win_ctrl_btn("wc-min", "icons/min.svg", false, t, |window, _| window.minimize_window()))
                            .child(win_ctrl_btn("wc-max", "icons/max.svg", false, t, |window, _| window.zoom_window()))
                            .child(win_ctrl_btn("wc-cls", "icons/close.svg", true, t, |window, _| window.remove_window())),
                    ),
            )
    }

    fn render_activity_rail(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        let git_count = self.git.changes.len();
        let ext_count = self.ext_host.catalog.len();
        div()
            .w(px(52.))
            .h_full()
            .flex_none()
            .flex()
            .flex_col()
            .justify_between()
            .items_center()
            .py(px(10.))
            .bg(t.rail)
            .border_r_1()
            .border_color(t.border)
            .child(
                div()
                    .flex()
                    .flex_col()
                    .items_center()
                    .gap(px(4.))
                    .child(rail_btn("rail-exp", "icons/files.svg", self.left_open && self.left_tab == LeftTab::Explorer, None, t, cx.listener(|app, _, _, cx| {
                        if app.left_open && app.left_tab == LeftTab::Explorer { app.left_open = false; } else { app.left_open = true; app.left_tab = LeftTab::Explorer; }
                        cx.notify();
                    })))
                    .child(rail_btn("rail-srch", "icons/search.svg", self.left_open && self.left_tab == LeftTab::Search, None, t, cx.listener(|app, _, _, cx| {
                        if app.left_open && app.left_tab == LeftTab::Search { app.left_open = false; } else { app.left_open = true; app.left_tab = LeftTab::Search; }
                        cx.notify();
                    })))
                    .child(rail_btn("rail-git", "icons/git-branch.svg", self.left_open && self.left_tab == LeftTab::Git, if git_count > 0 { Some(git_count) } else { None }, t, cx.listener(|app, _, _, cx| {
                        if app.left_open && app.left_tab == LeftTab::Git { app.left_open = false; } else { app.left_open = true; app.left_tab = LeftTab::Git; }
                        cx.notify();
                    })))
                    .child(rail_btn("rail-plg", "icons/plugins.svg", self.left_open && self.left_tab == LeftTab::Plugins, if ext_count > 0 { Some(ext_count) } else { None }, t, cx.listener(|app, _, _, cx| {
                        if app.left_open && app.left_tab == LeftTab::Plugins { app.left_open = false; } else { app.left_open = true; app.left_tab = LeftTab::Plugins; }
                        cx.notify();
                    })))
                    .child(rail_btn("rail-trm", "icons/terminal.svg", self.bottom_open, None, t, cx.listener(|app, _, _, cx| {
                        app.bottom_open = !app.bottom_open;
                        if app.bottom_open { app.bottom_tab = BottomTab::Terminal; app.focused = FocusedField::Terminal; }
                        cx.notify();
                    }))),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .items_center()
                    .gap(px(6.))
                    .child(div().w(px(24.)).h(px(1.)).bg(t.border))
                    .child(rail_btn("rail-set", "icons/sliders.svg", self.settings_open, None, t, cx.listener(|app, _, _, cx| {
                        app.settings_open = !app.settings_open;
                        cx.notify();
                    }))),
            )
    }

    fn render_sidebar(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .w(px(256.))
            .h_full()
            .flex_none()
            .flex()
            .flex_col()
            .bg(t.sidebar)
            .border_r_1()
            .border_color(t.border)
            .p(px(12.))
            .child(match self.left_tab {
                LeftTab::Explorer => self.render_explorer(t, cx).into_any_element(),
                LeftTab::Search => self.render_search(t, cx).into_any_element(),
                LeftTab::Git => self.render_git(t, cx).into_any_element(),
                LeftTab::Plugins => self.render_plugins(t, cx).into_any_element(),
            })
    }

    fn render_explorer(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        let active_path = self.active_tab.and_then(|i| self.tabs.get(i)).map(|tab| tab.path.clone());
        let mut flat = Vec::new();
        flatten_tree(&self.file_tree, &self.expanded_dirs, 0, &mut flat);

        div()
            .flex()
            .flex_col()
            .size_full()
            .gap(px(8.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .pb(px(6.))
                    .border_b_1()
                    .border_color(t.border)
                    .child(div().text_size(px(10.5)).font_weight(FontWeight::SEMIBOLD).text_color(t.text_muted).child("EXPLORER"))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(2.))
                            .when(self.project_root.is_some(), |d| {
                                d.child(small_icon_btn("exp-nf", "icons/file-plus.svg", t, cx.listener(|app, _, _, cx| {
                                    app.creating_dir = Some(false);
                                    app.new_entry_name.clear();
                                    app.focused = FocusedField::NewEntry;
                                    cx.notify();
                                })))
                                .child(small_icon_btn("exp-nd", "icons/folder-plus.svg", t, cx.listener(|app, _, _, cx| {
                                    app.creating_dir = Some(true);
                                    app.new_entry_name.clear();
                                    app.focused = FocusedField::NewEntry;
                                    cx.notify();
                                })))
                            })
                            .child(small_icon_btn("exp-ref", "icons/refresh.svg", t, cx.listener(|app, _, _, cx| {
                                app.refresh_workspace();
                                cx.notify();
                            }))),
                    ),
            )
            .when_some(self.creating_dir, |d, is_dir| {
                d.child(
                    div()
                        .id("new-entry-box")
                        .px(px(8.))
                        .py(px(5.))
                        .rounded(px(7.))
                        .border_1()
                        .border_color(t.accent_border)
                        .bg(t.base)
                        .text_size(px(12.))
                        .text_color(if self.new_entry_name.is_empty() { t.text_muted } else { t.text_primary })
                        .child(if self.new_entry_name.is_empty() {
                            if is_dir { "folder/name + Enter".to_string() } else { "file.rs + Enter".to_string() }
                        } else {
                            self.new_entry_name.clone()
                        })
                        .on_click(cx.listener(|app, _, _, cx| { app.focused = FocusedField::NewEntry; cx.notify(); })),
                )
            })
            .child(if self.project_root.is_none() {
                div()
                    .flex()
                    .flex_col()
                    .gap(px(10.))
                    .pt(px(8.))
                    .child(div().text_size(px(12.5)).text_color(t.text_muted).child("No folder open."))
                    .child(white_primary_btn("exp-open-btn", "Open Folder", t, cx.listener(|app, _, _, cx| app.pick_folder(cx))))
                    .into_any_element()
            } else {
                div()
                    .id("exp-scroll")
                    .flex_1()
                    .overflow_y_scroll()
                    .flex()
                    .flex_col()
                    .gap(px(1.))
                    .children(flat.into_iter().enumerate().map(|(i, (node, depth))| {
                        let is_exp = self.expanded_dirs.contains(&node.path);
                        let is_act = !node.is_dir && active_path.as_ref() == Some(&node.path);
                        let path = node.path.clone();
                        let is_dir = node.is_dir;
                        div()
                            .id(("tree", i))
                            .h(px(24.))
                            .pl(px(8.0 + depth as f32 * 14.0))
                            .pr(px(8.))
                            .rounded(px(6.))
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .bg(if is_act { t.accent_soft } else { rgba(0x00000000).into() })
                            .hover(|s| s.bg(if is_act { t.accent_soft } else { t.hover }))
                            .cursor_pointer()
                            .when(is_dir, |d| {
                                d.child(svg().path(if is_exp { "icons/chevron-down.svg" } else { "icons/chevron-right.svg" }).size(px(10.5)).text_color(t.text_muted))
                                    .child(svg().path("icons/folder-open.svg").size(px(13.)).text_color(if is_exp { t.accent } else { t.text_muted }))
                            })
                            .when(!is_dir, |d| {
                                d.child(div().w(px(10.5)))
                                    .child(svg().path("icons/file-code.svg").size(px(13.)).text_color(if is_act { t.accent } else { t.text_muted }))
                            })
                            .child(
                                div()
                                    .text_size(px(12.2))
                                    .text_color(if is_act || is_dir { t.text_primary } else { t.text_secondary })
                                    .truncate()
                                    .child(node.name),
                            )
                            .on_click(cx.listener(move |app, _, _, cx| {
                                if is_dir {
                                    if !app.expanded_dirs.remove(&path) {
                                        app.expanded_dirs.insert(path.clone());
                                    }
                                    let mut nodes = app.file_tree.clone();
                                    app.reload_expanded(&mut nodes);
                                    app.file_tree = nodes;
                                    cx.notify();
                                } else {
                                    app.open_file(path.clone(), None, cx);
                                }
                            }))
                    }))
                    .into_any_element()
            })
    }

    fn render_search(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .flex()
            .flex_col()
            .size_full()
            .gap(px(8.))
            .child(
                div()
                    .pb(px(6.))
                    .border_b_1()
                    .border_color(t.border)
                    .text_size(px(10.5))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(t.text_muted)
                    .child("SEARCH"),
            )
            .child(
                div()
                    .id("srch-input")
                    .px(px(9.))
                    .py(px(6.))
                    .rounded(px(8.))
                    .border_1()
                    .border_color(if self.focused == FocusedField::Search { t.accent_border } else { t.border })
                    .bg(t.base)
                    .flex()
                    .items_center()
                    .gap(px(7.))
                    .cursor_text()
                    .on_click(cx.listener(|app, _, _, cx| { app.focused = FocusedField::Search; cx.notify(); }))
                    .child(svg().path("icons/search.svg").size(px(12.5)).text_color(t.text_muted))
                    .child(
                        div()
                            .flex_1()
                            .text_size(px(12.))
                            .text_color(if self.search_query.is_empty() { t.text_muted } else { t.text_primary })
                            .child(if self.search_query.is_empty() { "Search + Enter…".to_string() } else { self.search_query.clone() }),
                    ),
            )
            .child(div().text_size(px(11.)).text_color(t.text_muted).child(format!("{} results", self.search_hits.len())))
            .child(
                div()
                    .id("srch-scroll")
                    .flex_1()
                    .overflow_y_scroll()
                    .flex()
                    .flex_col()
                    .gap(px(5.))
                    .children(self.search_hits.iter().enumerate().map(|(i, h)| {
                        let p = h.path.clone();
                        let ln = h.line;
                        div()
                            .id(("hit", i))
                            .p(px(8.))
                            .rounded(px(8.))
                            .border_1()
                            .border_color(t.border)
                            .bg(t.card)
                            .hover(|s| s.bg(t.elevated).border_color(t.border_strong))
                            .cursor_pointer()
                            .flex()
                            .flex_col()
                            .gap(px(2.))
                            .child(div().text_size(px(11.2)).font_weight(FontWeight::MEDIUM).text_color(t.accent).child(format!("{}:{}", h.rel, h.line)))
                            .child(div().text_size(px(10.8)).font_family("Cascadia Mono").text_color(t.text_muted).truncate().child(h.preview.clone()))
                            .on_click(cx.listener(move |app, _, _, cx| app.open_file(p.clone(), Some(ln), cx)))
                    })),
            )
    }

    fn render_git(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .flex()
            .flex_col()
            .size_full()
            .gap(px(8.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .pb(px(6.))
                    .border_b_1()
                    .border_color(t.border)
                    .child(div().text_size(px(10.5)).font_weight(FontWeight::SEMIBOLD).text_color(t.text_muted).child("SOURCE CONTROL"))
                    .child(small_icon_btn("git-ref", "icons/refresh.svg", t, cx.listener(|app, _, _, cx| {
                        if let Some(root) = app.project_root.clone() { app.git = git_snapshot(&root); }
                        cx.notify();
                    }))),
            )
            .child(if !self.git.is_repo {
                div().text_size(px(12.5)).text_color(t.text_muted).child("Not a Git repository.").into_any_element()
            } else {
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .gap(px(8.))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .child(svg().path("icons/git-branch.svg").size(px(13.)).text_color(t.accent))
                            .child(div().text_size(px(12.)).font_weight(FontWeight::MEDIUM).text_color(t.accent).child(self.git.branch.clone())),
                    )
                    .child(
                        div()
                            .id("git-msg")
                            .px(px(9.))
                            .py(px(6.))
                            .rounded(px(8.))
                            .border_1()
                            .border_color(if self.focused == FocusedField::Commit { t.accent_border } else { t.border })
                            .bg(t.base)
                            .text_size(px(12.))
                            .text_color(if self.commit_msg.is_empty() { t.text_muted } else { t.text_primary })
                            .cursor_text()
                            .on_click(cx.listener(|app, _, _, cx| { app.focused = FocusedField::Commit; cx.notify(); }))
                            .child(if self.commit_msg.is_empty() { "Commit message…".to_string() } else { self.commit_msg.clone() }),
                    )
                    .child(
                        div()
                            .flex()
                            .gap(px(6.))
                            .child(secondary_btn("git-stage", "Stage All", None, t, cx.listener(|app, _, _, cx| {
                                if let Some(root) = app.project_root.clone() {
                                    match git_stage_all(&root) {
                                        Ok(()) => { app.git = git_snapshot(&root); app.set_toast("Staged all changes", cx); }
                                        Err(e) => app.set_toast(e, cx),
                                    }
                                }
                            })))
                            .child(white_primary_btn("git-commit", "Commit", t, cx.listener(|app, _, _, cx| {
                                if app.commit_msg.trim().is_empty() { return; }
                                if let Some(root) = app.project_root.clone() {
                                    match git_commit(&root, app.commit_msg.trim()) {
                                        Ok(m) => {
                                            app.commit_msg.clear();
                                            app.git = git_snapshot(&root);
                                            app.set_toast(if m.is_empty() { "Committed".into() } else { m }, cx);
                                        }
                                        Err(e) => app.set_toast(e, cx),
                                    }
                                }
                            }))),
                    )
                    .child(
                        div()
                            .id("git-scroll")
                            .flex_1()
                            .overflow_y_scroll()
                            .flex()
                            .flex_col()
                            .gap(px(2.))
                            .children(self.git.changes.iter().enumerate().map(|(i, ch)| {
                                let sc = if ch.status.contains('M') { t.warning } else if ch.status.contains('?') || ch.status.contains('A') { t.positive } else { t.negative };
                                let rel = ch.rel_path.clone();
                                div()
                                    .id(("gch", i))
                                    .h(px(24.))
                                    .px(px(6.))
                                    .rounded(px(6.))
                                    .hover(|s| s.bg(t.hover))
                                    .cursor_pointer()
                                    .flex()
                                    .items_center()
                                    .gap(px(8.))
                                    .child(div().w(px(18.)).font_family("Cascadia Mono").text_size(px(10.5)).text_color(sc).child(ch.status.clone()))
                                    .child(div().text_size(px(11.8)).text_color(t.text_primary).truncate().child(ch.rel_path.clone()))
                                    .on_click(cx.listener(move |app, _, _, cx| {
                                        if let Some(root) = &app.project_root {
                                            app.diff_view = Some((rel.clone(), git_diff(root, Some(&rel))));
                                            cx.notify();
                                        }
                                    }))
                            })),
                    )
                    .into_any_element()
            })
    }

    fn render_plugins(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        let running = self.ext_host.runtime_label.is_some();
        let status = match &self.ext_host.runtime_label {
            Some(rt) => format!("JS Host: {rt}"),
            None => "JS Host: idle (0 MB)".to_string(),
        };
        div()
            .flex()
            .flex_col()
            .size_full()
            .gap(px(8.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .pb(px(6.))
                    .border_b_1()
                    .border_color(t.border)
                    .child(div().text_size(px(10.5)).font_weight(FontWeight::SEMIBOLD).text_color(t.text_muted).child("PLUGINS"))
                    .child(small_icon_btn("pl-ref", "icons/refresh.svg", t, cx.listener(|app, _, _, cx| {
                        app.ext_host.scan();
                        cx.notify();
                    }))),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .child(div().size(px(7.)).rounded_full().bg(if running { t.positive } else { t.text_muted }))
                    .child(div().text_size(px(11.5)).text_color(if running { t.positive } else { t.text_muted }).child(status)),
            )
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap(px(6.))
                    .child(white_primary_btn("pl-start", "Activate Host", t, cx.listener(|app, _, _, cx| {
                        let ws = app.project_root.as_ref().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
                        app.ext_host.activate_code_extensions(&ws);
                        app.bottom_open = true;
                        app.bottom_tab = BottomTab::Output;
                        cx.notify();
                    })))
                    .child(secondary_btn("pl-import", "Import VSC", None, t, cx.listener(|app, _, _, cx| {
                        match app.ext_host.import_from_vscode() {
                            Ok((imp, skip, fail)) => {
                                app.set_toast(format!("VS Code import: {imp} added · {skip} skipped · {fail} failed"), cx);
                            }
                            Err(e) => app.set_toast(e, cx),
                        }
                    })))
                    .child(secondary_btn("pl-stop", "Stop", None, t, cx.listener(|app, _, _, cx| {
                        app.ext_host.stop();
                        app.set_toast("Extension host stopped", cx);
                    }))),
            )
            .child(
                div()
                    .id("pl-scroll")
                    .flex_1()
                    .overflow_y_scroll()
                    .flex()
                    .flex_col()
                    .gap(px(6.))
                    .children(self.ext_host.catalog.iter().enumerate().map(|(i, ext)| {
                        let id = ext.id.clone();
                        let enabled = ext.enabled;
                        div()
                            .id(("ext", i))
                            .p(px(10.))
                            .rounded(px(10.))
                            .border_1()
                            .border_color(t.border)
                            .bg(t.card)
                            .flex()
                            .flex_col()
                            .gap(px(3.))
                            .cursor_pointer()
                            .hover(|s| s.border_color(t.border_strong))
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .justify_between()
                                    .child(div().text_size(px(12.2)).font_weight(FontWeight::SEMIBOLD).text_color(t.text_primary).child(ext.display_name.clone()))
                                    .child(
                                        div()
                                            .size(px(14.))
                                            .rounded(px(4.))
                                            .border_1()
                                            .border_color(if enabled { t.accent } else { t.border_strong })
                                            .bg(if enabled { t.accent_soft } else { rgba(0x00000000).into() })
                                            .flex()
                                            .items_center()
                                            .justify_center()
                                            .when(enabled, |d| d.child(svg().path("icons/check.svg").size(px(10.)).text_color(t.accent))),
                                    ),
                            )
                            .child(div().text_size(px(11.)).text_color(t.text_muted).child(format!("v{} · {}", ext.version, ext.summary)))
                            .on_click(cx.listener(move |app, _, _, cx| {
                                if let Some(item) = app.ext_host.catalog.iter_mut().find(|e| e.id == id) {
                                    item.enabled = !item.enabled;
                                    if item.enabled { app.ext_host.disabled_ids.remove(&id); } else { app.ext_host.disabled_ids.insert(id.clone()); }
                                }
                                cx.notify();
                            }))
                    })),
            )
    }

    fn render_welcome(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        let recents: Vec<String> = self.state.recent_projects.iter().take(4).cloned().collect();
        let ext_count = self.ext_host.catalog.len();
        let glow = |w: f32, h: f32, alpha: f32| {
            let mut c = t.accent;
            c.a = alpha;
            div()
                .absolute()
                .w(px(w))
                .h(px(h))
                .rounded_full()
                .bg(c)
        };

        div()
            .relative()
            .flex_1()
            .size_full()
            .bg(t.base)
            .overflow_hidden()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            // Subtle atmospheric radial accent glow behind hero (layered DX11 alpha quads)
            .child(
                div()
                    .absolute()
                    .inset_0()
                    .flex()
                    .items_center()
                    .justify_center()
                    .pb(px(190.))
                    .child(
                        div()
                            .relative()
                            .flex()
                            .items_center()
                            .justify_center()
                            .child(glow(920., 540., if t.is_light { 0.02 } else { 0.032 }))
                            .child(glow(680., 400., if t.is_light { 0.02 } else { 0.035 }))
                            .child(glow(460., 280., if t.is_light { 0.025 } else { 0.038 }))
                            .child(glow(260., 160., if t.is_light { 0.025 } else { 0.042 })),
                    ),
            )
            // Centered content column (max 680px)
            .child(
                div()
                    .relative()
                    .w(px(680.))
                    .flex()
                    .flex_col()
                    .items_center()
                    .gap(px(24.))
                    // Hero block
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .items_center()
                            .gap(px(10.))
                            .child(
                                div()
                                    .size(px(56.))
                                    .rounded(px(16.))
                                    .bg(t.card)
                                    .border_1()
                                    .border_color(t.border)
                                    .shadow_md()
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .child(self.render_logo(t, 30.)),
                            )
                            .child(
                                div()
                                    .pt(px(4.))
                                    .text_size(px(28.))
                                    .font_weight(FontWeight::BOLD)
                                    .text_color(t.text_primary)
                                    .child("Welcome back."),
                            )
                            .child(
                                div()
                                    .text_size(px(13.))
                                    .text_color(t.text_muted)
                                    .child("Open a project folder to get started."),
                            ),
                    )
                    // Main glass card
                    .child(
                        div()
                            .relative()
                            .w_full()
                            .rounded(px(14.))
                            .border_1()
                            .border_color(t.border)
                            .bg(t.card)
                            .shadow_lg()
                            .overflow_hidden()
                            .flex()
                            .flex_col()
                            // Subtle top accent shimmer hairline
                            .child(
                                div()
                                    .w_full()
                                    .h(px(1.))
                                    .flex()
                                    .justify_center()
                                    .child(div().w(px(180.)).h_full().bg(t.accent).opacity(0.18))
                                    .child(div().w(px(200.)).h_full().bg(t.accent).opacity(0.5))
                                    .child(div().w(px(180.)).h_full().bg(t.accent).opacity(0.18)),
                            )
                            .child(
                                div()
                                    .p(px(24.))
                                    .flex()
                                    .flex_col()
                                    .gap(px(20.))
                                    // Top action buttons
                                    .child(
                                        div()
                                            .flex()
                                            .items_center()
                                            .justify_between()
                                            .child(
                                                div()
                                                    .flex()
                                                    .items_center()
                                                    .gap(px(10.))
                                                    .child(
                                                        div()
                                                            .id("w-open")
                                                            .h(px(38.))
                                                            .px(px(16.))
                                                            .rounded(px(9.))
                                                            .bg(if t.is_light { rgb(0x141418) } else { rgb(0xeef1f6) })
                                                            .hover(|s| s.bg(if t.is_light { rgb(0x26262c) } else { rgb(0xffffff) }))
                                                            .cursor_pointer()
                                                            .flex()
                                                            .items_center()
                                                            .gap(px(8.))
                                                            .text_size(px(12.8))
                                                            .font_weight(FontWeight::SEMIBOLD)
                                                            .text_color(if t.is_light { rgb(0xffffff) } else { rgb(0x0a0d14) })
                                                            .child(svg().path("icons/folder-open.svg").size(px(16.)).text_color(if t.is_light { rgb(0xffffff) } else { rgb(0x0a0d14) }))
                                                            .child("Open Folder")
                                                            .on_click(cx.listener(|app, _, _, cx| app.pick_folder(cx))),
                                                    )
                                                    .child(secondary_btn("w-themes", "Themes & Settings", Some("icons/sliders.svg"), t, cx.listener(|app, _, _, cx| {
                                                        app.settings_open = true;
                                                        cx.notify();
                                                    }))),
                                            )
                                            .child(secondary_btn(
                                                "w-plugins",
                                                if ext_count > 0 { format!("Plugins ({ext_count})") } else { "Plugins".into() },
                                                Some("icons/plugins.svg"),
                                                t,
                                                cx.listener(|app, _, _, cx| {
                                                    app.left_open = true;
                                                    app.left_tab = LeftTab::Plugins;
                                                    cx.notify();
                                                }),
                                            )),
                                    )
                                    // Recent workspaces
                                    .when(!recents.is_empty(), |d| {
                                        d.child(
                                            div()
                                                .pt(px(16.))
                                                .border_t_1()
                                                .border_color(t.border)
                                                .flex()
                                                .flex_col()
                                                .gap(px(6.))
                                                .child(
                                                    div()
                                                        .px(px(6.))
                                                        .pb(px(2.))
                                                        .text_size(px(11.5))
                                                        .font_weight(FontWeight::MEDIUM)
                                                        .text_color(t.text_muted)
                                                        .child("Recent workspaces"),
                                                )
                                                .children(recents.into_iter().enumerate().map(|(i, rp)| {
                                                    let pb = PathBuf::from(&rp);
                                                    let name = pb.file_name().and_then(|n| n.to_str()).unwrap_or(&rp).to_string();
                                                    let short = truncate_path(&rp, 38);
                                                    div()
                                                        .id(("recent", i))
                                                        .h(px(36.))
                                                        .px(px(10.))
                                                        .rounded(px(8.))
                                                        .flex()
                                                        .items_center()
                                                        .justify_between()
                                                        .hover(|s| s.bg(t.hover))
                                                        .cursor_pointer()
                                                        .child(
                                                            div()
                                                                .flex()
                                                                .items_center()
                                                                .gap(px(8.))
                                                                .child(svg().path("icons/folder-open.svg").size(px(14.)).text_color(t.text_muted))
                                                                .child(div().text_size(px(12.2)).font_weight(FontWeight::MEDIUM).text_color(t.text_primary).child(name)),
                                                        )
                                                        .child(
                                                            div()
                                                                .flex()
                                                                .items_center()
                                                                .gap(px(8.))
                                                                .child(div().font_family("Cascadia Mono").text_size(px(10.8)).text_color(t.text_muted).child(short))
                                                                .child(svg().path("icons/arrow-right.svg").size(px(12.)).text_color(t.text_muted)),
                                                        )
                                                        .on_click(cx.listener(move |app, _, _, cx| app.open_workspace(pb.clone(), cx)))
                                                })),
                                        )
                                    }),
                            ),
                    )
                    // 3 equal-width shortcut cards
                    .child(
                        div()
                            .w_full()
                            .flex()
                            .gap(px(10.))
                            .child(shortcut_card("sc-pal", "icons/sparkle.svg", t.accent, "Palette", "Ctrl+P", t, cx.listener(|app, _, _, cx| {
                                app.palette_open = true;
                                app.palette_query.clear();
                                app.focused = FocusedField::Palette;
                                cx.notify();
                            })))
                            .child(shortcut_card("sc-thm", "icons/sliders.svg", t.accent, "Themes", "Ctrl+,", t, cx.listener(|app, _, _, cx| {
                                app.settings_open = true;
                                cx.notify();
                            })))
                            .child(shortcut_card("sc-trm", "icons/terminal.svg", t.text_muted, "Terminal", "Ctrl+`", t, cx.listener(|app, _, _, cx| {
                                app.bottom_open = true;
                                app.bottom_tab = BottomTab::Terminal;
                                app.focused = FocusedField::Terminal;
                                cx.notify();
                            }))),
                    ),
            )
    }

    fn render_editor_area(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        // Diff view takes precedence when opened
        if let Some((rel, diff_text)) = &self.diff_view {
            return div()
                .flex_1()
                .size_full()
                .flex()
                .flex_col()
                .bg(t.base)
                .child(
                    div()
                        .h(px(34.))
                        .px(px(12.))
                        .bg(t.shell)
                        .border_b_1()
                        .border_color(t.border)
                        .flex()
                        .items_center()
                        .justify_between()
                        .child(div().text_size(px(12.2)).font_weight(FontWeight::MEDIUM).text_color(t.accent).child(format!("Diff: {rel}")))
                        .child(secondary_btn("diff-close", "Close Diff", None, t, cx.listener(|app, _, _, cx| {
                            app.diff_view = None;
                            cx.notify();
                        }))),
                )
                .child(
                    div()
                        .id("diff-scroll")
                        .flex_1()
                        .overflow_y_scroll()
                        .p(px(8.))
                        .flex()
                        .flex_col()
                        .children(diff_text.lines().map(|line| {
                            let (fg, bg) = if line.starts_with("+++") || line.starts_with("---") {
                                (t.text_muted, rgba(0x00000000).into())
                            } else if line.starts_with('+') {
                                let mut b = t.positive; b.a = 0.1; (t.positive, b)
                            } else if line.starts_with('-') {
                                let mut b = t.negative; b.a = 0.1; (t.negative, b)
                            } else if line.starts_with("@@") {
                                (t.accent, t.accent_soft)
                            } else {
                                (t.text_primary, rgba(0x00000000).into())
                            };
                            div()
                                .px(px(10.))
                                .py(px(1.))
                                .bg(bg)
                                .font_family("Cascadia Mono")
                                .text_size(px(self.state.font_size))
                                .text_color(fg)
                                .child(if line.is_empty() { " ".to_string() } else { line.to_string() })
                        })),
                )
                .into_any_element();
        }

        let Some(active_idx) = self.active_tab else {
            return self.render_welcome(t, cx).into_any_element();
        };
        let tab = &self.tabs[active_idx];
        let lang = tab.lang;
        let path_str = tab.path.to_string_lossy().to_string();
        let find_q = if self.find_open && !self.find_query.is_empty() { Some(self.find_query.as_str()) } else { None };
        let fs_px = self.state.font_size;

        // Track Astro frontmatter line-by-line
        let mut astro_fm = false;
        let mut line_states = Vec::with_capacity(tab.lines.len());
        for (i, line) in tab.lines.iter().enumerate() {
            if lang == "Astro" && i == 0 && line.trim_start().starts_with("---") {
                astro_fm = true;
                line_states.push(true);
            } else if lang == "Astro" && astro_fm && line.trim_start().starts_with("---") {
                line_states.push(true);
                astro_fm = false;
            } else {
                line_states.push(astro_fm);
            }
        }

        div()
            .flex_1()
            .size_full()
            .flex()
            .flex_col()
            .bg(t.base)
            // Tab bar
            .child(
                div()
                    .h(px(36.))
                    .px(px(8.))
                    .bg(t.shell)
                    .border_b_1()
                    .border_color(t.border)
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .children(self.tabs.iter().enumerate().map(|(i, tb)| {
                        let active = i == active_idx;
                        div()
                            .id(("tab", i))
                            .h(px(28.))
                            .px(px(10.))
                            .rounded(px(7.))
                            .border_1()
                            .border_color(if active { t.border_strong } else { rgba(0x00000000).into() })
                            .bg(if active { t.base } else { rgba(0x00000000).into() })
                            .hover(|s| s.bg(if active { t.base } else { t.hover }))
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .cursor_pointer()
                            .child(svg().path("icons/file-code.svg").size(px(12.5)).text_color(if active { t.accent } else { t.text_muted }))
                            .child(div().text_size(px(12.)).text_color(if active { t.text_primary } else { t.text_muted }).child(tb.name.clone()))
                            .child(
                                div()
                                    .id(("tab-x", i))
                                    .size(px(16.))
                                    .rounded(px(4.))
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .hover(|s| s.bg(t.hover))
                                    .child(if tb.is_dirty {
                                        div().size(px(6.)).rounded_full().bg(t.accent).into_any_element()
                                    } else {
                                        svg().path("icons/close.svg").size(px(10.)).text_color(t.text_muted).into_any_element()
                                    })
                                    .on_click(cx.listener(move |app, _, _, cx| {
                                        cx.stop_propagation();
                                        app.close_tab(i, cx);
                                    })),
                            )
                            .on_click(cx.listener(move |app, _, _, cx| {
                                app.active_tab = Some(i);
                                app.focused = FocusedField::Editor;
                                cx.notify();
                            }))
                    })),
            )
            // Breadcrumb
            .child(
                div()
                    .h(px(24.))
                    .px(px(14.))
                    .border_b_1()
                    .border_color(t.border)
                    .flex()
                    .items_center()
                    .text_size(px(11.))
                    .text_color(t.text_muted)
                    .child(path_str),
            )
            // Inline Find bar
            .when(self.find_open, |d| {
                d.child(
                    div()
                        .id("find-bar")
                        .px(px(12.))
                        .py(px(6.))
                        .bg(t.card)
                        .border_b_1()
                        .border_color(t.border)
                        .flex()
                        .items_center()
                        .justify_between()
                        .child(
                            div()
                                .flex()
                                .items_center()
                                .gap(px(8.))
                                .child(div().text_size(px(11.5)).text_color(t.text_muted).child("Find"))
                                .child(
                                    div()
                                        .w(px(240.))
                                        .px(px(8.))
                                        .py(px(4.))
                                        .rounded(px(6.))
                                        .border_1()
                                        .border_color(t.accent_border)
                                        .bg(t.base)
                                        .font_family("Cascadia Mono")
                                        .text_size(px(12.))
                                        .text_color(if self.find_query.is_empty() { t.text_muted } else { t.text_primary })
                                        .child(if self.find_query.is_empty() { "Search in file…".to_string() } else { self.find_query.clone() })
                                        .on_mouse_down(MouseButton::Left, cx.listener(|app, _, _, cx| { app.focused = FocusedField::Find; cx.notify(); })),
                                ),
                        )
                        .child(small_icon_btn("find-cls", "icons/close.svg", t, cx.listener(|app, _, _, cx| {
                            app.find_open = false;
                            app.focused = FocusedField::Editor;
                            cx.notify();
                        }))),
                )
            })
            // Syntax-highlighted editor canvas with line numbers & breakpoints
            .child(
                div()
                    .id("editor-scroll")
                    .flex_1()
                    .overflow_y_scroll()
                    .py(px(8.))
                    .cursor_text()
                    .on_mouse_down(MouseButton::Left, cx.listener(|app, _, _, cx| {
                        app.focused = FocusedField::Editor;
                        cx.notify();
                    }))
                    .flex()
                    .flex_col()
                    .children(tab.lines.iter().enumerate().map(|(ln, text)| {
                        let is_cur = ln == tab.cursor_line;
                        let is_bp = tab.breakpoints.contains(&(ln + 1));
                        let hi = syntax::highlight_line(text, lang, line_states[ln], t, find_q);
                        let line_text = if text.is_empty() { " ".to_string() } else { text.clone() };
                        let mut active_band = t.accent;
                        active_band.a = if t.is_light { 0.06 } else { 0.07 };

                        div()
                            .id(("ln", ln))
                            .min_h(px(fs_px * 1.55))
                            .flex()
                            .items_center()
                            .bg(if is_cur { active_band } else { rgba(0x00000000).into() })
                            // Gutter (line num + breakpoint dot)
                            .child(
                                div()
                                    .id(("bp", ln))
                                    .w(px(58.))
                                    .pr(px(12.))
                                    .flex_none()
                                    .flex()
                                    .items_center()
                                    .justify_between()
                                    .pl(px(10.))
                                    .cursor_pointer()
                                    .child(div().size(px(8.)).rounded_full().bg(if is_bp { t.negative } else { rgba(0x00000000).into() }))
                                    .child(
                                        div()
                                            .font_family("Cascadia Mono")
                                            .text_size(px((fs_px - 1.5).max(10.)))
                                            .text_color(if is_cur { t.text_primary } else { t.text_muted })
                                            .child((ln + 1).to_string()),
                                    )
                                    .on_click(cx.listener(move |app, _, _, cx| {
                                        cx.stop_propagation();
                                        if let Some(tb) = app.active_tab.and_then(|i| app.tabs.get_mut(i)) {
                                            if !tb.breakpoints.remove(&(ln + 1)) {
                                                tb.breakpoints.insert(ln + 1);
                                            }
                                            cx.notify();
                                        }
                                    })),
                            )
                            // Highlighted text line
                            .child(
                                div()
                                    .flex_1()
                                    .pl(px(8.))
                                    .font_family("Cascadia Mono")
                                    .text_size(px(fs_px))
                                    .text_color(t.text_primary)
                                    .child(StyledText::new(line_text).with_highlights(hi))
                                    .on_mouse_down(MouseButton::Left, cx.listener(move |app, _, _, cx| {
                                        if let Some(tb) = app.active_tab.and_then(|i| app.tabs.get_mut(i)) {
                                            tb.cursor_line = ln;
                                            tb.cursor_col = tb.lines[ln].chars().count();
                                            app.focused = FocusedField::Editor;
                                            cx.notify();
                                        }
                                    })),
                            )
                    })),
            )
            .into_any_element()
    }

    fn render_bottom_drawer(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        let term_text = self.term_output.lock().map(|s| s.clone()).unwrap_or_default();
        let logs = self.ext_host.logs.lock().map(|v| v.clone()).unwrap_or_default();

        div()
            .h(px(210.))
            .w_full()
            .flex_none()
            .bg(t.sidebar)
            .border_t_1()
            .border_color(t.border)
            .flex()
            .flex_col()
            .child(
                div()
                    .h(px(34.))
                    .px(px(12.))
                    .border_b_1()
                    .border_color(t.border)
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(4.))
                            .children([
                                (BottomTab::Terminal, "Terminal"),
                                (BottomTab::Debug, "Debug"),
                                (BottomTab::Output, "Output"),
                            ].into_iter().map(|(tab, label)| {
                                let active = self.bottom_tab == tab;
                                div()
                                    .id(SharedString::from(format!("btab-{label}")))
                                    .h(px(24.))
                                    .px(px(10.))
                                    .rounded(px(6.))
                                    .bg(if active { t.accent_soft } else { rgba(0x00000000).into() })
                                    .hover(|s| s.bg(if active { t.accent_soft } else { t.hover }))
                                    .flex()
                                    .items_center()
                                    .text_size(px(12.))
                                    .font_weight(FontWeight::MEDIUM)
                                    .text_color(if active { t.accent } else { t.text_muted })
                                    .cursor_pointer()
                                    .child(label)
                                    .on_click(cx.listener(move |app, _, _, cx| {
                                        app.bottom_tab = tab;
                                        if tab == BottomTab::Terminal { app.focused = FocusedField::Terminal; }
                                        cx.notify();
                                    }))
                            })),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .when(self.bottom_tab == BottomTab::Terminal, |d| {
                                d.child(secondary_btn("term-clr", "Clear", None, t, cx.listener(|app, _, _, cx| {
                                    if let Ok(mut o) = app.term_output.lock() { o.clear(); }
                                    cx.notify();
                                })))
                            })
                            .child(small_icon_btn("drawer-cls", "icons/close.svg", t, cx.listener(|app, _, _, cx| {
                                app.bottom_open = false;
                                cx.notify();
                            }))),
                    ),
            )
            .child(match self.bottom_tab {
                BottomTab::Terminal => div()
                    .flex_1()
                    .flex()
                    .flex_col()
                    .p(px(10.))
                    .gap(px(8.))
                    .child(
                        div()
                            .id("term-scroll")
                            .flex_1()
                            .overflow_y_scroll()
                            .font_family("Cascadia Mono")
                            .text_size(px(12.))
                            .text_color(if term_text.is_empty() { t.text_muted } else { t.text_primary })
                            .child(if term_text.is_empty() {
                                "Ready. Click here, type a shell command, and press Enter.".to_string()
                            } else {
                                term_text
                            }),
                    )
                    .child(
                        div()
                            .id("term-input")
                            .px(px(10.))
                            .py(px(6.))
                            .rounded(px(8.))
                            .border_1()
                            .border_color(if self.focused == FocusedField::Terminal { t.accent_border } else { t.border })
                            .bg(t.base)
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .cursor_text()
                            .on_click(cx.listener(|app, _, _, cx| { app.focused = FocusedField::Terminal; cx.notify(); }))
                            .child(div().font_family("Cascadia Mono").text_size(px(12.)).font_weight(FontWeight::BOLD).text_color(t.accent).child(">"))
                            .child(
                                div()
                                    .flex_1()
                                    .font_family("Cascadia Mono")
                                    .text_size(px(12.))
                                    .text_color(if self.term_cmd.is_empty() { t.text_muted } else { t.text_primary })
                                    .child(if self.term_cmd.is_empty() { "Type a command and press Enter…".to_string() } else { self.term_cmd.clone() }),
                            ),
                    )
                    .into_any_element(),
                BottomTab::Debug => {
                    let mut bps = Vec::new();
                    for tb in &self.tabs {
                        for &ln in &tb.breakpoints {
                            bps.push((tb.path.clone(), tb.name.clone(), ln));
                        }
                    }
                    div()
                        .id("dbg-scroll")
                        .flex_1()
                        .overflow_y_scroll()
                        .p(px(12.))
                        .flex()
                        .flex_col()
                        .gap(px(4.))
                        .when(bps.is_empty(), |d| {
                            d.child(div().text_size(px(12.)).text_color(t.text_muted).child("No breakpoints set. Click the left gutter of any line to toggle one."))
                        })
                        .children(bps.into_iter().enumerate().map(|(i, (p, name, ln))| {
                            div()
                                .id(("bp-item", i))
                                .flex()
                                .items_center()
                                .gap(px(8.))
                                .cursor_pointer()
                                .hover(|s| s.bg(t.hover))
                                .px(px(6.))
                                .py(px(3.))
                                .rounded(px(6.))
                                .child(div().size(px(7.)).rounded_full().bg(t.negative))
                                .child(div().text_size(px(12.)).text_color(t.text_primary).child(format!("{name}:{ln}")))
                                .on_click(cx.listener(move |app, _, _, cx| app.open_file(p.clone(), Some(ln), cx)))
                        }))
                        .into_any_element()
                }
                BottomTab::Output => div()
                    .id("out-scroll")
                    .flex_1()
                    .overflow_y_scroll()
                    .p(px(12.))
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .when(logs.is_empty(), |d| d.child(div().text_size(px(12.)).text_color(t.text_muted).child("No extension host output yet.")))
                    .children(logs.into_iter().map(|l| div().font_family("Cascadia Mono").text_size(px(11.5)).text_color(t.text_muted).child(l)))
                    .into_any_element(),
            })
    }

    fn render_status_bar(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        let branch = if self.git.is_repo { self.git.branch.clone() } else { "main".to_string() };
        let trusted = self.is_ws_trusted();

        div()
            .h(px(28.))
            .w_full()
            .flex_none()
            .px(px(12.))
            .bg(lerp_hsla(t.base, t.shell, 0.55))
            .border_t_1()
            .border_color(t.border)
            .flex()
            .items_center()
            .justify_between()
            .text_size(px(11.))
            .text_color(t.text_muted)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(12.))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(5.))
                            .child(svg().path("icons/git-branch.svg").size(px(12.)).text_color(t.accent))
                            .child(div().font_family("Cascadia Mono").child(branch)),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(5.))
                            .child(div().size(px(6.)).rounded_full().bg(t.positive))
                            .child("0 issues"),
                    )
                    .when(self.project_root.is_some(), |d| {
                        d.child(
                            div()
                                .id("st-trust")
                                .flex()
                                .items_center()
                                .gap(px(4.))
                                .text_color(if trusted { t.positive } else { t.warning })
                                .cursor_pointer()
                                .child(svg().path("icons/shield.svg").size(px(12.)).text_color(if trusted { t.positive } else { t.warning }))
                                .child(if trusted { "Trusted" } else { "Restricted" })
                                .on_click(cx.listener(|app, _, _, cx| app.toggle_trust(cx))),
                        )
                    })
                    .when_some(self.ext_host.runtime_label.clone(), |d, rt| {
                        d.child(div().font_family("Cascadia Mono").text_color(t.positive).child(rt))
                    })
                    .when(self.term_running.load(Ordering::Relaxed), |d| {
                        d.child(div().text_color(t.accent).child("Running…"))
                    }),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(12.))
                    .when_some(self.active_tab.and_then(|i| self.tabs.get(i)), |d, tb| {
                        d.child(div().font_family("Cascadia Mono").child(format!("Ln {}, Col {}", tb.cursor_line + 1, tb.cursor_col + 1)))
                            .child(format!("Spaces: {}", self.state.tab_size))
                            .child(tb.lang)
                    })
                    .when(self.active_tab.is_none(), |d| d.child("GPUI DirectX 11"))
                    .child("UTF-8")
                    .child(
                        div()
                            .id("st-theme")
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .cursor_pointer()
                            .hover(|s| s.text_color(t.text_primary))
                            .child(div().size(px(7.)).rounded_full().bg(t.accent))
                            .child(t.name)
                            .on_click(cx.listener(|app, _, _, cx| {
                                let next = (app.theme_idx + 1) % app.themes.len();
                                app.set_theme(next, cx);
                            })),
                    ),
            )
    }

    fn render_menu_popup(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        let menu = self.open_menu.unwrap_or("File");
        let left_px = match menu {
            "File" => 96.,
            "Edit" => 136.,
            "View" => 176.,
            "Go" => 222.,
            "Run" => 256.,
            "Terminal" => 298.,
            _ => 364.,
        };
        let items: Vec<(&'static str, &'static str, &'static str)> = match menu {
            "File" => vec![
                ("Open Folder…", "", "open"),
                ("Save", "Ctrl+S", "save"),
                ("Close Editor", "Ctrl+W", "close"),
                ("Close Folder", "", "close_dir"),
                ("Settings & Themes", "Ctrl+,", "settings"),
                ("Exit", "Alt+F4", "exit"),
            ],
            "Edit" => vec![("Find in File", "Ctrl+F", "find"), ("Find in Files", "", "search")],
            "View" => vec![
                ("Command Palette…", "Ctrl+P", "palette"),
                ("Explorer", "Ctrl+B", "explorer"),
                ("Source Control", "", "git"),
                ("Plugins", "", "plugins"),
                ("Terminal", "Ctrl+`", "term"),
            ],
            "Go" => vec![("Go to File…", "Ctrl+P", "palette")],
            "Run" => vec![("Run Active Task", "", "run"), ("Open in Browser", "", "browser")],
            "Terminal" => vec![("Toggle Terminal", "Ctrl+`", "term"), ("Clear Terminal", "", "clear")],
            _ => vec![("Themes & Settings", "Ctrl+,", "settings"), ("Refresh Workspace", "", "refresh")],
        };

        div()
            .id("menu-popup")
            .absolute()
            .top(px(44.))
            .left(px(left_px))
            .w(px(220.))
            .p(px(6.))
            .rounded(px(12.))
            .border_1()
            .border_color(t.border_strong)
            .bg(t.elevated)
            .shadow_lg()
            .flex()
            .flex_col()
            .children(items.into_iter().map(|(label, sc, act)| {
                div()
                    .id(SharedString::from(format!("mi-{act}")))
                    .h(px(28.))
                    .px(px(10.))
                    .rounded(px(7.))
                    .flex()
                    .items_center()
                    .justify_between()
                    .hover(|s| s.bg(t.hover))
                    .cursor_pointer()
                    .child(div().text_size(px(12.)).text_color(t.text_primary).child(label))
                    .when(!sc.is_empty(), |d| d.child(div().font_family("Cascadia Mono").text_size(px(10.)).text_color(t.text_muted).child(sc)))
                    .on_click(cx.listener(move |app, _, window, cx| {
                        app.open_menu = None;
                        match act {
                            "open" => app.pick_folder(cx),
                            "save" => app.save_active_tab(cx),
                            "close" => if let Some(i) = app.active_tab { app.close_tab(i, cx); },
                            "close_dir" => app.close_folder(cx),
                            "settings" => { app.settings_open = true; cx.notify(); }
                            "exit" => window.remove_window(),
                            "find" => if app.active_tab.is_some() { app.find_open = true; app.focused = FocusedField::Find; cx.notify(); },
                            "search" => { app.left_open = true; app.left_tab = LeftTab::Search; app.focused = FocusedField::Search; cx.notify(); }
                            "palette" => { app.palette_open = true; app.palette_query.clear(); app.focused = FocusedField::Palette; cx.notify(); }
                            "explorer" => { app.left_open = true; app.left_tab = LeftTab::Explorer; cx.notify(); }
                            "git" => { app.left_open = true; app.left_tab = LeftTab::Git; cx.notify(); }
                            "plugins" => { app.left_open = true; app.left_tab = LeftTab::Plugins; cx.notify(); }
                            "term" => { app.bottom_open = !app.bottom_open; app.bottom_tab = BottomTab::Terminal; cx.notify(); }
                            "run" => {
                                if let Some(cmd) = app.tasks.get(app.selected_task_idx).map(|tk| tk.command.clone()) {
                                    app.run_command(cmd, cx);
                                } else {
                                    app.set_toast("No runnable task detected", cx);
                                }
                            }
                            "browser" => app.open_in_browser(cx),
                            "clear" => { if let Ok(mut o) = app.term_output.lock() { o.clear(); } cx.notify(); }
                            "refresh" => { app.refresh_workspace(); cx.notify(); }
                            _ => {}
                        }
                    }))
            }))
    }

    fn render_run_popup(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .absolute()
            .top(px(44.))
            .right(px(230.))
            .w(px(240.))
            .p(px(8.))
            .rounded(px(12.))
            .border_1()
            .border_color(t.border_strong)
            .bg(t.elevated)
            .shadow_lg()
            .flex()
            .flex_col()
            .gap(px(4.))
            .child(div().px(px(6.)).text_size(px(10.)).font_weight(FontWeight::SEMIBOLD).text_color(t.text_muted).child("RUN COMMANDS"))
            .when(self.tasks.is_empty(), |d| {
                d.child(div().px(px(6.)).py(px(6.)).text_size(px(11.5)).text_color(t.text_muted).child("Open a folder with package.json or Cargo.toml."))
            })
            .children(self.tasks.iter().enumerate().map(|(i, tk)| {
                let cmd = tk.command.clone();
                div()
                    .id(("rtk", i))
                    .h(px(28.))
                    .px(px(8.))
                    .rounded(px(7.))
                    .bg(if i == self.selected_task_idx { t.accent_soft } else { rgba(0x00000000).into() })
                    .hover(|s| s.bg(t.hover))
                    .cursor_pointer()
                    .flex()
                    .items_center()
                    .gap(px(7.))
                    .child(svg().path("icons/play.svg").size(px(10.)).text_color(t.accent))
                    .child(div().text_size(px(12.)).text_color(t.text_primary).child(tk.label.clone()))
                    .on_click(cx.listener(move |app, _, _, cx| {
                        app.selected_task_idx = i;
                        app.run_menu_open = false;
                        app.run_command(cmd.clone(), cx);
                    }))
            }))
    }

    fn render_palette(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        let q = self.palette_query.trim().to_ascii_lowercase();
        let files: Vec<(PathBuf, String)> = self
            .indexed_files
            .iter()
            .filter_map(|f| {
                let rel = match &self.project_root {
                    Some(root) => f.strip_prefix(root).unwrap_or(f).to_string_lossy().replace('\\', "/"),
                    None => f.to_string_lossy().to_string(),
                };
                if q.is_empty() || rel.to_ascii_lowercase().contains(&q) {
                    Some((f.clone(), rel))
                } else {
                    None
                }
            })
            .take(40)
            .collect();

        div()
            .id("pal-backdrop")
            .absolute()
            .inset_0()
            .bg(rgba(0x00000088))
            .flex()
            .justify_center()
            .pt(px(86.))
            .on_click(cx.listener(|app, _, _, cx| { app.palette_open = false; cx.notify(); }))
            .child(
                div()
                    .id("pal-card")
                    .w(px(560.))
                    .max_h(px(430.))
                    .p(px(14.))
                    .rounded(px(14.))
                    .border_1()
                    .border_color(t.border_strong)
                    .bg(t.elevated)
                    .shadow_lg()
                    .flex()
                    .flex_col()
                    .gap(px(10.))
                    .on_click(|_, _, cx| cx.stop_propagation())
                    .child(
                        div()
                            .px(px(12.))
                            .py(px(9.))
                            .rounded(px(9.))
                            .border_1()
                            .border_color(t.accent_border)
                            .bg(t.base)
                            .flex()
                            .items_center()
                            .justify_between()
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap(px(8.))
                                    .child(svg().path("icons/search.svg").size(px(13.5)).text_color(t.text_muted))
                                    .child(
                                        div()
                                            .text_size(px(13.))
                                            .text_color(if self.palette_query.is_empty() { t.text_muted } else { t.text_primary })
                                            .child(if self.palette_query.is_empty() { "Type a file name, theme, or command…".to_string() } else { self.palette_query.clone() }),
                                    ),
                            )
                            .child(keycap("Esc", t)),
                    )
                    .child(
                        div()
                            .id("pal-list")
                            .overflow_y_scroll()
                            .flex()
                            .flex_col()
                            .gap(px(2.))
                            .children([
                                ("Open Folder", "", "open"),
                                ("Toggle Sidebar", "Ctrl+B", "sb"),
                                ("Toggle Terminal", "Ctrl+`", "tm"),
                                ("Settings & Themes", "Ctrl+,", "set"),
                                ("Activate JS Extension Host", "", "ext"),
                                ("Switch to Full Mode (WebView2)", "", "full"),
                            ].into_iter().filter(|(l, _, _)| q.is_empty() || l.to_ascii_lowercase().contains(&q)).map(|(label, sc, id)| {
                                div()
                                    .id(SharedString::from(format!("pcmd-{id}")))
                                    .h(px(30.))
                                    .px(px(10.))
                                    .rounded(px(7.))
                                    .hover(|s| s.bg(t.hover))
                                    .cursor_pointer()
                                    .flex()
                                    .items_center()
                                    .justify_between()
                                    .child(div().text_size(px(12.2)).text_color(t.text_primary).child(label))
                                    .when(!sc.is_empty(), |d| d.child(keycap(sc, t)))
                                    .on_click(cx.listener(move |app, _, window, cx| {
                                        app.palette_open = false;
                                        match id {
                                            "open" => app.pick_folder(cx),
                                            "sb" => { app.left_open = !app.left_open; cx.notify(); }
                                            "tm" => { app.bottom_open = !app.bottom_open; cx.notify(); }
                                            "set" => { app.settings_open = true; cx.notify(); }
                                            "ext" => {
                                                let ws = app.project_root.as_ref().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
                                                app.ext_host.activate_code_extensions(&ws);
                                                app.bottom_open = true;
                                                app.bottom_tab = BottomTab::Output;
                                                cx.notify();
                                            }
                                            "full" => app.switch_to_full_mode(window, cx),
                                            _ => {}
                                        }
                                    }))
                            }))
                            .child(div().px(px(10.)).pt(px(8.)).pb(px(2.)).text_size(px(10.)).font_weight(FontWeight::SEMIBOLD).text_color(t.text_muted).child("THEMES"))
                            .children(self.themes.iter().enumerate().filter(|(_, th)| q.is_empty() || th.name.to_ascii_lowercase().contains(&q)).map(|(i, th)| {
                                let sel = i == self.theme_idx;
                                div()
                                    .id(("pthm", i))
                                    .h(px(28.))
                                    .px(px(10.))
                                    .rounded(px(7.))
                                    .bg(if sel { t.accent_soft } else { rgba(0x00000000).into() })
                                    .hover(|s| s.bg(if sel { t.accent_soft } else { t.hover }))
                                    .cursor_pointer()
                                    .flex()
                                    .items_center()
                                    .gap(px(8.))
                                    .child(div().size(px(8.)).rounded_full().bg(th.accent))
                                    .child(div().text_size(px(12.)).text_color(t.text_primary).child(th.name))
                                    .on_click(cx.listener(move |app, _, _, cx| {
                                        app.palette_open = false;
                                        app.set_theme(i, cx);
                                    }))
                            }))
                            .when(!files.is_empty(), |d| {
                                d.child(div().px(px(10.)).pt(px(8.)).pb(px(2.)).text_size(px(10.)).font_weight(FontWeight::SEMIBOLD).text_color(t.text_muted).child("FILES"))
                                    .children(files.into_iter().enumerate().map(|(i, (p, rel))| {
                                        div()
                                            .id(("pfl", i))
                                            .h(px(27.))
                                            .px(px(10.))
                                            .rounded(px(7.))
                                            .hover(|s| s.bg(t.hover))
                                            .cursor_pointer()
                                            .flex()
                                            .items_center()
                                            .child(div().font_family("Cascadia Mono").text_size(px(11.5)).text_color(t.text_primary).child(rel))
                                            .on_click(cx.listener(move |app, _, _, cx| {
                                                app.palette_open = false;
                                                app.open_file(p.clone(), None, cx);
                                            }))
                                    }))
                            }),
                    ),
            )
    }

    fn render_settings(&self, t: &MCodeTheme, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .id("set-backdrop")
            .absolute()
            .inset_0()
            .bg(rgba(0x00000088))
            .flex()
            .items_center()
            .justify_center()
            .on_click(cx.listener(|app, _, _, cx| { app.settings_open = false; cx.notify(); }))
            .child(
                div()
                    .id("set-card")
                    .w(px(560.))
                    .p(px(20.))
                    .rounded(px(14.))
                    .border_1()
                    .border_color(t.border_strong)
                    .bg(t.elevated)
                    .shadow_lg()
                    .flex()
                    .flex_col()
                    .gap(px(16.))
                    .on_click(|_, _, cx| cx.stop_propagation())
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .justify_between()
                            .child(div().text_size(px(14.5)).font_weight(FontWeight::SEMIBOLD).text_color(t.text_primary).child("Settings & Themes"))
                            .child(small_icon_btn("set-cls", "icons/close.svg", t, cx.listener(|app, _, _, cx| { app.settings_open = false; cx.notify(); }))),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(8.))
                            .child(div().text_size(px(11.5)).font_weight(FontWeight::SEMIBOLD).text_color(t.text_muted).child("THEME PRESETS"))
                            .child(
                                div()
                                    .flex()
                                    .flex_wrap()
                                    .gap(px(8.))
                                    .children(self.themes.iter().enumerate().map(|(i, th)| {
                                        let sel = i == self.theme_idx;
                                        div()
                                            .id(("swatch", i))
                                            .w(px(168.))
                                            .h(px(40.))
                                            .px(px(12.))
                                            .rounded(px(9.))
                                            .border_1()
                                            .border_color(if sel { th.accent } else { t.border_strong })
                                            .bg(th.base)
                                            .flex()
                                            .items_center()
                                            .gap(px(9.))
                                            .cursor_pointer()
                                            .child(div().size(px(10.)).rounded_full().bg(th.accent))
                                            .child(div().text_size(px(11.8)).font_weight(FontWeight::MEDIUM).text_color(th.text_primary).child(th.name))
                                            .on_click(cx.listener(move |app, _, _, cx| app.set_theme(i, cx)))
                                    })),
                            ),
                    )
                    .child(div().h(px(1.)).bg(t.border))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .justify_between()
                            .child(div().text_size(px(12.5)).text_color(t.text_primary).child(format!("Editor Font Size: {:.1} px", self.state.font_size)))
                            .child(
                                div()
                                    .flex()
                                    .gap(px(6.))
                                    .child(secondary_btn("fs-minus", "−", None, t, cx.listener(|app, _, _, cx| {
                                        app.state.font_size = (app.state.font_size - 0.5).max(10.5);
                                        save_state(&app.state);
                                        cx.notify();
                                    })))
                                    .child(secondary_btn("fs-plus", "+", None, t, cx.listener(|app, _, _, cx| {
                                        app.state.font_size = (app.state.font_size + 0.5).min(24.0);
                                        save_state(&app.state);
                                        cx.notify();
                                    }))),
                            ),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .justify_between()
                            .child(div().text_size(px(12.5)).text_color(t.text_primary).child("Tab Size"))
                            .child(
                                div()
                                    .flex()
                                    .gap(px(6.))
                                    .child(secondary_btn("tab-2", "2 spaces", None, t, cx.listener(|app, _, _, cx| {
                                        app.state.tab_size = 2; save_state(&app.state); cx.notify();
                                    })))
                                    .child(secondary_btn("tab-4", "4 spaces", None, t, cx.listener(|app, _, _, cx| {
                                        app.state.tab_size = 4; save_state(&app.state); cx.notify();
                                    }))),
                            ),
                    ),
            )
    }
}

impl Render for MCodeGpui {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = self.t();
        div()
            .id("mcode-root")
            .track_focus(&self.focus_handle)
            .on_key_down(cx.listener(Self::on_key_down))
            .relative()
            .size_full()
            .flex()
            .flex_col()
            .bg(t.base)
            .text_color(t.text_primary)
            .font_family("Segoe UI")
            // Top bar
            .child(self.render_titlebar(&t, cx))
            // Main horizontal workbench
            .child(
                div()
                    .flex_1()
                    .min_h(px(0.))
                    .w_full()
                    .flex()
                    .child(self.render_activity_rail(&t, cx))
                    .when(self.left_open, |d| d.child(self.render_sidebar(&t, cx)))
                    .child(
                        div()
                            .flex_1()
                            .min_w(px(0.))
                            .h_full()
                            .flex()
                            .flex_col()
                            .child(self.render_editor_area(&t, cx))
                            .when(self.bottom_open, |d| d.child(self.render_bottom_drawer(&t, cx))),
                    ),
            )
            // Status bar
            .child(self.render_status_bar(&t, cx))
            // Overlays
            .when(self.open_menu.is_some(), |d| d.child(self.render_menu_popup(&t, cx)))
            .when(self.run_menu_open, |d| d.child(self.render_run_popup(&t, cx)))
            .when(self.palette_open, |d| d.child(self.render_palette(&t, cx)))
            .when(self.settings_open, |d| d.child(self.render_settings(&t, cx)))
            // Toast
            .when_some(self.toast.as_ref().map(|(m, _)| m.clone()), |d, msg| {
                d.child(
                    div()
                        .absolute()
                        .bottom(px(38.))
                        .right(px(16.))
                        .px(px(12.))
                        .py(px(7.))
                        .rounded(px(10.))
                        .border_1()
                        .border_color(t.border_strong)
                        .bg(t.elevated)
                        .shadow_md()
                        .text_size(px(12.))
                        .text_color(t.text_primary)
                        .child(msg),
                )
            })
    }
}

// --- Pure UI component helpers ---

fn keycap(text: &str, t: &MCodeTheme) -> impl IntoElement {
    div()
        .h(px(18.))
        .px(px(6.))
        .rounded(px(5.))
        .border_1()
        .border_color(t.border)
        .bg(lerp_hsla(t.base, t.shell, 0.35))
        .flex()
        .items_center()
        .font_family("Cascadia Mono")
        .text_size(px(9.8))
        .text_color(t.text_muted)
        .child(text.to_string())
}

fn hdr_icon_btn(
    id: &'static str,
    icon: &'static str,
    active: bool,
    t: &MCodeTheme,
    on_click: impl Fn(&gpui::ClickEvent, &mut Window, &mut App) + 'static,
) -> impl IntoElement {
    div()
        .id(id)
        .size(px(26.))
        .rounded(px(6.))
        .bg(if active { t.accent_soft } else { rgba(0x00000000).into() })
        .hover(|s| s.bg(if active { t.accent_soft } else { t.hover }))
        .flex()
        .items_center()
        .justify_center()
        .cursor_pointer()
        .child(svg().path(icon).size(px(14.5)).text_color(if active { t.accent } else { t.text_muted }))
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
        .on_click(on_click)
}

fn small_icon_btn(
    id: &'static str,
    icon: &'static str,
    t: &MCodeTheme,
    on_click: impl Fn(&gpui::ClickEvent, &mut Window, &mut App) + 'static,
) -> impl IntoElement {
    div()
        .id(id)
        .size(px(24.))
        .rounded(px(6.))
        .hover(|s| s.bg(t.hover))
        .flex()
        .items_center()
        .justify_center()
        .cursor_pointer()
        .child(svg().path(icon).size(px(13.5)).text_color(t.text_muted))
        .on_click(on_click)
}

fn win_ctrl_btn(
    id: &'static str,
    icon: &'static str,
    is_close: bool,
    t: &MCodeTheme,
    on_click: impl Fn(&mut Window, &mut App) + 'static,
) -> impl IntoElement {
    div()
        .id(id)
        .w(px(42.))
        .h(px(39.))
        .flex()
        .items_center()
        .justify_center()
        .cursor_pointer()
        .hover(|s| s.bg(if is_close { rgb(0xd13438).into() } else { t.hover }))
        .child(svg().path(icon).size(px(12.5)).text_color(t.text_muted))
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
        .on_click(move |_, window, cx| on_click(window, cx))
}

fn rail_btn(
    id: &'static str,
    icon: &'static str,
    active: bool,
    badge: Option<usize>,
    t: &MCodeTheme,
    on_click: impl Fn(&gpui::ClickEvent, &mut Window, &mut App) + 'static,
) -> impl IntoElement {
    div()
        .id(id)
        .relative()
        .size(px(36.))
        .rounded(px(10.))
        .bg(if active { t.accent_soft } else { rgba(0x00000000).into() })
        .border_1()
        .border_color(if active { t.accent_border } else { rgba(0x00000000).into() })
        .hover(|s| s.bg(if active { t.accent_soft } else { t.hover }))
        .flex()
        .items_center()
        .justify_center()
        .cursor_pointer()
        .child(svg().path(icon).size(px(18.)).text_color(if active { t.accent } else { t.text_muted }))
        .when_some(badge, |d, n| {
            d.child(
                div()
                    .absolute()
                    .bottom(px(-2.))
                    .right(px(-2.))
                    .min_w(px(15.))
                    .h(px(15.))
                    .px(px(3.))
                    .rounded_full()
                    .bg(t.elevated)
                    .border_1()
                    .border_color(t.border_strong)
                    .flex()
                    .items_center()
                    .justify_center()
                    .font_family("Cascadia Mono")
                    .text_size(px(8.5))
                    .text_color(t.text_secondary)
                    .child(n.min(99).to_string()),
            )
        })
        .on_click(on_click)
}

fn white_primary_btn(
    id: &'static str,
    label: &str,
    t: &MCodeTheme,
    on_click: impl Fn(&gpui::ClickEvent, &mut Window, &mut App) + 'static,
) -> impl IntoElement {
    div()
        .id(id)
        .h(px(30.))
        .px(px(12.))
        .rounded(px(8.))
        .bg(if t.is_light { rgb(0x141418) } else { rgb(0xeef1f6) })
        .hover(|s| s.bg(if t.is_light { rgb(0x26262c) } else { rgb(0xffffff) }))
        .cursor_pointer()
        .flex()
        .items_center()
        .justify_center()
        .text_size(px(11.8))
        .font_weight(FontWeight::SEMIBOLD)
        .text_color(if t.is_light { rgb(0xffffff) } else { rgb(0x0a0d14) })
        .child(label.to_string())
        .on_click(on_click)
}

fn secondary_btn(
    id: &'static str,
    label: impl Into<SharedString>,
    icon: Option<&'static str>,
    t: &MCodeTheme,
    on_click: impl Fn(&gpui::ClickEvent, &mut Window, &mut App) + 'static,
) -> impl IntoElement {
    div()
        .id(id)
        .h(px(38.))
        .px(px(14.))
        .rounded(px(9.))
        .border_1()
        .border_color(t.border)
        .bg(lerp_hsla(t.card, t.base, 0.35))
        .hover(|s| s.bg(t.elevated).border_color(t.border_strong))
        .cursor_pointer()
        .flex()
        .items_center()
        .gap(px(7.))
        .text_size(px(12.2))
        .font_weight(FontWeight::MEDIUM)
        .text_color(t.text_primary)
        .when_some(icon, |d, path| {
            d.child(svg().path(path).size(px(14.5)).text_color(t.text_muted))
        })
        .child(label.into())
        .on_click(on_click)
}

fn shortcut_card(
    id: &'static str,
    icon: &'static str,
    icon_color: Hsla,
    label: &'static str,
    sc: &'static str,
    t: &MCodeTheme,
    on_click: impl Fn(&gpui::ClickEvent, &mut Window, &mut App) + 'static,
) -> impl IntoElement {
    div()
        .id(id)
        .flex_1()
        .h(px(44.))
        .px(px(14.))
        .rounded(px(11.))
        .border_1()
        .border_color(t.border)
        .bg(t.card)
        .hover(|s| s.bg(t.elevated).border_color(t.border_strong))
        .cursor_pointer()
        .flex()
        .items_center()
        .justify_between()
        .child(
            div()
                .flex()
                .items_center()
                .gap(px(8.))
                .child(svg().path(icon).size(px(14.5)).text_color(icon_color))
                .child(div().text_size(px(12.2)).text_color(t.text_secondary).child(label)),
        )
        .child(keycap(sc, t))
        .on_click(on_click)
}

fn flatten_tree(nodes: &[FileNode], expanded: &HashSet<PathBuf>, depth: usize, out: &mut Vec<(FileNode, usize)>) {
    for n in nodes {
        out.push((n.clone(), depth));
        if n.is_dir && expanded.contains(&n.path) {
            flatten_tree(&n.children, expanded, depth + 1, out);
        }
    }
}

fn truncate_path(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        return s.to_string();
    }
    let p: String = s.chars().take(max_chars.saturating_sub(1)).collect();
    format!("{p}…")
}

fn char_to_byte(s: &str, char_idx: usize) -> usize {
    s.char_indices().nth(char_idx).map_or(s.len(), |(b, _)| b)
}

fn printable_from_event(ev: &KeyDownEvent) -> Option<String> {
    let ks = &ev.keystroke;
    if ks.modifiers.control || ks.modifiers.alt || ks.modifiers.platform {
        return None;
    }
    if let Some(ref kc) = ks.key_char {
        if !kc.is_empty() && !kc.chars().any(|c| c.is_control()) {
            return Some(kc.clone());
        }
    }
    if ks.key == "space" {
        return Some(" ".into());
    }
    if ks.key.chars().count() == 1 {
        let ch = ks.key.chars().next()?;
        if ks.modifiers.shift {
            return Some(ch.to_ascii_uppercase().to_string());
        }
        return Some(ch.to_string());
    }
    None
}

fn edit_singleline(target: &mut String, ev: &KeyDownEvent) {
    if ev.keystroke.key == "backspace" {
        target.pop();
    } else if let Some(ch) = printable_from_event(ev) {
        target.push_str(&ch);
    }
}

fn append_term(buf: &Arc<Mutex<String>>, line: &str) {
    if let Ok(mut s) = buf.lock() {
        s.push_str(line);
        s.push('\n');
        if s.len() > 64 * 1024 {
            let mut cut = s.len() - 48 * 1024;
            while cut < s.len() && !s.is_char_boundary(cut) {
                cut += 1;
            }
            s.drain(..cut);
        }
    }
}

fn parse_workspace_arg() -> Option<PathBuf> {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--workspace" {
            return args.next().map(PathBuf::from).filter(|p| p.is_dir());
        }
        if let Some(rest) = arg.strip_prefix("--workspace=") {
            let p = PathBuf::from(rest);
            if p.is_dir() {
                return Some(p);
            }
        }
    }
    None
}

fn main() {
    let initial_ws = parse_workspace_arg();
    application()
        .with_assets(MCodeAssets)
        .run(move |cx: &mut App| {
            let bounds = Bounds::centered(None, size(px(1380.), px(860.)), cx);
            let ws = initial_ws.clone();
            cx.open_window(
                WindowOptions {
                    window_bounds: Some(WindowBounds::Windowed(bounds)),
                    titlebar: Some(TitlebarOptions {
                        title: Some("MCode".into()),
                        appears_transparent: true,
                        traffic_light_position: None,
                    }),
                    window_decorations: Some(WindowDecorations::Client),
                    window_min_size: Some(size(px(860.), px(540.))),
                    ..Default::default()
                },
                move |window, cx| {
                    let view = cx.new(|cx| {
                        let mut app = MCodeGpui::new(cx);
                        if let Some(dir) = ws.clone() {
                            app.open_workspace(dir, cx);
                        }
                        app
                    });
                    let fh = view.read(cx).focus_handle.clone();
                    window.focus(&fh, cx);
                    view
                },
            )
            .detach_and_log_err(cx);
            cx.activate(true);
        });
}
