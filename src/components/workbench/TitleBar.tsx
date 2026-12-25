import { useEffect, useRef, useState, type MouseEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  LayoutGrid,
  Minus,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Search,
  Square,
  X,
} from "lucide-react";
import { commandRegistry } from "../../core/commands";
import { keybindingService } from "../../core/keybindings";
import { useLayoutStore } from "../../core/layoutStore";
import { formatGreetingMessage } from "../../lib/greeting";
import { useIdeStore } from "../../store/useIdeStore";
import { MCodeLogo } from "../MCodeLogo";
import { MenuEntryList, type ContextMenuEntry } from "./ContextMenu";

interface TitleBarProps {
  isMaximized: boolean;
  isFullscreen: boolean;
  logoVisible?: boolean;
  showGreeting?: boolean;
  onDragStart: (e: MouseEvent<HTMLDivElement>) => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onToggleFullscreen: () => void;
  onClose: () => void;
}

export function TitleBar({
  isMaximized,
  isFullscreen,
  logoVisible = true,
  showGreeting = false,
  onDragStart,
  onMinimize,
  onToggleMaximize,
  onToggleFullscreen,
  onClose,
}: TitleBarProps) {
  const activeProjectName = useIdeStore(
    (s) => s.projects.find((p) => p.id === s.activeProjectId)?.name ?? ""
  );
  const githubProfile = useIdeStore((s) => s.githubProfile);
  const greetingText = formatGreetingMessage(githubProfile);
  const activeFilePath = useIdeStore((s) =>
    s.activeCenterTarget && !s.activeCenterTarget.startsWith("special:") && !s.activeCenterTarget.startsWith("untitled:")
      ? s.activeCenterTarget
      : null
  );
  const autoSave = useIdeStore((s) => s.autoSave);
  const wordWrap = useIdeStore((s) => s.wordWrap);
  const ecoMode = useIdeStore((s) => s.ecoMode);
  const updateInfo = useIdeStore((s) => s.updateInfo);
  const navIndex = useIdeStore((s) => s.navIndex);
  const navLength = useIdeStore((s) => s.navHistory.length);
  const goBack = useIdeStore((s) => s.goBack);
  const goForward = useIdeStore((s) => s.goForward);

  const primarySideBarOpen = useLayoutStore((s) => s.primarySideBarOpen);
  const secondarySideBarOpen = useLayoutStore((s) => s.secondarySideBarOpen);
  const panelOpen = useLayoutStore((s) => s.panelOpen);
  const centeredLayout = useLayoutStore((s) => s.centeredLayout);
  const zenMode = useLayoutStore((s) => s.zenMode);
  const settings = useLayoutStore((s) => s.settings);

  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [, setKbVersion] = useState(0);
  const menuBarRef = useRef<HTMLDivElement | null>(null);
  const customizeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => keybindingService.subscribe(() => setKbVersion((v) => v + 1)), []);

  useEffect(() => {
    if (!openMenu && !customizeOpen) return;
    const onDown = (e: globalThis.MouseEvent) => {
      if (openMenu && menuBarRef.current && !menuBarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
      if (customizeOpen && customizeRef.current && !customizeRef.current.contains(e.target as Node)) {
        setCustomizeOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenu(null);
        setCustomizeOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [openMenu, customizeOpen]);

  const kb = (id: string) => keybindingService.getDisplayBinding(id) || undefined;
  const run = (id: string) => () => {
    commandRegistry.execute(id);
  };

  const menus: Array<{ label: string; items: ContextMenuEntry[] }> = [
    {
      label: "File",
      items: [
        { kind: "item", label: "New Text File", shortcut: kb("workbench.action.files.newUntitledFile"), onClick: run("workbench.action.files.newUntitledFile") },
        { kind: "item", label: "New Window", shortcut: kb("workbench.action.newWindow"), onClick: run("workbench.action.newWindow") },
        { kind: "sep" },
        { kind: "item", label: "Open File…", shortcut: kb("workbench.action.files.openFile"), onClick: run("workbench.action.files.openFile") },
        { kind: "item", label: "Open Folder…", shortcut: kb("workbench.action.files.openFolder"), onClick: run("workbench.action.files.openFolder") },
        { kind: "sep" },
        { kind: "item", label: "Save", shortcut: kb("workbench.action.files.save"), disabled: !activeFilePath && !useIdeStore.getState().activeCenterTarget?.startsWith("untitled:"), onClick: run("workbench.action.files.save") },
        { kind: "item", label: "Save As…", shortcut: kb("workbench.action.files.saveAs"), onClick: run("workbench.action.files.saveAs") },
        { kind: "item", label: "Save All", shortcut: kb("workbench.action.files.saveAll"), onClick: run("workbench.action.files.saveAll") },
        { kind: "sep" },
        { kind: "item", label: "Auto Save", checked: autoSave, onClick: run("workbench.action.files.toggleAutoSave") },
        { kind: "item", label: "Revert File", disabled: !activeFilePath, onClick: run("workbench.action.files.revert") },
        { kind: "sep" },
        {
          kind: "item",
          label: "Preferences",
          submenu: [
            { kind: "item", label: "Settings", shortcut: kb("workbench.action.openSettings"), onClick: run("workbench.action.openSettings") },
            { kind: "item", label: "Open User Settings (JSON)", onClick: run("workbench.action.openSettingsJson") },
            { kind: "item", label: "Keyboard Shortcuts", shortcut: kb("workbench.action.openGlobalKeybindings"), onClick: run("workbench.action.openGlobalKeybindings") },
            { kind: "item", label: "Color Theme", onClick: run("workbench.action.selectTheme") },
            { kind: "sep" },
            { kind: "item", label: "Setup & VS Code Import", onClick: run("workbench.action.openSetup") },
          ],
        },
        { kind: "sep" },
        { kind: "item", label: "Close Editor", shortcut: kb("workbench.action.closeActiveEditor"), onClick: run("workbench.action.closeActiveEditor") },
        { kind: "item", label: "Close Folder", onClick: run("workbench.action.closeFolder") },
        { kind: "sep" },
        { kind: "item", label: "Exit", shortcut: "Alt+F4", onClick: onClose },
      ],
    },
    {
      label: "Edit",
      items: [
        { kind: "item", label: "Undo", shortcut: kb("editor.action.undo"), onClick: run("editor.action.undo") },
        { kind: "item", label: "Redo", shortcut: kb("editor.action.redo"), onClick: run("editor.action.redo") },
        { kind: "sep" },
        { kind: "item", label: "Cut", shortcut: "Ctrl+X", onClick: () => document.execCommand("cut") },
        { kind: "item", label: "Copy", shortcut: "Ctrl+C", onClick: () => document.execCommand("copy") },
        { kind: "item", label: "Paste", shortcut: "Ctrl+V", onClick: () => document.execCommand("paste") },
        { kind: "sep" },
        { kind: "item", label: "Find", shortcut: kb("actions.find"), onClick: run("actions.find") },
        { kind: "item", label: "Replace", shortcut: kb("editor.action.startFindReplaceAction"), onClick: run("editor.action.startFindReplaceAction") },
        { kind: "sep" },
        { kind: "item", label: "Find in Files", shortcut: kb("workbench.view.search"), onClick: run("workbench.view.search") },
        { kind: "sep" },
        { kind: "item", label: "Toggle Line Comment", shortcut: kb("editor.action.commentLine"), onClick: run("editor.action.commentLine") },
        { kind: "item", label: "Toggle Block Comment", shortcut: kb("editor.action.blockComment"), onClick: run("editor.action.blockComment") },
        { kind: "item", label: "Format Document", shortcut: kb("editor.action.formatDocument"), onClick: run("editor.action.formatDocument") },
      ],
    },
    {
      label: "Selection",
      items: [
        { kind: "item", label: "Select All", shortcut: "Ctrl+A", onClick: () => document.execCommand("selectAll") },
        { kind: "sep" },
        { kind: "item", label: "Copy Line Up", shortcut: kb("editor.action.copyLinesUpAction"), onClick: run("editor.action.copyLinesUpAction") },
        { kind: "item", label: "Copy Line Down", shortcut: kb("editor.action.copyLinesDownAction"), onClick: run("editor.action.copyLinesDownAction") },
        { kind: "item", label: "Move Line Up", shortcut: kb("editor.action.moveLinesUpAction"), onClick: run("editor.action.moveLinesUpAction") },
        { kind: "item", label: "Move Line Down", shortcut: kb("editor.action.moveLinesDownAction"), onClick: run("editor.action.moveLinesDownAction") },
        { kind: "item", label: "Delete Line", shortcut: kb("editor.action.deleteLines"), onClick: run("editor.action.deleteLines") },
        { kind: "sep" },
        { kind: "item", label: "Add Next Occurrence", shortcut: kb("editor.action.addSelectionToNextFindMatch"), onClick: run("editor.action.addSelectionToNextFindMatch") },
        { kind: "item", label: "Select All Occurrences", shortcut: kb("editor.action.selectHighlights"), onClick: run("editor.action.selectHighlights") },
      ],
    },
    {
      label: "View",
      items: [
        { kind: "item", label: "Command Palette…", shortcut: kb("workbench.action.showCommands"), onClick: run("workbench.action.showCommands") },
        { kind: "sep" },
        {
          kind: "item",
          label: "Appearance",
          submenu: [
            { kind: "item", label: "Full Screen", shortcut: kb("workbench.action.toggleFullScreen"), checked: isFullscreen, onClick: onToggleFullscreen },
            { kind: "item", label: "Zen Mode", shortcut: kb("workbench.action.toggleZenMode"), checked: zenMode, onClick: run("workbench.action.toggleZenMode") },
            { kind: "item", label: "Centered Layout", checked: centeredLayout, onClick: run("workbench.action.toggleCenteredLayout") },
            { kind: "sep" },
            { kind: "item", label: "Primary Side Bar", shortcut: kb("workbench.action.toggleSidebarVisibility"), checked: primarySideBarOpen, onClick: run("workbench.action.toggleSidebarVisibility") },
            { kind: "item", label: "Secondary Side Bar", shortcut: kb("workbench.action.toggleAuxiliaryBar"), checked: secondarySideBarOpen, onClick: run("workbench.action.toggleAuxiliaryBar") },
            { kind: "item", label: "Panel", shortcut: kb("workbench.action.togglePanel"), checked: panelOpen, onClick: run("workbench.action.togglePanel") },
            { kind: "sep" },
            { kind: "item", label: "Minimap", checked: settings.minimap, onClick: run("editor.action.toggleMinimap") },
            { kind: "item", label: "Breadcrumbs", checked: settings.breadcrumbs, onClick: run("workbench.action.toggleBreadcrumbs") },
            { kind: "item", label: "Sticky Scroll", checked: settings.stickyScroll, onClick: run("editor.action.toggleStickyScroll") },
          ],
        },
        {
          kind: "item",
          label: "Editor Layout",
          submenu: [
            { kind: "item", label: "Split Right", shortcut: kb("workbench.action.splitEditorRight"), onClick: run("workbench.action.splitEditorRight") },
            { kind: "item", label: "Split Down", onClick: run("workbench.action.splitEditorDown") },
            { kind: "sep" },
            { kind: "item", label: "Close All Editors", shortcut: kb("workbench.action.closeAllEditors"), onClick: run("workbench.action.closeAllEditors") },
          ],
        },
        { kind: "sep" },
        { kind: "item", label: "Explorer", shortcut: kb("workbench.view.explorer"), onClick: run("workbench.view.explorer") },
        { kind: "item", label: "Search", shortcut: kb("workbench.view.search"), onClick: run("workbench.view.search") },
        { kind: "item", label: "Source Control", shortcut: kb("workbench.view.scm"), onClick: run("workbench.view.scm") },
        { kind: "item", label: "Run and Debug", shortcut: kb("workbench.view.debug"), onClick: run("workbench.view.debug") },
        { kind: "item", label: "Extensions", shortcut: kb("workbench.view.extensions"), onClick: run("workbench.view.extensions") },
        { kind: "sep" },
        { kind: "item", label: "Problems", shortcut: kb("workbench.actions.view.problems"), onClick: run("workbench.actions.view.problems") },
        { kind: "item", label: "Output", shortcut: kb("workbench.action.output.toggleOutput"), onClick: run("workbench.action.output.toggleOutput") },
        { kind: "item", label: "Terminal", shortcut: kb("workbench.action.terminal.toggleTerminal"), onClick: run("workbench.action.terminal.toggleTerminal") },
        { kind: "sep" },
        { kind: "item", label: "Word Wrap", shortcut: kb("editor.action.toggleWordWrap"), checked: wordWrap, onClick: run("editor.action.toggleWordWrap") },
      ],
    },
    {
      label: "Go",
      items: [
        { kind: "item", label: "Back", shortcut: kb("workbench.action.navigateBack"), onClick: run("workbench.action.navigateBack") },
        { kind: "item", label: "Forward", shortcut: kb("workbench.action.navigateForward"), onClick: run("workbench.action.navigateForward") },
        { kind: "sep" },
        { kind: "item", label: "Switch Editor", submenu: [
          { kind: "item", label: "Next Editor", shortcut: kb("workbench.action.nextEditor"), onClick: run("workbench.action.nextEditor") },
          { kind: "item", label: "Previous Editor", shortcut: kb("workbench.action.previousEditor"), onClick: run("workbench.action.previousEditor") },
          { kind: "item", label: "Reopen Closed Editor", shortcut: kb("workbench.action.reopenClosedEditor"), onClick: run("workbench.action.reopenClosedEditor") },
        ]},
        { kind: "sep" },
        { kind: "item", label: "Go to File…", shortcut: kb("workbench.action.quickOpen"), onClick: run("workbench.action.quickOpen") },
        { kind: "item", label: "Go to Symbol in Workspace…", shortcut: kb("workbench.action.showAllSymbols"), onClick: run("workbench.action.showAllSymbols") },
        { kind: "item", label: "Go to Symbol in Editor…", shortcut: kb("workbench.action.gotoSymbol"), onClick: run("workbench.action.gotoSymbol") },
        { kind: "item", label: "Go to Definition", shortcut: kb("editor.action.revealDefinition"), onClick: run("editor.action.revealDefinition") },
        { kind: "item", label: "Go to Line/Column…", shortcut: kb("workbench.action.gotoLine"), onClick: run("workbench.action.gotoLine") },
        { kind: "sep" },
        { kind: "item", label: "Next Problem", shortcut: kb("editor.action.marker.next"), onClick: run("editor.action.marker.next") },
        { kind: "item", label: "Previous Problem", shortcut: kb("editor.action.marker.prev"), onClick: run("editor.action.marker.prev") },
      ],
    },
    {
      label: "Run",
      items: [
        { kind: "item", label: "Run Active Task", shortcut: kb("workbench.action.tasks.runTask"), onClick: run("workbench.action.tasks.runTask") },
        { kind: "item", label: "Show Run and Debug", shortcut: kb("workbench.view.debug"), onClick: run("workbench.view.debug") },
        { kind: "sep" },
        { kind: "item", label: "Run ESLint Diagnostics", onClick: run("workbench.action.eslintScan") },
      ],
    },
    {
      label: "Terminal",
      items: [
        { kind: "item", label: "New Terminal", shortcut: kb("workbench.action.terminal.new"), onClick: run("workbench.action.terminal.new") },
        { kind: "item", label: "Split Terminal", onClick: run("workbench.action.terminal.split") },
        { kind: "sep" },
        { kind: "item", label: "Run Build Task…", shortcut: kb("workbench.action.tasks.build"), onClick: run("workbench.action.tasks.build") },
        { kind: "item", label: "Toggle Terminal", shortcut: kb("workbench.action.terminal.toggleTerminal"), onClick: run("workbench.action.terminal.toggleTerminal") },
      ],
    },
    {
      label: "Help",
      items: [
        { kind: "item", label: "Show All Commands", shortcut: kb("workbench.action.showCommands"), onClick: run("workbench.action.showCommands") },
        { kind: "item", label: "Keyboard Shortcuts", shortcut: kb("workbench.action.openGlobalKeybindings"), onClick: run("workbench.action.openGlobalKeybindings") },
        { kind: "sep" },
        { kind: "item", label: "Setup & VS Code Import", onClick: run("workbench.action.openSetup") },
        { kind: "item", label: "Power Saving Mode", checked: ecoMode, onClick: run("workbench.action.toggleEcoMode") },
        { kind: "item", label: "Low Usage Mode (Switch to GPUI)", onClick: run("workbench.action.switchToGpui") },
        { kind: "sep" },
        { kind: "item", label: "Check for Updates…", onClick: run("workbench.action.checkUpdates") },
      ],
    },
  ];

  const customizeItems: ContextMenuEntry[] = [
    { kind: "item", label: "Primary Side Bar", shortcut: kb("workbench.action.toggleSidebarVisibility"), checked: primarySideBarOpen, onClick: run("workbench.action.toggleSidebarVisibility") },
    { kind: "item", label: "Panel", shortcut: kb("workbench.action.togglePanel"), checked: panelOpen, onClick: run("workbench.action.togglePanel") },
    { kind: "item", label: "Secondary Side Bar", shortcut: kb("workbench.action.toggleAuxiliaryBar"), checked: secondarySideBarOpen, onClick: run("workbench.action.toggleAuxiliaryBar") },
    { kind: "sep" },
    { kind: "item", label: "Centered Layout", checked: centeredLayout, onClick: run("workbench.action.toggleCenteredLayout") },
    { kind: "item", label: "Zen Mode", shortcut: kb("workbench.action.toggleZenMode"), checked: zenMode, onClick: run("workbench.action.toggleZenMode") },
    { kind: "sep" },
    { kind: "item", label: "Minimap", checked: settings.minimap, onClick: run("editor.action.toggleMinimap") },
    { kind: "item", label: "Breadcrumbs", checked: settings.breadcrumbs, onClick: run("workbench.action.toggleBreadcrumbs") },
    { kind: "item", label: "Sticky Scroll", checked: settings.stickyScroll, onClick: run("editor.action.toggleStickyScroll") },
  ];

  return (
    <header
      data-tauri-drag-region
      data-tour="titlebar"
      onMouseDown={onDragStart}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        onToggleMaximize();
      }}
      className="glass-titlebar h-[42px] shrink-0 flex items-center justify-between select-none border-b z-40"
      style={{
        color: "var(--text-primary)",
      }}
    >
      {/* Left: App Icon + Native-Style Menu Bar */}
      <div className="flex items-center h-full min-w-0 pl-2.5 gap-1">
        <button
          type="button"
          onClick={() => commandRegistry.execute("workbench.action.showCommands")}
          title="MCode"
          className="w-6 h-6 flex items-center justify-center rounded-[4px] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0 mr-0.5"
        >
          <span
            data-mcode-nav-logo="true"
            className="w-4 h-4 flex items-center justify-center"
            style={{ opacity: logoVisible ? 1 : 0 }}
          >
            <MCodeLogo size={16} />
          </span>
        </button>

        <div ref={menuBarRef} className="hidden md:flex items-center h-full relative shrink-0">
          {menus.map((menu) => {
            const isOpen = openMenu === menu.label;
            return (
              <div key={menu.label} className="relative h-full flex items-center">
                <button
                  type="button"
                  onClick={() => setOpenMenu(isOpen ? null : menu.label)}
                  onMouseEnter={() => {
                    if (openMenu && openMenu !== menu.label) setOpenMenu(menu.label);
                  }}
                  className="h-7 px-2 rounded-lg text-[12.5px] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                  style={{
                    background: isOpen ? "var(--bg-active)" : undefined,
                    color: isOpen ? "var(--text-primary)" : "var(--text-secondary)",
                  }}
                >
                  {menu.label}
                </button>

                {isOpen && (
                  <div
                    className="glass-overlay vscode-menu-enter absolute left-0 top-[37px] min-w-[240px] rounded-[6px] py-1 z-[90]"
                  >
                    <MenuEntryList items={menu.items} onClose={() => setOpenMenu(null)} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Center: Navigation arrows + Command Center Pill */}
      <div className="flex items-center gap-1.5 min-w-0 flex-1 justify-center px-2">
        <div className="hidden lg:flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            disabled={navIndex <= 0}
            onClick={goBack}
            title={`Go Back (${kb("workbench.action.navigateBack") ?? "Alt+Left"})`}
            className="w-[22px] h-[22px] rounded-[4px] flex items-center justify-center hover:bg-[var(--bg-hover)] disabled:opacity-30 cursor-pointer disabled:cursor-default"
            style={{ color: "var(--text-secondary)" }}
          >
            <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            disabled={navIndex >= navLength - 1}
            onClick={goForward}
            title={`Go Forward (${kb("workbench.action.navigateForward") ?? "Alt+Right"})`}
            className="w-[22px] h-[22px] rounded-[4px] flex items-center justify-center hover:bg-[var(--bg-hover)] disabled:opacity-30 cursor-pointer disabled:cursor-default"
            style={{ color: "var(--text-secondary)" }}
          >
            <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.6} />
          </button>
        </div>

        <button
          type="button"
          data-tour="command"
          onClick={() => commandRegistry.execute("workbench.action.quickOpen")}
          title={`Search files and commands (${kb("workbench.action.quickOpen") ?? "Ctrl+P"})`}
          className="h-[28px] w-full max-w-[400px] min-w-0 px-3 rounded-[10px] border flex items-center justify-center gap-1.5 text-[12px] cursor-pointer transition-colors hover:bg-[var(--bg-hover)] overflow-hidden"
          style={{
            backgroundColor: "var(--bg-hover)",
            borderColor: "var(--border-strong)",

            color: showGreeting || !activeProjectName ? "var(--text-primary)" : "var(--text-secondary)",
          }}
        >
          {logoVisible && showGreeting && activeProjectName ? (
            <span
              key={greetingText}
              className="wb-greeting-enter flex items-center gap-1.5 min-w-0"
            >
              {githubProfile?.avatarUrl ? (
                <img
                  src={githubProfile.avatarUrl}
                  alt=""
                  className="w-[14px] h-[14px] rounded-full shrink-0"
                />
              ) : (
                <span
                  aria-hidden
                  className="w-[6px] h-[6px] rounded-full shrink-0"
                  style={{ background: "var(--accent)" }}
                />
              )}
              <span className="truncate font-medium">{greetingText}</span>
            </span>
          ) : (
            <>
              <Search className="w-3 h-3 shrink-0 opacity-75" strokeWidth={1.8} />
              <span className="truncate">
                {activeProjectName || "Search or run a command"}
              </span>
            </>
          )}
        </button>
      </div>

      {/* Right: Layout Toggles + Update Badge + Custom Window Controls */}
      <div className="flex items-center h-full shrink-0">
        {updateInfo?.updateAvailable && (
          <button
            type="button"
            onClick={() => commandRegistry.execute("workbench.action.openSettings")}
            className="mr-1.5 h-[20px] px-2 rounded-[3px] text-[11px] font-medium cursor-pointer"
            style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
          >
            Update v{updateInfo.latestVersion}
          </button>
        )}

        <div className="flex items-center gap-0.5 px-1.5 h-full">
          <LayoutIconBtn
            active={primarySideBarOpen}
            onClick={run("workbench.action.toggleSidebarVisibility")}
            title={`Toggle Primary Side Bar (${kb("workbench.action.toggleSidebarVisibility") ?? "Ctrl+B"})`}
          >
            <PanelLeft className="w-[15px] h-[15px]" strokeWidth={1.6} />
          </LayoutIconBtn>

          <LayoutIconBtn
            active={panelOpen}
            onClick={run("workbench.action.togglePanel")}
            title={`Toggle Panel (${kb("workbench.action.togglePanel") ?? "Ctrl+J"})`}
          >
            <PanelBottom className="w-[15px] h-[15px]" strokeWidth={1.6} />
          </LayoutIconBtn>

          <LayoutIconBtn
            active={secondarySideBarOpen}
            onClick={run("workbench.action.toggleAuxiliaryBar")}
            title={`Toggle Secondary Side Bar (${kb("workbench.action.toggleAuxiliaryBar") ?? "Ctrl+Alt+B"})`}
          >
            <PanelRight className="w-[15px] h-[15px]" strokeWidth={1.6} />
          </LayoutIconBtn>

          <div ref={customizeRef} className="relative flex items-center">
            <LayoutIconBtn
              active={customizeOpen}
              onClick={() => setCustomizeOpen((v) => !v)}
              title="Customize Layout…"
            >
              <LayoutGrid className="w-[14px] h-[14px]" strokeWidth={1.6} />
            </LayoutIconBtn>

            {customizeOpen && (
              <div
                className="glass-overlay vscode-menu-enter absolute right-0 top-[29px] min-w-[230px] rounded-[6px] py-1 z-[90]"
              >
                <MenuEntryList items={customizeItems} onClose={() => setCustomizeOpen(false)} />
              </div>
            )}
          </div>
        </div>

        {/* Windows-native 46x35 window controls */}
        <div className="flex items-center h-full ml-1">
          <button
            type="button"
            aria-label="Minimize"
            onClick={onMinimize}
            className="w-[46px] h-[35px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            style={{ color: "var(--text-secondary)" }}
          >
            <Minus className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
          <button
            type="button"
            aria-label={isMaximized ? "Restore" : "Maximize"}
            onClick={onToggleMaximize}
            className="w-[46px] h-[35px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            style={{ color: "var(--text-secondary)" }}
          >
            {isMaximized ? (
              <Copy className="w-3 h-3 rotate-180" strokeWidth={1.5} />
            ) : (
              <Square className="w-3 h-3" strokeWidth={1.5} />
            )}
          </button>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="w-[46px] h-[35px] flex items-center justify-center hover:bg-[#e81123] hover:text-white cursor-pointer transition-colors"
            style={{ color: "var(--text-secondary)" }}
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>
      </div>
    </header>
  );
}

function LayoutIconBtn({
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
      aria-label={title}
      className="w-[24px] h-[22px] rounded-[4px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
      style={{
        color: active ? "var(--text-primary)" : "var(--text-muted)",
        background: active ? "var(--bg-hover)" : "transparent",
      }}
    >
      {children}
    </button>
  );
}
