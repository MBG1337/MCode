# Changelog

Changes to MCode are listed here by release.

## [1.3.0] - 2026-12-25

MCode 1.3.0 adds a lightweight native editor for Windows, makes agent activity easier to follow, and fixes panel resizing.

### Added

- **Low Usage Mode** opens your workspace in a native GPUI editor without WebView2. Switch from Settings → Performance, Help, or the Command Palette. Use Full Mode to return to the full editor.
- **Import from VS Code** lets you choose compatible extensions during setup or from the extension store. MCode flags unsupported extensions before import.
- **Live agent activity** shows progress and tool calls separately from the final answer when Antigravity or another supported CLI reports them.

### Changed

- Redesigned Explorer, Source Control, the extension store, and Settings with solid surfaces, clearer controls, and smoother transitions.
- Reorganized Antigravity chat around the active conversation. Agent and model selectors now sit above the message box and stack in narrow sidebars.
- Reduced idle work in inactive editors, terminal sessions, and the extension host. Panel sizes are saved when dragging ends.

### Fixed

- Sidebar, terminal, and split editor dividers now follow the full drag distance. Use the arrow keys for smaller adjustments.
- Added resize handles to all four edges and corners of the restored Windows window.
- Kept agent and model menus inside the sidebar and corrected the shortcut to AI settings.

### Windows downloads

Choose **MCode_1.3.0_x64-setup.exe** for a standard installation or **MCode_1.3.0_x64_en-US.msi** for MSI deployment. Both include Low Usage Mode.

## [1.2.0] - 2026-12-23

### Added
- **RSCode-Inspired Rust Extension Host Engine (`src-tauri/src/exthost/`)**:
  - Native Rust manifest scanner (`scan.rs`, "Extensions as Data") with in-memory `CATALOG_CACHE`, zero recursive file crawling, VS Code 1.74+ implicit activation events, `extensionDependencies` activation ordering, and persistent enable/disable state.
  - Exact 13-byte binary `PersistentProtocol` framing (`frame.rs`), binary-prefixed RPC envelopes with canonical `MainThread*` / `ExtHost*` proxy IDs (`rpc.rs`), and Windows Named Pipe / Unix Domain Socket IPC via `VSCODE_EXTHOST_IPC_HOOK` (`pipe.rs`).
  - 3-path `MainThread*` router (`router.rs`): `Session` (inert telemetry, logger, errors, persistent `globalState`/`workspaceState`, OS-keyring `secrets`, persistent `settings.json`, async `fs`, native `ignore::WalkBuilder` `findFiles`), `Blocking` (`clipboard`, `bulkEdits`, document open/save/create), and `Forwarded` (commands, language features, diagnostics, decorations, tree views, webviews, status bar, debug, SCM, terminals).
  - Managed lifecycle (`session.rs`) preferring **Bun `--smol`** (`54 ms` cold start, `19.8 MB` idle WorkingSet; auto-detects `%USERPROFILE%\.bun\bin\bun.exe`) with Node.js fallback (`--max-old-space-size=192 --optimize-for-size`), bounded `mpsc::channel(256)` IPC backpressure, `Stdio::null()` stdout, `Drop` cleanup, and crash-safe restart.
  - Multi-store Open VSX gallery support, per-extension enable/disable toggles, host runtime status and logs in `ExtensionsPanel`, dynamic status bar items and progress in `StatusBar`, lazy nested `TreeView` rows, bidirectional `acquireVsCodeApi()` webview messaging, interactive message dialogs, `F12` Go to Definition, `F2` Rename Symbol, live `editor.setDecorations` highlights and ghost text, `.png`/`.webp`/`.gif` icon support, and Extension Output Channels in `BottomDrawer`.
  - Virtual `Bun.plugin` shim alongside Node's `Module._load` patch, plus no-op stubs for telemetry and Electron packages (`applicationinsights`, `@vscode/telemetry-extractor`, `@vscode/extension-telemetry`, `vscode-telemetry`, `keytar`).
- Standalone native desktop shell (`crates/mcode-gpui/`) built with Rust and GPUI `0.3.0` on DirectX 11 and DirectWrite (no WebView2):
  - Frameless custom title bar with drag, minimize/maximize/close, menus, centered `Ctrl+P` search pill, detected `package.json`/`Cargo.toml` Run dropdown, and system-browser preview via `open::that`.
  - In-memory SVG icon set (`assets.rs`), theme-adaptive three-layer `MCode` logo, 9 built-in themes (`theme.rs`), Explorer/Search/Git/Plugins sidebar, Welcome screen, editable syntax-highlighted code view with Astro `--- ... ---` frontmatter and `Ctrl+F` find, bottom Terminal/Debug/Output drawer, Command Palette, and Settings modal.
  - Shared `%LOCALAPPDATA%\MCode` extension scanning and lazy Bun `--smol` activation (`exthost_bridge.rs`).
  - Measured on Windows with `Cubine` open: `16.63–17.02 MB` Private Working Set (`60.1–71.71 MB` total Working Set including shared DirectX/DirectWrite DLLs), `0` child processes at idle, `10.11 MiB` release executable.
- Modular workbench UI under `src/components/workbench/`, `src/core/`, and `src/styles/theme.css`:
  - Split editor grid and groups (`EditorGrid`, `EditorGroup`, `TabBar`, `Breadcrumbs`, `Sash`), secondary sidebar, dedicated `SettingsView`, `KeybindingsView`, `DiffViewer`, `FileIcon`, `ContextMenu`, `RenameModal`, `NotificationToasts`, and animated `StartupSplash` that docks the logo into the navbar.
  - Command registry (`src/core/commands.ts`), keybinding service (`src/core/keybindings.ts`), layout store (`src/core/layoutStore.ts`), time-of-day greeting helper (`src/lib/greeting.ts`), and 6 glass theme definitions in `src/core/themes.ts` (`Tokyo Night Glass`, `Dark Modern`, `MCode Obsidian Glass`, `Catppuccin Mocha Glass`, `GitHub Dark Default`, `Light Modern Glass`).
- PTY session cleanup in `src-tauri/src/commands/pty.rs`: tracks PID and tab key per terminal session and kills process trees (`taskkill /T /F` on Windows, `kill -TERM` on Unix) when closing tabs or exiting (`kill_all`).

### Changed
- Replaced full-text `doc-change` IPC with true minimal-byte CodeMirror 6 **`doc-delta`** range splicing, lazy `doc.getText()` materialization, `32 ms` decoration coalescing + `requestAnimationFrame` editor batching, `12,000`-char output channel cap, and `Bun.gc(false)` hints on document close.
- Added zero-IPC fast path (`hasActiveCodeExtensions()`) so typing and hovering emit zero IPC calls when only declarative themes/icons/grammars/snippets are active.
- Upgraded TextMate highlighting (`textmateHighlighter.ts`) with per-line `StateStack` caching, `8 ms` per-frame time budget, `1,200`-char minified-line skip, `6,000`-line cap, `1,500`-entry memoized theme scope cache, flyweight decorations, and `injectTo` grammar injection support.

- Switched the web UI sans font in `index.html` from `Onest`/`Outfit` to `Inter`.

### Fixed
- Wired `ExtensionHostState` and all extension host commands into `src-tauri/src/lib.rs` (previously unregistered, preventing the extension host from starting at runtime).
- Removed the lingering theme-only filter from `list_installed_extensions` so non-theme extensions remain visible across restarts.
- Added `'wasm-unsafe-eval'` to `script-src` and Open VSX domains to `img-src` in `tauri.conf.json` so Oniguruma WASM and store icons load in production builds.
- Removed a duplicate `collabClient.isConnected()` sync call in `useIdeStore.ts`.

## [1.1.0] - 2026-12-07

### Added
- **Plugin Store & Full VS Code Extension Compatibility**:
  - Upgraded the sidebar to **Plugin Store (Open VSX)** with a live `%` download/install progress bar, contribution tags (`themes`, `icons`, `grammars`, `cmds`, `JS plugin`), and an automatic filter blocking proprietary IDE-internal extensions (Antigravity, Cursor, Copilot, Claude Code, Windsurf, Live Share, etc.).
  - Removed the theme-only `.vsix` install restriction so language packs, grammars, icon themes, snippets, commands, formatters, and Node.js plugins install and activate.
  - Added **TextMate Grammar** highlighting (`.tmLanguage.json` / `.tmLanguage`) powered by `vscode-textmate` and `vscode-oniguruma` WASM (`onig.wasm`) in CodeMirror 6.
  - Added **File Icon Themes** (`contributes.iconThemes`) with SVG icon rendering in the Explorer and custom glassmorphic dropdowns for switching Plugin Themes and File Icon Themes.
  - Added interactive `showQuickPick` / `showInputBox` modals, `registerTreeDataProvider` / `createTreeView`, and `createWebviewPanel` / `registerWebviewViewProvider` editor tabs.
- **Debuggers (`vscode.debug` + DAP) & Remote (WSL / SSH)**:
  - Implemented `vscode.debug` and a `Content-Length` DAP transport in `host.mjs`, a clickable breakpoint gutter (`cm-bp-gutter`), and the **Debug & Remote** drawer tab (Start, Continue, Step Over, Stop, Call Stack, Debug Console).
  - Added `vscode.env.remoteName`, `registerFileSystemProvider`, `registerRemoteAuthorityResolver`, and WSL / SSH remote connection and directory browsing.
- **Live Collaboration (`Collab`)**:
  - Added an embedded RFC 6455 WebSocket relay server in Rust (`collab.rs`) with automatic LAN IP detection, UPnP IGD port forwarding, Cloudflared quick-tunnel fallback, 6-character room codes, live file sync, peer chat, and a 1-click **Collab** status bar button.
- **Workspace Trust & Curated Themes**:
  - Added **Workspace Trust & Restricted Mode** (`Trust Folder` / `Restricted Mode` banner, status bar shield toggle, task-execution guard, and `vscode.workspace.isTrusted`).
  - Added **Cherry Blossom**, **Dark Purple**, **Monochrome**, **Emerald Forest**, **Amber Ember**, **Crimson Velvet**, and **Arctic Cyan** presets, plus an accent-adaptive `MCodeLogo`.

### Fixed
- Fixed `loadJson` in `useIdeStore.ts` converting persisted arrays (`trustedWorkspaces`, `customTasks`) into plain objects on startup, and wrapped root `<App />` in `ErrorBoundary` in `main.tsx`.
- Fixed an infinite re-render loop in `CodeMirrorWorkbenchEditor.tsx` caused by an unstable `?? []` breakpoint selector fallback.

## [1.0.0] - 2026-12-04

### Added
- Interactive spotlight setup tour (`SetupWizard`) with live theme, accent, density, motion, glassmorphism, power-saving, and VS Code import controls plus an inline `KeybindingEditor` (`src/lib/keybindings.ts`).
- AI panel visibility improvements: agent thinking steps now render in a collapsible dropdown (showing analyze / search / edit / run / thought steps) instead of expanded by default, plus a live "Working" indicator with spinner when the agent is actively generating.
- AI file-edit permissions: new "AI file edits" setting in Settings → General with "Always ask" (default) and "Always allow" modes. "Always ask" shows a confirmation dialog before AI applies code edits; "Always allow" applies them directly.
- Full `package.json` script detection (`dev`, `start`, `preview`, `build`, `test`, `lint`, and custom scripts) with a split Run dropdown in the title bar that remembers the last-used command and lets you add custom commands with keyboard shortcuts.
- Expanded VS Code menu bar (`File`, `Edit`, `Selection`, `View`, `Go`, `Run`, `Terminal`, `Help`) with Auto Save, Revert File, Close Folder, Back/Forward navigation (`Alt+Left` / `Alt+Right`), Next/Previous Problem (`F8` / `Shift+F8`), Run Active File, Run Selected Text, and multi-cursor/line-editing actions.
- TypeScript/JS syntax highlighting inside Astro `--- ... ---` frontmatter blocks (`createAstroFrontmatterHighlight`).

### Fixed
- Fixed blank/blue screen when opening a folder: `openWorkspaceFolder` now starts `refreshWorkspace` immediately (file tree loads first) and starts the Node.js extension host fire-and-forget in the background, so extension activation can never block folder open.
- Added React `ErrorBoundary` around the editor workbench plus global `window.onerror` / `onunhandledrejection` handlers, so a crashing component or uncaught error shows a recovery UI instead of a blank screen.
- Fixed VS Code extension support: the Node.js extension host is now started when opening a folder (`startNodeExtensionHost`), installed extensions are discovered and activated automatically, and the host shim gained `workspace.rootPath`, `workspace.rootUri`, `workspace.saveAll`, `env.machineId`, and `env.sessionId` for broader extension compatibility.
- Fixed image preview blocking by adding `blob:` to Tauri's `img-src` CSP and encoding local images as data URLs in `ImageViewerPane`.
- Fixed Next.js `/_next/hmr` `404` errors in the local preview proxy (`preview_proxy.rs`) by preserving `Connection: Upgrade` regardless of header order.
- Removed the duplicate top-left logo and footer clipping in `SetupWizard`.

## [0.5.0] - 2026-12-04

### Added
- Full-screen guided setup tour with a dimmed spotlight over one real UI region at a time, covering appearance, shortcuts, the explorer, command palette, editor/preview, AI panel, and terminal. Keyboard navigable, skippable, and reopenable from Help → Setup & VS Code Import.
- Editable keyboard shortcuts: click any binding in the tour or Settings → Keybindings, press a new combination, and it applies app-wide and persists to `mcode.keybindings.v1`. Includes conflict warnings, per-row reset, and reset-all.
- Built-in image viewer (`ImageViewerPane`) supporting PNG, JPEG, WebP, SVG, GIF, ICO, BMP, AVIF, and TIFF files with zoom (`+`, `-`, wheel, Fit/100%), 90-degree rotation, checkerboard transparency toggle, natural dimensions, and file size readout.
- Syntax highlighting and status bar support for `.astro` files.
- Full native file management inside the Explorer: inline New File and New Folder creation, Cut, Copy, Paste, Duplicate, inline Rename, two-click Delete confirmation, Copy Path, Copy Relative Path, Reveal in File Explorer, and drag-and-drop moving across folders (`copy_entry` command in Rust).
- Custom glassmorphic right-click menu in the code editor (`Cut`, `Copy`, `Paste`, `Select All`, `Find in File`, `Toggle Comment`).

### Changed
- Disabled the default WebView2 browser context menu (`Back`, `Refresh`, `Save as`, `Print`, `More tools`) globally so right-clicking always uses MCode's own menus.
- The live preview now docks itself beside the editor automatically when an HTML/SVG file becomes active or a dev-server URL is detected in terminal output. Closing it stays closed for that file, and the preview rail/palette commands stay hidden when no preview context exists.

## [0.4.0] - 2026-12-04

### Added
- Built-in GitHub auto-updater (`check_for_updates`, `download_and_install_update`) that checks `MBG1337/MCode` releases on startup, shows an `Update` pill in the title bar when a newer version is out, and lets you download and launch the installer from Settings → About.
- Windows `.msi` installer bundle alongside the `.exe` setup installer.

## [0.3.0] - 2026-12-04

### Added
- Built-in 3D viewer (`GlbViewerPane`) for `.glb` and `.gltf` files, lazy-loaded with Three.js. Includes orbit, pan, and zoom controls, studio lighting, wireframe and floor grid toggles, auto-rotate, camera reset, animation playback, mesh and triangle counts, and a workspace-scoped `read_binary_file` command in Rust.
- Syntax highlighting for Python, Go, PHP, C/C++, Java, SQL, XML/SVG, YAML, and SCSS/Sass via CodeMirror 6, alongside the existing Rust, JS/TS/JSX/TSX, HTML, CSS, JSON, and Markdown grammars, plus matching language labels in the status bar.
- In-file Find and Replace (`Ctrl+F`, `Ctrl+H`), multi-cursor selection (`Ctrl+D`), line move/duplicate/delete/comment shortcuts (`Alt+Up/Down`, `Shift+Alt+Up/Down`, `Ctrl+/`, `Ctrl+Shift+K`), bracket matching, code folding, word wrap (`Alt+Z`), and 2/4-space tab switching.
- Interactive status bar showing live cursor position (`Ln X, Col Y`), selection length, indentation, UTF-8, word wrap state, and clickable Git branch, Go to Line (`Ctrl+G`), and Problems (`Ctrl+Shift+M`) triggers.
- Right-click context menu in the file explorer for creating, renaming, and deleting files or folders, copying paths, and opening items in Windows File Explorer (`rename_entry`, `delete_entry`, `reveal_in_explorer`).
- Wired menu bar actions (`File`, `Edit`, `Selection`, `View`, `Go`) and global shortcuts (`F1`, `Ctrl+G`, `Ctrl+Shift+O`, `Ctrl+Shift+E`, `Ctrl+Shift+G`, `Ctrl+Shift+M`, `Alt+Z`).

### Changed
- Overhauled the UI with glassmorphism across panels, cards, menus, the title bar, and the Themes and Settings views, paired with a customizable blur slider (`--glass-blur`) and updated syntax/editor contrast on the default dark theme.
- App Preview and Split Preview buttons now stay hidden unless a `localhost` or `127.0.0.1` URL is detected in terminal output or an `.html`, `.htm`, or `.svg` file is open (with live `srcDoc` HTML preview).
- Renamed "Liquid Glass" to "Glassmorphism" (with an on/off toggle and Command Palette command) and "Eco Mode" to "Power Saving Mode" (`Power Saving: On` / `Power Saving: Off`).

## [0.2.0] - 2026-11-27

### Added
- Real-time syncing for open, unmodified editor tabs when AI agents or external tools write to disk, using minimal-diff CodeMirror updates so cursor and scroll position stay put.
- Glassmorphism styling across panels, cards, and settings pages with an adjustable `--glass-blur` slider in Appearance Studio.
- Redesigned right AI panel modeled on Antigravity, with `GlassMenu` pickers, installed-only agent filtering, `agy --model` support, and session usage tracking.
- Native Windows notifications when AI generation finishes or errors out.
- WakaTime integration in Rust with live coding-time readout in the status bar and setup in Settings.
- Localhost preview proxy and updated MCode app and installer icons.

### Changed
- Improved default dark theme contrast (`MCODE_SYNTAX_HIGHLIGHT` and `MCODE_EDITOR_THEME`).
- Sped up the Rust `notify` file watcher (`60ms` poll, `90ms` idle / `180ms` max batch window) and separated fast open-tab syncing (`50ms`) from workspace tree and Git refreshes (`550ms`).

### Fixed
- `agy` `stream-json` parsing now streams tool actions (`Analyzed`, `Ran`, `Edited`) with their file or command targets instead of hanging on `Thinking...` or printing bare action labels.
- Fixed Windows `.cmd` and `.ps1` shim launching (`os error 193`) for npm-installed CLI agents such as `opencode` and `agy`.
- Preserved expanded folders (`mergeExpandedChildren`) across workspace refreshes so open directories no longer collapse during AI edits.

## [0.1.0] - 2026-11-26

### Added
- Initial Windows release of MCode (Tauri v2, Rust backend, React and CodeMirror 6 frontend).
- CodeMirror 6 editor with minimap, Git gutter markers, and TypeScript, ESLint, and Rust diagnostics.
- Built-in terminal (`xterm.js` + `portable-pty`), Git overview/diff/history, localhost preview, Power Saving Mode, and VS Code `.vsix` theme and extension import.
