<div align="center">
  <img src="src-tauri/icons/128x128.png" alt="MCode logo" width="96" height="96" />
  <h1>MCode</h1>
  <p><strong>A fast, lightweight Windows code editor built in Rust for web developers.</strong></p>

  <p>
    <a href="https://github.com/MBG1337/MCode/releases/latest">
      <img src="https://img.shields.io/github/v/release/MBG1337/MCode?label=Windows%20Release&color=0277eb&style=flat-square" alt="Windows Release" />
    </a>
    <img src="https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20(x64)-041634?style=flat-square" alt="Platform Windows" />
    <img src="https://img.shields.io/badge/Backend-Rust%20%2B%20Tauri%202-0a429b?style=flat-square" alt="Rust and Tauri 2" />
    <img src="https://img.shields.io/badge/Editor-CodeMirror%206-0277eb?style=flat-square" alt="CodeMirror 6" />
  </p>

  <p>
    <a href="https://github.com/MBG1337/MCode/releases/latest">Download for Windows (.exe / .msi)</a>
    &nbsp;·&nbsp;
    <a href="#features">Features</a>
    &nbsp;·&nbsp;
    <a href="CHANGELOG.md">Changelog</a>
    &nbsp;·&nbsp;
    <a href="#build-from-source">Build from Source</a>
  </p>

  <br />
  <img src="docs/mcode-preview.jpg" alt="MCode v1.1 Preview" width="880" />
</div>

---

## Why MCode

Many code editors use a lot of RAM and make older laptops slow. MCode is built with **Rust** and uses Windows **WebView2**, so it opens fast and leaves more memory free for your browser and dev server.

It is made for web developers who want an editor, terminal, Git, and live website preview in one simple app.

## Features

| What it does | Details |
| :--- | :--- |
| **Code Editor** | CodeMirror 6 with **TextMate (`.tmLanguage.json`) Oniguruma WASM** highlighting, Astro frontmatter support, breakpoints gutter, and TypeScript / ESLint / Rust checks |
| **Plugin Store (Open VSX)** | RSCode-style Bun `--smol` / Node extension host over named-pipe binary IPC (13-byte framing, lazy activation, zero-JS declarative startup), multi-store support, Enable/Disable toggle, File Icon Themes, TextMate grammars, TreeViews, Webviews, and proprietary-API filtering |
| **Debug & Remote** | `vscode.debug` + DAP session runner with breakpoints & call stack, plus built-in **WSL / SSH** remote browsing |
| **Live Collab** | Built-in WebSocket relay server with automatic UPnP / Cloudflared port-forwarding, 6-character room codes, live file sync, and peer chat |
| **Workspace Trust** | Trust Folder / Restricted Mode guard for scripts, tasks, and extensions |
| **Live Preview** | View your local site (`localhost:3000`, `:5173`, `:1420`, `:4321`, `:8080`) right next to your code in desktop, tablet, or phone size |
| **Git Tools** | Stage, unstage, discard, commit, pull, push, fetch, rebase, stash, switch branches, and view commit history |
| **Built-in Terminal** | Open multiple terminal tabs for PowerShell, cmd, or WSL inside the bottom panel |
| **Eco Mode & Themes** | Turn on Power Saving Mode, pick curated presets (**Cherry Blossom**, **Dark Purple**, **Monochrome**, **Obsidian**, etc.), or customize glassmorphism blur |
| **AI Tools** | Works with Antigravity (with history and `/skills` sync), Claude Code, Codex CLI, Gemini CLI, local Ollama, and your own API keys |

## Download

Download the latest Windows installer from **[GitHub Releases](https://github.com/MBG1337/MCode/releases/latest)**:

- **`MCode_1.3.0_x64-setup.exe`** — Normal Windows installer (installs in your user folder, no admin password needed)
- **`MCode_1.3.0_x64_en-US.msi`** — Windows MSI installer

**Needs:** Windows 10 or 11 (64-bit) with Microsoft Edge WebView2.

## Build from Source

### What you need

- [Node.js](https://nodejs.org/) (v20 or newer) and [pnpm](https://pnpm.io/)
- [Rust](https://www.rust-lang.org/tools/install)
- [Visual Studio C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)

### Commands

```powershell
# Install packages
pnpm install

# Start MCode in dev mode
pnpm tauri dev

# Build the Windows installer (.exe and .msi)
pnpm tauri build
```

## Project Folders

- **`src/`** — Frontend UI (React, TypeScript, CodeMirror 6, `xterm.js` terminal, Git and AI panels)
- **`src-tauri/src/`** — Rust backend (file search, file watcher, Git commands, terminal PTY, key storage, Discord RPC, and local preview proxy)

---

<div align="center">
  <sub>Made by <a href="https://github.com/MBG1337">MBG1337</a></sub>
</div>
