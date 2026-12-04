import { useEffect, useRef, useState, type MouseEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowsInSimple,
  ArrowsOutSimple,
  CaretDown,
  Check,
  Cpu,
  FolderPlus,
  MagnifyingGlass,
  Minus,
  Play,
  Plus,
  SidebarSimple,
  Sparkle,
  Square,
  TerminalWindow,
  Trash,
  X,
} from "@phosphor-icons/react";
import { copyLineDown, copyLineUp, moveLineDown, moveLineUp, redo, toggleComment, undo } from "@codemirror/commands";
import { nextDiagnostic, previousDiagnostic } from "@codemirror/lint";
import { openSearchPanel, selectNextOccurrence, selectSelectionMatches } from "@codemirror/search";
import { captureBinding } from "../lib/keybindings";
import { getRegisteredEditorView } from "../lib/aiContext";
import { spring } from "../lib/motion";
import { useAiStore } from "../store/useAiStore";
import { useIdeStore, type CustomTask } from "../store/useIdeStore";
import type { WorkspaceTask } from "../types/workspace";
import { pickFileDialog, registerWorkspaceRoot } from "../types/tauri";
import { MCodeLogo } from "./MCodeLogo";

interface TitleBarProps {
  isMaximized: boolean;
  isFullscreen: boolean;
  onDragStart: (e: MouseEvent<HTMLDivElement>) => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onToggleFullscreen: () => void;
  onClose: () => void;
}

export function TitleBar({
  isMaximized,
  isFullscreen,
  onDragStart,
  onMinimize,
  onToggleMaximize,
  onToggleFullscreen,
  onClose,
}: TitleBarProps) {
  const activeProject = useIdeStore(
    (s) => s.projects.find((p) => p.id === s.activeProjectId) ?? s.projects[0] ?? null
  );
  const activeFileName = useIdeStore((s) => {
    if (!s.activeCenterTarget || s.activeCenterTarget.startsWith("special:")) return null;
    return s.openTabs.find((t) => t.path === s.activeCenterTarget)?.name ?? null;
  });
  const activeFilePath = useIdeStore((s) =>
    s.activeCenterTarget && !s.activeCenterTarget.startsWith("special:")
      ? s.activeCenterTarget
      : null
  );

  const leftBarOpen = useIdeStore((s) => s.leftBarOpen);
  const bottomOpen = useIdeStore((s) => s.bottomOpen);
  const rightAiOpen = useIdeStore((s) => s.rightAiOpen);
  const ecoMode = useIdeStore((s) => s.ecoMode);
  const keybindings = useIdeStore((s) => s.keybindings);
  const updateInfo = useIdeStore((s) => s.updateInfo);
  const workspaceTasks = useIdeStore((s) => s.workspaceTasks);
  const customTasks = useIdeStore((s) => s.customTasks);
  const lastTaskId = useIdeStore((s) => s.lastTaskId);
  const allTasks: Array<WorkspaceTask | CustomTask> = [...workspaceTasks, ...customTasks];
  const primaryTask =
    allTasks.find((t) => t.id === lastTaskId) ??
    workspaceTasks[0] ??
    customTasks[0] ??
    null;

  const authMode = useAiStore((s) => s.authMode);
  const selectedAgent = useAiStore((s) => s.selectedAgent);
  const agentStatuses = useAiStore((s) => s.agentStatuses);
  const aiProvider = useAiStore((s) => s.provider);
  const aiModelId = useAiStore((s) => s.modelId);
  const aiPillLabel =
    authMode === "agent"
      ? agentStatuses.find((a) => a.id === selectedAgent)?.label ?? selectedAgent
      : aiModelId || aiProvider;

  const addProject = useIdeStore((s) => s.addProject);
  const openFile = useIdeStore((s) => s.openFile);
  const saveFile = useIdeStore((s) => s.saveFile);
  const saveAllFiles = useIdeStore((s) => s.saveAllFiles);
  const closeFileTab = useIdeStore((s) => s.closeFileTab);
  const closeAllTabs = useIdeStore((s) => s.closeAllTabs);
  const closeFolder = useIdeStore((s) => s.closeFolder);
  const revertFile = useIdeStore((s) => s.revertFile);
  const autoSave = useIdeStore((s) => s.autoSave);
  const toggleAutoSave = useIdeStore((s) => s.toggleAutoSave);
  const wordWrap = useIdeStore((s) => s.wordWrap);
  const toggleWordWrap = useIdeStore((s) => s.toggleWordWrap);
  const goBack = useIdeStore((s) => s.goBack);
  const goForward = useIdeStore((s) => s.goForward);
  const runInTerminal = useIdeStore((s) => s.runInTerminal);
  const checkUpdates = useIdeStore((s) => s.checkUpdates);
  const selectLeftTab = useIdeStore((s) => s.selectLeftTab);
  const setLeftBarOpen = useIdeStore((s) => s.setLeftBarOpen);
  const setBottomOpen = useIdeStore((s) => s.setBottomOpen);
  const setBottomTab = useIdeStore((s) => s.setBottomTab);
  const addTerminal = useIdeStore((s) => s.addTerminal);
  const setRightAiOpen = useIdeStore((s) => s.setRightAiOpen);
  const setPaletteOpen = useIdeStore((s) => s.setPaletteOpen);
  const setAppearanceOpen = useIdeStore((s) => s.setAppearanceOpen);
  const setSetupOpen = useIdeStore((s) => s.setSetupOpen);
  const toggleEcoMode = useIdeStore((s) => s.toggleEcoMode);
  const runDetectedTask = useIdeStore((s) => s.runDetectedTask);
  const addCustomTask = useIdeStore((s) => s.addCustomTask);
  const removeCustomTask = useIdeStore((s) => s.removeCustomTask);
  const runEslintScan = useIdeStore((s) => s.runEslintScan);

  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [taskMenuOpen, setTaskMenuOpen] = useState(false);
  const [newTaskLabel, setNewTaskLabel] = useState("");
  const [newTaskCmd, setNewTaskCmd] = useState("");
  const [newTaskShortcut, setNewTaskShortcut] = useState("");
  const menuBarRef = useRef<HTMLDivElement | null>(null);
  const taskMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu && !taskMenuOpen) return;
    const onDown = (e: globalThis.MouseEvent) => {
      if (openMenu && menuBarRef.current && !menuBarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
      if (taskMenuOpen && taskMenuRef.current && !taskMenuRef.current.contains(e.target as Node)) {
        setTaskMenuOpen(false);
      }
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenu(null);
        setTaskMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [openMenu, taskMenuOpen]);

  const handleOpenSingleFile = async () => {
    const file = await pickFileDialog();
    if (!file) return;
    const lastSep = Math.max(file.lastIndexOf("\\"), file.lastIndexOf("/"));
    if (lastSep > 0) {
      await registerWorkspaceRoot(file.slice(0, lastSep)).catch(() => {});
    }
    await openFile(file);
  };

  type MenuEntry =
    | { kind: "sep" }
    | { kind: "item"; label: string; shortcut?: string; checked?: boolean; onClick: () => void };

  const runEditorCmd = (fn: (view: NonNullable<ReturnType<typeof getRegisteredEditorView>>) => boolean) => {
    const view = activeFilePath ? getRegisteredEditorView(activeFilePath) : undefined;
    if (view) {
      fn(view);
      view.focus();
    }
  };

  const runActiveFileInTerminal = () => {
    if (!activeFilePath) return;
    const lower = activeFilePath.toLowerCase();
    let cmd = "";
    if (lower.endsWith(".py")) cmd = `python "${activeFilePath}"`;
    else if (lower.endsWith(".js") || lower.endsWith(".mjs")) cmd = `node "${activeFilePath}"`;
    else if (lower.endsWith(".ts")) cmd = `npx tsx "${activeFilePath}"`;
    else if (lower.endsWith(".go")) cmd = `go run "${activeFilePath}"`;
    else if (lower.endsWith(".rs")) cmd = `cargo run`;
    else if (lower.endsWith(".ps1")) cmd = `powershell -ExecutionPolicy Bypass -File "${activeFilePath}"`;
    if (cmd) {
      setBottomOpen(true);
      setBottomTab("terminal");
      runInTerminal(cmd);
    }
  };

  const runSelectedTextInTerminal = () => {
    const view = activeFilePath ? getRegisteredEditorView(activeFilePath) : undefined;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const text = (from === to ? view.state.doc.lineAt(from).text : view.state.sliceDoc(from, to)).trim();
    if (!text) return;
    setBottomOpen(true);
    setBottomTab("terminal");
    runInTerminal(text);
  };

  const menus: Record<string, MenuEntry[]> = {
    File: [
      { kind: "item", label: "Open File…", shortcut: "Ctrl+O", onClick: () => void handleOpenSingleFile() },
      { kind: "item", label: "Open Folder…", shortcut: "Ctrl+K Ctrl+O", onClick: () => void addProject() },
      { kind: "sep" },
      {
        kind: "item",
        label: "Save",
        shortcut: "Ctrl+S",
        onClick: () => {
          if (activeFilePath) void saveFile(activeFilePath);
        },
      },
      { kind: "item", label: "Save All", onClick: () => void saveAllFiles() },
      { kind: "item", label: "Auto Save", checked: autoSave, onClick: toggleAutoSave },
      {
        kind: "item",
        label: "Revert File",
        onClick: () => {
          if (activeFilePath) void revertFile(activeFilePath);
        },
      },
      { kind: "sep" },
      {
        kind: "item",
        label: "Close Editor",
        shortcut: "Ctrl+F4",
        onClick: () => {
          if (activeFilePath) closeFileTab(activeFilePath);
        },
      },
      { kind: "item", label: "Close All Editors", onClick: closeAllTabs },
      { kind: "item", label: "Close Folder", onClick: closeFolder },
      { kind: "sep" },
      { kind: "item", label: "Preferences / Settings", shortcut: keybindings.openSettings, onClick: () => setAppearanceOpen(true) },
      { kind: "item", label: "Exit", shortcut: "Alt+F4", onClick: onClose },
    ],
    Edit: [
      { kind: "item", label: "Undo", shortcut: "Ctrl+Z", onClick: () => runEditorCmd(undo) },
      { kind: "item", label: "Redo", shortcut: "Ctrl+Y", onClick: () => runEditorCmd(redo) },
      { kind: "sep" },
      {
        kind: "item",
        label: "Cut",
        shortcut: "Ctrl+X",
        onClick: () =>
          runEditorCmd((view) => {
            const { from, to } = view.state.selection.main;
            if (from === to) return false;
            void navigator.clipboard?.writeText(view.state.sliceDoc(from, to));
            view.dispatch({ changes: { from, to, insert: "" } });
            return true;
          }),
      },
      {
        kind: "item",
        label: "Copy",
        shortcut: "Ctrl+C",
        onClick: () =>
          runEditorCmd((view) => {
            const { from, to } = view.state.selection.main;
            if (from === to) return false;
            void navigator.clipboard?.writeText(view.state.sliceDoc(from, to));
            return true;
          }),
      },
      {
        kind: "item",
        label: "Paste",
        shortcut: "Ctrl+V",
        onClick: () =>
          runEditorCmd((view) => {
            void navigator.clipboard?.readText().then((txt) => {
              if (!txt) return;
              const { from, to } = view.state.selection.main;
              view.dispatch({ changes: { from, to, insert: txt } });
            });
            return true;
          }),
      },
      { kind: "sep" },
      { kind: "item", label: "Find", shortcut: "Ctrl+F", onClick: () => runEditorCmd(openSearchPanel) },
      { kind: "item", label: "Find in Files", shortcut: keybindings.searchWorkspace, onClick: () => selectLeftTab("search") },
      { kind: "sep" },
      { kind: "item", label: "Toggle Line Comment", shortcut: "Ctrl+/", onClick: () => runEditorCmd(toggleComment) },
    ],
    Selection: [
      {
        kind: "item",
        label: "Select All",
        shortcut: "Ctrl+A",
        onClick: () =>
          runEditorCmd((view) => {
            view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
            return true;
          }),
      },
      { kind: "sep" },
      { kind: "item", label: "Copy Line Up", shortcut: "Shift+Alt+Up", onClick: () => runEditorCmd(copyLineUp) },
      { kind: "item", label: "Copy Line Down", shortcut: "Shift+Alt+Down", onClick: () => runEditorCmd(copyLineDown) },
      { kind: "item", label: "Move Line Up", shortcut: "Alt+Up", onClick: () => runEditorCmd(moveLineUp) },
      { kind: "item", label: "Move Line Down", shortcut: "Alt+Down", onClick: () => runEditorCmd(moveLineDown) },
      {
        kind: "item",
        label: "Duplicate Selection",
        onClick: () =>
          runEditorCmd((view) => {
            const { from, to } = view.state.selection.main;
            if (from === to) return copyLineDown(view);
            const txt = view.state.sliceDoc(from, to);
            view.dispatch({ changes: { from: to, to, insert: txt }, selection: { anchor: to, head: to + txt.length } });
            return true;
          }),
      },
      { kind: "sep" },
      { kind: "item", label: "Add Next Occurrence", shortcut: "Ctrl+D", onClick: () => runEditorCmd(selectNextOccurrence) },
      { kind: "item", label: "Select All Occurrences", shortcut: "Ctrl+Shift+L", onClick: () => runEditorCmd(selectSelectionMatches) },
    ],
    View: [
      { kind: "item", label: "Command Palette…", shortcut: keybindings.commandActions, onClick: () => setPaletteOpen(true, ">") },
      { kind: "sep" },
      { kind: "item", label: "Explorer", shortcut: "Ctrl+Shift+E", onClick: () => selectLeftTab("explorer") },
      { kind: "item", label: "Search", shortcut: keybindings.searchWorkspace, onClick: () => selectLeftTab("search") },
      { kind: "item", label: "Source Control", shortcut: "Ctrl+Shift+G", onClick: () => selectLeftTab("git") },
      { kind: "item", label: "Extensions & Themes", shortcut: "Ctrl+Shift+X", onClick: () => selectLeftTab("extensions") },
      { kind: "sep" },
      { kind: "item", label: "AI Chat", shortcut: keybindings.toggleAi, onClick: () => setRightAiOpen(!rightAiOpen) },
      {
        kind: "item",
        label: "Problems",
        shortcut: "Ctrl+Shift+M",
        onClick: () => {
          setBottomOpen(true);
          setBottomTab("eslint");
        },
      },
      {
        kind: "item",
        label: "Tools / Output",
        shortcut: "Ctrl+Shift+U",
        onClick: () => {
          setBottomOpen(true);
          setBottomTab("devtools");
        },
      },
      { kind: "item", label: "Terminal", shortcut: keybindings.toggleTerminal, onClick: () => setBottomOpen(!bottomOpen) },
      { kind: "sep" },
      { kind: "item", label: "Word Wrap", shortcut: "Alt+Z", checked: wordWrap, onClick: toggleWordWrap },
      { kind: "item", label: "Toggle Fullscreen", shortcut: "F11", onClick: onToggleFullscreen },
    ],
    Go: [
      { kind: "item", label: "Back", shortcut: "Alt+Left", onClick: goBack },
      { kind: "item", label: "Forward", shortcut: "Alt+Right", onClick: goForward },
      { kind: "sep" },
      { kind: "item", label: "Go to File…", shortcut: keybindings.commandPalette, onClick: () => setPaletteOpen(true, "") },
      { kind: "item", label: "Go to Symbol in Editor…", shortcut: "Ctrl+Shift+O", onClick: () => setPaletteOpen(true, "@") },
      { kind: "item", label: "Go to Line/Column…", shortcut: "Ctrl+G", onClick: () => setPaletteOpen(true, ":") },
      { kind: "sep" },
      { kind: "item", label: "Next Problem", shortcut: "F8", onClick: () => runEditorCmd(nextDiagnostic) },
      { kind: "item", label: "Previous Problem", shortcut: "Shift+F8", onClick: () => runEditorCmd(previousDiagnostic) },
    ],
    Run: [
      {
        kind: "item",
        label: primaryTask ? `Run ${primaryTask.label}` : "Run Workspace Task",
        shortcut: keybindings.runTask,
        onClick: () => runDetectedTask(primaryTask ?? undefined),
      },
      { kind: "item", label: "Run ESLint Scan", onClick: () => void runEslintScan() },
    ],
    Terminal: [
      {
        kind: "item",
        label: "New Terminal",
        shortcut: "Ctrl+Shift+`",
        onClick: () => {
          addTerminal();
          setBottomOpen(true);
          setBottomTab("terminal");
        },
      },
      { kind: "sep" },
      {
        kind: "item",
        label: "Run Build Task…",
        shortcut: "Ctrl+Shift+B",
        onClick: () => runDetectedTask(primaryTask ?? undefined),
      },
      { kind: "item", label: "Run Active File", onClick: runActiveFileInTerminal },
      { kind: "item", label: "Run Selected Text", onClick: runSelectedTextInTerminal },
      { kind: "sep" },
      { kind: "item", label: "Toggle Terminal", shortcut: keybindings.toggleTerminal, onClick: () => setBottomOpen(!bottomOpen) },
    ],
    Help: [
      { kind: "item", label: "Setup & VS Code Import", onClick: () => setSetupOpen(true) },
      { kind: "item", label: "Settings & Shortcuts", onClick: () => setAppearanceOpen(true) },
      { kind: "item", label: "Check for Updates…", onClick: () => void checkUpdates(false) },
    ],
  };

  return (
    <header
      data-tauri-drag-region
      data-tour="titlebar"
      onMouseDown={onDragStart}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        onToggleMaximize();
      }}
      className="mcode-glass-navbar shrink-0 flex items-center justify-between px-3 gap-2 select-none z-30"
    >
      {/* Left: Brand + Classic IDE Menu Bar + Workspace Pill */}
      <div className="flex items-center gap-2 min-w-0">
        <div className="flex items-center gap-2 pr-1 shrink-0">
          <MCodeLogo size={17} className="shrink-0" />
          <span className="text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>
            MCode
          </span>
        </div>

        <div className="hidden lg:block w-px h-4 shrink-0" style={{ background: "var(--line)" }} />

        <div ref={menuBarRef} className="hidden lg:flex items-center gap-0.5 relative shrink-0">
          {Object.keys(menus).map((name) => {
            const isOpen = openMenu === name;
            return (
              <div key={name} className="relative">
                <button
                  type="button"
                  onClick={() => setOpenMenu(isOpen ? null : name)}
                  onMouseEnter={() => {
                    if (openMenu && openMenu !== name) setOpenMenu(name);
                  }}
                  className="pressable h-7 px-2 rounded-md text-[12px] cursor-pointer hover:bg-[var(--hover)]"
                  style={{
                    background: isOpen ? "var(--pressed)" : "transparent",
                    color: isOpen ? "var(--text-primary)" : "var(--text-secondary)",
                  }}
                >
                  {name}
                </button>

                <AnimatePresence>
                  {isOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -6, scale: 0.97, filter: "blur(6px)" }}
                      animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
                      exit={{ opacity: 0, y: -4, scale: 0.98, filter: "blur(4px)" }}
                      transition={spring.smooth}
                      className="absolute left-0 top-8 w-60 rounded-xl border p-1.5 z-50"
                      style={{
                        transformOrigin: "top left",
                        background: "var(--region-float)",
                        backdropFilter: "blur(28px) saturate(180%)",
                        WebkitBackdropFilter: "blur(28px) saturate(180%)",
                        borderColor: "var(--line-strong)",
                        boxShadow: "var(--shadow-float)",
                      }}
                    >
                      {menus[name].map((entry, idx) =>
                        entry.kind === "sep" ? (
                          <div
                            key={`sep-${idx}`}
                            className="my-1.5 border-t"
                            style={{ borderColor: "var(--line)" }}
                          />
                        ) : (
                          <button
                            key={entry.label}
                            type="button"
                            onClick={() => {
                              setOpenMenu(null);
                              entry.onClick();
                            }}
                            className="w-full h-7 px-2.5 rounded-lg flex items-center justify-between gap-3 text-[12px] hover:bg-[var(--hover)] cursor-pointer text-left"
                            style={{ color: "var(--text-primary)" }}
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              {entry.checked !== undefined && (
                                <span className="w-3.5 inline-flex items-center justify-center shrink-0">
                                  {entry.checked ? <Check size={12} weight="bold" style={{ color: "var(--accent)" }} /> : null}
                                </span>
                              )}
                              <span className="truncate">{entry.label}</span>
                            </span>
                            {entry.shortcut && (
                              <span className="mono-font text-[10px] shrink-0" style={{ color: "var(--text-muted)" }}>
                                {entry.shortcut}
                              </span>
                            )}
                          </button>
                        )
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void addProject()}
          title="Open workspace folder"
          className="pressable h-7 min-w-0 flex items-center gap-1.5 px-2.5 rounded-lg border text-[12px] hover:bg-[var(--hover)] cursor-pointer truncate max-w-56"
          style={{
            borderColor: "var(--line)",
            background: "color-mix(in srgb, var(--surface-shell) 45%, transparent)",
            color: "var(--text-secondary)",
          }}
        >
          <FolderPlus size={14} weight="duotone" className="shrink-0" style={{ color: "var(--text-muted)" }} />
          <span className="truncate">{activeProject?.name ?? "Open folder"}</span>
          {activeFileName && (
            <span className="truncate opacity-65">/ {activeFileName}</span>
          )}
        </button>
      </div>

      {/* Center: Command Search Trigger Pill (Ctrl+P) */}
      <motion.button
        type="button"
        data-tour="command"
        whileTap={{ scale: 0.995 }}
        transition={spring.snappy}
        onClick={() => setPaletteOpen(true)}
        className="hidden md:flex items-center justify-between gap-3 w-64 md:w-80 lg:w-[420px] min-w-0 h-7 px-3 rounded-lg border text-[12px] hover:border-[var(--line-strong)] hover:bg-[var(--hover)] cursor-pointer"
        style={{
          borderColor: "var(--line)",
          background: "color-mix(in srgb, var(--surface-shell) 60%, transparent)",
          boxShadow: "inset 0 1px 0 var(--shine)",
          color: "var(--text-muted)",
        }}
      >
        <span className="flex items-center gap-2 min-w-0">
          <MagnifyingGlass size={13} weight="bold" className="shrink-0" />
          <span className="truncate">Search files or commands</span>
        </span>
        <kbd className="keycap shrink-0">{keybindings.commandPalette}</kbd>
      </motion.button>

      {/* Right: Run (F5), AI Model Pill, Eco Mode, Panel & Window Controls */}
      <div className="flex items-center gap-1 shrink-0">
        <div ref={taskMenuRef} className="relative flex items-center">
          <div
            className="h-7 rounded-lg border flex items-center overflow-hidden"
            style={{
              borderColor: "var(--accent-border)",
              background: "var(--accent-soft)",
              color: "var(--accent)",
            }}
          >
            <button
              type="button"
              onClick={() => (primaryTask ? runDetectedTask(primaryTask) : setTaskMenuOpen(true))}
              title={primaryTask ? `Run ${primaryTask.label} (${keybindings.runTask})` : "Configure run command"}
              className="h-full px-2.5 flex items-center gap-1.5 text-[11px] font-medium hover:bg-white/10 cursor-pointer"
            >
              <Play size={12} weight="fill" />
              <span className="hidden sm:inline max-w-28 truncate">
                {primaryTask ? primaryTask.label : "Run"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTaskMenuOpen((v) => !v)}
              title="Select or add run command"
              aria-label="Select run command"
              className="h-full px-1.5 border-l flex items-center justify-center hover:bg-white/10 cursor-pointer"
              style={{ borderColor: "var(--accent-border)" }}
            >
              <CaretDown size={11} weight="bold" />
            </button>
          </div>

          <AnimatePresence>
            {taskMenuOpen && (
              <motion.div
                initial={{ opacity: 0, y: -6, scale: 0.97, filter: "blur(6px)" }}
                animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
                exit={{ opacity: 0, y: -4, scale: 0.98, filter: "blur(4px)" }}
                transition={spring.smooth}
                className="absolute right-0 top-8 w-72 rounded-xl border p-2 z-50 space-y-2"
                style={{
                  transformOrigin: "top right",
                  background: "var(--region-float)",
                  backdropFilter: "blur(28px) saturate(180%)",
                  WebkitBackdropFilter: "blur(28px) saturate(180%)",
                  borderColor: "var(--line-strong)",
                  boxShadow: "var(--shadow-float)",
                }}
              >
                <div className="px-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em]" style={{ color: "var(--text-muted)" }}>
                  Run Commands
                </div>

                {allTasks.length === 0 ? (
                  <div className="px-2 py-1.5 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
                    No package.json or Cargo tasks detected. Add one below.
                  </div>
                ) : (
                  <div className="max-h-48 overflow-y-auto space-y-0.5">
                    {allTasks.map((task) => {
                      const isCurrent = primaryTask?.id === task.id;
                      const shortcut = task.source === "custom" ? (task as CustomTask).shortcut : undefined;
                      return (
                        <div
                          key={task.id}
                          className="flex items-center gap-1 rounded-lg hover:bg-[var(--hover)] pr-1"
                          style={{
                            background: isCurrent ? "var(--accent-soft)" : undefined,
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              runDetectedTask(task);
                              setTaskMenuOpen(false);
                            }}
                            className="flex-1 h-7 px-2 flex items-center justify-between gap-2 text-[12px] text-left cursor-pointer min-w-0"
                            style={{ color: isCurrent ? "var(--accent)" : "var(--text-primary)" }}
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              <Play size={11} weight="fill" className="shrink-0 opacity-75" />
                              <span className="truncate">{task.label}</span>
                            </span>
                            <span className="flex items-center gap-1.5 shrink-0">
                              {shortcut && (
                                <span className="mono-font text-[10px] px-1 py-0.5 rounded border" style={{ borderColor: "var(--line)", color: "var(--text-muted)" }}>
                                  {shortcut}
                                </span>
                              )}
                              <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
                                {task.source}
                              </span>
                            </span>
                          </button>
                          {task.source === "custom" && (
                            <button
                              type="button"
                              onClick={() => removeCustomTask(task.id)}
                              title="Remove custom command"
                              className="w-6 h-6 rounded flex items-center justify-center hover:bg-white/10 cursor-pointer shrink-0"
                              style={{ color: "var(--text-muted)" }}
                            >
                              <Trash size={12} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newTaskCmd.trim()) return;
                    addCustomTask(newTaskLabel, newTaskCmd, newTaskShortcut);
                    setNewTaskLabel("");
                    setNewTaskCmd("");
                    setNewTaskShortcut("");
                  }}
                  className="pt-2 border-t space-y-1.5"
                  style={{ borderColor: "var(--line)" }}
                >
                  <div className="px-0.5 text-[10.5px] font-semibold uppercase tracking-[0.1em]" style={{ color: "var(--text-muted)" }}>
                    Add Custom Command
                  </div>
                  <input
                    value={newTaskLabel}
                    onChange={(e) => setNewTaskLabel(e.target.value)}
                    placeholder="Label (e.g. Start API)"
                    className="w-full h-7 px-2 rounded-md text-[11.5px] border outline-none"
                    style={{
                      borderColor: "var(--line)",
                      background: "var(--surface-base)",
                      color: "var(--text-primary)",
                    }}
                  />
                  <input
                    value={newTaskCmd}
                    onChange={(e) => setNewTaskCmd(e.target.value)}
                    placeholder="Command (e.g. pnpm start)"
                    className="w-full h-7 px-2 rounded-md text-[11.5px] mono-font border outline-none"
                    style={{
                      borderColor: "var(--line)",
                      background: "var(--surface-base)",
                      color: "var(--text-primary)",
                    }}
                  />
                  <div className="flex items-center gap-1.5">
                    <input
                      value={newTaskShortcut}
                      readOnly
                      onKeyDown={(e) => {
                        e.preventDefault();
                        if (e.key === "Backspace" || e.key === "Delete") {
                          setNewTaskShortcut("");
                          return;
                        }
                        const captured = captureBinding(e.nativeEvent);
                        if (captured) setNewTaskShortcut(captured);
                      }}
                      placeholder="Shortcut (press keys)"
                      className="flex-1 h-7 px-2 rounded-md text-[11px] mono-font border outline-none cursor-pointer"
                      style={{
                        borderColor: "var(--line)",
                        background: "var(--surface-base)",
                        color: "var(--text-secondary)",
                      }}
                    />
                    <button
                      type="submit"
                      className="h-7 px-2.5 rounded-md text-[11.5px] font-medium flex items-center gap-1 cursor-pointer"
                      style={{ background: "var(--accent)", color: "#ffffff" }}
                    >
                      <Plus size={12} weight="bold" />
                      Add
                    </button>
                  </div>
                </form>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <motion.button
          type="button"
          whileTap={{ scale: 0.96 }}
          transition={spring.snappy}
          onClick={() => setRightAiOpen(!rightAiOpen)}
          title="Toggle AI Panel & Model"
          className="hidden sm:flex h-7 px-2.5 rounded-lg border items-center gap-1.5 text-[11px] hover:bg-[var(--hover)] cursor-pointer"
          style={{
            borderColor: "var(--line)",
            background: "color-mix(in srgb, var(--surface-shell) 45%, transparent)",
            color: "var(--text-secondary)",
          }}
        >
          <Sparkle size={13} weight="duotone" style={{ color: "var(--accent)" }} />
          <span className="mono-font truncate max-w-28">{aiPillLabel}</span>
        </motion.button>

        {updateInfo?.updateAvailable && (
          <button
            type="button"
            onClick={() => setAppearanceOpen(true)}
            title={`MCode v${updateInfo.latestVersion} is available — click to update`}
            className="pressable h-7 px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1 cursor-pointer"
            style={{
              background: "var(--accent)",
              color: "#ffffff",
            }}
          >
            <span>Update v{updateInfo.latestVersion}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => void toggleEcoMode()}
          title={
            ecoMode
              ? "Power Saving Mode: On (click to turn Off)"
              : "Power Saving Mode: Off (click to turn On)"
          }
          className="pressable h-7 px-2 rounded-lg border flex items-center gap-1 text-[11px] hover:bg-[var(--hover)] cursor-pointer"
          style={{
            borderColor: ecoMode ? "rgba(76, 195, 138, 0.35)" : "var(--line)",
            color: ecoMode ? "var(--sem-positive)" : "var(--text-muted)",
          }}
        >
          <Cpu size={13} weight="regular" />
          <span className="hidden sm:inline">
            {ecoMode ? "Power Saving: On" : "Power Saving: Off"}
          </span>
        </button>

        <div className="w-px h-4 mx-1" style={{ background: "var(--line)" }} />

        <HeaderIconBtn
          active={leftBarOpen}
          onClick={() => setLeftBarOpen(!leftBarOpen)}
          title={`Toggle Explorer (${keybindings.toggleExplorer})`}
        >
          <SidebarSimple size={15} weight={leftBarOpen ? "duotone" : "regular"} />
        </HeaderIconBtn>

        <HeaderIconBtn
          active={bottomOpen}
          onClick={() => setBottomOpen(!bottomOpen)}
          title={`Toggle Terminal (${keybindings.toggleTerminal})`}
        >
          <TerminalWindow size={15} weight={bottomOpen ? "duotone" : "regular"} />
        </HeaderIconBtn>

        <HeaderIconBtn
          active={rightAiOpen}
          onClick={() => setRightAiOpen(!rightAiOpen)}
          title={`Toggle AI Panel (${keybindings.toggleAi})`}
        >
          <SidebarSimple size={15} weight={rightAiOpen ? "duotone" : "regular"} className="scale-x-[-1]" />
        </HeaderIconBtn>

        <div className="w-px h-4 mx-1" style={{ background: "var(--line)" }} />

        <WindowBtn onClick={onToggleFullscreen} title="Toggle fullscreen (F11)" active={isFullscreen}>
          {isFullscreen ? (
            <ArrowsInSimple size={13} weight="regular" />
          ) : (
            <ArrowsOutSimple size={13} weight="regular" />
          )}
        </WindowBtn>
        <WindowBtn onClick={onMinimize} title="Minimize">
          <Minus size={14} weight="regular" />
        </WindowBtn>
        <WindowBtn onClick={onToggleMaximize} title={isMaximized ? "Restore" : "Maximize"}>
          <Square size={12} weight="regular" />
        </WindowBtn>
        <WindowBtn onClick={onClose} title="Close" danger>
          <X size={14} weight="regular" />
        </WindowBtn>
      </div>
    </header>
  );
}

function HeaderIconBtn({
  active,
  onClick,
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="pressable w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
      style={{
        color: active ? "var(--text-primary)" : "var(--text-muted)",
        background: active ? "var(--hover)" : "transparent",
      }}
    >
      {children}
    </button>
  );
}

function WindowBtn({
  onClick,
  title,
  danger,
  active,
  children,
}: {
  onClick: () => void;
  title: string;
  danger?: boolean;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={[
        "pressable w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer",
        danger
          ? "text-[var(--text-secondary)] hover:bg-[rgba(229,72,77,0.16)] hover:text-[var(--sem-negative)]"
          : "text-[var(--text-muted)] hover:bg-[var(--hover)] hover:text-[var(--text-primary)]",
      ].join(" ")}
      style={active ? { color: "var(--accent)" } : undefined}
    >
      {children}
    </button>
  );
}
