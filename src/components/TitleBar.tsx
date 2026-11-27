import { useEffect, useRef, useState, type MouseEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowsInSimple,
  ArrowsOutSimple,
  Cpu,
  FolderPlus,
  MagnifyingGlass,
  Minus,
  Play,
  SidebarSimple,
  Sparkle,
  Square,
  TerminalWindow,
  X,
} from "@phosphor-icons/react";
import { getRegisteredEditorView } from "../lib/aiContext";
import { useAiStore } from "../store/useAiStore";
import { useIdeStore } from "../store/useIdeStore";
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
  const primaryTask = useIdeStore((s) => s.workspaceTasks[0] ?? null);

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
  const closeFileTab = useIdeStore((s) => s.closeFileTab);
  const selectLeftTab = useIdeStore((s) => s.selectLeftTab);
  const setLeftBarOpen = useIdeStore((s) => s.setLeftBarOpen);
  const setBottomOpen = useIdeStore((s) => s.setBottomOpen);
  const addTerminal = useIdeStore((s) => s.addTerminal);
  const setRightAiOpen = useIdeStore((s) => s.setRightAiOpen);
  const setPaletteOpen = useIdeStore((s) => s.setPaletteOpen);
  const setAppearanceOpen = useIdeStore((s) => s.setAppearanceOpen);
  const setSetupOpen = useIdeStore((s) => s.setSetupOpen);
  const toggleEcoMode = useIdeStore((s) => s.toggleEcoMode);
  const runDetectedTask = useIdeStore((s) => s.runDetectedTask);
  const runEslintScan = useIdeStore((s) => s.runEslintScan);

  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const menuBarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: globalThis.MouseEvent) => {
      if (menuBarRef.current && !menuBarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [openMenu]);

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
    | { kind: "item"; label: string; shortcut?: string; onClick: () => void };

  const menus: Record<string, MenuEntry[]> = {
    File: [
      { kind: "item", label: "Open File…", onClick: () => void handleOpenSingleFile() },
      { kind: "item", label: "Open Folder…", onClick: () => void addProject() },
      { kind: "sep" },
      {
        kind: "item",
        label: "Save",
        shortcut: "Ctrl+S",
        onClick: () => {
          if (activeFilePath) void saveFile(activeFilePath);
        },
      },
      {
        kind: "item",
        label: "Close Tab",
        onClick: () => {
          if (activeFilePath) closeFileTab(activeFilePath);
        },
      },
      { kind: "sep" },
      { kind: "item", label: "Settings", shortcut: "Ctrl+Alt+A", onClick: () => setAppearanceOpen(true) },
    ],
    Edit: [
      {
        kind: "item",
        label: "Undo",
        shortcut: "Ctrl+Z",
        onClick: () => document.execCommand("undo"),
      },
      {
        kind: "item",
        label: "Redo",
        shortcut: "Ctrl+Y",
        onClick: () => document.execCommand("redo"),
      },
      { kind: "sep" },
      { kind: "item", label: "Find in Files", shortcut: "Ctrl+Shift+F", onClick: () => selectLeftTab("search") },
    ],
    Selection: [
      {
        kind: "item",
        label: "Select All",
        shortcut: "Ctrl+A",
        onClick: () => {
          const view = activeFilePath ? getRegisteredEditorView(activeFilePath) : undefined;
          if (view) {
            view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
            view.focus();
          }
        },
      },
    ],
    View: [
      { kind: "item", label: "Command Palette…", shortcut: "Ctrl+P", onClick: () => setPaletteOpen(true) },
      { kind: "sep" },
      { kind: "item", label: "Explorer", shortcut: "Ctrl+B", onClick: () => selectLeftTab("explorer") },
      { kind: "item", label: "Source Control (Git)", onClick: () => selectLeftTab("git") },
      { kind: "item", label: "VS Code Themes", onClick: () => selectLeftTab("extensions") },
      { kind: "item", label: "AI Agent Panel", shortcut: "Ctrl+L", onClick: () => setRightAiOpen(!rightAiOpen) },
      { kind: "sep" },
      { kind: "item", label: "Toggle Fullscreen", shortcut: "F11", onClick: onToggleFullscreen },
    ],
    Go: [
      { kind: "item", label: "Go to File…", shortcut: "Ctrl+P", onClick: () => setPaletteOpen(true, "") },
      { kind: "item", label: "Go to Symbol…", shortcut: "@", onClick: () => setPaletteOpen(true, "@") },
      { kind: "item", label: "Go to Line…", shortcut: ":", onClick: () => setPaletteOpen(true, ":") },
    ],
    Run: [
      {
        kind: "item",
        label: primaryTask ? `Run ${primaryTask.label}` : "Run Workspace Task",
        shortcut: "F5",
        onClick: () => runDetectedTask(primaryTask ?? undefined),
      },
      { kind: "item", label: "Run ESLint Scan", onClick: () => void runEslintScan() },
    ],
    Terminal: [
      {
        kind: "item",
        label: "New Terminal",
        onClick: () => {
          addTerminal();
          setBottomOpen(true);
        },
      },
      { kind: "item", label: "Toggle Terminal", shortcut: "Ctrl+`", onClick: () => setBottomOpen(!bottomOpen) },
    ],
    Help: [
      { kind: "item", label: "Setup & VS Code Import", onClick: () => setSetupOpen(true) },
      { kind: "item", label: "Settings & Shortcuts", onClick: () => setAppearanceOpen(true) },
    ],
  };

  return (
    <header
      data-tauri-drag-region
      onMouseDown={onDragStart}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        onToggleMaximize();
      }}
      className="mcode-glass-navbar shrink-0 flex items-center justify-between px-3 gap-2 select-none z-30"
    >
      {/* Left: Brand + Classic IDE Menu Bar + Workspace Pill */}
      <div className="flex items-center gap-1.5 min-w-0">
        <div className="flex items-center gap-1.5 pr-1 shrink-0">
          <MCodeLogo size={16} className="shrink-0" />
          <span className="text-[13px] font-semibold tracking-tight" style={{ color: "var(--text-primary)" }}>
            MCode
          </span>
        </div>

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
                  className="h-6 px-2 rounded text-[12px] transition-colors cursor-pointer"
                  style={{
                    background: isOpen ? "var(--surface-elevated)" : "transparent",
                    color: isOpen ? "var(--text-primary)" : "var(--text-secondary)",
                  }}
                >
                  {name}
                </button>

                <AnimatePresence>
                  {isOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -4, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -4, scale: 0.98 }}
                      transition={{ duration: 0.1 }}
                      className="absolute left-0 top-7 w-56 rounded-lg border p-1 shadow-2xl z-50"
                      style={{
                        background: "var(--surface-card)",
                        borderColor: "var(--glass-border)",
                      }}
                    >
                      {menus[name].map((entry, idx) =>
                        entry.kind === "sep" ? (
                          <div
                            key={`sep-${idx}`}
                            className="my-1 border-t"
                            style={{ borderColor: "var(--glass-border)" }}
                          />
                        ) : (
                          <button
                            key={entry.label}
                            type="button"
                            onClick={() => {
                              setOpenMenu(null);
                              entry.onClick();
                            }}
                            className="w-full h-7 px-2.5 rounded-md flex items-center justify-between gap-3 text-[12px] hover:bg-white/8 transition-colors cursor-pointer text-left"
                            style={{ color: "var(--text-primary)" }}
                          >
                            <span className="truncate">{entry.label}</span>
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
          className="h-6 flex items-center gap-1.5 px-2 rounded-md border text-[12px] hover:bg-white/6 transition-colors cursor-pointer truncate max-w-44"
          style={{
            borderColor: "var(--glass-border)",
            background: "rgba(17, 21, 30, 0.55)",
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
        whileHover={{ scale: 1.01 }}
        whileTap={{ scale: 0.99 }}
        onClick={() => setPaletteOpen(true)}
        className="hidden md:flex items-center justify-between gap-3 w-64 md:w-80 lg:w-[400px] min-w-0 h-[26px] px-2.5 rounded-lg border text-[12px] hover:bg-white/6 transition-colors cursor-pointer"
        style={{
          borderColor: "var(--glass-border)",
          background: "rgba(16, 17, 22, 0.7)",
          color: "var(--text-muted)",
        }}
      >
        <span className="flex items-center gap-2 min-w-0">
          <MagnifyingGlass size={13} weight="bold" className="shrink-0" />
          <span className="truncate">Search files or commands</span>
        </span>
        <kbd className="keycap shrink-0">Ctrl+P</kbd>
      </motion.button>

      {/* Right: Run (F5), AI Model Pill, Eco Mode, Panel & Window Controls */}
      <div className="flex items-center gap-1 shrink-0">
        {primaryTask && (
          <motion.button
            type="button"
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.96 }}
            onClick={() => runDetectedTask(primaryTask)}
            title={`Run ${primaryTask.label} (F5)`}
            className="h-6 px-2 rounded-md border flex items-center gap-1.5 text-[11px] font-medium hover:bg-white/8 transition-colors cursor-pointer"
            style={{
              borderColor: "var(--accent-border)",
              background: "var(--accent-soft)",
              color: "var(--accent)",
            }}
          >
            <Play size={12} weight="fill" />
            <span className="hidden sm:inline">{primaryTask.label}</span>
          </motion.button>
        )}

        <motion.button
          type="button"
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.97 }}
          onClick={() => setRightAiOpen(!rightAiOpen)}
          title="Toggle AI Panel & Model"
          className="hidden sm:flex h-6 px-2 rounded-md border items-center gap-1.5 text-[11px] hover:bg-white/6 transition-colors cursor-pointer"
          style={{
            borderColor: "var(--glass-border)",
            background: "rgba(17, 21, 30, 0.55)",
            color: "var(--text-secondary)",
          }}
        >
          <Sparkle size={13} weight="duotone" style={{ color: "var(--accent)" }} />
          <span className="mono-font truncate max-w-28">{aiPillLabel}</span>
        </motion.button>

        <button
          type="button"
          onClick={() => void toggleEcoMode()}
          title={ecoMode ? "Eco Mode active (click to enable LSP)" : "Enable Eco Mode (low-RAM/GPU)"}
          className="h-6 px-2 rounded-md border flex items-center gap-1 text-[11px] hover:bg-white/6 transition-colors cursor-pointer"
          style={{
            borderColor: ecoMode ? "rgba(76, 195, 138, 0.35)" : "var(--glass-border)",
            color: ecoMode ? "var(--sem-positive)" : "var(--text-muted)",
          }}
        >
          <Cpu size={13} weight="regular" />
          <span className="hidden sm:inline">{ecoMode ? "Eco" : "LSP"}</span>
        </button>

        <div className="w-px h-4 mx-1" style={{ background: "var(--glass-border)" }} />

        <HeaderIconBtn
          active={leftBarOpen}
          onClick={() => setLeftBarOpen(!leftBarOpen)}
          title="Toggle Explorer (Ctrl+B)"
        >
          <SidebarSimple size={15} weight={leftBarOpen ? "duotone" : "regular"} />
        </HeaderIconBtn>

        <HeaderIconBtn
          active={bottomOpen}
          onClick={() => setBottomOpen(!bottomOpen)}
          title="Toggle Terminal (Ctrl+`)"
        >
          <TerminalWindow size={15} weight={bottomOpen ? "duotone" : "regular"} />
        </HeaderIconBtn>

        <HeaderIconBtn
          active={rightAiOpen}
          onClick={() => setRightAiOpen(!rightAiOpen)}
          title="Toggle AI Panel (Ctrl+L)"
        >
          <SidebarSimple size={15} weight={rightAiOpen ? "duotone" : "regular"} className="scale-x-[-1]" />
        </HeaderIconBtn>

        <div className="w-px h-4 mx-1" style={{ background: "var(--glass-border)" }} />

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
      className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-white/8 transition-colors cursor-pointer"
      style={{
        color: active ? "var(--text-primary)" : "var(--text-muted)",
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
      className="w-6 h-6 rounded-md flex items-center justify-center transition-colors cursor-pointer hover:bg-white/8"
      style={{
        color: active ? "var(--accent)" : danger ? "var(--text-secondary)" : "var(--text-muted)",
      }}
    >
      {children}
    </button>
  );
}
