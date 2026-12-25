import { useEffect, useRef, useState } from "react";
import {
  Columns2,
  MoreHorizontal,
  Pin,
  Play,
  Rows2,
  SplitSquareHorizontal,
  X,
} from "lucide-react";
import { commandRegistry } from "../../core/commands";
import { useLayoutStore, type EditorGroupState, type EditorTabEntry } from "../../core/layoutStore";
import { isHtmlPreviewFile, useIdeStore } from "../../store/useIdeStore";
import { revealInExplorer } from "../../types/tauri";
import { ContextMenu, MenuEntryList, type ContextMenuEntry } from "./ContextMenu";
import { FileIcon } from "./FileIcon";

interface TabBarProps {
  group: EditorGroupState;
  isGroupActive: boolean;
  onSelectTab: (tabKey: string) => void;
  onCloseTab: (tabKey: string) => void;
  onRunActive: () => void;
}

export function TabBar({
  group,
  isGroupActive,
  onSelectTab,
  onCloseTab,
  onRunActive,
}: TabBarProps) {
  const openTabs = useIdeStore((s) => s.openTabs);
  const activeProject = useIdeStore(
    (s) => s.projects.find((p) => p.id === s.activeProjectId) ?? null
  );
  const iconThemes = useIdeStore((s) => s.pluginRegistry.iconThemes);
  const activeIconThemeId = useIdeStore((s) => s.activeIconThemeId);
  const activeIconTheme = iconThemes.find((i) => i.id === activeIconThemeId) ?? null;
  const splitPreview = useIdeStore((s) => s.splitPreview);
  const detectedPreviewUrl = useIdeStore((s) => s.detectedPreviewUrl);
  const toggleSplitPreview = useIdeStore((s) => s.toggleSplitPreview);
  const revertFile = useIdeStore((s) => s.revertFile);
  const wordWrap = useIdeStore((s) => s.wordWrap);

  const settings = useLayoutStore((s) => s.settings);
  const updateSettings = useLayoutStore((s) => s.updateSettings);
  const splitGroup = useLayoutStore((s) => s.splitGroup);
  const togglePinTab = useLayoutStore((s) => s.togglePinTab);
  const reorderTabInGroup = useLayoutStore((s) => s.reorderTabInGroup);
  const moveTabToGroup = useLayoutStore((s) => s.moveTabToGroup);
  const closeOtherTabsInGroup = useLayoutStore((s) => s.closeOtherTabsInGroup);
  const closeTabsToRightInGroup = useLayoutStore((s) => s.closeTabsToRightInGroup);
  const closeSavedTabsInGroup = useLayoutStore((s) => s.closeSavedTabsInGroup);
  const closeAllTabsInGroup = useLayoutStore((s) => s.closeAllTabsInGroup);
  const closeGroup = useLayoutStore((s) => s.closeGroup);
  const groupCount = useLayoutStore((s) => s.groups.length);
  const draggingTab = useLayoutStore((s) => s.draggingTab);
  const setDraggingTab = useLayoutStore((s) => s.setDraggingTab);

  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; tab: EditorTabEntry } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [moreOpen]);

  const isTabDirty = (key: string) =>
    openTabs.some((t) => t.path === key && t.isDirty);

  const activeTab = group.tabs.find((t) => t.key === group.activeTabKey) ?? null;
  const isRealFile = (key: string) => !key.startsWith("special:") && !key.startsWith("untitled:");
  const showPreviewToggle =
    Boolean(detectedPreviewUrl) ||
    splitPreview ||
    (activeTab && isHtmlPreviewFile(activeTab.label));

  const buildTabMenu = (tab: EditorTabEntry): ContextMenuEntry[] => {
    const real = isRealFile(tab.key);
    return [
      { kind: "item", label: "Close", shortcut: "Ctrl+W", onClick: () => onCloseTab(tab.key) },
      { kind: "item", label: "Close Others", onClick: () => closeOtherTabsInGroup(group.id, tab.key) },
      { kind: "item", label: "Close to the Right", onClick: () => closeTabsToRightInGroup(group.id, tab.key) },
      { kind: "item", label: "Close Saved", onClick: () => closeSavedTabsInGroup(group.id, isTabDirty) },
      { kind: "item", label: "Close All", onClick: () => closeAllTabsInGroup(group.id) },
      { kind: "sep" },
      {
        kind: "item",
        label: tab.pinned ? "Unpin" : "Pin",
        icon: <Pin className="w-3.5 h-3.5" strokeWidth={1.6} />,
        onClick: () => togglePinTab(group.id, tab.key),
      },
      { kind: "sep" },
      {
        kind: "item",
        label: "Split Right",
        icon: <Columns2 className="w-3.5 h-3.5" strokeWidth={1.6} />,
        onClick: () => splitGroup("horizontal", tab),
      },
      {
        kind: "item",
        label: "Split Down",
        icon: <Rows2 className="w-3.5 h-3.5" strokeWidth={1.6} />,
        onClick: () => splitGroup("vertical", tab),
      },
      ...(real
        ? ([
            { kind: "sep" },
            { kind: "item", label: "Revert File", onClick: () => void revertFile(tab.key) },
            { kind: "item", label: "Copy Path", onClick: () => void navigator.clipboard?.writeText(tab.key) },
            {
              kind: "item",
              label: "Copy Relative Path",
              onClick: () => {
                const rel = activeProject?.path
                  ? tab.key.replace(activeProject.path, "").replace(/^[\\/]+/, "")
                  : tab.key;
                void navigator.clipboard?.writeText(rel);
              },
            },
            { kind: "item", label: "Reveal in File Explorer", onClick: () => void revealInExplorer(tab.key) },
          ] as ContextMenuEntry[])
        : []),
    ];
  };

  const moreItems: ContextMenuEntry[] = [
    { kind: "item", label: "Split Editor Down", onClick: () => splitGroup("vertical") },
    { kind: "item", label: "Close All Editors in Group", onClick: () => closeAllTabsInGroup(group.id) },
    { kind: "item", label: "Close Saved Editors", onClick: () => closeSavedTabsInGroup(group.id, isTabDirty) },
    ...(groupCount > 1
      ? [{ kind: "item" as const, label: "Close Editor Group", onClick: () => closeGroup(group.id) }]
      : []),
    { kind: "sep" },
    { kind: "item", label: "Word Wrap", checked: wordWrap, onClick: () => commandRegistry.execute("editor.action.toggleWordWrap") },
    { kind: "item", label: "Minimap", checked: settings.minimap, onClick: () => updateSettings({ minimap: !settings.minimap }) },
    { kind: "item", label: "Breadcrumbs", checked: settings.breadcrumbs, onClick: () => updateSettings({ breadcrumbs: !settings.breadcrumbs }) },
    { kind: "item", label: "Sticky Scroll", checked: settings.stickyScroll, onClick: () => updateSettings({ stickyScroll: !settings.stickyScroll }) },
    { kind: "sep" },
    { kind: "item", label: "Open Settings", onClick: () => commandRegistry.execute("workbench.action.openSettings") },
  ];

  return (
    <div
      data-tour="editor-tabs"
      className="h-[39px] shrink-0 border-b flex items-center justify-between select-none"
      style={{
        background: "var(--tab-inactive-bg)",
        borderColor: "var(--border-subtle)",
      }}
      onDragOver={(e) => {
        if (!draggingTab) return;
        e.preventDefault();
      }}
      onDrop={(e) => {
        if (!draggingTab) return;
        e.preventDefault();
        if (draggingTab.fromGroupId !== group.id) {
          moveTabToGroup(draggingTab.fromGroupId, group.id, draggingTab.tabKey);
        }
        setDraggingTab(null);
        setDragOverKey(null);
      }}
    >
      {/* Scrollable Tabs */}
      <div
        role="tablist"
        aria-label="Editor tabs"
        className="flex items-stretch gap-0.5 px-1.5 py-[5px] h-full min-w-0 flex-1 overflow-x-auto no-scrollbar"
      >
        {group.tabs.map((tab) => {
          const isActive = group.activeTabKey === tab.key;
          const dirty = isTabDirty(tab.key);
          const isDragTarget = dragOverKey === tab.key;

          return (
            <div
              key={tab.key}
              role="tab"
              aria-selected={isActive}
              draggable
              onDragStart={(e) => {
                setDraggingTab({ fromGroupId: group.id, tabKey: tab.key });
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", tab.key);
              }}
              onDragEnd={() => {
                setDraggingTab(null);
                setDragOverKey(null);
              }}
              onDragOver={(e) => {
                if (!draggingTab) return;
                e.preventDefault();
                e.stopPropagation();
                setDragOverKey(tab.key);
              }}
              onDragLeave={() => {
                if (dragOverKey === tab.key) setDragOverKey(null);
              }}
              onDrop={(e) => {
                if (!draggingTab) return;
                e.preventDefault();
                e.stopPropagation();
                if (draggingTab.fromGroupId === group.id) {
                  reorderTabInGroup(group.id, draggingTab.tabKey, tab.key);
                } else {
                  const targetIdx = group.tabs.findIndex((t) => t.key === tab.key);
                  moveTabToGroup(draggingTab.fromGroupId, group.id, draggingTab.tabKey, targetIdx);
                }
                setDraggingTab(null);
                setDragOverKey(null);
              }}
              onClick={() => onSelectTab(tab.key)}
              onDoubleClick={() => togglePinTab(group.id, tab.key)}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onCloseTab(tab.key);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setCtxMenu({ x: e.clientX, y: e.clientY, tab });
              }}
              style={{
                background: isActive ? "var(--tab-surface)" : undefined,
                boxShadow: isDragTarget ? "inset 2px 0 var(--accent)" : isActive && isGroupActive ? "inset 0 0 0 1px var(--border-subtle)" : undefined,
                color: isActive ? "var(--text-primary)" : "var(--text-secondary)",
              }}
              className={[
                "group relative h-full flex items-center gap-1.5 rounded-lg text-[12.5px] cursor-pointer shrink-0 transition-colors",
                tab.pinned ? "px-2.5 max-w-[140px]" : "pl-2.5 pr-1.5 max-w-[210px]",
                !isActive ? "hover:bg-[var(--bg-hover)]" : "",
              ].join(" ")}
            >
              {tab.pinned && (
                <Pin className="w-3 h-3 shrink-0 opacity-75" strokeWidth={1.7} style={{ color: "var(--accent)" }} />
              )}

              <FileIcon
                name={tab.key === "special:settings" ? "settings.json" : tab.key === "special:keybindings" ? "keybindings.json" : tab.label}
                iconTheme={isRealFile(tab.key) ? activeIconTheme : null}
                size={14}
              />

              <span className="truncate">{tab.label}</span>

              {/* Smooth dirty dot <-> close × morph inside one fixed 20px slot */}
              <button
                type="button"
                aria-label={`Close ${tab.label}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.key);
                }}
                className="relative w-[20px] h-[20px] rounded-[4px] flex items-center justify-center shrink-0 hover:bg-[var(--bg-active)] cursor-pointer ml-0.5"
              >
                {dirty && (
                  <span
                    aria-hidden
                    className="absolute w-[7px] h-[7px] rounded-full transition-opacity duration-100 group-hover:opacity-0"
                    style={{ background: "var(--text-primary)" }}
                  />
                )}
                <X
                  className={[
                    "w-3.5 h-3.5 transition-opacity duration-100",
                    dirty
                      ? "opacity-0 group-hover:opacity-90"
                      : isActive
                      ? "opacity-75 group-hover:opacity-100"
                      : "opacity-0 group-hover:opacity-80",
                  ].join(" ")}
                  strokeWidth={1.7}
                />
              </button>
            </div>
          );
        })}
      </div>

      {/* Right actions */}
      <div className="flex items-center gap-0.5 px-1.5 shrink-0 h-full">
        {activeTab && isRealFile(activeTab.key) && (
          <button
            type="button"
            onClick={onRunActive}
            title="Run Code / Active Task (F5)"
            className="w-[24px] h-[24px] rounded-[4px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ color: "var(--text-secondary)" }}
          >
            <Play className="w-3.5 h-3.5" strokeWidth={1.7} />
          </button>
        )}

        {showPreviewToggle && (
          <button
            type="button"
            onClick={toggleSplitPreview}
            title="Toggle Live Preview Beside Editor"
            className="w-[24px] h-[24px] rounded-[4px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ color: splitPreview ? "var(--accent)" : "var(--text-secondary)" }}
          >
            <SplitSquareHorizontal className="w-3.5 h-3.5" strokeWidth={1.7} />
          </button>
        )}

        <button
          type="button"
          onClick={() => splitGroup("horizontal")}
          title="Split Editor Right (Ctrl+\)"
          className="w-[24px] h-[24px] rounded-[4px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
          style={{ color: "var(--text-secondary)" }}
        >
          <Columns2 className="w-3.5 h-3.5" strokeWidth={1.7} />
        </button>

        <div ref={moreRef} className="relative flex items-center">
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            title="More Actions…"
            className="w-[24px] h-[24px] rounded-[4px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ color: "var(--text-secondary)" }}
          >
            <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.7} />
          </button>

          {moreOpen && (
            <div
              className="glass-overlay vscode-menu-enter absolute right-0 top-[28px] min-w-[220px] rounded-[6px] py-1 z-[90]"
            >
              <MenuEntryList items={moreItems} onClose={() => setMoreOpen(false)} />
            </div>
          )}
        </div>
      </div>

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={buildTabMenu(ctxMenu.tab)}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </div>
  );
}
