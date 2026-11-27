import { lazy, Suspense } from "react";
import { motion } from "framer-motion";
import { Columns2, FileCode2, GitCompare, Globe, Save, X } from "lucide-react";
import { useIdeStore } from "../store/useIdeStore";
import { CodeMirrorWorkbenchEditor } from "./CodeMirrorWorkbenchEditor";
import { WelcomeScreen } from "./WelcomeScreen";

const DiffPane = lazy(() =>
  import("./DiffPane").then((m) => ({ default: m.DiffPane }))
);
const PreviewPane = lazy(() =>
  import("./PreviewPane").then((m) => ({ default: m.PreviewPane }))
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

  const activeVsCodeTheme =
    pluginRegistry.themes.find((t) => t.id === activePluginThemeId) ?? null;

  const activeFile = tabs.find((t) => t.path === activeTarget) ?? null;
  const isDiffActive = activeTarget === "special:diff";
  const isPreviewActive = activeTarget === "special:preview";

  const isDirty = activeFile?.isDirty ?? false;
  const relBreadcrumb = activeFile
    ? activeFile.path
        .replace(projectPath, "")
        .replace(/^[\\/]+/, "")
        .split(/[\\/]/)
    : [];

  return (
    <main
      className="flex-1 min-w-0 h-full flex flex-col overflow-hidden"
      style={{ background: "var(--surface-base)" }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && activeFile) {
          e.preventDefault();
          void onSaveFile(activeFile.path);
        }
      }}
    >
      {/* Editor Tab Bar (h-9 = 36px) */}
      <div
        className="h-9 border-b flex items-center justify-between shrink-0"
        style={{
          background: "var(--surface-sidebar)",
          borderColor: "var(--glass-border)",
        }}
      >
        <div className="flex items-center h-full overflow-x-auto min-w-0">
          {tabs.map((tab) => {
            const active = activeTarget === tab.path;
            return (
              <div
                key={tab.path}
                onClick={() => onSelectTarget(tab.path)}
                className="group h-full flex items-center gap-2 px-3 border-r text-[13px] cursor-pointer shrink-0 relative transition-colors"
                style={{
                  borderColor: "var(--glass-border)",
                  background: active ? "var(--surface-base)" : "transparent",
                  color: active ? "var(--text-primary)" : "var(--text-muted)",
                }}
              >
                {active && (
                  <motion.span
                    layoutId="active-editor-tab-indicator"
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    className="absolute top-0 left-0 right-0 h-0.5"
                    style={{ background: "var(--accent)" }}
                  />
                )}
                <FileCode2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                <span className="truncate max-w-40">{tab.name}</span>
                {tab.isDirty && (
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ background: "var(--accent)" }}
                  />
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseFileTab(tab.path);
                  }}
                  className="opacity-60 group-hover:opacity-100 p-0.5 rounded hover:bg-white/10 transition-opacity cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                </button>
              </div>
            );
          })}

          {diffTabOpen && (
            <div
              onClick={() => onSelectTarget("special:diff")}
              className="group h-full flex items-center gap-2 px-3 border-r text-[13px] cursor-pointer shrink-0 relative transition-colors"
              style={{
                borderColor: "var(--glass-border)",
                background: isDiffActive ? "var(--surface-base)" : "transparent",
                color: isDiffActive ? "var(--text-primary)" : "var(--text-muted)",
              }}
            >
              {isDiffActive && (
                <span
                  className="absolute top-0 left-0 right-0 h-0.5"
                  style={{ background: "var(--accent)" }}
                />
              )}
              <GitCompare className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>
                {selectedCommit ? `Commit ${selectedCommit.hash.slice(0, 7)}` : "Git Diff"}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseSpecialTab("diff");
                }}
                className="opacity-60 group-hover:opacity-100 p-0.5 rounded hover:bg-white/10 transition-opacity cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            </div>
          )}

          {previewTabOpen && (
            <div
              onClick={() => onSelectTarget("special:preview")}
              className="group h-full flex items-center gap-2 px-3 border-r text-[13px] cursor-pointer shrink-0 relative transition-colors"
              style={{
                borderColor: "var(--glass-border)",
                background: isPreviewActive ? "var(--surface-base)" : "transparent",
                color: isPreviewActive ? "var(--text-primary)" : "var(--text-muted)",
              }}
            >
              {isPreviewActive && (
                <span
                  className="absolute top-0 left-0 right-0 h-0.5"
                  style={{ background: "var(--accent)" }}
                />
              )}
              <Globe className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Preview</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseSpecialTab("preview");
                }}
                className="opacity-60 group-hover:opacity-100 p-0.5 rounded hover:bg-white/10 transition-opacity cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 px-2 shrink-0">
          {activeFile && (
            <button
              type="button"
              onClick={() => void onSaveFile(activeFile.path)}
              disabled={!isDirty}
              className="h-7 flex items-center gap-1 px-2 rounded-md text-[12px] hover:bg-white/6 disabled:opacity-35 transition-colors cursor-pointer"
              style={{ color: isDirty ? "var(--text-primary)" : "var(--text-muted)" }}
            >
              <Save className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>{isDirty ? "Save" : "Saved"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleSplitPreview}
            title="Split preview right"
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-white/6 transition-colors cursor-pointer"
            style={{ color: splitPreview ? "var(--accent)" : "var(--text-muted)" }}
          >
            <Columns2 className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {/* File Path Breadcrumb (h-6 = 24px) */}
      {activeFile && (
        <div
          className="h-6 px-3 border-b flex items-center gap-2 text-[12px] shrink-0 overflow-x-auto"
          style={{ borderColor: "var(--glass-border)", color: "var(--text-muted)" }}
        >
          <span>{projectName}</span>
          {relBreadcrumb.map((seg, i) => (
            <span key={`${seg}-${i}`} className="flex items-center gap-2">
              <span>/</span>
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

      {/* Center Content */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 min-w-0 h-full overflow-hidden">
          {activeFile ? (
            <CodeMirrorWorkbenchEditor
              filePath={activeFile.path}
              fileName={activeFile.name}
              isLightTheme={isLightTheme}
              ecoMode={ecoMode}
              activeVsCodeTheme={activeVsCodeTheme}
              snippets={pluginRegistry.snippets}
              languageByExt={pluginRegistry.languageByExt}
            />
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
          ) : (
            <WelcomeScreen />
          )}
        </div>

        {splitPreview && !isPreviewActive && (
          <div
            className="w-[46%] min-w-72 border-l h-full overflow-hidden"
            style={{ borderColor: "var(--glass-border)" }}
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
