# Changelog

All notable changes to **MCode** are documented in this file.

## [0.3.0] - 2026-12-04

### Added
- **3D `.glb` / `.gltf` Model Viewer:** Lazy-loaded Three.js viewer (`GlbViewerPane`) with orbit/pan/zoom controls, studio 3-point lighting, wireframe toggle, floor grid toggle, auto-rotate, camera reset, animation playback, mesh/triangle stats, and a workspace-scoped `read_binary_file` Rust command.
- **Full Language Syntax Highlighting:** Added CodeMirror 6 grammars for Python, Go, PHP, C/C++, Java, SQL, XML/SVG, YAML, and SCSS/Sass (alongside Rust, JS/TS/JSX/TSX, HTML, CSS, JSON, and enhanced Markdown styling), plus Status Bar language detection.
- **VS Code Editor & Workbench Upgrades:**
  - In-file Find & Replace (`Ctrl+F` / `Ctrl+H`), multi-cursor `Ctrl+D`, line move/duplicate/delete/comment shortcuts (`Alt+Up/Down`, `Shift+Alt+Up/Down`, `Ctrl+/`, `Ctrl+Shift+K`), bracket matching, code folding, Word Wrap toggle (`Alt+Z`), and 2/4-space indentation switching.
  - Interactive Status Bar with live `Ln X, Col Y` + selection count (`Ctrl+G` Go to Line), `Spaces: 2/4`, `UTF-8`, `Wrap / No Wrap`, and clickable Git branch & Problems triggers.
  - Explorer right-click context menu (`New File`, `New Folder`, `Rename`, `Delete`, `Copy Path`, `Reveal in File Explorer`) backed by new Rust `rename_entry`, `delete_entry`, and `reveal_in_explorer` commands.
  - Wired Menu Bar actions (`File`, `Edit`, `Selection`, `View`, `Go`) and global shortcuts (`F1`, `Ctrl+G`, `Ctrl+Shift+O`, `Ctrl+Shift+E`, `Ctrl+Shift+G`, `Ctrl+Shift+M`, `Alt+Z`).

### Changed
- **Context-Aware App Preview:** The Preview button in the Activity Bar and Split Preview button now appear only when a `localhost` / `127.0.0.1` URL is detected in terminal output or when editing `.html` / `.htm` / `.svg` files (with live `srcDoc` HTML preview).
- **Clearer UI Naming:** Renamed **Liquid Glass** → **Glassmorphism** (with an on/off toggle and Command Palette action) and **Eco Mode** → **Power Saving Mode** (`Power Saving: On` / `Power Saving: Off` switcher).

## [0.2.0] - 2026-11-27

### Added
- **Live File Sync in Open Tabs:** Open, unmodified editor tabs now update in real time as AI agents or external tools edit files on disk, using minimal-diff CodeMirror updates to preserve your cursor and scroll position.
- **Customizable Glassmorphism UI:** Added glassmorphism styling across panels, cards, menus, and the Themes / Settings views, along with a customizable **Glass Blur** (`--glass-blur`) slider in Appearance Studio.
- **Antigravity-Style AI Panel:** Redesigned the right AI panel with `GlassMenu` selectors, installed-only agent filtering, `agy --model` selection, and session token/usage tracking.
- **Windows Completion Notifications:** Sends a native Windows notification when AI generation finishes or encounters an error.
- **WakaTime Integration:** Added Rust-backed WakaTime tracking with live coding-time status bar display and configuration in Settings.
- **Local Preview Proxy & Updated Icons:** Added a built-in local preview proxy and updated MCode desktop and installer icons.

### Changed
- **Default Theme Syntax Highlighting:** Upgraded `MCODE_SYNTAX_HIGHLIGHT` and `MCODE_EDITOR_THEME` for sharper syntax contrast and readability on the default dark theme.
- **Faster File Watcher:** Tuned the Rust `notify` watcher debounce (`60ms` poll, `90ms` idle / `180ms` max batch window) and split fast open-tab content syncing (`50ms`) from heavier workspace tree/Git refreshes (`550ms`).

### Fixed
- **Live Agent Thinking & Tool Streaming (`agy`):** Fixed `stream-json` parsing so tool actions (`Analyzed`, `Ran`, `Edited`, etc.) stream with their file/command targets instead of hanging on `Thinking...` or emitting bare action lines.
- **Windows CLI Shim Launching:** Fixed `%1 is not a valid Win32 application (os error 193)` when launching npm-installed CLIs (`opencode`, `agy`, etc.) by resolving `.cmd` / `.ps1` shims properly on Windows.
- **Explorer Folder Collapse:** Preserved expanded directory state (`mergeExpandedChildren`) across workspace refreshes so open folders no longer snap shut while AI agents edit files.

## [0.1.0] - 2026-11-26

### Added
- Initial release of **MCode** for Windows (Tauri v2 + Rust backend + React / CodeMirror 6 frontend).
- CodeMirror 6 editor with minimap, Git markers, and TypeScript / ESLint / Rust diagnostics.
- Built-in terminal (`xterm.js` + `portable-pty`), Git overview/diff/history, live localhost preview, Eco Mode, and VS Code `.vsix` theme/extension import.
