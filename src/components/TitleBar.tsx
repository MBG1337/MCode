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
import { copyLineDown, moveLineDown, moveLineUp, redo, toggleComment, undo } from "@codemirror/commands";
import { openSearchPanel, selectNextOccurrence } from "@codemirror/search";
import { getRegisteredEditorView } from "../lib/aiContext";
import { spring } from "../lib/motion";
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
  const updateInfo = useIdeStore((s) => s.updateInfo);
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
  const saveAllFiles = useIdeStore((s) => s.saveAllFiles);
  const closeFileTab = useIdeStore((s) => s.closeFileTab);
  const closeAllTabs = useIdeStore((s) => s.closeAllTabs);
  const toggleWordWrap = useIdeStore((s) => s.toggleWordWrap);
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

  const runEditorCmd = (fn: (view: NonNullable<ReturnType<typeof getRegisteredEditorView>>) => boolean) => {
    const view = activeFilePath ? getRegisteredEditorView(activeFilePath) : undefined;
    if (view) {
      fn(view);
      view.focus();
    }
  };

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
        label: "Save All",
        onClick: () => void saveAllFiles(),
      },
      {
        kind: "item",
        label: "Close Tab",
        onClick: () => {
          if (activeFilePath) closeFileTab(activeFilePath);
        },
      },
      {
        kind: "item",
        label: "Close All Tabs",
        onClick: closeAllTabs,
      },
      { kind: "sep" },
      { kind: "item", label: "Settings", shortcut: "Ctrl+Alt+A", onClick: () => setAppearanceOpen(true) },
    ],
    Edit: [
      { kind: "item", label: "Undo", shortcut: "Ctrl+Z", onClick: () => runEditorCmd(undo) },
      { kind: "item", label: "Redo", shortcut: "Ctrl+Y", onClick: () => runEditorCmd(redo) },
      { kind: "sep" },
      { kind: "item", label: "Find in File", shortcut: "Ctrl+F", onClick: () => runEditorCmd(openSearchPanel) },
      { kind: "item", label: "Find in Files", shortcut: "Ctrl+Shift+F", onClick: () => selectLeftTab("search") },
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
      { kind: "item", label: "Add Next Occurrence", shortcut: "Ctrl+D", onClick: () => runEditorCmd(selectNextOccurrence) },
      { kind: "sep" },
      { kind: "item", label: "Move Line Up", shortcut: "Alt+Up", onClick: () => runEditorCmd(moveLineUp) },
      { kind: "item", label: "Move Line Down", shortcut: "Alt+Down", onClick: () => runEditorCmd(moveLineDown) },
      { kind: "item", label: "Duplicate Line Down", shortcut: "Shift+Alt+Down", onClick: () => runEditorCmd(copyLineDown) },
    ],
    View: [
      { kind: "item", label: "Command Palette…", shortcut: "Ctrl+Shift+P", onClick: () => setPaletteOpen(true, ">") },
      { kind: "sep" },
      { kind: "item", label: "Explorer", shortcut: "Ctrl+Shift+E", onClick: () => selectLeftTab("explorer") },
      { kind: "item", label: "Search", shortcut: "Ctrl+Shift+F", onClick: () => selectLeftTab("search") },
      { kind: "item", label: "Source Control (Git)", shortcut: "Ctrl+Shift+G", onClick: () => selectLeftTab("git") },
      { kind: "item", label: "VS Code Themes", shortcut: "Ctrl+Shift+X", onClick: () => selectLeftTab("extensions") },
      {
        kind: "item",
        label: "Problems",
        shortcut: "Ctrl+Shift+M",
        onClick: () => {
          setBottomOpen(true);
          setBottomTab("eslint");
        },
      },
      { kind: "item", label: "AI Agent Panel", shortcut: "Ctrl+L", onClick: () => setRightAiOpen(!rightAiOpen) },
      { kind: "sep" },
      { kind: "item", label: "Toggle Word Wrap", shortcut: "Alt+Z", onClick: toggleWordWrap },
      { kind: "item", label: "Toggle Fullscreen", shortcut: "F11", onClick: onToggleFullscreen },
    ],
    Go: [
      { kind: "item", label: "Go to File…", shortcut: "Ctrl+P", onClick: () => setPaletteOpen(true, "") },
      { kind: "item", label: "Go to Symbol…", shortcut: "Ctrl+Shift+O", onClick: () => setPaletteOpen(true, "@") },
      { kind: "item", label: "Go to Line…", shortcut: "Ctrl+G", onClick: () => setPaletteOpen(true, ":") },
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
            const secondary = ["Selection", "View", "Go", "Run"].includes(name);
            return (
              <div
                key={name}
                className={secondary ? "relative hidden 2xl:block" : "relative"}
              >
                <button
                  type="button"
                  onClick={() => setOpenMenu(isOpen ? null : name)}
                  onMouseEnter={() => {
                    if (openMenu && openMenu !== name) setOpenMenu(name);
                  }}
                  className="pressable h-7 px-2.5 rounded-md text-[12px] cursor-pointer hover:bg-[var(--hover)]"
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
            className="pressable h-7 px-2.5 rounded-lg border flex items-center gap-1.5 text-[11px] font-medium hover:bg-[var(--accent-soft)] cursor-pointer"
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
