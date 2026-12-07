import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AtSign, FileCode2, Hash, Search, Terminal } from "lucide-react";
import { getRegisteredEditorView } from "../lib/aiContext";
import { requestExtFormat } from "../vscode/cmPluginBridge";
import { spring } from "../lib/motion";
import { APPEARANCE_PRESETS } from "../store/appearancePresets";
import { useIdeStore, isHtmlPreviewFile } from "../store/useIdeStore";
import {
  extractFileSymbols,
  fuzzySearchFiles,
  sendNodeExtensionHost,
} from "../types/tauri";
import type { FileSymbolItem, FuzzyFileResult } from "../types/workspace";

export interface PaletteItem {
  id: string;
  label: string;
  sub?: string;
  group: string;
  kind: "file" | "command" | "symbol" | "line";
  action: () => void;
}

interface CommandPaletteProps {
  onToggleFullscreen: () => void;
}

export function CommandPalette({ onToggleFullscreen }: CommandPaletteProps) {
  const open = useIdeStore((s) => s.paletteOpen);
  const initialPrefix = useIdeStore((s) => s.palettePrefix);
  const setOpen = useIdeStore((s) => s.setPaletteOpen);

  const activeProjectPath = useIdeStore(
    (s) => s.projects.find((p) => p.id === s.activeProjectId)?.path ?? ""
  );
  const activeCenterTarget = useIdeStore((s) => s.activeCenterTarget);
  const workspaceTasks = useIdeStore((s) => s.workspaceTasks);
  const runDetectedTask = useIdeStore((s) => s.runDetectedTask);

  const pluginCommands = useIdeStore((s) => s.pluginRegistry.commands);
  const pluginThemes = useIdeStore((s) => s.pluginRegistry.themes);
  const appearance = useIdeStore((s) => s.appearance);
  const ecoMode = useIdeStore((s) => s.ecoMode);
  const rpcEnabled = useIdeStore((s) => s.rpcConfig.enabled);
  const rpcConfig = useIdeStore((s) => s.rpcConfig);

  const openFile = useIdeStore((s) => s.openFile);
  const leftBarOpen = useIdeStore((s) => s.leftBarOpen);
  const setLeftBarOpen = useIdeStore((s) => s.setLeftBarOpen);
  const setLeftBarTab = useIdeStore((s) => s.setLeftBarTab);
  const rightAiOpen = useIdeStore((s) => s.rightAiOpen);
  const setRightAiOpen = useIdeStore((s) => s.setRightAiOpen);
  const bottomOpen = useIdeStore((s) => s.bottomOpen);
  const setBottomOpen = useIdeStore((s) => s.setBottomOpen);
  const previewTabOpen = useIdeStore((s) => s.previewTabOpen);
  const detectedPreviewUrl = useIdeStore((s) => s.detectedPreviewUrl);
  const keybindings = useIdeStore((s) => s.keybindings);
  const openDiffInCenter = useIdeStore((s) => s.openDiffInCenter);
  const openPreviewInCenter = useIdeStore((s) => s.openPreviewInCenter);
  const toggleSplitPreview = useIdeStore((s) => s.toggleSplitPreview);
  const newThread = useIdeStore((s) => s.newThread);
  const addProject = useIdeStore((s) => s.addProject);
  const setAppearanceOpen = useIdeStore((s) => s.setAppearanceOpen);
  const setAppearance = useIdeStore((s) => s.setAppearance);
  const setActivePluginThemeId = useIdeStore((s) => s.setActivePluginThemeId);
  const setRpcConfig = useIdeStore((s) => s.setRpcConfig);
  const toggleEcoMode = useIdeStore((s) => s.toggleEcoMode);
  const toggleWordWrap = useIdeStore((s) => s.toggleWordWrap);
  const toggleTabSize = useIdeStore((s) => s.toggleTabSize);
  const saveAllFiles = useIdeStore((s) => s.saveAllFiles);
  const closeAllTabs = useIdeStore((s) => s.closeAllTabs);
  const runEslintScan = useIdeStore((s) => s.runEslintScan);

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [fuzzyFiles, setFuzzyFiles] = useState<FuzzyFileResult[]>([]);
  const [symbols, setSymbols] = useState<FileSymbolItem[]>([]);
  const listRef = useRef<HTMLDivElement | null>(null);

  const activeFilePath =
    activeCenterTarget && !activeCenterTarget.startsWith("special:")
      ? activeCenterTarget
      : null;

  useEffect(() => {
    if (open) {
      setQuery(initialPrefix);
      setSelectedIndex(0);
    }
  }, [open, initialPrefix]);

  const trimmed = query.trim();
  const mode: "command" | "symbol" | "line" | "file" = trimmed.startsWith(">")
    ? "command"
    : trimmed.startsWith("@")
    ? "symbol"
    : trimmed.startsWith(":")
    ? "line"
    : "file";

  // Nucleo fuzzy file search in Rust
  useEffect(() => {
    if (!open || mode !== "file" || !activeProjectPath) return;
    let cancelled = false;
    void fuzzySearchFiles(activeProjectPath, trimmed, 60).then((res) => {
      if (!cancelled) {
        setFuzzyFiles(res);
        setSelectedIndex(0);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, mode, activeProjectPath, trimmed]);

  // Symbol extraction for @ mode
  useEffect(() => {
    if (!open || mode !== "symbol" || !activeFilePath) {
      setSymbols([]);
      return;
    }
    let cancelled = false;
    void extractFileSymbols(activeFilePath).then((res) => {
      if (!cancelled) {
        setSymbols(res);
        setSelectedIndex(0);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, mode, activeFilePath]);

  const jumpToLine = (lineNum: number) => {
    if (!activeFilePath) return;
    const view = getRegisteredEditorView(activeFilePath);
    if (!view) return;
    const clamped = Math.max(1, Math.min(lineNum, view.state.doc.lines));
    const pos = view.state.doc.line(clamped).from;
    view.dispatch({
      selection: { anchor: pos },
      scrollIntoView: true,
    });
    view.focus();
  };

  const commandItems = useMemo<PaletteItem[]>(() => {
    const previewAvailable =
      previewTabOpen ||
      Boolean(detectedPreviewUrl) ||
      isHtmlPreviewFile(activeCenterTarget);
    const base: PaletteItem[] = [
      { id: "toggle-explorer", label: `Toggle Left Sidebar (${keybindings.toggleExplorer})`, group: "Layout", kind: "command", action: () => setLeftBarOpen(!leftBarOpen) },
      { id: "open-search", label: `Search Workspace Text (${keybindings.searchWorkspace})`, group: "Search", kind: "command", action: () => { setLeftBarOpen(true); setLeftBarTab("search"); } },
      { id: "open-themes", label: "Open Themes Library (Ctrl+Shift+X)", group: "Themes", kind: "command", action: () => { setLeftBarOpen(true); setLeftBarTab("extensions"); } },
      { id: "open-git", label: "Open Git History & Graph", group: "Git", kind: "command", action: () => { setLeftBarOpen(true); setLeftBarTab("git"); } },
      { id: "toggle-ai", label: `Toggle Right AI Panel (${keybindings.toggleAi})`, group: "Layout", kind: "command", action: () => setRightAiOpen(!rightAiOpen) },
      { id: "toggle-term", label: `Toggle Terminal Panel (${keybindings.toggleTerminal})`, group: "Layout", kind: "command", action: () => setBottomOpen(!bottomOpen) },
      {
        id: "toggle-eco",
        label: ecoMode ? "Power Saving Mode: Turn Off" : "Power Saving Mode: Turn On",
        group: "Performance",
        kind: "command",
        action: () => void toggleEcoMode(),
      },
      {
        id: "toggle-glass",
        label: appearance.liquidGlass ? "Appearance: Disable Glassmorphism" : "Appearance: Enable Glassmorphism",
        group: "Themes",
        kind: "command",
        action: () => setAppearance({ ...appearance, liquidGlass: !appearance.liquidGlass }),
      },
      { id: "open-diff", label: "Open Git Diff in Editor", group: "View", kind: "command", action: openDiffInCenter },
      ...(previewAvailable
        ? [
            { id: "open-preview", label: "Open Live App Preview", group: "View", kind: "command" as const, action: openPreviewInCenter },
            { id: "split-preview", label: "Toggle Split Preview Right", group: "View", kind: "command" as const, action: toggleSplitPreview },
          ]
        : []),
      { id: "new-thread", label: "New AI Thread", group: "AI", kind: "command", action: newThread },
      { id: "open-project", label: "Open Project Folder", group: "Workspace", kind: "command", action: () => void addProject() },
      { id: "open-settings", label: "Open Settings", group: "Settings", kind: "command", action: () => setAppearanceOpen(true) },
      {
        id: "toggle-rpc",
        label: rpcEnabled ? "Disable Discord Status" : "Enable Discord Status",
        group: "Discord",
        kind: "command",
        action: () => setRpcConfig({ ...rpcConfig, enabled: !rpcEnabled }),
      },
      { id: "run-eslint", label: "Run ESLint Diagnostics", group: "Tools", kind: "command", action: () => void runEslintScan() },
      { id: "toggle-wrap", label: "View: Toggle Word Wrap (Alt+Z)", group: "Editor", kind: "command", action: toggleWordWrap },
      { id: "toggle-tab-size", label: "Editor: Switch Indent Size (2 / 4 Spaces)", group: "Editor", kind: "command", action: toggleTabSize },
      { id: "save-all", label: "File: Save All Modified Files", group: "File", kind: "command", action: () => void saveAllFiles() },
      {
        id: "format-doc",
        label: "Format Document (Extension Host)",
        group: "Editor",
        kind: "command",
        action: () => {
          if (activeFilePath) {
            requestExtFormat(activeFilePath, useIdeStore.getState().tabSize);
          }
        },
      },
      { id: "close-all-tabs", label: "File: Close All Editor Tabs", group: "File", kind: "command", action: closeAllTabs },
      { id: "toggle-fullscreen", label: "Toggle Fullscreen (F11)", group: "Window", kind: "command", action: onToggleFullscreen },
    ];

    for (const task of workspaceTasks) {
      base.push({
        id: `task-${task.id}`,
        label: `Run Task: ${task.label}`,
        sub: task.source,
        group: "Task",
        kind: "command",
        action: () => runDetectedTask(task),
      });
    }

    for (const cmd of pluginCommands) {
      base.push({
        id: `extcmd-${cmd.id}`,
        label: cmd.title,
        group: "Plugin",
        kind: "command",
        action: () => {
          void sendNodeExtensionHost({ type: "execute-command", id: cmd.id, args: [] });
        },
      });
    }

    for (const theme of pluginThemes) {
      base.push({
        id: `exttheme-${theme.id}`,
        label: `Plugin Theme: ${theme.label}`,
        group: "Theme",
        kind: "command",
        action: () => setActivePluginThemeId(theme.id),
      });
    }

    for (const preset of APPEARANCE_PRESETS) {
      base.push({
        id: `preset-${preset.id}`,
        label: `Theme: ${preset.name}`,
        group: "Preset",
        kind: "command",
        action: () => {
          setActivePluginThemeId(null);
          setAppearance(preset.config);
        },
      });
    }

    return base;
  }, [
    workspaceTasks,
    pluginCommands,
    pluginThemes,
    ecoMode,
    rpcEnabled,
    rpcConfig,
    leftBarOpen,
    rightAiOpen,
    bottomOpen,
    previewTabOpen,
    detectedPreviewUrl,
    keybindings,
    activeCenterTarget,
    onToggleFullscreen,
  ]);

  const items = useMemo<PaletteItem[]>(() => {
    if (mode === "line") {
      const n = parseInt(trimmed.slice(1).trim(), 10);
      if (!Number.isNaN(n) && n >= 1 && activeFilePath) {
        return [
          {
            id: `line-${n}`,
            label: `Go to line ${n}`,
            sub: activeFilePath.split(/[\\/]/).pop(),
            group: "Line",
            kind: "line",
            action: () => jumpToLine(n),
          },
        ];
      }
      return [];
    }

    if (mode === "symbol") {
      const q = trimmed.slice(1).trim().toLowerCase();
      return symbols
        .filter((s) => !q || s.name.toLowerCase().includes(q))
        .map((s, idx) => ({
          id: `sym-${s.name}-${s.line}-${idx}`,
          label: s.name,
          sub: `Line ${s.line}`,
          group: s.kind,
          kind: "symbol",
          action: () => jumpToLine(s.line),
        }));
    }

    if (mode === "command") {
      const q = trimmed.slice(1).trim().toLowerCase();
      if (!q) return commandItems;
      return commandItems.filter(
        (c) => c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q)
      );
    }

    // File mode (nucleo results) + matching commands when query is empty/short
    const fileEntries: PaletteItem[] = fuzzyFiles.map((f) => ({
      id: `file-${f.path}`,
      label: f.name,
      sub: f.relPath,
      group: "File",
      kind: "file",
      action: () => void openFile(f.path, f.name),
    }));

    if (!trimmed) {
      return [...fileEntries, ...commandItems.slice(0, 6)];
    }
    return fileEntries;
  }, [mode, trimmed, activeFilePath, symbols, commandItems, fuzzyFiles]);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 36,
    overscan: 8,
  });

  if (!open) return null;

  const activeItem = items[Math.min(selectedIndex, Math.max(0, items.length - 1))];

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
      className="fixed inset-0 z-50 flex items-start justify-center pt-[13vh] px-4 bg-black/45 backdrop-blur-[2px]"
      onClick={() => setOpen(false)}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.975, y: -10, filter: "blur(8px)" }}
        animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }}
        transition={spring.smooth}
        style={{ transformOrigin: "top center" }}
        className="mcode-glass-palette w-full max-w-[560px] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center gap-3 px-4 py-3 border-b"
          style={{ borderColor: "var(--line)" }}
        >
          <Search className="w-4 h-4 shrink-0" strokeWidth={1.5} style={{ color: "var(--accent)" }} />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIndex((i) => Math.min(items.length - 1, i + 1));
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIndex((i) => Math.max(0, i - 1));
              }
              if (e.key === "Enter" && activeItem) {
                activeItem.action();
                setOpen(false);
              }
            }}
            placeholder="Type file name, > command, @ symbol, or :line"
            className="flex-1 bg-transparent outline-none text-[13px]"
            style={{ color: "var(--text-primary)" }}
          />
          <kbd className="keycap">Esc</kbd>
        </div>

        <div ref={listRef} className="max-h-80 overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="py-8 text-center text-[13px]" style={{ color: "var(--text-muted)" }}>
              {mode === "symbol" && !activeFilePath
                ? "Open a file to inspect symbols"
                : mode === "line"
                ? "Enter a line number (e.g. :42)"
                : "No matching items"}
            </div>
          ) : (
            <div
              style={{
                height: `${virtualizer.getTotalSize()}px`,
                width: "100%",
                position: "relative",
              }}
            >
              {virtualizer.getVirtualItems().map((vRow) => {
                const item = items[vRow.index];
                const isSelected = vRow.index === selectedIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(vRow.index)}
                    onClick={() => {
                      item.action();
                      setOpen(false);
                    }}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      height: `${vRow.size}px`,
                      transform: `translateY(${vRow.start}px)`,
                      background: isSelected ? "var(--hover)" : "transparent",
                      boxShadow: isSelected
                        ? "inset 2px 0 0 var(--accent)"
                        : "none",
                    }}
                    className="flex items-center justify-between gap-3 px-3 rounded-lg text-[13px] text-left cursor-pointer transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {item.kind === "symbol" ? (
                        <AtSign className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} style={{ color: "var(--accent)" }} />
                      ) : item.kind === "line" ? (
                        <Hash className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} style={{ color: "var(--accent)" }} />
                      ) : item.kind === "command" ? (
                        <Terminal className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} style={{ color: "var(--text-muted)" }} />
                      ) : (
                        <FileCode2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} style={{ color: "var(--text-muted)" }} />
                      )}
                      <span className="truncate" style={{ color: "var(--text-primary)" }}>
                        {item.label}
                      </span>
                      {item.sub && (
                        <span className="text-[11px] mono-font truncate" style={{ color: "var(--text-muted)" }}>
                          {item.sub}
                        </span>
                      )}
                    </span>
                    <span className="text-[11px] shrink-0" style={{ color: "var(--text-muted)" }}>
                      {item.group}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div
          className="h-8 px-3.5 border-t flex items-center justify-between gap-3 text-[10.5px] shrink-0"
          style={{ borderColor: "var(--line)", color: "var(--text-muted)" }}
        >
          <span className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <span className="keycap">↑</span>
              <span className="keycap">↓</span>
              navigate
            </span>
            <span className="flex items-center gap-1">
              <span className="keycap">↵</span>
              open
            </span>
            <span className="flex items-center gap-1">
              <span className="keycap">esc</span>
              dismiss
            </span>
          </span>
          <span className="mono-font tabular-nums">
            {items.length} {items.length === 1 ? "result" : "results"}
          </span>
        </div>
      </motion.div>
    </motion.div>
  );
}
