import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AtSign, Hash, HelpCircle, Search, Terminal } from "lucide-react";
import { commandRegistry, fuzzyScore } from "../../core/commands";
import { keybindingService } from "../../core/keybindings";
import { useLayoutStore } from "../../core/layoutStore";
import { BUILTIN_THEMES } from "../../core/themes";
import { getRegisteredEditorView } from "../../lib/aiContext";
import { useIdeStore } from "../../store/useIdeStore";
import {
  activateExtensionEvent,
  extractFileSymbols,
  fuzzySearchFiles,
  searchWorkspaceText,
  sendNodeExtensionHost,
} from "../../types/tauri";
import type { FileSymbolItem, FuzzyFileResult, SearchMatchItem } from "../../types/workspace";
import { FileIcon } from "./FileIcon";

interface PaletteItem {
  id: string;
  label: string;
  sub?: string;
  category?: string;
  shortcut?: string;
  kind: "file" | "command" | "symbol" | "line" | "ws-symbol" | "help";
  action: () => void;
}

interface CommandPaletteProps {
  onOpenFile: (path: string, name?: string) => void;
}

export function CommandPalette({ onOpenFile }: CommandPaletteProps) {
  const open = useIdeStore((s) => s.paletteOpen);
  const initialPrefix = useIdeStore((s) => s.palettePrefix);
  const setOpen = useIdeStore((s) => s.setPaletteOpen);

  const activeProjectPath = useIdeStore(
    (s) => s.projects.find((p) => p.id === s.activeProjectId)?.path ?? ""
  );
  const openTabs = useIdeStore((s) => s.openTabs);
  const workspaceTasks = useIdeStore((s) => s.workspaceTasks);
  const customTasks = useIdeStore((s) => s.customTasks);
  const pluginCommands = useIdeStore((s) => s.pluginRegistry.commands);
  const pluginThemes = useIdeStore((s) => s.pluginRegistry.themes);
  const iconThemes = useIdeStore((s) => s.pluginRegistry.iconThemes);
  const activeIconThemeId = useIdeStore((s) => s.activeIconThemeId);
  const activeIconTheme = iconThemes.find((i) => i.id === activeIconThemeId) ?? null;

  const activeTabKey = useLayoutStore((s) => {
    const g = s.groups.find((gr) => gr.id === s.activeGroupId) ?? s.groups[0];
    return g?.activeTabKey ?? null;
  });
  const activeFilePath =
    activeTabKey && !activeTabKey.startsWith("special:") && !activeTabKey.startsWith("untitled:")
      ? activeTabKey
      : null;

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [fuzzyFiles, setFuzzyFiles] = useState<FuzzyFileResult[]>([]);
  const [symbols, setSymbols] = useState<FileSymbolItem[]>([]);
  const [wsSymbols, setWsSymbols] = useState<SearchMatchItem[]>([]);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery(initialPrefix);
      setSelectedIndex(0);
      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 0);
    }
  }, [open, initialPrefix]);

  const trimmed = query.trim();
  const mode: "command" | "symbol" | "line" | "ws-symbol" | "help" | "file" = trimmed.startsWith(">")
    ? "command"
    : trimmed.startsWith("@")
    ? "symbol"
    : trimmed.startsWith(":")
    ? "line"
    : trimmed.startsWith("#")
    ? "ws-symbol"
    : trimmed === "?"
    ? "help"
    : "file";

  // Rust nucleo fuzzy file search
  useEffect(() => {
    if (!open || mode !== "file" || !activeProjectPath) return;
    let cancelled = false;
    void fuzzySearchFiles(activeProjectPath, trimmed, 70).then((res) => {
      if (!cancelled) {
        setFuzzyFiles(res);
        setSelectedIndex(0);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, mode, activeProjectPath, trimmed]);

  // File symbols for @ mode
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

  // Workspace symbol search for # mode
  useEffect(() => {
    if (!open || mode !== "ws-symbol" || !activeProjectPath) {
      setWsSymbols([]);
      return;
    }
    const q = trimmed.slice(1).trim();
    if (q.length < 2) {
      setWsSymbols([]);
      return;
    }
    let cancelled = false;
    const acc: SearchMatchItem[] = [];
    const declRe = /\b(function|class|interface|type|const|fn|struct|enum|trait|def|func)\b/;
    void searchWorkspaceText(activeProjectPath, q, false, (batch) => {
      if (cancelled) return;
      for (const hit of batch.items) {
        if (declRe.test(hit.preview)) acc.push(hit);
      }
      setWsSymbols(acc.slice(0, 60));
      setSelectedIndex(0);
    }, 150).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, mode, activeProjectPath, trimmed]);

  const jumpToLine = (path: string, lineNum: number) => {
    const view = getRegisteredEditorView(path);
    if (!view) return;
    const clamped = Math.max(1, Math.min(lineNum, view.state.doc.lines));
    const pos = view.state.doc.line(clamped).from;
    view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
    view.focus();
  };

  const commandItems = useMemo<PaletteItem[]>(() => {
    const registered: PaletteItem[] = commandRegistry.getAll().map((cmd) => ({
      id: cmd.id,
      label: cmd.category ? `${cmd.category}: ${cmd.title}` : cmd.title,
      category: cmd.category,
      shortcut: keybindingService.getDisplayBinding(cmd.id) || undefined,
      kind: "command",
      action: () => commandRegistry.execute(cmd.id),
    }));

    for (const task of [...workspaceTasks, ...customTasks]) {
      registered.push({
        id: `task-${task.id}`,
        label: `Tasks: Run ${task.label}`,
        sub: task.source,
        kind: "command",
        action: () => {
          useIdeStore.getState().runDetectedTask(task);
          useLayoutStore.getState().setPanelTab("terminal");
        },
      });
    }

    for (const theme of BUILTIN_THEMES) {
      registered.push({
        id: `theme-${theme.id}`,
        label: `Color Theme: ${theme.name}`,
        sub: theme.description,
        kind: "command",
        action: () => {
          useIdeStore.getState().setActivePluginThemeId(null);
          useLayoutStore.getState().updateSettings({ themeId: theme.id });
          useIdeStore.getState().setAppearance({
            ...useIdeStore.getState().appearance,
            presetId: theme.id,
            isLightTheme: theme.isLight,
            surfaceBase: theme.bgEditor,
            surfaceElevated: theme.bgElevated,
            textPrimary: theme.textPrimary,
            textMuted: theme.textMuted,
            accentColor: theme.accent,
          });
        },
      });
    }

    for (const pt of pluginThemes) {
      registered.push({
        id: `exttheme-${pt.id}`,
        label: `Color Theme: ${pt.label} (Extension)`,
        kind: "command",
        action: () => useIdeStore.getState().setActivePluginThemeId(pt.id),
      });
    }

    for (const cmd of pluginCommands) {
      registered.push({
        id: `extcmd-${cmd.id}`,
        label: `Extension: ${cmd.title}`,
        kind: "command",
        action: () => {
          void activateExtensionEvent(`onCommand:${cmd.id}`, activeProjectPath)
            .then(() => sendNodeExtensionHost({ type: "execute-command", id: cmd.id, args: [] }))
            .catch(() => sendNodeExtensionHost({ type: "execute-command", id: cmd.id, args: [] }));
        },
      });
    }

    return registered;
  }, [workspaceTasks, customTasks, pluginThemes, pluginCommands, activeProjectPath]);

  const items = useMemo<PaletteItem[]>(() => {
    if (mode === "help") {
      return [
        { id: "h-cmd", label: ">  Show and Run Commands", sub: "Command Palette", kind: "help", action: () => setQuery(">") },
        { id: "h-sym", label: "@  Go to Symbol in Editor", sub: "Current file symbols", kind: "help", action: () => setQuery("@") },
        { id: "h-ws", label: "#  Go to Symbol in Workspace", sub: "Search declarations", kind: "help", action: () => setQuery("#") },
        { id: "h-line", label: ":  Go to Line/Column", sub: "Jump to line number", kind: "help", action: () => setQuery(":") },
      ];
    }

    if (mode === "line") {
      const n = parseInt(trimmed.slice(1).trim(), 10);
      if (!Number.isNaN(n) && n >= 1 && activeFilePath) {
        return [
          {
            id: `line-${n}`,
            label: `Go to line ${n}`,
            sub: activeFilePath.split(/[\\/]/).pop(),
            kind: "line",
            action: () => jumpToLine(activeFilePath, n),
          },
        ];
      }
      return [];
    }

    if (mode === "symbol") {
      const q = trimmed.slice(1).trim();
      return symbols
        .map((s, idx) => ({ s, idx, score: q ? fuzzyScore(q, s.name) : 1 }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map(({ s, idx }) => ({
          id: `sym-${s.name}-${s.line}-${idx}`,
          label: s.name,
          sub: `${s.kind} · Line ${s.line}`,
          kind: "symbol",
          action: () => activeFilePath && jumpToLine(activeFilePath, s.line),
        }));
    }

    if (mode === "ws-symbol") {
      return wsSymbols.map((m, idx) => ({
        id: `ws-${m.path}-${m.line}-${idx}`,
        label: m.preview.trim().slice(0, 70),
        sub: `${m.relPath}:${m.line}`,
        kind: "ws-symbol",
        action: () => {
          onOpenFile(m.path, m.relPath.split("/").pop());
          window.setTimeout(() => jumpToLine(m.path, m.line), 90);
        },
      }));
    }

    if (mode === "command") {
      const q = trimmed.slice(1).trim();
      if (!q) return commandItems;
      return commandItems
        .map((item) => ({ item, score: fuzzyScore(q, item.label) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.item);
    }

    // File mode: recently open tabs first when empty, then nucleo fuzzy results
    const recentItems: PaletteItem[] = !trimmed
      ? openTabs.map((t) => ({
          id: `recent-${t.path}`,
          label: t.name,
          sub: "recently opened",
          kind: "file" as const,
          action: () => onOpenFile(t.path, t.name),
        }))
      : [];
    const seen = new Set(recentItems.map((r) => r.id.replace("recent-", "")));
    const fileEntries: PaletteItem[] = fuzzyFiles
      .filter((f) => !seen.has(f.path))
      .map((f) => ({
        id: `file-${f.path}`,
        label: f.name,
        sub: f.relPath,
        kind: "file",
        action: () => onOpenFile(f.path, f.name),
      }));

    return [...recentItems, ...fileEntries];
  }, [mode, trimmed, activeFilePath, symbols, wsSymbols, commandItems, fuzzyFiles, openTabs, onOpenFile]);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 28,
    overscan: 10,
  });

  if (!open) return null;

  const activeItem = items[Math.min(selectedIndex, Math.max(0, items.length - 1))];

  return (
    <div
      className="fixed inset-0 z-[95] flex items-start justify-center pt-[38px] px-4 bg-black/25"
      onMouseDown={() => setOpen(false)}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        style={{
          width: "min(600px, 90vw)",
        }}
        className="glass-overlay vscode-palette-enter rounded-[8px] overflow-hidden select-none"
      >
        <div className="p-1.5 border-b" style={{ borderColor: "var(--border-subtle)" }}>
          <div
            className="h-[28px] px-2 rounded-[2px] border flex items-center gap-2 focus-within:border-[var(--border-focus)]"
            style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)" }}
          >
            <Search className="w-3.5 h-3.5 shrink-0 opacity-70" strokeWidth={1.7} />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSelectedIndex(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setOpen(false);
                } else if (e.key === "ArrowDown") {
                  e.preventDefault();
                  const next = Math.min(items.length - 1, selectedIndex + 1);
                  setSelectedIndex(next);
                  virtualizer.scrollToIndex(next);
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  const next = Math.max(0, selectedIndex - 1);
                  setSelectedIndex(next);
                  virtualizer.scrollToIndex(next);
                } else if (e.key === "Enter" && activeItem) {
                  e.preventDefault();
                  const keepOpen = activeItem.kind === "help";
                  activeItem.action();
                  if (!keepOpen) setOpen(false);
                }
              }}
              placeholder="Search files by name (type > for commands, @ symbols, # workspace, : line, ? help)"
              className="flex-1 min-w-0 bg-transparent outline-none text-[12.5px]"
              style={{ color: "var(--text-primary)" }}
            />
          </div>
        </div>

        <div ref={listRef} className="max-h-[340px] overflow-y-auto py-1">
          {items.length === 0 ? (
            <div className="py-6 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
              {mode === "symbol" && !activeFilePath
                ? "Open a file to jump to symbols."
                : mode === "line"
                ? "Type a line number (e.g. :42)"
                : mode === "ws-symbol" && trimmed.length < 3
                ? "Type at least 2 characters after # to search workspace symbols."
                : "No matching results"}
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
                      const keepOpen = item.kind === "help";
                      item.action();
                      if (!keepOpen) setOpen(false);
                    }}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      height: `${vRow.size}px`,
                      transform: `translateY(${vRow.start}px)`,
                      background: isSelected ? "var(--accent)" : "transparent",
                      color: isSelected ? "var(--accent-fg)" : "var(--text-primary)",
                    }}
                    className="px-3 flex items-center justify-between gap-3 text-[12.5px] text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {item.kind === "symbol" ? (
                        <AtSign className="w-3.5 h-3.5 shrink-0 opacity-85" />
                      ) : item.kind === "ws-symbol" ? (
                        <Hash className="w-3.5 h-3.5 shrink-0 opacity-85" />
                      ) : item.kind === "line" ? (
                        <Hash className="w-3.5 h-3.5 shrink-0 opacity-85" />
                      ) : item.kind === "command" ? (
                        <Terminal className="w-3.5 h-3.5 shrink-0 opacity-75" />
                      ) : item.kind === "help" ? (
                        <HelpCircle className="w-3.5 h-3.5 shrink-0 opacity-85" />
                      ) : (
                        <FileIcon name={item.label} iconTheme={activeIconTheme} size={14} />
                      )}
                      <span className="truncate">{item.label}</span>
                      {item.sub && (
                        <span
                          className="text-[11px] truncate opacity-65"
                          style={{ color: isSelected ? "inherit" : "var(--text-muted)" }}
                        >
                          {item.sub}
                        </span>
                      )}
                    </span>

                    {item.shortcut && (
                      <span className="flex items-center gap-1 shrink-0">
                        {item.shortcut.split(/\s+/).map((part, i) => (
                          <kbd
                            key={i}
                            className="text-[10.5px] px-1 py-0.5 rounded-[2px] border"
                            style={{
                              borderColor: isSelected ? "rgba(255,255,255,0.35)" : "var(--border-strong)",
                              background: isSelected ? "rgba(255,255,255,0.12)" : "var(--bg-hover)",
                              color: isSelected ? "#fff" : "var(--text-secondary)",
                            }}
                          >
                            {part}
                          </kbd>
                        ))}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
