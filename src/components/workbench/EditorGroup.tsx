import { lazy, memo, Suspense, useEffect, useRef, useState } from "react";
import { FilePlus2, FolderOpen, File, Search, Terminal, Settings2, Command, Files, ShieldAlert } from "lucide-react";
import { commandRegistry } from "../../core/commands";
import { keybindingService } from "../../core/keybindings";
import { useLayoutStore, type EditorGroupState } from "../../core/layoutStore";
import {
  is3dModelFile,
  isHtmlPreviewFile,
  isImageFile,
  isWorkspacePathTrusted,
  useIdeStore,
} from "../../store/useIdeStore";
import { formatGreetingMessage } from "../../lib/greeting";
import { wrapWebviewHtml } from "../../vscode/cmPluginBridge";
import { MCodeLogo } from "../MCodeLogo";
import { Breadcrumbs } from "./Breadcrumbs";
import { DiffViewer } from "./DiffViewer";
import { TabBar } from "./TabBar";

const CodeMirrorWorkbenchEditor = memo(lazy(() =>
  import("../CodeMirrorWorkbenchEditor").then((m) => ({ default: m.CodeMirrorWorkbenchEditor }))
));
const PreviewPane = lazy(() =>
  import("../PreviewPane").then((m) => ({ default: m.PreviewPane }))
);
const GlbViewerPane = lazy(() =>
  import("../GlbViewerPane").then((m) => ({ default: m.GlbViewerPane }))
);
const ImageViewerPane = lazy(() =>
  import("../ImageViewerPane").then((m) => ({ default: m.ImageViewerPane }))
);
const SettingsView = lazy(() =>
  import("./SettingsView").then((m) => ({ default: m.SettingsView }))
);
const KeybindingsView = lazy(() =>
  import("./KeybindingsView").then((m) => ({ default: m.KeybindingsView }))
);

interface EditorGroupProps {
  group: EditorGroupState;
  isGroupActive: boolean;
  onFocusGroup: () => void;
  onOpenFileInGroup: (path: string, name?: string, groupId?: string) => void;
  onCloseTab: (groupId: string, tabKey: string) => void;
}

function PaneLoading() {
  return (
    <div className="h-full flex items-center justify-center text-[12px]" style={{ color: "var(--text-muted)" }}>
      Loading…
    </div>
  );
}

export function EditorGroup({
  group,
  isGroupActive,
  onFocusGroup,
  onOpenFileInGroup,
  onCloseTab,
}: EditorGroupProps) {
  const projects = useIdeStore((s) => s.projects);
  const activeProjectId = useIdeStore((s) => s.activeProjectId);
  const isLightTheme = useIdeStore((s) => s.appearance.isLightTheme);
  const ecoMode = useIdeStore((s) => s.ecoMode);
  const pluginRegistry = useIdeStore((s) => s.pluginRegistry);
  const activePluginThemeId = useIdeStore((s) => s.activePluginThemeId);
  const gitOverview = useIdeStore((s) => s.gitOverview);
  const selectedCommit = useIdeStore((s) => s.selectedCommit);
  const extWebviews = useIdeStore((s) => s.extWebviews);
  const trustedWorkspaces = useIdeStore((s) => s.trustedWorkspaces);
  const restrictedWorkspaces = useIdeStore((s) => s.restrictedWorkspaces);
  const trustWorkspace = useIdeStore((s) => s.trustWorkspace);
  const restrictWorkspace = useIdeStore((s) => s.restrictWorkspace);
  const splitPreview = useIdeStore((s) => s.splitPreview);
  const previewTabOpen = useIdeStore((s) => s.previewTabOpen);
  const toggleSplitPreview = useIdeStore((s) => s.toggleSplitPreview);
  const clearSelectedCommit = useIdeStore((s) => s.clearSelectedCommit);
  const refreshWorkspace = useIdeStore((s) => s.refreshWorkspace);
  const setActiveCenterTarget = useIdeStore((s) => s.setActiveCenterTarget);

  const showBreadcrumbs = useLayoutStore((s) => s.settings.breadcrumbs);
  const setActiveTabInGroup = useLayoutStore((s) => s.setActiveTabInGroup);
  const draggingTab = useLayoutStore((s) => s.draggingTab);
  const setDraggingTab = useLayoutStore((s) => s.setDraggingTab);
  const splitGroup = useLayoutStore((s) => s.splitGroup);
  const moveTabToGroup = useLayoutStore((s) => s.moveTabToGroup);

  const [dropZone, setDropZone] = useState<"center" | "right" | "bottom" | null>(null);
  const [kbTick, setKbTick] = useState(0);
  void kbTick;

  useEffect(() => keybindingService.subscribe(() => setKbTick((v) => v + 1)), []);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const projectPath = activeProject?.path ?? "";
  const showTrustBanner =
    Boolean(projectPath) &&
    !isWorkspacePathTrusted(projectPath, trustedWorkspaces) &&
    !isWorkspacePathTrusted(projectPath, restrictedWorkspaces);

  const activeVsCodeTheme =
    pluginRegistry.themes.find((t) => t.id === activePluginThemeId) ?? null;

  const activeKey = group.activeTabKey;
  const activeTabEntry = group.tabs.find((t) => t.key === activeKey) ?? null;
  const activeFileMeta = useIdeStore((s) =>
    activeKey && !activeKey.startsWith("special:")
      ? s.openTabs.find((t) => t.path === activeKey) ?? null
      : null
  );
  const isRealFile = Boolean(activeKey && !activeKey.startsWith("special:") && !activeKey.startsWith("untitled:"));

  // Auto-open live preview once when opening an HTML file
  const autoPreviewedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!activeFileMeta || !isHtmlPreviewFile(activeFileMeta.name)) return;
    if (autoPreviewedRef.current.has(activeFileMeta.path)) return;
    autoPreviewedRef.current.add(activeFileMeta.path);
    if (!splitPreview && !previewTabOpen) {
      toggleSplitPreview();
    }
  }, [activeFileMeta?.path]);

  const handleSelectTab = (tabKey: string) => {
    setActiveTabInGroup(group.id, tabKey);
    if (!tabKey.startsWith("special:settings") && !tabKey.startsWith("special:keybindings")) {
      setActiveCenterTarget(tabKey);
    }
  };

  const handleDropZone = (e: React.DragEvent<HTMLDivElement>) => {
    if (!draggingTab) return;
    e.preventDefault();
    const tabKey = draggingTab.tabKey;
    const fromGroupId = draggingTab.fromGroupId;
    const fromGroup = useLayoutStore.getState().groups.find((g) => g.id === fromGroupId);
    const entry = fromGroup?.tabs.find((t) => t.key === tabKey);
    const zone = dropZone;
    setDropZone(null);
    setDraggingTab(null);
    if (!entry) return;

    if (zone === "right") {
      splitGroup("horizontal", entry);
    } else if (zone === "bottom") {
      splitGroup("vertical", entry);
    } else if (fromGroupId !== group.id) {
      moveTabToGroup(fromGroupId, group.id, tabKey);
    }
  };

  const renderBody = () => {
    if (!activeKey || !activeTabEntry) {
      return <EmptyEditorState />;
    }
    if (activeKey === "special:settings") {
      return (
        <Suspense fallback={<PaneLoading />}>
          <SettingsView />
        </Suspense>
      );
    }
    if (activeKey === "special:keybindings") {
      return (
        <Suspense fallback={<PaneLoading />}>
          <KeybindingsView />
        </Suspense>
      );
    }
    if (activeKey === "special:diff") {
      return (
        <DiffViewer
          repoPath={projectPath}
          gitOverview={gitOverview}
          selectedCommit={selectedCommit}
          onClearCommit={clearSelectedCommit}
          onRefreshGit={() => void refreshWorkspace()}
        />
      );
    }
    if (activeKey === "special:preview") {
      return (
        <Suspense fallback={<PaneLoading />}>
          <PreviewPane />
        </Suspense>
      );
    }
    if (activeKey.startsWith("special:webview:")) {
      const panelId = activeKey.replace("special:webview:", "");
      const panel = extWebviews.find((p) => p.panelId === panelId);
      return panel ? (
        <iframe
          key={panel.panelId}
          data-panel-id={panel.panelId}
          srcDoc={wrapWebviewHtml(panel.panelId, panel.html)}
          title={panel.title}
          sandbox="allow-scripts allow-forms allow-modals"
          className="w-full h-full border-0 bg-white"
        />
      ) : (
        <EmptyEditorState />
      );
    }

    if (is3dModelFile(activeTabEntry.label)) {
      return (
        <Suspense fallback={<PaneLoading />}>
          <GlbViewerPane filePath={activeKey} fileName={activeTabEntry.label} />
        </Suspense>
      );
    }
    if (isImageFile(activeTabEntry.label)) {
      return (
        <Suspense fallback={<PaneLoading />}>
          <ImageViewerPane filePath={activeKey} fileName={activeTabEntry.label} />
        </Suspense>
      );
    }

    return (
      <Suspense fallback={<PaneLoading />}>
        <CodeMirrorWorkbenchEditor
          key={activeKey}
          filePath={activeKey}
          fileName={activeTabEntry.label}
          isLightTheme={isLightTheme}
          ecoMode={ecoMode}
          activeVsCodeTheme={activeVsCodeTheme}
          snippets={pluginRegistry.snippets}
          languageByExt={pluginRegistry.languageByExt}
        />
      </Suspense>
    );
  };

  return (
    <div
      data-tour={isGroupActive ? "editor" : undefined}
      onMouseDown={onFocusGroup}
      className="flex-1 min-w-[200px] min-h-[120px] h-full flex flex-col overflow-hidden relative"
    >
      {group.tabs.length > 0 && (
        <TabBar
          group={group}
          isGroupActive={isGroupActive}
          onSelectTab={handleSelectTab}
          onCloseTab={(key) => onCloseTab(group.id, key)}
          onRunActive={() => commandRegistry.execute("workbench.action.tasks.runTask")}
        />
      )}

      {showTrustBanner && isGroupActive && (
        <div
          className="px-3 py-1.5 border-b flex items-center justify-between gap-2 text-[11.5px] shrink-0"
          style={{
            borderColor: "var(--border-subtle)",
            background: "var(--accent-soft)",
            color: "var(--text-primary)",
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
            <span className="truncate">
              Restricted Mode — Trust <strong>{activeProject?.name ?? projectPath}</strong> to enable tasks and extensions.
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => trustWorkspace(projectPath)}
              className="h-[22px] px-2 rounded-[3px] text-[11px] font-medium cursor-pointer"
              style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
            >
              Trust
            </button>
            <button
              type="button"
              onClick={() => restrictWorkspace(projectPath)}
              className="h-[22px] px-2 rounded-[3px] border text-[11px] cursor-pointer hover:bg-[var(--bg-hover)]"
              style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
            >
              Stay Restricted
            </button>
          </div>
        </div>
      )}

      {showBreadcrumbs && isRealFile && activeTabEntry && (
        <Breadcrumbs
          filePath={activeKey!}
          fileName={activeTabEntry.label}
          onOpenFile={(p, n) => onOpenFileInGroup(p, n, group.id)}
        />
      )}

      {/* Content + Drag-to-split overlay */}
      <div
        className="flex-1 min-h-0 flex overflow-hidden relative"
        onDragOver={(e) => {
          if (!draggingTab) return;
          e.preventDefault();
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
          const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
          if (relX > 0.72) setDropZone("right");
          else if (relY > 0.72) setDropZone("bottom");
          else setDropZone("center");
        }}
        onDragLeave={() => setDropZone(null)}
        onDrop={handleDropZone}
      >
        <div className="flex-1 min-w-0 h-full overflow-hidden">
          {renderBody()}
        </div>

        {splitPreview && activeKey !== "special:preview" && isGroupActive && (
          <div
            className="w-[44%] min-w-[260px] border-l h-full overflow-hidden"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <Suspense fallback={<PaneLoading />}>
              <PreviewPane />
            </Suspense>
          </div>
        )}

        {dropZone && draggingTab && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-30"
          >
            <div
              className="absolute transition-opacity duration-100 rounded-[2px]"
              style={{
                background: "color-mix(in srgb, var(--accent) 20%, transparent)",
                border: "1px solid var(--accent)",
                top: dropZone === "bottom" ? "50%" : 0,
                left: dropZone === "right" ? "50%" : 0,
                right: 0,
                bottom: 0,
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function EmptyEditorState() {
  const recentProjects = useIdeStore((s) => s.recentProjects);
  const activeProjectId = useIdeStore((s) => s.activeProjectId);
  const openWorkspaceFolder = useIdeStore((s) => s.openWorkspaceFolder);
  const githubProfile = useIdeStore((s) => s.githubProfile);
  const greeting = formatGreetingMessage(githubProfile);

  const kb = (id: string) => keybindingService.getDisplayBinding(id);

  const hints = [
    { icon: Command, label: "Command Palette", shortcut: kb("workbench.action.showCommands"), cmd: "workbench.action.showCommands" },
    { icon: Files, label: "Go to File", shortcut: kb("workbench.action.quickOpen"), cmd: "workbench.action.quickOpen" },
    { icon: Search, label: "Find in Files", shortcut: kb("workbench.view.search"), cmd: "workbench.view.search" },
    { icon: Terminal, label: "Toggle Terminal", shortcut: kb("workbench.action.terminal.toggleTerminal"), cmd: "workbench.action.terminal.toggleTerminal" },
    { icon: Settings2, label: "Open Settings", shortcut: kb("workbench.action.openSettings"), cmd: "workbench.action.openSettings" },
  ];

  return (
    <div className="h-full w-full flex flex-col items-center p-6 select-none overflow-y-auto">
      <div className="welcome-content my-auto shrink-0 flex flex-col items-center gap-5 max-w-[390px] w-full">
        {/* Colored MCode Watermark + Greeting */}
        <div className="flex flex-col items-center gap-3 pointer-events-none">
          <MCodeLogo size={72} />
          <div className="text-[23px] text-center font-semibold tracking-[-0.035em] text-balance" style={{ color: "var(--text-primary)" }}>
            {greeting}
          </div>
        </div>

        <div className="welcome-actions">
          <button onClick={() => commandRegistry.execute("workbench.action.files.openFolder")}><FolderOpen size={16} />Open Folder</button>
          <button onClick={() => commandRegistry.execute("workbench.action.files.newUntitledFile")}><FilePlus2 size={16} />New File</button>
          <button onClick={() => commandRegistry.execute("workbench.action.files.openFile")}><File size={16} />Open File</button>
        </div>

        <div className="w-full space-y-0.5">
          {hints.map((h) => (
            <button
              key={h.cmd}
              type="button"
              onClick={() => commandRegistry.execute(h.cmd)}
              className="w-full min-h-[35px] px-2.5 rounded-lg flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px] hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-3" style={{ color: "var(--text-primary)" }}><h.icon size={16} strokeWidth={1.7} color="var(--text-secondary)" />{h.label}</span>
              <span className="flex items-center gap-1">
                {h.shortcut.split(/\s+/).map((chord, idx) => (
                  <kbd key={idx} className="keycap">
                    {chord}
                  </kbd>
                ))}
              </span>
            </button>
          ))}
        </div>

        {!activeProjectId && recentProjects.length > 0 && (
          <div className="w-full pt-4 border-t space-y-1" style={{ borderColor: "var(--border-subtle)" }}>
            <div className="px-2 pb-1 text-[12px] font-semibold" style={{ color: "var(--text-muted)" }}>
              Recent
            </div>
            {recentProjects.slice(0, 4).map((rp) => (
              <button
                key={rp.path}
                type="button"
                onClick={() => void openWorkspaceFolder(rp.path)}
                className="w-full h-[30px] px-2 rounded-lg flex items-center justify-between gap-2 text-[12px] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <span className="truncate font-medium" style={{ color: "var(--accent)" }}>
                  {rp.name}
                </span>
                <span className="truncate text-[11px] max-w-44" style={{ color: "var(--text-muted)" }}>
                  {rp.path}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
