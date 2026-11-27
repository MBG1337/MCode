<div align="center">
  <img src="src-tauri/icons/128x128.png" alt="MCode logo" width="96" height="96" />
  <h1>MCode</h1>
  <p><strong>A native Windows code editor built in Rust for web developers and low-end hardware.</strong></p>

  <p>
    <a href="https://github.com/MBG1337/MCode/releases/latest">
      <img src="https://img.shields.io/github/v/release/MBG1337/MCode?label=Windows%20Release&color=0277eb&style=flat-square" alt="Windows Release" />
    </a>
    <img src="https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20(x64)-041634?style=flat-square" alt="Platform Windows" />
    <img src="https://img.shields.io/badge/Backend-Rust%20%2B%20Tauri%202-0a429b?style=flat-square" alt="Rust and Tauri 2" />
    <img src="https://img.shields.io/badge/Editor-CodeMirror%206-0277eb?style=flat-square" alt="CodeMirror 6" />
  </p>

  <p>
    <a href="https://github.com/MBG1337/MCode/releases/latest">Download for Windows (.exe)</a>
    &nbsp;·&nbsp;
    <a href="#features">Features</a>
    &nbsp;·&nbsp;
    <a href="#build-from-source">Build from Source</a>
  </p>
</div>

---

## Why MCode

Most modern editors bundle an entire Chromium + Node.js runtime, which slows down 4 GB and 8 GB Windows laptops before you even start a dev server. MCode pairs a compiled **Rust** backend with Windows **WebView2** via **Tauri 2**, keeping startup fast and memory usage low while giving web developers everything they need in one window.

## Features

| Area | What's Included |
| :--- | :--- |
| **Editor & Diagnostics** | CodeMirror 6 with syntax highlighting, minimap rail, inline Git line markers, blame info, and TypeScript / ESLint / Rust LSP diagnostics |
| **Built-in Live Preview** | Side-by-side localhost preview (`:3000`, `:5173`, `:1420`, `:4321`, `:8080`) with Desktop / Tablet / Mobile viewports and a Rust dual-stack (`127.0.0.1` + `::1`) proxy |
| **Full Git Workflow** | Stage, unstage, discard, commit, pull, push, fetch, rebase, stash, branch switching, commit graph, and isolated Git worktrees |
| **Integrated Terminal** | Multi-tab `xterm.js` terminal backed by Rust `portable-pty` for PowerShell, cmd, and WSL |
| **Eco Mode & Themes** | One-click Eco Mode to disable compositor blur and transitions on battery, plus Appearance Studio presets and VS Code theme / `.vsix` extension import |
| **AI & CLI Support** | Connect Antigravity (with history & `/skills` sync), Claude Code, Codex CLI, Gemini CLI, or direct API keys stored in the Windows Credential Manager (`keyring`) and local Ollama |

## Download

Grab the latest current-user NSIS installer (`.exe`) from **[GitHub Releases](https://github.com/MBG1337/MCode/releases/latest)** — no administrator UAC prompt required.

**Requirements:** Windows 10 or 11 (x64) with Microsoft Edge WebView2 Runtime.

## Build from Source

### Prerequisites

- [Node.js](https://nodejs.org/) (v20+) and [pnpm](https://pnpm.io/)
- [Rust](https://www.rust-lang.org/tools/install) (stable toolchain)
- [Visual Studio C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) & Windows WebView2

### Commands

```powershell
# Install frontend dependencies
pnpm install

# Run MCode in development mode
pnpm tauri dev

# Build the Windows NSIS installer (.exe)
pnpm tauri build
```

## Architecture

- **`src/`** — React, TypeScript, Zustand stores, CodeMirror 6 workbench, `xterm.js` terminal drawer, Appearance Studio, and Git/AI panels
- **`src-tauri/src/`** — Rust backend handling parallel file indexing (`ignore` + `rayon`), file watching (`notify`), Git (`git2`), PTY (`portable-pty`), OS keyring (`keyring`), Discord RPC, and the local preview proxy (`tokio`)

---

<div align="center">
  <sub>Built by <a href="https://github.com/MBG1337">MBG1337</a></sub>
</div>
