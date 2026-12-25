import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AnimatePresence, motion } from "framer-motion";
import {
  Archive,
  ArrowCounterClockwise,
  ArrowDown,
  ArrowsClockwise,
  ArrowSquareOut,
  ArrowUp,
  CaretDown,
  CaretRight,
  Check,
  ClipboardText,
  ClockCounterClockwise,
  Copy,
  FileCode,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitCommit,
  GitDiff,
  GitFork,
  PencilSimple,
  Plus,
  Scissors,
  Trash,
} from "@phosphor-icons/react";
import { spring } from "../lib/motion";
import { useIdeStore } from "../store/useIdeStore";
import {
  copyFsEntry,
  createFsEntry,
  deleteFsEntry,
  gitCheckoutBranch,
  gitCommit,
  gitDiscardFile,
  gitFetch,
  gitListBranches,
  gitPull,
  gitPush,
  gitRebase,
  gitStageFile,
  gitStash,
  gitUnstageFile,
  listFileHistory,
  readHistorySnapshot,
  renameFsEntry,
  revealInExplorer,
} from "../types/tauri";
import { expandExtTreeNode, resolveIconDataUrl, type ExtTreeItemNode, type LoadedIconTheme } from "../vscode/cmPluginBridge";
import { activateExtensionEvent, sendNodeExtensionHost } from "../types/tauri";
import type { FileNode, HistorySnapshotMeta } from "../types/workspace";

const SearchPanel = lazy(() =>
  import("./SearchPanel").then((m) => ({ default: m.SearchPanel }))
);
const ExtensionsPanel = lazy(() =>
  import("./ExtensionsPanel").then((m) => ({ default: m.ExtensionsPanel }))
);
const GitHistoryGraph = lazy(() =>
  import("./GitHistoryGraph").then((m) => ({ default: m.GitHistoryGraph }))
);

interface FlatTreeRow {
  node: FileNode;
  depth: number;
}

function flattenVisibleTree(
  nodes: FileNode[],
  expandedDirs: Record<string, boolean>,
  depth = 0,
  out: FlatTreeRow[] = []
): FlatTreeRow[] {
  for (const node of nodes) {
    out.push({ node, depth });
    if (node.isDir && expandedDirs[node.path] && node.children) {
      flattenVisibleTree(node.children, expandedDirs, depth + 1, out);
    }
  }
  return out;
}

function PanelFallback() {
  return (
    <div className="p-4 text-[12px]" style={{ color: "var(--text-muted)" }}>
      Loading panel
    </div>
  );
}

export function LeftExplorerBar() {
  const width = useIdeStore((s) => s.leftBarWidth);
  const activeTab = useIdeStore((s) => s.leftBarTab);
  const projects = useIdeStore((s) => s.projects);
  const activeProjectId = useIdeStore((s) => s.activeProjectId);
  const fileTree = useIdeStore((s) => s.fileTree);
  const expandedDirs = useIdeStore((s) => s.expandedDirs);
  const activeFilePath = useIdeStore((s) => s.activeCenterTarget);

  const gitOverview = useIdeStore((s) => s.gitOverview);
  const gitHistory = useIdeStore((s) => s.gitHistory);
  const selectedCommitHash = useIdeStore((s) => s.selectedCommit?.hash ?? null);

  const installedExtensions = useIdeStore((s) => s.installedExtensions);
  const pluginThemes = useIdeStore((s) => s.pluginRegistry.themes);
  const activePluginThemeId = useIdeStore((s) => s.activePluginThemeId);
  const pluginIconThemes = useIdeStore((s) => s.pluginRegistry.iconThemes);
  const activeIconThemeId = useIdeStore((s) => s.activeIconThemeId);
  const setActiveIconThemeId = useIdeStore((s) => s.setActiveIconThemeId);
  const extTreeViews = useIdeStore((s) => s.extTreeViews);
  const activeIconTheme =
    pluginIconThemes.find((i) => i.id === activeIconThemeId) ?? null;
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

  const selectProject = useIdeStore((s) => s.selectProject);
  const openFile = useIdeStore((s) => s.openFile);
  const createFile = useIdeStore((s) => s.createFile);
  const refreshWorkspace = useIdeStore((s) => s.refreshWorkspace);
  const toggleTreeDir = useIdeStore((s) => s.toggleTreeDir);
  const openDiffInCenter = useIdeStore((s) => s.openDiffInCenter);
  const selectCommit = useIdeStore((s) => s.selectCommit);
  const createWorktree = useIdeStore((s) => s.createWorktree);
  const searchExtensions = useIdeStore((s) => s.searchExtensions);
  const installExtFromUrl = useIdeStore((s) => s.installExtFromUrl);
  const installExtLocal = useIdeStore((s) => s.installExtLocal);
  const uninstallExt = useIdeStore((s) => s.uninstallExt);
  const setActivePluginThemeId = useIdeStore((s) => s.setActivePluginThemeId);

  const [creatingKind, setCreatingKind] = useState<"file" | "folder" | null>(null);
  const [newEntryName, setNewEntryName] = useState("");
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    node: FileNode | null;
  } | null>(null);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<{
    mode: "cut" | "copy";
    node: FileNode;
  } | null>(null);
  const [draggedNode, setDraggedNode] = useState<FileNode | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [graphExpanded, setGraphExpanded] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [snapshots, setSnapshots] = useState<HistorySnapshotMeta[]>([]);

  // Full Git controls state
  const [commitMsg, setCommitMsg] = useState("");
  const [commitAmend, setCommitAmend] = useState(false);
  const [gitBusy, setGitBusy] = useState<string | null>(null);
  const [gitFeedback, setGitFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [branches, setBranches] = useState<string[]>([]);
  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const [rebaseTarget, setRebaseTarget] = useState("");

  const activeProject =
    projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;

  useEffect(() => {
    if (activeTab !== "git" || !activeProject?.path || !gitOverview.isRepo) return;
    void gitListBranches(activeProject.path).then(setBranches).catch(() => {});
  }, [activeTab, activeProject?.path, gitOverview.isRepo, gitOverview.branch]);

  const runGitAction = async (label: string, fn: () => Promise<string>) => {
    if (!activeProject?.path || gitBusy) return;
    setGitBusy(label);
    setGitFeedback(null);
    try {
      const msg = await fn();
      setGitFeedback({ ok: true, text: msg || `${label} succeeded.` });
      await refreshWorkspace(activeProject.path);
    } catch (err) {
      setGitFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setGitBusy(null);
    }
  };

  const activeEditorPath =
    activeFilePath && !activeFilePath.startsWith("special:") ? activeFilePath : null;

  useEffect(() => {
    if (!historyOpen || !activeEditorPath) {
      setSnapshots([]);
      return;
    }
    let cancelled = false;
    void listFileHistory(activeEditorPath).then((items) => {
      if (!cancelled) setSnapshots(items);
    });
    return () => {
      cancelled = true;
    };
  }, [historyOpen, activeEditorPath]);

  const flatRows = useMemo(
    () => flattenVisibleTree(fileTree, expandedDirs),
    [fileTree, expandedDirs]
  );

  const treeContainerRef = useRef<HTMLDivElement | null>(null);
  const treeVirtualizer = useVirtualizer({
    count: flatRows.length,
    getScrollElement: () => treeContainerRef.current,
    estimateSize: () => 30,
    overscan: 10,
  });

  return (
    <aside
      data-tour="explorer"
      style={{ width }}
      className="shrink-0 h-full mcode-region-sidebar flex flex-col overflow-hidden"
    >
      <div
        className="h-10 pl-3 pr-2 border-b flex items-center justify-between gap-1 shrink-0"
        style={{ borderColor: "var(--line)" }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="text-[12px] font-semibold truncate"
            style={{ color: "var(--text-secondary)" }}
          >
            {activeTab === "explorer"
              ? activeProject?.name ?? "Explorer"
              : activeTab === "search"
              ? "Search"
              : activeTab === "git"
              ? "Source Control"
              : "Plugin Store"}
          </span>
          {activeTab === "git" && gitOverview.changedFiles.length > 0 && (
            <span
              className="mono-font text-[10px] leading-4 px-1.5 rounded-full tabular-nums shrink-0"
              style={{ background: "var(--hover)", color: "var(--text-muted)" }}
            >
              {gitOverview.changedFiles.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {activeTab === "explorer" && (
            <>
              <button
                type="button"
                onClick={() => {
                  setCreatingKind((k) => (k === "file" ? null : "file"));
                  setNewEntryName("");
                }}
                title="New file"
                className="pressable w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
                style={{ color: creatingKind === "file" ? "var(--accent)" : "var(--text-muted)" }}
              >
                <FilePlus size={15} weight="regular" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingKind((k) => (k === "folder" ? null : "folder"));
                  setNewEntryName("");
                }}
                title="New folder"
                className="pressable w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
                style={{ color: creatingKind === "folder" ? "var(--accent)" : "var(--text-muted)" }}
              >
                <FolderPlus size={15} weight="regular" />
              </button>
            </>
          )}
          {(activeTab === "explorer" || activeTab === "git") && (
            <button
              type="button"
              onClick={() => void refreshWorkspace()}
              title="Refresh"
              className="pressable w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
              style={{ color: "var(--text-muted)" }}
            >
              <ArrowsClockwise size={15} weight="regular" />
            </button>
          )}
        </div>
      </div>

      {activeTab === "explorer" ? (
        <div className="flex-1 min-h-0 flex flex-col">
          {projects.length > 1 && activeProject && (
            <div className="p-2 border-b" style={{ borderColor: "var(--line)" }}>
              <select
                value={activeProject.id}
                onChange={(e) => selectProject(e.target.value)}
                className="w-full h-8 px-2 rounded-md text-[13px] border outline-none cursor-pointer"
                style={{
                  borderColor: "var(--line)",
                  background: "var(--surface-base)",
                  color: "var(--text-primary)",
                }}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id} style={{ background: "var(--surface-elevated)", color: "var(--text-primary)" }}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {creatingKind && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const name = newEntryName.trim();
                if (name && activeProject?.path) {
                  if (creatingKind === "file") {
                    void createFile(name);
                  } else {
                    const sep = activeProject.path.includes("\\") ? "\\" : "/";
                    const full = `${activeProject.path}${sep}${name.replace(/^[/\\]+/, "").replace(/\//g, sep)}`;
                    void createFsEntry(full, true).then(() => refreshWorkspace(activeProject.path));
                  }
                  setNewEntryName("");
                  setCreatingKind(null);
                }
              }}
              className="p-2 border-b flex items-center gap-1.5"
              style={{ borderColor: "var(--line)" }}
            >
              <input
                autoFocus
                value={newEntryName}
                onChange={(e) => setNewEntryName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setCreatingKind(null);
                }}
                placeholder={creatingKind === "file" ? "src/newFile.ts" : "src/newFolder"}
                className="w-full h-8 px-2 rounded-md text-[12px] mono-font border outline-none"
                style={{
                  borderColor: "var(--accent-border)",
                  background: "var(--surface-base)",
                  color: "var(--text-primary)",
                }}
              />
            </form>
          )}

          <div
            ref={treeContainerRef}
            onClick={() => {
              if (contextMenu) setContextMenu(null);
            }}
            onContextMenu={(e) => {
              if ((e.target as HTMLElement).closest("button")) return;
              e.preventDefault();
              setConfirmDeletePath(null);
              setContextMenu({ x: e.clientX, y: e.clientY, node: null });
            }}
            onDragOver={(e) => {
              if (!draggedNode || !activeProject?.path) return;
              e.preventDefault();
              setDropTargetPath(activeProject.path);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (!draggedNode || !activeProject?.path) return;
              const sep = activeProject.path.includes("\\") ? "\\" : "/";
              const targetPath = `${activeProject.path}${sep}${draggedNode.name}`;
              if (targetPath !== draggedNode.path) {
                void renameFsEntry(draggedNode.path, targetPath).then(() =>
                  refreshWorkspace(activeProject.path)
                );
              }
              setDraggedNode(null);
              setDropTargetPath(null);
            }}
            className="flex-1 min-h-0 overflow-y-auto p-1"
          >
            <div
              style={{
                height: `${treeVirtualizer.getTotalSize()}px`,
                width: "100%",
                position: "relative",
              }}
            >
              {treeVirtualizer.getVirtualItems().map((vRow) => {
                const { node, depth } = flatRows[vRow.index];
                const isOpen = !!expandedDirs[node.path];
                const isActive = activeFilePath === node.path;
                const isRenaming = renamingPath === node.path;
                const isCut = clipboard?.mode === "cut" && clipboard.node.path === node.path;
                const isDropOver = node.isDir && dropTargetPath === node.path;

                if (isRenaming) {
                  return (
                    <form
                      key={node.path}
                      onSubmit={(e) => {
                        e.preventDefault();
                        const nextName = renameValue.trim();
                        if (nextName && nextName !== node.name) {
                          const sep = node.path.includes("\\") ? "\\" : "/";
                          const parent = node.path.slice(0, Math.max(node.path.lastIndexOf("\\"), node.path.lastIndexOf("/")));
                          const newPath = `${parent}${sep}${nextName}`;
                          void renameFsEntry(node.path, newPath).then(() => {
                            if (activeProject?.path) void refreshWorkspace(activeProject.path);
                          });
                        }
                        setRenamingPath(null);
                      }}
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 0,
                        width: "100%",
                        height: `${vRow.size}px`,
                        transform: `translateY(${vRow.start}px)`,
                        paddingLeft: `${8 + depth * 12}px`,
                      }}
                      className="flex items-center pr-2"
                    >
                      <input
                        autoFocus
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onBlur={() => setRenamingPath(null)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setRenamingPath(null);
                        }}
                        className="w-full h-6 px-1.5 rounded text-[12px] border outline-none"
                        style={{
                          borderColor: "var(--accent-border)",
                          background: "var(--surface-base)",
                          color: "var(--text-primary)",
                        }}
                      />
                    </form>
                  );
                }

                return (
                  <button
                    key={node.path}
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      setDraggedNode(node);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={() => {
                      setDraggedNode(null);
                      setDropTargetPath(null);
                    }}
                    onDragOver={(e) => {
                      if (!draggedNode || !node.isDir || draggedNode.path === node.path) return;
                      if (node.path.startsWith(draggedNode.path + "\\") || node.path.startsWith(draggedNode.path + "/")) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setDropTargetPath(node.path);
                    }}
                    onDrop={(e) => {
                      if (!draggedNode || !node.isDir || draggedNode.path === node.path) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const sep = node.path.includes("\\") ? "\\" : "/";
                      const dest = `${node.path}${sep}${draggedNode.name}`;
                      if (dest !== draggedNode.path) {
                        void renameFsEntry(draggedNode.path, dest).then(() => {
                          if (activeProject?.path) void refreshWorkspace(activeProject.path);
                        });
                      }
                      setDraggedNode(null);
                      setDropTargetPath(null);
                    }}
                    onClick={() =>
                      node.isDir
                        ? void toggleTreeDir(node.path)
                        : void openFile(node.path, node.name)
                    }
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setConfirmDeletePath(null);
                      setContextMenu({ x: e.clientX, y: e.clientY, node });
                    }}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      height: `${vRow.size}px`,
                      transform: `translateY(${vRow.start}px)`,
                      paddingLeft: `${8 + depth * 12}px`,
                      background: isDropOver
                        ? "var(--accent-soft)"
                        : isActive
                        ? "var(--accent-soft)"
                        : "transparent",
                      outline: isDropOver ? "1px solid var(--accent-border)" : "none",
                      boxShadow: isActive ? "inset 2px 0 0 var(--accent)" : "none",
                      color: isActive ? "var(--text-primary)" : "var(--text-secondary)",
                      opacity: isCut ? 0.45 : 1,
                    }}
                    className="flex items-center gap-2 pr-2 rounded-lg text-[13px] text-left hover:bg-[var(--hover)] transition-colors cursor-pointer"
                  >
                    <span className="w-4 flex items-center justify-center shrink-0" style={{ color: "var(--text-muted)" }}>
                      {node.isDir ? (
                        isOpen ? (
                          <CaretDown size={13} weight="bold" />
                        ) : (
                          <CaretRight size={13} weight="bold" />
                        )
                      ) : null}
                    </span>

                    <span className="w-4 flex items-center justify-center shrink-0" style={{ color: "var(--text-muted)" }}>
                      <TreeEntryIcon
                        iconTheme={activeIconTheme}
                        name={node.name}
                        isDir={node.isDir}
                        isOpen={isOpen}
                      />
                    </span>

                    <span className="truncate">{node.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {contextMenu && (
            <div
              className="fixed inset-0 z-50"
              onClick={() => setContextMenu(null)}
              onContextMenu={(e) => {
                e.preventDefault();
                setContextMenu(null);
              }}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  left: Math.min(contextMenu.x, window.innerWidth - 236),
                  top: Math.min(contextMenu.y, window.innerHeight - 340),
                  borderColor: "var(--line)",
                }}
                className="fixed w-56 p-1.5 rounded-xl border mcode-glass-popover shadow-2xl text-[12px] space-y-0.5"
              >
                {(() => {
                  const targetNode = contextMenu.node;
                  const baseDir = targetNode
                    ? targetNode.isDir
                      ? targetNode.path
                      : targetNode.path.slice(0, Math.max(targetNode.path.lastIndexOf("\\"), targetNode.path.lastIndexOf("/")))
                    : activeProject?.path ?? "";
                  const relPrefix =
                    activeProject?.path && baseDir
                      ? baseDir.replace(activeProject.path, "").replace(/^[\\/]+/, "")
                      : "";
                  const sep = baseDir.includes("\\") ? "\\" : "/";

                  const pasteIntoBase = async () => {
                    if (!clipboard || !baseDir) return;
                    const src = clipboard.node;
                    const dot = src.name.lastIndexOf(".");
                    const sameDir =
                      src.path.slice(0, Math.max(src.path.lastIndexOf("\\"), src.path.lastIndexOf("/"))) === baseDir;
                    const destName = sameDir
                      ? dot > 0 && !src.isDir
                        ? `${src.name.slice(0, dot)} copy${src.name.slice(dot)}`
                        : `${src.name} copy`
                      : src.name;
                    const destPath = `${baseDir}${sep}${destName}`;
                    if (clipboard.mode === "cut") {
                      await renameFsEntry(src.path, destPath);
                      setClipboard(null);
                    } else {
                      await copyFsEntry(src.path, destPath);
                    }
                    if (activeProject?.path) void refreshWorkspace(activeProject.path);
                  };

                  return (
                    <>
                      <CtxBtn
                        icon={<FilePlus size={14} />}
                        label="New File…"
                        onClick={() => {
                          setNewEntryName(relPrefix ? `${relPrefix.replace(/\\/g, "/")}/` : "");
                          setCreatingKind("file");
                          setContextMenu(null);
                        }}
                      />
                      <CtxBtn
                        icon={<FolderPlus size={14} />}
                        label="New Folder…"
                        onClick={() => {
                          setNewEntryName(relPrefix ? `${relPrefix.replace(/\\/g, "/")}/` : "");
                          setCreatingKind("folder");
                          setContextMenu(null);
                        }}
                      />

                      {targetNode && (
                        <>
                          <div className="my-1 border-t" style={{ borderColor: "var(--line)" }} />
                          <CtxBtn
                            icon={<Scissors size={14} />}
                            label="Cut"
                            shortcut="Ctrl+X"
                            onClick={() => {
                              setClipboard({ mode: "cut", node: targetNode });
                              setContextMenu(null);
                            }}
                          />
                          <CtxBtn
                            icon={<Copy size={14} />}
                            label="Copy"
                            shortcut="Ctrl+C"
                            onClick={() => {
                              setClipboard({ mode: "copy", node: targetNode });
                              setContextMenu(null);
                            }}
                          />
                        </>
                      )}

                      {clipboard && (
                        <CtxBtn
                          icon={<ClipboardText size={14} />}
                          label={`Paste "${clipboard.node.name}"`}
                          shortcut="Ctrl+V"
                          onClick={() => {
                            void pasteIntoBase();
                            setContextMenu(null);
                          }}
                        />
                      )}

                      {targetNode && (
                        <>
                          <CtxBtn
                            icon={<Copy size={14} />}
                            label="Duplicate"
                            onClick={() => {
                              const parent = targetNode.path.slice(
                                0,
                                Math.max(targetNode.path.lastIndexOf("\\"), targetNode.path.lastIndexOf("/"))
                              );
                              const dot = targetNode.name.lastIndexOf(".");
                              const dupName =
                                dot > 0 && !targetNode.isDir
                                  ? `${targetNode.name.slice(0, dot)} copy${targetNode.name.slice(dot)}`
                                  : `${targetNode.name} copy`;
                              void copyFsEntry(targetNode.path, `${parent}${sep}${dupName}`).then(() => {
                                if (activeProject?.path) void refreshWorkspace(activeProject.path);
                              });
                              setContextMenu(null);
                            }}
                          />
                          <div className="my-1 border-t" style={{ borderColor: "var(--line)" }} />
                          <CtxBtn
                            icon={<PencilSimple size={14} />}
                            label="Rename"
                            shortcut="F2"
                            onClick={() => {
                              setRenamingPath(targetNode.path);
                              setRenameValue(targetNode.name);
                              setContextMenu(null);
                            }}
                          />
                          <CtxBtn
                            icon={<Trash size={14} />}
                            label={
                              confirmDeletePath === targetNode.path
                                ? `Confirm Delete "${targetNode.name}"`
                                : "Delete"
                            }
                            shortcut="Del"
                            danger
                            onClick={() => {
                              if (confirmDeletePath !== targetNode.path) {
                                setConfirmDeletePath(targetNode.path);
                                return;
                              }
                              setContextMenu(null);
                              setConfirmDeletePath(null);
                              void deleteFsEntry(targetNode.path).then(() => {
                                if (activeProject?.path) void refreshWorkspace(activeProject.path);
                              });
                            }}
                          />
                          <div className="my-1 border-t" style={{ borderColor: "var(--line)" }} />
                          <CtxBtn
                            icon={<Copy size={14} />}
                            label="Copy Path"
                            onClick={() => {
                              void navigator.clipboard?.writeText(targetNode.path);
                              setContextMenu(null);
                            }}
                          />
                          <CtxBtn
                            icon={<Copy size={14} />}
                            label="Copy Relative Path"
                            onClick={() => {
                              const rel = activeProject?.path
                                ? targetNode.path.replace(activeProject.path, "").replace(/^[\\/]+/, "")
                                : targetNode.path;
                              void navigator.clipboard?.writeText(rel);
                              setContextMenu(null);
                            }}
                          />
                          <CtxBtn
                            icon={<ArrowSquareOut size={14} />}
                            label="Reveal in File Explorer"
                            onClick={() => {
                              void revealInExplorer(targetNode.path);
                              setContextMenu(null);
                            }}
                          />
                        </>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>
          )}

          {activeEditorPath && (
            <div className="border-t shrink-0" style={{ borderColor: "var(--line)" }}>
              <button
                type="button"
                onClick={() => setHistoryOpen((v) => !v)}
                className="w-full h-8 px-2.5 flex items-center justify-between text-[12px] hover:bg-[var(--hover)] cursor-pointer"
                style={{ color: "var(--text-secondary)" }}
              >
                <span className="flex items-center gap-1.5">
                  <ClockCounterClockwise size={14} weight="regular" style={{ color: "var(--text-muted)" }} />
                  <span>Local History</span>
                </span>
                {historyOpen ? (
                  <CaretDown size={13} weight="bold" />
                ) : (
                  <CaretRight size={13} weight="bold" />
                )}
              </button>
              {historyOpen && (
                <div className="max-h-36 overflow-y-auto px-2 pb-2 space-y-1">
                  {snapshots.length === 0 ? (
                    <div className="px-1 py-2 text-[11px]" style={{ color: "var(--text-muted)" }}>
                      Save file (Ctrl+S) to record snapshots
                    </div>
                  ) : (
                    snapshots.map((snap) => (
                      <button
                        key={snap.id}
                        type="button"
                        onClick={async () => {
                          const prevText = await readHistorySnapshot(activeEditorPath, snap.id);
                          const currentText = useIdeStore.getState().drafts[activeEditorPath] ?? "";
                          useIdeStore.getState().setPendingAiMerge({
                            filePath: activeEditorPath,
                            original: prevText,
                            modified: currentText,
                          });
                        }}
                        className="w-full h-7 px-2 rounded flex items-center justify-between text-[11px] hover:bg-[var(--hover)] cursor-pointer tabular-nums"
                        style={{ color: "var(--text-secondary)" }}
                        title="Compare snapshot in editor"
                      >
                        <span className="truncate">
                          {new Date(snap.timestampMs).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                          })}
                        </span>
                        <span className="mono-font" style={{ color: "var(--text-muted)" }}>
                          {snap.sizeBytes} B
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      ) : activeTab === "search" ? (
        <Suspense fallback={<PanelFallback />}>
          <SearchPanel />
        </Suspense>
      ) : activeTab === "git" ? (
        <motion.div
          key="git-tab"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={spring.smooth}
          className="flex-1 overflow-y-auto p-3 space-y-3 text-[12px]"
        >
          {/* Branch Switcher + Create + Worktree */}
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <GitBranch size={14} weight="bold" className="shrink-0" style={{ color: "var(--accent)" }} />
              {gitOverview.isRepo && branches.length > 0 ? (
                <select
                  value={gitOverview.branch}
                  disabled={!!gitBusy}
                  onChange={(e) => {
                    const target = e.target.value;
                    if (activeProject?.path && target && target !== gitOverview.branch) {
                      void runGitAction(`Checkout ${target}`, () =>
                        gitCheckoutBranch(activeProject.path, target, false)
                      );
                    }
                  }}
                  className="h-7 px-1.5 rounded-md border mono-font text-[11px] outline-none cursor-pointer min-w-0 flex-1 truncate"
                  style={{
                    borderColor: "var(--line)",
                    background: "var(--surface-base)",
                    color: "var(--text-primary)",
                  }}
                >
                  {!branches.includes(gitOverview.branch) && (
                    <option value={gitOverview.branch}>{gitOverview.branch}</option>
                  )}
                  {branches.map((b) => (
                    <option key={b} value={b} style={{ background: "var(--surface-elevated)", color: "var(--text-primary)" }}>
                      {b}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="mono-font font-medium truncate">{gitOverview.branch}</span>
              )}
            </div>

            {gitOverview.isRepo && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setNewBranchOpen((v) => !v)}
                  title="New branch"
                  className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
                  style={{ borderColor: "var(--line)", color: "var(--text-secondary)" }}
                >
                  <Plus size={13} weight="bold" />
                </button>
                <button
                  type="button"
                  onClick={() => void createWorktree()}
                  title="New Git worktree"
                  className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
                  style={{ borderColor: "var(--line)", color: "var(--text-secondary)" }}
                >
                  <GitFork size={13} weight="regular" />
                </button>
              </div>
            )}
          </div>

          <AnimatePresence>
            {newBranchOpen && gitOverview.isRepo && activeProject?.path && (
              <motion.form
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  const b = newBranchName.trim();
                  if (!b) return;
                  void runGitAction(`Create ${b}`, () =>
                    gitCheckoutBranch(activeProject.path, b, true)
                  ).then(() => {
                    setNewBranchName("");
                    setNewBranchOpen(false);
                  });
                }}
                className="flex items-center gap-1.5 overflow-hidden"
              >
                <input
                  value={newBranchName}
                  onChange={(e) => setNewBranchName(e.target.value)}
                  placeholder="feat/new-branch"
                  className="flex-1 h-7 px-2 rounded-md border mono-font text-[11px] outline-none"
                  style={{
                    borderColor: "var(--accent-border)",
                    background: "var(--surface-base)",
                    color: "var(--text-primary)",
                  }}
                />
                <button
                  type="submit"
                  disabled={!newBranchName.trim() || !!gitBusy}
                  className="h-7 px-2.5 rounded-md text-[11px] font-medium cursor-pointer disabled:opacity-45"
                  style={{ background: "var(--text-primary)", color: "var(--surface-base)" }}
                >
                  Create
                </button>
              </motion.form>
            )}
          </AnimatePresence>

          {/* Commit Message & Primary Commit Actions */}
          {gitOverview.isRepo && activeProject?.path && (
            <div className="space-y-2">
              <textarea
                value={commitMsg}
                onChange={(e) => setCommitMsg(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && commitMsg.trim()) {
                    e.preventDefault();
                    void runGitAction("Commit", () =>
                      gitCommit(activeProject.path, commitMsg, commitAmend, true)
                    ).then(() => setCommitMsg(""));
                  }
                }}
                rows={2}
                placeholder="Commit message (Ctrl+Enter to commit)"
                className="w-full p-2 rounded-md border text-[12px] outline-none resize-none select-text"
                style={{
                  borderColor: "var(--line)",
                  background: "var(--surface-base)",
                  color: "var(--text-primary)",
                }}
              />
              <div className="flex items-center gap-1.5">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  disabled={!commitMsg.trim() || !!gitBusy}
                  onClick={() =>
                    void runGitAction("Commit", () =>
                      gitCommit(activeProject.path, commitMsg, commitAmend, true)
                    ).then(() => setCommitMsg(""))
                  }
                  className="flex-1 h-7 px-2.5 rounded-md text-[11px] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                  style={{ background: "var(--text-primary)", color: "var(--surface-base)" }}
                >
                  <Check size={13} weight="bold" />
                  <span>{gitBusy === "Commit" ? "Committing…" : "Commit"}</span>
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  disabled={!commitMsg.trim() || !!gitBusy}
                  onClick={() =>
                    void runGitAction("Commit & Push", async () => {
                      await gitCommit(activeProject.path, commitMsg, commitAmend, true);
                      return gitPush(activeProject.path, false);
                    }).then(() => setCommitMsg(""))
                  }
                  title="Stage all, commit, and push"
                  className="h-7 px-2.5 rounded-md border text-[11px] font-medium flex items-center gap-1 hover:bg-[var(--hover)] cursor-pointer disabled:opacity-45"
                  style={{ borderColor: "var(--line)", color: "var(--text-primary)" }}
                >
                  <GitCommit size={13} weight="regular" />
                  <span>Push</span>
                </motion.button>
              </div>
              <label className="flex items-center gap-1.5 text-[11px] cursor-pointer" style={{ color: "var(--text-muted)" }}>
                <input
                  type="checkbox"
                  checked={commitAmend}
                  onChange={(e) => setCommitAmend(e.target.checked)}
                />
                <span>Amend previous commit</span>
              </label>

              {/* Sync Bar: Pull, Pull (Rebase), Push, Fetch, Stash */}
              <div className="grid grid-cols-3 gap-1 pt-1">
                <button
                  type="button"
                  disabled={!!gitBusy}
                  onClick={() => void runGitAction("Pull", () => gitPull(activeProject.path, false))}
                  className="h-7 px-1.5 rounded-md border flex items-center justify-center gap-1 text-[11px] hover:bg-[var(--hover)] cursor-pointer disabled:opacity-45"
                  style={{ borderColor: "var(--line)", color: "var(--text-secondary)" }}
                  title="git pull"
                >
                  <ArrowDown size={12} weight="bold" />
                  <span>Pull</span>
                </button>
                <button
                  type="button"
                  disabled={!!gitBusy}
                  onClick={() => void runGitAction("Push", () => gitPush(activeProject.path, false))}
                  className="h-7 px-1.5 rounded-md border flex items-center justify-center gap-1 text-[11px] hover:bg-[var(--hover)] cursor-pointer disabled:opacity-45"
                  style={{ borderColor: "var(--line)", color: "var(--text-secondary)" }}
                  title="git push"
                >
                  <ArrowUp size={12} weight="bold" />
                  <span>Push</span>
                </button>
                <button
                  type="button"
                  disabled={!!gitBusy}
                  onClick={() => void runGitAction("Fetch", () => gitFetch(activeProject.path))}
                  className="h-7 px-1.5 rounded-md border flex items-center justify-center gap-1 text-[11px] hover:bg-[var(--hover)] cursor-pointer disabled:opacity-45"
                  style={{ borderColor: "var(--line)", color: "var(--text-secondary)" }}
                  title="git fetch --all --prune"
                >
                  <ArrowsClockwise size={12} weight="bold" />
                  <span>Fetch</span>
                </button>
                <button
                  type="button"
                  disabled={!!gitBusy}
                  onClick={() => void runGitAction("Pull --rebase", () => gitPull(activeProject.path, true))}
                  className="h-7 px-1.5 rounded-md border flex items-center justify-center gap-1 text-[11px] hover:bg-[var(--hover)] cursor-pointer disabled:opacity-45"
                  style={{ borderColor: "var(--line)", color: "var(--text-secondary)" }}
                  title="git pull --rebase"
                >
                  <span>Pull Rebase</span>
                </button>
                <button
                  type="button"
                  disabled={!!gitBusy}
                  onClick={() => void runGitAction("Stash", () => gitStash(activeProject.path, false))}
                  className="h-7 px-1.5 rounded-md border flex items-center justify-center gap-1 text-[11px] hover:bg-[var(--hover)] cursor-pointer disabled:opacity-45"
                  style={{ borderColor: "var(--line)", color: "var(--text-secondary)" }}
                  title="git stash push -u"
                >
                  <Archive size={12} weight="regular" />
                  <span>Stash</span>
                </button>
                <button
                  type="button"
                  disabled={!!gitBusy}
                  onClick={() => void runGitAction("Stash Pop", () => gitStash(activeProject.path, true))}
                  className="h-7 px-1.5 rounded-md border flex items-center justify-center gap-1 text-[11px] hover:bg-[var(--hover)] cursor-pointer disabled:opacity-45"
                  style={{ borderColor: "var(--line)", color: "var(--text-secondary)" }}
                  title="git stash pop"
                >
                  <span>Pop</span>
                </button>
              </div>

              {/* Rebase onto branch */}
              <div className="flex items-center gap-1 pt-1">
                <input
                  value={rebaseTarget}
                  onChange={(e) => setRebaseTarget(e.target.value)}
                  placeholder="Rebase onto (e.g. main)"
                  className="flex-1 h-7 px-2 rounded-md border mono-font text-[11px] outline-none"
                  style={{
                    borderColor: "var(--line)",
                    background: "var(--surface-base)",
                    color: "var(--text-primary)",
                  }}
                />
                <button
                  type="button"
                  disabled={!rebaseTarget.trim() || !!gitBusy}
                  onClick={() =>
                    void runGitAction(`Rebase ${rebaseTarget}`, () =>
                      gitRebase(activeProject.path, rebaseTarget)
                    )
                  }
                  className="h-7 px-2 rounded-md border text-[11px] hover:bg-[var(--hover)] cursor-pointer disabled:opacity-45"
                  style={{ borderColor: "var(--line)", color: "var(--text-secondary)" }}
                >
                  Rebase
                </button>
                <button
                  type="button"
                  disabled={!!gitBusy}
                  onClick={() =>
                    void runGitAction("Rebase --abort", () =>
                      gitRebase(activeProject.path, "--abort")
                    )
                  }
                  title="Abort rebase"
                  className="h-7 px-2 rounded-md border text-[11px] hover:bg-[var(--hover)] cursor-pointer disabled:opacity-45"
                  style={{ borderColor: "var(--line)", color: "var(--text-muted)" }}
                >
                  Abort
                </button>
              </div>
            </div>
          )}

          <AnimatePresence>
            {gitFeedback && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                className="p-2 rounded-md border text-[11px] break-words"
                style={{
                  borderColor: gitFeedback.ok
                    ? "rgba(76, 195, 138, 0.35)"
                    : "rgba(229, 72, 77, 0.4)",
                  background: "var(--surface-base)",
                  color: gitFeedback.ok ? "var(--sem-positive)" : "var(--sem-negative)",
                }}
              >
                {gitFeedback.text}
              </motion.div>
            )}
          </AnimatePresence>

          <button
            type="button"
            onClick={openDiffInCenter}
            className="w-full h-7 flex items-center justify-center gap-1.5 rounded-md border text-[12px] font-medium hover:bg-[var(--hover)] transition-colors cursor-pointer"
            style={{ borderColor: "var(--line)", color: "var(--text-primary)" }}
          >
            <GitDiff size={14} weight="regular" />
            <span>Working tree diff</span>
          </button>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-medium pb-1 tabular-nums" style={{ color: "var(--text-muted)" }}>
              <span>Changes ({gitOverview.changedFiles.length})</span>
              {gitOverview.isRepo && activeProject?.path && gitOverview.changedFiles.length > 0 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void runGitAction("Stage all", () => gitStageFile(activeProject.path, "*"))}
                    className="px-1.5 py-0.5 rounded hover:bg-[var(--hover)] cursor-pointer"
                    title="Stage all changes"
                  >
                    + All
                  </button>
                  <button
                    type="button"
                    onClick={() => void runGitAction("Unstage all", () => gitUnstageFile(activeProject.path, "*"))}
                    className="px-1.5 py-0.5 rounded hover:bg-[var(--hover)] cursor-pointer"
                    title="Unstage all changes"
                  >
                    − All
                  </button>
                </div>
              )}
            </div>
            {gitOverview.changedFiles.map((f) => (
              <div
                key={f.path}
                className="group w-full h-7 flex items-center justify-between gap-1 px-1.5 rounded-md text-[12px] hover:bg-[var(--hover)] transition-colors"
              >
                <button
                  type="button"
                  onClick={openDiffInCenter}
                  className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <span className="w-4 text-center mono-font text-[11px] shrink-0" style={{ color: "var(--accent)" }}>
                    {f.status || "M"}
                  </span>
                  <span className="truncate">{f.path}</span>
                </button>
                {activeProject?.path && (
                  <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void runGitAction(`Stage ${f.path}`, () => gitStageFile(activeProject.path, f.path))}
                      title="Stage file"
                      className="w-5 h-5 rounded flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      <Plus size={11} weight="bold" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void runGitAction(`Discard ${f.path}`, () => gitDiscardFile(activeProject.path, f.path))}
                      title="Discard changes"
                      className="w-5 h-5 rounded flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
                      style={{ color: "var(--sem-warning)" }}
                    >
                      <ArrowCounterClockwise size={11} weight="bold" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {gitOverview.worktrees.length > 0 && (
            <div className="space-y-1 pt-3 border-t" style={{ borderColor: "var(--line)" }}>
              <div className="text-[12px] font-medium pb-1 tabular-nums" style={{ color: "var(--text-muted)" }}>
                Worktrees ({gitOverview.worktrees.length})
              </div>
              {gitOverview.worktrees.map((wt) => (
                <div
                  key={wt}
                  className="text-[12px] mono-font truncate py-1"
                  style={{ color: "var(--text-muted)" }}
                  title={wt}
                >
                  {wt}
                </div>
              ))}
            </div>
          )}

          {/* VS Code Source Control Graph */}
          <div className="pt-3 border-t space-y-2" style={{ borderColor: "var(--line)" }}>
            <button
              type="button"
              onClick={() => setGraphExpanded((v) => !v)}
              className="w-full flex items-center justify-between text-[12px] font-medium cursor-pointer tabular-nums"
              style={{ color: "var(--text-secondary)" }}
            >
              <span className="flex items-center gap-1">
                {graphExpanded ? (
                  <CaretDown size={13} weight="bold" />
                ) : (
                  <CaretRight size={13} weight="bold" />
                )}
                <span>Graph ({gitHistory.length})</span>
              </span>
            </button>
            {graphExpanded && (
              <Suspense fallback={<PanelFallback />}>
                <GitHistoryGraph
                  commits={gitHistory}
                  selectedHash={selectedCommitHash}
                  onSelectCommit={(hash) => void selectCommit(hash)}
                />
              </Suspense>
            )}
          </div>
        </motion.div>
      ) : (
        <Suspense fallback={<PanelFallback />}>
          <div className="flex-1 min-h-0 flex flex-col">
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
              onReloadPlugins={() => void useIdeStore.getState().reloadPlugins()}
            />
            {Object.values(extTreeViews).length > 0 && (
              <div className="border-t max-h-56 overflow-y-auto p-2 space-y-2 shrink-0" style={{ borderColor: "var(--line)" }}>
                {Object.values(extTreeViews).map((tv) => (
                  <div key={tv.viewId} className="space-y-1">
                    <div className="text-[10.5px] font-semibold uppercase tracking-[0.08em]" style={{ color: "var(--text-muted)" }}>
                      {tv.viewId}
                    </div>
                    {tv.items.map((item, idx) => (
                      <ExtTreeNodeRow
                        key={`${tv.viewId}-${item.nodeId ?? idx}`}
                        viewId={tv.viewId}
                        item={item}
                        depth={0}
                        projectPath={activeProject?.path ?? ""}
                      />
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        </Suspense>
      )}
    </aside>
  );
}

function ExtTreeNodeRow({
  viewId,
  item,
  depth,
  projectPath,
}: {
  viewId: string;
  item: ExtTreeItemNode;
  depth: number;
  projectPath: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const canExpand = (item.collapsibleState ?? 0) > 0 && Boolean(item.nodeId);
  return (
    <div>
      <button
        type="button"
        onClick={() => {
          if (item.command) {
            void activateExtensionEvent(`onCommand:${item.command}`, projectPath)
              .then(() =>
                sendNodeExtensionHost({
                  type: "execute-command",
                  id: item.command,
                  args: item.commandArgs ?? [],
                })
              )
              .catch(() => {});
          } else if (canExpand && item.nodeId) {
            const next = !expanded;
            setExpanded(next);
            if (next && !item.children) {
              expandExtTreeNode(viewId, item.nodeId);
            }
          }
        }}
        title={item.tooltip || item.label}
        style={{ paddingLeft: `${8 + depth * 12}px`, color: "var(--text-secondary)" }}
        className="w-full h-6 pr-2 rounded flex items-center justify-between gap-1 text-[11.5px] truncate hover:bg-[var(--hover)] cursor-pointer text-left"
      >
        <span className="flex items-center gap-1 min-w-0 truncate">
          {canExpand && <span className="text-[9px] opacity-70">{expanded ? "▾" : "▸"}</span>}
          <span className="truncate">{item.label}</span>
        </span>
        {item.description && (
          <span className="text-[10.5px] opacity-65 shrink-0">{item.description}</span>
        )}
      </button>
      {expanded &&
        item.children?.map((child, idx) => (
          <ExtTreeNodeRow
            key={`${viewId}-${child.nodeId ?? idx}`}
            viewId={viewId}
            item={child}
            depth={depth + 1}
            projectPath={projectPath}
          />
        ))}
    </div>
  );
}

function CtxBtn({
  icon,
  label,
  shortcut,
  danger,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  shortcut?: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full h-7 px-2 rounded-lg flex items-center justify-between gap-2 text-left hover:bg-[var(--hover)] transition-colors cursor-pointer"
      style={{ color: danger ? "#f87171" : "var(--text-primary)" }}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span className="shrink-0 opacity-75">{icon}</span>
        <span className="truncate">{label}</span>
      </span>
      {shortcut && (
        <span className="text-[10.5px] mono-font shrink-0" style={{ color: "var(--text-muted)" }}>
          {shortcut}
        </span>
      )}
    </button>
  );
}

function TreeEntryIcon({
  iconTheme,
  name,
  isDir,
  isOpen,
}: {
  iconTheme: LoadedIconTheme | null;
  name: string;
  isDir: boolean;
  isOpen: boolean;
}) {
  const [iconUrl, setIconUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!iconTheme) {
      setIconUrl(null);
      return;
    }
    void resolveIconDataUrl(iconTheme, name, isDir, isOpen).then((url) => {
      if (!cancelled) setIconUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [iconTheme, name, isDir, isOpen]);

  if (iconUrl) {
    return <img src={iconUrl} alt="" className="w-4 h-4 object-contain shrink-0" />;
  }
  if (isDir) {
    return isOpen ? (
      <FolderOpen size={15} weight="duotone" />
    ) : (
      <Folder size={15} weight="duotone" />
    );
  }
  return <FileCode size={15} weight="regular" />;
}
