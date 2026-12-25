import { lazy, Suspense, useState } from "react";
import {
  ChevronsDownUp,
  FilePlus,
  FolderPlus,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { useLayoutStore } from "../../core/layoutStore";
import { useIdeStore } from "../../store/useIdeStore";
import { DebugView } from "./DebugView";
import { ExplorerView, MiniIconBtn } from "./ExplorerView";
import { SearchView } from "./SearchView";
import { SourceControlView } from "./SourceControlView";

const ExtensionsPanel = lazy(() =>
  import("../ExtensionsPanel").then((m) => ({ default: m.ExtensionsPanel }))
);

interface SideBarProps {
  onOpenFile: (path: string, name?: string) => void;
}

const VIEW_TITLES = {
  explorer: "Explorer",
  search: "Search",
  scm: "Source Control",
  debug: "Run and Debug",
  extensions: "Extensions",
} as const;

export function SideBar({ onOpenFile }: SideBarProps) {
  const view = useLayoutStore((s) => s.primarySideBarView);
  const refreshWorkspace = useIdeStore((s) => s.refreshWorkspace);
  const runWorkspaceSearch = useIdeStore((s) => s.runWorkspaceSearch);

  // Extensions store slice
  const installedExtensions = useIdeStore((s) => s.installedExtensions);
  const pluginThemes = useIdeStore((s) => s.pluginRegistry.themes);
  const activePluginThemeId = useIdeStore((s) => s.activePluginThemeId);
  const pluginIconThemes = useIdeStore((s) => s.pluginRegistry.iconThemes);
  const activeIconThemeId = useIdeStore((s) => s.activeIconThemeId);
  const extSearchResults = useIdeStore((s) => s.extSearchResults);
  const extSearching = useIdeStore((s) => s.extSearching);
  const extInstallingId = useIdeStore((s) => s.extInstallingId);
  const extInstallProgress = useIdeStore((s) => s.extInstallProgress);
  const extError = useIdeStore((s) => s.extError);
  const extHostStatus = useIdeStore((s) => s.extHostStatus);
  const extStores = useIdeStore((s) => s.extStores);
  const activeExtStoreId = useIdeStore((s) => s.activeExtStoreId);
  const restartExtHost = useIdeStore((s) => s.restartExtHost);
  const toggleExtensionEnabled = useIdeStore((s) => s.toggleExtensionEnabled);
  const setActiveExtStoreId = useIdeStore((s) => s.setActiveExtStoreId);
  const saveExtStores = useIdeStore((s) => s.saveExtStores);
  const searchExtensions = useIdeStore((s) => s.searchExtensions);
  const installExtFromUrl = useIdeStore((s) => s.installExtFromUrl);
  const installExtLocal = useIdeStore((s) => s.installExtLocal);
  const reloadPlugins = useIdeStore((s) => s.reloadPlugins);
  const uninstallExt = useIdeStore((s) => s.uninstallExt);
  const setActivePluginThemeId = useIdeStore((s) => s.setActivePluginThemeId);
  const setActiveIconThemeId = useIdeStore((s) => s.setActiveIconThemeId);

  const [creatingKind, setCreatingKind] = useState<"file" | "folder" | null>(null);

  const collapseAllExplorer = () => {
    useIdeStore.setState({ expandedDirs: {} });
  };

  return (
    <aside
      data-tour="explorer"
      style={{ width: "100%" }}
      className="glass-sidebar h-full shrink-0 border-r flex flex-col overflow-hidden select-none"
    >
      {/* View header */}
      <div
        className="h-[44px] pl-4 pr-2 flex items-center justify-between gap-2 shrink-0"
        style={{ color: "var(--text-primary)" }}
      >
        <span className="text-[15px] font-semibold tracking-[-0.025em] truncate">
          {VIEW_TITLES[view]}
        </span>

        <div className="flex items-center gap-0.5 shrink-0">
          {view === "explorer" && (
            <>
              <MiniIconBtn
                title="New File…"
                active={creatingKind === "file"}
                onClick={() => setCreatingKind(creatingKind === "file" ? null : "file")}
              >
                <FilePlus className="w-[14px] h-[14px]" strokeWidth={1.6} />
              </MiniIconBtn>
              <MiniIconBtn
                title="New Folder…"
                active={creatingKind === "folder"}
                onClick={() => setCreatingKind(creatingKind === "folder" ? null : "folder")}
              >
                <FolderPlus className="w-[14px] h-[14px]" strokeWidth={1.6} />
              </MiniIconBtn>
              <MiniIconBtn title="Refresh Explorer" onClick={() => void refreshWorkspace()}>
                <RefreshCw className="w-[13px] h-[13px]" strokeWidth={1.6} />
              </MiniIconBtn>
              <MiniIconBtn title="Collapse Folders in Explorer" onClick={collapseAllExplorer}>
                <ChevronsDownUp className="w-[14px] h-[14px]" strokeWidth={1.6} />
              </MiniIconBtn>
            </>
          )}

          {view === "search" && (
            <MiniIconBtn
              title="Clear Search Results"
              onClick={() => void runWorkspaceSearch("", false)}
            >
              <XCircle className="w-[14px] h-[14px]" strokeWidth={1.6} />
            </MiniIconBtn>
          )}

          {view === "scm" && (
            <MiniIconBtn title="Refresh" onClick={() => void refreshWorkspace()}>
              <RefreshCw className="w-[13px] h-[13px]" strokeWidth={1.6} />
            </MiniIconBtn>
          )}
        </div>
      </div>

      {/* View Content */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {view === "explorer" ? (
          <ExplorerView
            creatingKind={creatingKind}
            setCreatingKind={setCreatingKind}
            onOpenFile={onOpenFile}
          />
        ) : view === "search" ? (
          <SearchView onOpenFile={onOpenFile} />
        ) : view === "scm" ? (
          <SourceControlView onOpenFile={onOpenFile} />
        ) : view === "debug" ? (
          <DebugView onOpenFile={onOpenFile} />
        ) : (
          <Suspense
            fallback={
              <div className="p-4 text-[12px]" style={{ color: "var(--text-muted)" }}>
                Loading extensions…
              </div>
            }
          >
            <ExtensionsPanel
              installed={installedExtensions}
              themes={pluginThemes}
              activeThemeId={activePluginThemeId}
              iconThemes={pluginIconThemes}
              activeIconThemeId={activeIconThemeId}
              searchResults={extSearchResults}
              searching={extSearching}
              installingId={extInstallingId}
              installProgress={extInstallProgress}
              error={extError}
              hostStatus={extHostStatus}
              stores={extStores}
              activeStoreId={activeExtStoreId}
              onRestartHost={() => void restartExtHost()}
              onToggleEnabled={(id, enabled) => void toggleExtensionEnabled(id, enabled)}
              onSelectStore={setActiveExtStoreId}
              onAddStore={(name, apiUrl) =>
                void saveExtStores([
                  ...extStores,
                  { id: `custom-${Date.now()}`, name, apiUrl, enabled: true, kind: "openvsx" },
                ])
              }
              onSearch={(q, cat) => void searchExtensions(q, cat)}
              onInstallUrl={(item) => void installExtFromUrl(item)}
              onInstallLocalVsix={() => void installExtLocal()}
              onUninstall={(id) => void uninstallExt(id)}
              onSelectTheme={setActivePluginThemeId}
              onSelectIconTheme={setActiveIconThemeId}
              onReloadPlugins={() => void reloadPlugins()}
            />
          </Suspense>
        )}
      </div>
    </aside>
  );
}
