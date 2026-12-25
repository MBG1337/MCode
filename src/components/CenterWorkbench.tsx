import { lazy, Suspense, useEffect, useRef, type ReactNode } from "react";
import { motion } from "framer-motion";
import { Columns2, FileCode2, GitCompare, Globe, Save, ShieldAlert, X } from "lucide-react";
import { spring } from "../lib/motion";
import { is3dModelFile, isHtmlPreviewFile, isImageFile, isWorkspacePathTrusted, useIdeStore } from "../store/useIdeStore";
import { CodeMirrorWorkbenchEditor } from "./CodeMirrorWorkbenchEditor";
import { wrapWebviewHtml } from "../vscode/cmPluginBridge";
import { WelcomeScreen } from "./WelcomeScreen";

const DiffPane = lazy(() =>
  import("./DiffPane").then((m) => ({ default: m.DiffPane }))
);
const PreviewPane = lazy(() =>
  import("./PreviewPane").then((m) => ({ default: m.PreviewPane }))
);
const GlbViewerPane = lazy(() =>
  import("./GlbViewerPane").then((m) => ({ default: m.GlbViewerPane }))
);
const ImageViewerPane = lazy(() =>
  import("./ImageViewerPane").then((m) => ({ default: m.ImageViewerPane }))
);

export type SpecialCenterTab = "diff" | "preview";

function CenterPanelFallback() {
  return (
    <div className="h-full flex items-center justify-center text-[13px]" style={{ color: "var(--text-muted)" }}>
      Loading module
    </div>
  );
}

export function CenterWorkbench() {
  const projects = useIdeStore((s) => s.projects);
  const activeProjectId = useIdeStore((s) => s.activeProjectId);
  const tabs = useIdeStore((s) => s.openTabs);
  const activeTarget = useIdeStore((s) => s.activeCenterTarget);
  const diffTabOpen = useIdeStore((s) => s.diffTabOpen);
  const previewTabOpen = useIdeStore((s) => s.previewTabOpen);
  const splitPreview = useIdeStore((s) => s.splitPreview);
  const detectedPreviewUrl = useIdeStore((s) => s.detectedPreviewUrl);
  const extWebviews = useIdeStore((s) => s.extWebviews);
  const closeExtWebview = useIdeStore((s) => s.closeExtWebview);
  const trustedWorkspaces = useIdeStore((s) => s.trustedWorkspaces);
  const restrictedWorkspaces = useIdeStore((s) => s.restrictedWorkspaces);
  const trustWorkspace = useIdeStore((s) => s.trustWorkspace);
  const restrictWorkspace = useIdeStore((s) => s.restrictWorkspace);
  const isLightTheme = useIdeStore((s) => s.appearance.isLightTheme);
  const ecoMode = useIdeStore((s) => s.ecoMode);
  const pluginRegistry = useIdeStore((s) => s.pluginRegistry);
  const activePluginThemeId = useIdeStore((s) => s.activePluginThemeId);
  const gitOverview = useIdeStore((s) => s.gitOverview);
  const selectedCommit = useIdeStore((s) => s.selectedCommit);

  const onSelectTarget = useIdeStore((s) => s.setActiveCenterTarget);
  const onCloseFileTab = useIdeStore((s) => s.closeFileTab);
  const onCloseSpecialTab = useIdeStore((s) => s.closeSpecialTab);
  const onToggleSplitPreview = useIdeStore((s) => s.toggleSplitPreview);
  const onSaveFile = useIdeStore((s) => s.saveFile);
  const onClearCommit = useIdeStore((s) => s.clearSelectedCommit);
  const refreshWorkspace = useIdeStore((s) => s.refreshWorkspace);

  const activeProject =
    projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;
  const projectPath = activeProject?.path ?? "";
  const projectName = activeProject?.name ?? "MCode";
  const showTrustBanner =
    Boolean(projectPath) &&
    !isWorkspacePathTrusted(projectPath, trustedWorkspaces) &&
    !isWorkspacePathTrusted(projectPath, restrictedWorkspaces);

  const activeVsCodeTheme =
    pluginRegistry.themes.find((t) => t.id === activePluginThemeId) ?? null;

  const activeFile = tabs.find((t) => t.path === activeTarget) ?? null;
  const isDiffActive = activeTarget === "special:diff";
  const isPreviewActive = activeTarget === "special:preview";
  const showPreviewControl =
    splitPreview ||
    previewTabOpen ||
    Boolean(detectedPreviewUrl) ||
    isHtmlPreviewFile(activeFile?.name);

  // Editing markup is the other clear preview signal: open the live pane once
  // per HTML file. Closing it stays closed even after switching away and back.
  const autoPreviewedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const path = activeFile?.path;
    if (!path || !isHtmlPreviewFile(activeFile?.name)) return;
    if (autoPreviewedRef.current.has(path)) return;
    autoPreviewedRef.current.add(path);
    if (!splitPreview && !previewTabOpen) {
      onToggleSplitPreview();
    }
    // Intentionally keyed on the file only so a manual close is respected.
  }, [activeFile?.path]);

  const isDirty = activeFile?.isDirty ?? false;
  const relBreadcrumb = activeFile
    ? activeFile.path
        .replace(projectPath, "")
        .replace(/^[\\/]+/, "")
        .split(/[\\/]/)
    : [];

  type CenterTab = {
    key: string;
    label: string;
    icon: ReactNode;
    active: boolean;
    dirty?: boolean;
    onSelect: () => void;
    onClose: () => void;
  };

  const centerTabs: CenterTab[] = [
    ...tabs.map((tab) => ({
      key: tab.path,
      label: tab.name,
      icon: <FileCode2 className="w-3.5 h-3.5" strokeWidth={1.6} />,
      active: activeTarget === tab.path,
      dirty: tab.isDirty,
      onSelect: () => onSelectTarget(tab.path),
      onClose: () => onCloseFileTab(tab.path),
    })),
    ...(diffTabOpen
      ? [
          {
            key: "special:diff",
            label: selectedCommit ? `Commit ${selectedCommit.hash.slice(0, 7)}` : "Git Diff",
            icon: <GitCompare className="w-3.5 h-3.5" strokeWidth={1.6} />,
            active: isDiffActive,
            onSelect: () => onSelectTarget("special:diff"),
            onClose: () => onCloseSpecialTab("diff"),
          },
        ]
      : []),
    ...(previewTabOpen
      ? [
          {
            key: "special:preview",
            label: "Preview",
            icon: <Globe className="w-3.5 h-3.5" strokeWidth={1.6} />,
            active: isPreviewActive,
            onSelect: () => onSelectTarget("special:preview"),
            onClose: () => onCloseSpecialTab("preview"),
          },
        ]
      : []),
    ...extWebviews.map((wv) => ({
      key: `special:webview:${wv.panelId}`,
      label: wv.title || wv.viewType,
      icon: <Globe className="w-3.5 h-3.5" strokeWidth={1.6} />,
      active: activeTarget === `special:webview:${wv.panelId}`,
      onSelect: () => onSelectTarget(`special:webview:${wv.panelId}`),
      onClose: () => closeExtWebview(wv.panelId),
    })),
  ];

  return (
    <main
      data-tour="editor"
      className="flex-1 min-w-0 h-full flex flex-col overflow-hidden"
      style={{ background: "var(--surface-base)" }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && activeFile) {
          e.preventDefault();
          void onSaveFile(activeFile.path);
        }
      }}
    >
      {/* Editor tab bar */}
      <div
        data-tour="editor-tabs"
        className="h-10 border-b flex items-center justify-between gap-2 shrink-0 px-1.5"
        style={{
          background: "var(--surface-base)",
          borderColor: "var(--line)",
        }}
      >
        <div
          role="tablist"
          aria-label="Open editors"
          className="flex items-center h-full min-w-0 gap-0.5 overflow-x-auto py-1.5"
          style={{ scrollbarWidth: "none" }}
        >
          {centerTabs.map((tab) => (
            <div
              key={tab.key}
              role="tab"
              aria-selected={tab.active}
              onClick={tab.onSelect}
              className="group relative h-7 flex items-center gap-2 pl-2.5 pr-1.5 rounded-lg text-[12.5px] cursor-pointer shrink-0 hover:bg-[var(--hover)]"
              style={{ color: tab.active ? "var(--text-primary)" : "var(--text-muted)" }}
            >
              {tab.active && (
                <motion.span
                  layoutId="center-active-tab"
                  transition={spring.snappy}
                  className="absolute inset-0 rounded-lg"
                  style={{
                    background: "color-mix(in srgb, var(--surface-elevated) 68%, transparent)",
                    boxShadow: "inset 0 0 0 1px var(--line), 0 1px 2px rgba(0,0,0,0.18)",
                  }}
                />
              )}
              <span className="relative z-10 flex items-center gap-2 min-w-0">
                <span style={{ color: tab.active ? "var(--accent)" : "var(--text-muted)" }}>
                  {tab.icon}
                </span>
                <span className="truncate max-w-44">{tab.label}</span>
                {tab.dirty && (
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ background: "var(--accent)" }}
                  />
                )}
              </span>
              <button
                type="button"
                aria-label={`Close ${tab.label}`}
                onClick={(e) => {
                  e.stopPropagation();
                  tab.onClose();
                }}
                className={[
                  "relative z-10 w-5 h-5 rounded-md flex items-center justify-center hover:bg-[var(--pressed)] cursor-pointer transition-opacity",
                  tab.active ? "opacity-70 hover:opacity-100" : "opacity-0 group-hover:opacity-70 hover:!opacity-100",
                ].join(" ")}
                style={{ color: "var(--text-muted)" }}
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.6} />
              </button>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-1 pr-1 shrink-0">
          {activeFile && (
            <button
              type="button"
              onClick={() => void onSaveFile(activeFile.path)}
              disabled={!isDirty}
              className="pressable h-7 flex items-center gap-1.5 px-2.5 rounded-lg text-[11.5px] hover:bg-[var(--hover)] disabled:opacity-35 disabled:hover:bg-transparent cursor-pointer"
              style={{ color: isDirty ? "var(--text-primary)" : "var(--text-muted)" }}
            >
              <Save className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>{isDirty ? "Save" : "Saved"}</span>
            </button>
          )}

          {showPreviewControl && (
            <button
              type="button"
              onClick={onToggleSplitPreview}
              title="Split preview right"
              aria-label="Toggle split preview"
              className="pressable w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
              style={{ color: splitPreview ? "var(--accent)" : "var(--text-muted)" }}
            >
              <Columns2 className="w-4 h-4" strokeWidth={1.6} />
            </button>
          )}
        </div>
      </div>

      {/* Workspace Trust banner */}
      {showTrustBanner && (
        <div
          className="px-3.5 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-[12px] shrink-0"
          style={{
            borderColor: "var(--line)",
            background: "color-mix(in srgb, var(--accent-soft) 45%, var(--surface-base))",
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <ShieldAlert className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
            <span className="truncate">
              Do you trust the authors of <strong>{projectName || projectPath}</strong>? Restricted Mode disables tasks and untrusted extensions.
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => trustWorkspace(projectPath)}
              className="h-7 px-2.5 rounded-lg text-[11.5px] font-medium cursor-pointer"
              style={{ background: "var(--accent)", color: "#fff" }}
            >
              Trust Folder
            </button>
            <button
              type="button"
              onClick={() => restrictWorkspace(projectPath)}
              className="h-7 px-2.5 rounded-lg border text-[11.5px] cursor-pointer hover:bg-[var(--hover)]"
              style={{ borderColor: "var(--line)", color: "var(--text-primary)" }}
            >
              Restricted Mode
            </button>
          </div>
        </div>
      )}

      {/* File path breadcrumb */}
      {activeFile && (
        <div
          className="h-7 px-3.5 border-b flex items-center gap-1.5 text-[11.5px] shrink-0 overflow-x-auto"
          style={{ borderColor: "var(--line)", color: "var(--text-muted)" }}
        >
          <span className="shrink-0">{projectName}</span>
          {relBreadcrumb.map((seg, i) => (
            <span key={`${seg}-${i}`} className="flex items-center gap-1.5 shrink-0">
              <span style={{ color: "var(--text-muted)", opacity: 0.55 }}>/</span>
              <span
                style={{
                  color:
                    i === relBreadcrumb.length - 1
                      ? "var(--text-primary)"
                      : "var(--text-muted)",
                }}
              >
                {seg}
              </span>
            </span>
          ))}
        </div>
      )}

      {/* Center content */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 min-w-0 h-full overflow-hidden">
          {activeFile ? (
            is3dModelFile(activeFile.name) ? (
              <Suspense fallback={<CenterPanelFallback />}>
                <GlbViewerPane filePath={activeFile.path} fileName={activeFile.name} />
              </Suspense>
            ) : isImageFile(activeFile.name) ? (
              <Suspense fallback={<CenterPanelFallback />}>
                <ImageViewerPane filePath={activeFile.path} fileName={activeFile.name} />
              </Suspense>
            ) : (
              <CodeMirrorWorkbenchEditor
                filePath={activeFile.path}
                fileName={activeFile.name}
                isLightTheme={isLightTheme}
                ecoMode={ecoMode}
                activeVsCodeTheme={activeVsCodeTheme}
                snippets={pluginRegistry.snippets}
                languageByExt={pluginRegistry.languageByExt}
              />
            )
          ) : isDiffActive ? (
            <Suspense fallback={<CenterPanelFallback />}>
              <DiffPane
                repoPath={projectPath}
                gitOverview={gitOverview}
                selectedCommit={selectedCommit}
                onClearCommit={onClearCommit}
                onRefreshGit={() => void refreshWorkspace()}
              />
            </Suspense>
          ) : isPreviewActive ? (
            <Suspense fallback={<CenterPanelFallback />}>
              <PreviewPane />
            </Suspense>
          ) : activeTarget?.startsWith("special:webview:") ? (
            (() => {
              const panelId = activeTarget.replace("special:webview:", "");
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
                <WelcomeScreen />
              );
            })()
          ) : (
            <WelcomeScreen />
          )}
        </div>

        {splitPreview && !isPreviewActive && (
          <div
            className="w-[46%] min-w-72 border-l h-full overflow-hidden"
            style={{ borderColor: "var(--line)" }}
          >
            <Suspense fallback={<CenterPanelFallback />}>
              <PreviewPane />
            </Suspense>
          </div>
        )}
      </div>
    </main>
  );
}
