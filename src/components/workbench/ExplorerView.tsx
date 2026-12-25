import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ChevronRight,
  Clipboard,
  Copy,
  ExternalLink,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Pencil,
  SaveAll,
  Scissors,
  SplitSquareHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useLayoutStore } from "../../core/layoutStore";
import { getRegisteredEditorView } from "../../lib/aiContext";
import { useIdeStore } from "../../store/useIdeStore";
import {
  copyFsEntry,
  createFsEntry,
  deleteFsEntry,
  extractFileSymbols,
  listFileHistory,
  readHistorySnapshot,
  renameFsEntry,
  revealInExplorer,
} from "../../types/tauri";
import type { FileNode, FileSymbolItem, HistorySnapshotMeta } from "../../types/workspace";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { FileIcon } from "./FileIcon";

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

interface ExplorerViewProps {
  creatingKind: "file" | "folder" | null;
  setCreatingKind: (kind: "file" | "folder" | null) => void;
  onOpenFile: (path: string, name?: string) => void;
}

export function ExplorerView({
  creatingKind,
  setCreatingKind,
  onOpenFile,
}: ExplorerViewProps) {
  const projects = useIdeStore((s) => s.projects);
  const recentProjects = useIdeStore((s) => s.recentProjects);
  const activeProjectId = useIdeStore((s) => s.activeProjectId);
  const fileTree = useIdeStore((s) => s.fileTree);
  const expandedDirs = useIdeStore((s) => s.expandedDirs);
  const gitChanged = useIdeStore((s) => s.gitOverview.changedFiles);
  const openTabs = useIdeStore((s) => s.openTabs);
  const pluginIconThemes = useIdeStore((s) => s.pluginRegistry.iconThemes);
  const activeIconThemeId = useIdeStore((s) => s.activeIconThemeId);
  const activeIconTheme = pluginIconThemes.find((i) => i.id === activeIconThemeId) ?? null;

  const toggleTreeDir = useIdeStore((s) => s.toggleTreeDir);
  const createFile = useIdeStore((s) => s.createFile);
  const refreshWorkspace = useIdeStore((s) => s.refreshWorkspace);
  const addProject = useIdeStore((s) => s.addProject);
  const openWorkspaceFolder = useIdeStore((s) => s.openWorkspaceFolder);
  const saveAllFiles = useIdeStore((s) => s.saveAllFiles);
  const closeFileTab = useIdeStore((s) => s.closeFileTab);
  const closeAllTabs = useIdeStore((s) => s.closeAllTabs);

  const explorerSections = useLayoutStore((s) => s.explorerSections);
  const toggleExplorerSection = useLayoutStore((s) => s.toggleExplorerSection);
  const groups = useLayoutStore((s) => s.groups);
  const activeGroupId = useLayoutStore((s) => s.activeGroupId);
  const activeGroup = groups.find((g) => g.id === activeGroupId) ?? groups[0];
  const activeTabKey = activeGroup?.activeTabKey ?? null;
  const activeEditorPath =
    activeTabKey && !activeTabKey.startsWith("special:") && !activeTabKey.startsWith("untitled:")
      ? activeTabKey
      : null;
  const confirmDelete = useLayoutStore((s) => s.settings.confirmDelete);
  const splitGroup = useLayoutStore((s) => s.splitGroup);
  const closeTabInGroup = useLayoutStore((s) => s.closeTabInGroup);
  const closeAllTabsAllGroups = useLayoutStore((s) => s.closeAllTabsAllGroups);
  const setActiveTabInGroup = useLayoutStore((s) => s.setActiveTabInGroup);
  const renameTabKey = useLayoutStore((s) => s.renameTabKey);

  const activeProject =
    projects.find((p) => p.id === activeProjectId) ?? null;

  const [newEntryName, setNewEntryName] = useState("");
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [clipboard, setClipboard] = useState<{ mode: "cut" | "copy"; node: FileNode } | null>(null);
  const [draggedNode, setDraggedNode] = useState<FileNode | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; node: FileNode | null } | null>(null);
  const [confirmDeleteNode, setConfirmDeleteNode] = useState<FileNode | null>(null);
  const [symbols, setSymbols] = useState<FileSymbolItem[]>([]);
  const [snapshots, setSnapshots] = useState<HistorySnapshotMeta[]>([]);

  // Map normalized relative paths to git status codes
  const gitStatusMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of gitChanged) {
      map.set(f.path.replace(/\\/g, "/").toLowerCase(), f.status || "M");
    }
    return map;
  }, [gitChanged]);

  const getGitStatus = (nodePath: string): string | null => {
    if (!activeProject?.path) return null;
    const normRoot = activeProject.path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const normNode = nodePath.replace(/\\/g, "/").toLowerCase();
    if (!normNode.startsWith(normRoot + "/")) return null;
    const rel = normNode.slice(normRoot.length + 1);
    return gitStatusMap.get(rel) ?? null;
  };

  useEffect(() => {
    if (!explorerSections.outline || !activeEditorPath) {
      setSymbols([]);
      return;
    }
    let cancelled = false;
    void extractFileSymbols(activeEditorPath).then((res) => {
      if (!cancelled) setSymbols(res);
    });
    return () => {
      cancelled = true;
    };
  }, [explorerSections.outline, activeEditorPath]);

  useEffect(() => {
    if (!explorerSections.timeline || !activeEditorPath) {
      setSnapshots([]);
      return;
    }
    let cancelled = false;
    void listFileHistory(activeEditorPath).then((res) => {
      if (!cancelled) setSnapshots(res);
    });
    return () => {
      cancelled = true;
    };
  }, [explorerSections.timeline, activeEditorPath]);

  const flatRows = useMemo(
    () => explorerSections.workspace ? flattenVisibleTree(fileTree, expandedDirs) : [],
    [fileTree, expandedDirs, explorerSections.workspace]
  );

  const treeContainerRef = useRef<HTMLDivElement | null>(null);
  const treeVirtualizer = useVirtualizer({
    count: flatRows.length,
    getScrollElement: () => treeContainerRef.current,
    estimateSize: () => 27,
    overscan: 6,
  });

  const buildContextItems = (targetNode: FileNode | null): ContextMenuEntry[] => {
    const baseDir = targetNode
      ? targetNode.isDir
        ? targetNode.path
        : targetNode.path.slice(0, Math.max(targetNode.path.lastIndexOf("\\"), targetNode.path.lastIndexOf("/")))
      : activeProject?.path ?? "";
    const sep = baseDir.includes("\\") ? "\\" : "/";
    const relPrefix =
      activeProject?.path && baseDir
        ? baseDir.replace(activeProject.path, "").replace(/^[\\/]+/, "").replace(/\\/g, "/")
        : "";

    const pasteIntoBase = async () => {
      if (!clipboard || !baseDir) return;
      const src = clipboard.node;
      const dot = src.name.lastIndexOf(".");
      const srcParent = src.path.slice(0, Math.max(src.path.lastIndexOf("\\"), src.path.lastIndexOf("/")));
      const sameDir = srcParent === baseDir;
      const destName = sameDir
        ? dot > 0 && !src.isDir
          ? `${src.name.slice(0, dot)} copy${src.name.slice(dot)}`
          : `${src.name} copy`
        : src.name;
      const destPath = `${baseDir}${sep}${destName}`;
      if (clipboard.mode === "cut") {
        await renameFsEntry(src.path, destPath);
        renameTabKey(src.path, destPath, destName);
        setClipboard(null);
      } else {
        await copyFsEntry(src.path, destPath);
      }
      if (activeProject?.path) void refreshWorkspace(activeProject.path);
    };

    const items: ContextMenuEntry[] = [
      {
        kind: "item",
        label: "New File…",
        icon: <FilePlus className="w-3.5 h-3.5" strokeWidth={1.6} />,
        onClick: () => {
          setNewEntryName(relPrefix ? `${relPrefix}/` : "");
          setCreatingKind("file");
        },
      },
      {
        kind: "item",
        label: "New Folder…",
        icon: <FolderPlus className="w-3.5 h-3.5" strokeWidth={1.6} />,
        onClick: () => {
          setNewEntryName(relPrefix ? `${relPrefix}/` : "");
          setCreatingKind("folder");
        },
      },
    ];

    if (targetNode && !targetNode.isDir) {
      items.push(
        { kind: "sep" },
        {
          kind: "item",
          label: "Open to the Side",
          icon: <SplitSquareHorizontal className="w-3.5 h-3.5" strokeWidth={1.6} />,
          onClick: () => {
            void useIdeStore.getState().openFile(targetNode.path, targetNode.name).then(() => {
              splitGroup("horizontal", { key: targetNode.path, label: targetNode.name });
            });
          },
        }
      );
    }

    if (targetNode) {
      items.push(
        { kind: "sep" },
        {
          kind: "item",
          label: "Cut",
          shortcut: "Ctrl+X",
          icon: <Scissors className="w-3.5 h-3.5" strokeWidth={1.6} />,
          onClick: () => setClipboard({ mode: "cut", node: targetNode }),
        },
        {
          kind: "item",
          label: "Copy",
          shortcut: "Ctrl+C",
          icon: <Copy className="w-3.5 h-3.5" strokeWidth={1.6} />,
          onClick: () => setClipboard({ mode: "copy", node: targetNode }),
        }
      );
    }

    if (clipboard) {
      items.push({
        kind: "item",
        label: `Paste "${clipboard.node.name}"`,
        shortcut: "Ctrl+V",
        icon: <Clipboard className="w-3.5 h-3.5" strokeWidth={1.6} />,
        onClick: () => void pasteIntoBase(),
      });
    }

    if (targetNode) {
      items.push(
        {
          kind: "item",
          label: "Duplicate",
          icon: <Copy className="w-3.5 h-3.5" strokeWidth={1.6} />,
          onClick: () => {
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
          },
        },
        { kind: "sep" },
        {
          kind: "item",
          label: "Rename…",
          shortcut: "F2",
          icon: <Pencil className="w-3.5 h-3.5" strokeWidth={1.6} />,
          onClick: () => {
            setRenamingPath(targetNode.path);
            setRenameValue(targetNode.name);
          },
        },
        {
          kind: "item",
          label: "Delete",
          shortcut: "Delete",
          danger: true,
          icon: <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />,
          onClick: () => {
            if (confirmDelete) {
              setConfirmDeleteNode(targetNode);
            } else {
              void deleteFsEntry(targetNode.path).then(() => {
                if (activeProject?.path) void refreshWorkspace(activeProject.path);
              });
            }
          },
        },
        { kind: "sep" },
        {
          kind: "item",
          label: "Copy Path",
          onClick: () => void navigator.clipboard?.writeText(targetNode.path),
        },
        {
          kind: "item",
          label: "Copy Relative Path",
          onClick: () => {
            const rel = activeProject?.path
              ? targetNode.path.replace(activeProject.path, "").replace(/^[\\/]+/, "")
              : targetNode.path;
            void navigator.clipboard?.writeText(rel);
          },
        },
        {
          kind: "item",
          label: "Reveal in File Explorer",
          icon: <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.6} />,
          onClick: () => void revealInExplorer(targetNode.path),
        }
      );
    }

    return items;
  };

  const gitColor = (code: string | null) => {
    if (!code) return undefined;
    if (code === "A" || code === "U") return "#9ece6a";
    if (code === "D") return "#f7768e";
    return "#e0af68";
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-none">
      {/* OPEN EDITORS accordion */}
      <AccordionSection
        title="Open Editors"
        open={explorerSections.openEditors}
        onToggle={() => toggleExplorerSection("openEditors")}
        actions={
          <>
            <MiniIconBtn
              title="Save All"
              onClick={() => void saveAllFiles()}
            >
              <SaveAll className="w-3.5 h-3.5" strokeWidth={1.6} />
            </MiniIconBtn>
            <MiniIconBtn
              title="Close All Editors"
              onClick={() => {
                closeAllTabsAllGroups();
                closeAllTabs();
              }}
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.6} />
            </MiniIconBtn>
          </>
        }
      >
        {openTabs.length === 0 ? (
          <div className="px-4 py-1.5 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
            No open editors
          </div>
        ) : (
          <div className="max-h-40 overflow-y-auto">
            {openTabs.map((tab) => {
              const isActive = activeTabKey === tab.path;
              return (
                <div
                  key={tab.path}
                  onClick={() => {
                    onOpenFile(tab.path, tab.name);
                    setActiveTabInGroup(activeGroupId, tab.path);
                  }}
                  className="group h-[27px] mx-1.5 rounded-md pl-3 pr-1.5 flex items-center justify-between gap-1 text-[12.5px] cursor-pointer hover:bg-[var(--bg-hover)]"
                  style={{
                    background: isActive ? "var(--bg-selection)" : undefined,
                    color: isActive ? "var(--text-primary)" : "var(--text-secondary)",
                  }}
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <FileIcon name={tab.name} iconTheme={activeIconTheme} size={14} />
                    <span className="truncate">{tab.name}</span>
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTabInGroup(activeGroupId, tab.path);
                      closeFileTab(tab.path);
                    }}
                    className="w-4 h-4 rounded flex items-center justify-center shrink-0 hover:bg-[var(--bg-active)] cursor-pointer"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {tab.isDirty ? (
                      <span className="w-1.5 h-1.5 rounded-full bg-current group-hover:hidden" />
                    ) : null}
                    <X className={`w-3 h-3 ${tab.isDirty ? "hidden group-hover:block" : "opacity-0 group-hover:opacity-100"}`} strokeWidth={1.7} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </AccordionSection>

      {/* WORKSPACE TREE accordion */}
      <AccordionSection
        title={activeProject?.name ?? "Workspace"}
        open={explorerSections.workspace}
        onToggle={() => toggleExplorerSection("workspace")}
        grow={explorerSections.workspace}
      >
        {!activeProject ? (
          <div className="px-3 pt-1 pb-3 space-y-3 text-[12px]">
            <button
              type="button"
              onClick={() => void addProject()}
              className="w-full h-[34px] rounded-[10px] text-[13px] font-medium cursor-pointer flex items-center justify-center gap-1.5 bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.7} />
              <span>Open Folder</span>
            </button>
            {recentProjects.length > 0 && (
              <div className="pt-2 space-y-0.5 border-t" style={{ borderColor: "var(--border-subtle)" }}>
                <div className="text-[12px] font-semibold px-2 pb-1" style={{ color: "var(--text-muted)" }}>
                  Recent
                </div>
                {recentProjects.slice(0, 5).map((rp) => (
                  <button
                    key={rp.path}
                    type="button"
                    onClick={() => void openWorkspaceFolder(rp.path)}
                    title={rp.path}
                    className="w-full h-[31px] px-2 rounded-lg flex items-center gap-2 text-left hover:bg-[var(--bg-hover)] cursor-pointer truncate"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    <FileIcon name={rp.name} isDir size={14} />
                    <span className="truncate">{rp.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col">
            {creatingKind && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = newEntryName.trim();
                  if (name && activeProject.path) {
                    if (creatingKind === "file") {
                      void createFile(name).then(() => {
                        const sep = activeProject.path.includes("\\") ? "\\" : "/";
                        const fullPath = `${activeProject.path.replace(/[\\/]+$/, "")}${sep}${name.replace(/^[\\/]+/, "").replace(/\//g, sep)}`;
                        const label = name.split(/[\\/]/).pop() ?? name;
                        useLayoutStore.getState().openTabInGroup({ key: fullPath, label });
                      });
                    } else {
                      const sep = activeProject.path.includes("\\") ? "\\" : "/";
                      const full = `${activeProject.path}${sep}${name.replace(/^[/\\]+/, "").replace(/\//g, sep)}`;
                      void createFsEntry(full, true).then(() => refreshWorkspace(activeProject.path));
                    }
                  }
                  setNewEntryName("");
                  setCreatingKind(null);
                }}
                className="px-2 py-1 border-b"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                <input
                  autoFocus
                  value={newEntryName}
                  onChange={(e) => setNewEntryName(e.target.value)}
                  onBlur={() => setCreatingKind(null)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setCreatingKind(null);
                  }}
                  placeholder={creatingKind === "file" ? "src/newFile.ts" : "src/newFolder"}
                  className="w-full h-[22px] px-1.5 rounded-[2px] border text-[12px] outline-none"
                  style={{
                    background: "var(--bg-input)",
                    borderColor: "var(--border-focus)",
                    color: "var(--text-primary)",
                  }}
                />
              </form>
            )}

            <div
              ref={treeContainerRef}
              onContextMenu={(e) => {
                if ((e.target as HTMLElement).closest("[data-tree-row]")) return;
                e.preventDefault();
                setCtxMenu({ x: e.clientX, y: e.clientY, node: null });
              }}
              onDragOver={(e) => {
                if (!draggedNode) return;
                e.preventDefault();
                setDropTargetPath(activeProject.path);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (!draggedNode) return;
                const sep = activeProject.path.includes("\\") ? "\\" : "/";
                const targetPath = `${activeProject.path}${sep}${draggedNode.name}`;
                if (targetPath !== draggedNode.path) {
                  void renameFsEntry(draggedNode.path, targetPath).then(() => {
                    renameTabKey(draggedNode.path, targetPath, draggedNode.name);
                    void refreshWorkspace(activeProject.path);
                  });
                }
                setDraggedNode(null);
                setDropTargetPath(null);
              }}
              className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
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
                  const isActive = activeTabKey === node.path;
                  const isRenaming = renamingPath === node.path;
                  const isCut = clipboard?.mode === "cut" && clipboard.node.path === node.path;
                  const isDropOver = node.isDir && dropTargetPath === node.path;
                  const status = getGitStatus(node.path);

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
                              renameTabKey(node.path, newPath, nextName);
                              void refreshWorkspace(activeProject.path);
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
                          paddingLeft: `${10 + depth * 12}px`,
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
                          className="w-full h-[20px] px-1 text-[12px] border outline-none"
                          style={{
                            background: "var(--bg-input)",
                            borderColor: "var(--border-focus)",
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
                      data-tree-row="1"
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
                            renameTabKey(draggedNode.path, dest, draggedNode.name);
                            void refreshWorkspace(activeProject.path);
                          });
                        }
                        setDraggedNode(null);
                        setDropTargetPath(null);
                      }}
                      onClick={() =>
                        node.isDir
                          ? void toggleTreeDir(node.path)
                          : onOpenFile(node.path, node.name)
                      }
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setCtxMenu({ x: e.clientX, y: e.clientY, node });
                      }}
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 6,
                        width: "calc(100% - 12px)",
                        height: `${vRow.size}px`,
                        transform: `translateY(${vRow.start}px)`,
                        paddingLeft: `${8 + depth * 12}px`,
                        background: isDropOver
                          ? "var(--accent-soft)"
                          : isActive
                          ? "var(--bg-selection)"
                          : undefined,
                        outline: isDropOver ? "1px solid var(--accent)" : undefined,
                        color: isActive ? "var(--text-primary)" : gitColor(status) ?? "var(--text-secondary)",
                        opacity: isCut ? 0.5 : 1,
                      }}
                      className="group flex items-center rounded-[7px] gap-1.5 pr-2 text-[13px] leading-[22px] text-left cursor-pointer hover:bg-[var(--bg-hover)] relative"
                    >
                      {/* Indentation guides */}
                      {depth > 0 &&
                        Array.from({ length: depth }).map((_, i) => (
                          <span
                            key={i}
                            aria-hidden
                            className="absolute top-0 bottom-0 w-px opacity-45 group-hover:opacity-80 transition-opacity"
                            style={{
                              left: `${14 + i * 12}px`,
                              background: "var(--border-strong)",
                            }}
                          />
                        ))}

                      <span className="w-[14px] h-[14px] flex items-center justify-center shrink-0">
                        {node.isDir ? (
                          <ChevronRight
                            className="w-3.5 h-3.5 transition-transform duration-100"
                            style={{
                              transform: isOpen ? "rotate(90deg)" : "rotate(0deg)",
                              color: "var(--text-muted)",
                            }}
                            strokeWidth={1.7}
                          />
                        ) : null}
                      </span>

                      <FileIcon
                        name={node.name}
                        isDir={node.isDir}
                        isOpen={isOpen}
                        iconTheme={activeIconTheme}
                        size={14}
                      />

                      <span className="truncate flex-1 ml-0.5">{node.name}</span>

                      {status && !node.isDir && (
                        <span
                          className="text-[10.5px] font-semibold shrink-0 pr-0.5"
                          style={{ color: gitColor(status) }}
                        >
                          {status}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </AccordionSection>

      {/* OUTLINE accordion */}
      <AccordionSection
        title="Outline"
        open={explorerSections.outline}
        onToggle={() => toggleExplorerSection("outline")}
      >
        <div className="max-h-40 overflow-y-auto py-0.5">
          {!activeEditorPath ? (
            <div className="px-4 py-1.5 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
              No active editor
            </div>
          ) : symbols.length === 0 ? (
            <div className="px-4 py-1.5 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
              No symbols found
            </div>
          ) : (
            symbols.map((sym, idx) => (
              <button
                key={`${sym.name}-${sym.line}-${idx}`}
                type="button"
                onClick={() => {
                  const view = getRegisteredEditorView(activeEditorPath);
                  if (!view) return;
                  const clamped = Math.max(1, Math.min(sym.line, view.state.doc.lines));
                  const pos = view.state.doc.line(clamped).from;
                  view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
                  view.focus();
                }}
                className="w-full h-[22px] px-4 flex items-center justify-between gap-2 text-[12px] hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                style={{ color: "var(--text-secondary)" }}
              >
                <span className="truncate">{sym.name}</span>
                <span className="text-[10.5px] shrink-0" style={{ color: "var(--text-muted)" }}>
                  {sym.kind}
                </span>
              </button>
            ))
          )}
        </div>
      </AccordionSection>

      {/* TIMELINE accordion */}
      <AccordionSection
        title="Timeline"
        open={explorerSections.timeline}
        onToggle={() => toggleExplorerSection("timeline")}
      >
        <div className="max-h-36 overflow-y-auto py-0.5">
          {!activeEditorPath ? (
            <div className="px-4 py-1.5 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
              No active editor
            </div>
          ) : snapshots.length === 0 ? (
            <div className="px-4 py-1.5 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
              Save file to record local history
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
                className="w-full h-[22px] px-4 flex items-center justify-between gap-2 text-[11.5px] hover:bg-[var(--bg-hover)] cursor-pointer tabular-nums"
                style={{ color: "var(--text-secondary)" }}
              >
                <span className="truncate">
                  {new Date(snap.timestampMs).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })}
                </span>
                <span className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                  {snap.sizeBytes} B
                </span>
              </button>
            ))
          )}
        </div>
      </AccordionSection>

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={buildContextItems(ctxMenu.node)}
          onClose={() => setCtxMenu(null)}
        />
      )}

      {confirmDeleteNode && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/40"
          onClick={() => setConfirmDeleteNode(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="glass-overlay vscode-palette-enter w-[360px] rounded-[8px] p-4 space-y-3"
          >
            <div className="text-[13px] font-medium" style={{ color: "var(--text-primary)" }}>
              Delete &ldquo;{confirmDeleteNode.name}&rdquo;?
            </div>
            <div className="text-[12px]" style={{ color: "var(--text-muted)" }}>
              This removes the {confirmDeleteNode.isDir ? "folder and its contents" : "file"} from disk.
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteNode(null)}
                className="h-[26px] px-3 rounded-[3px] border text-[12px] hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = confirmDeleteNode;
                  setConfirmDeleteNode(null);
                  void deleteFsEntry(target.path).then(() => {
                    closeFileTab(target.path);
                    useLayoutStore.getState().removeTabFromAllGroups(target.path);
                    if (activeProject?.path) void refreshWorkspace(activeProject.path);
                  });
                }}
                className="h-[26px] px-3 rounded-[3px] text-[12px] font-medium cursor-pointer"
                style={{ background: "var(--sem-negative)", color: "#fff" }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function AccordionSection({
  title,
  open,
  onToggle,
  grow = false,
  actions,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  grow?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={[
        "workspace-section flex flex-col min-h-0",
        grow && open ? "flex-1" : "shrink-0",
      ].join(" ")}
      style={{ borderColor: "var(--border-subtle)" }}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
        className="group h-[32px] mx-1.5 rounded-lg px-1.5 flex items-center justify-between cursor-pointer hover:bg-[var(--bg-hover)] shrink-0"
      >
        <span className="flex items-center gap-0.5 min-w-0">
          <ChevronRight
            className="w-3.5 h-3.5 shrink-0 transition-transform duration-100"
            style={{
              transform: open ? "rotate(90deg)" : "rotate(0deg)",
              color: "var(--text-secondary)",
            }}
            strokeWidth={1.8}
          />
          <span
            className="text-[12px] font-semibold truncate"
            style={{ color: "var(--text-primary)" }}
          >
            {title}
          </span>
        </span>
        {actions && (
          <span
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity pr-1"
          >
            {actions}
          </span>
        )}
      </div>
      {open && (
        <div className={grow ? "flex-1 min-h-0 flex flex-col overflow-hidden" : "overflow-hidden"}>
          {children}
        </div>
      )}
    </div>
  );
}

export function MiniIconBtn({
  title,
  onClick,
  active,
  children,
}: {
  title: string;
  onClick: () => void;
  active?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="w-[20px] h-[20px] rounded-[3px] flex items-center justify-center hover:bg-[var(--bg-active)] cursor-pointer transition-colors"
      style={{ color: active ? "var(--accent)" : "var(--text-secondary)" }}
    >
      {children}
    </button>
  );
}
