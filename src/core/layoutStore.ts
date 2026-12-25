import { create } from "zustand";
import { DEFAULT_THEME_ID } from "./themes";

export type PrimarySideBarView = "explorer" | "search" | "scm" | "debug" | "extensions";
export type SecondarySideBarView = "ai" | "outline" | "timeline";
export type PanelTabId = "problems" | "output" | "debug" | "terminal" | "collab";
export type SplitDirection = "horizontal" | "vertical";
export type ShellProfileId = "powershell.exe" | "pwsh.exe" | "cmd.exe" | "bash" | "zsh" | "sh";

export interface EditorTabEntry {
  key: string; // file path, "special:settings", "special:keybindings", "special:diff", "special:preview", "special:webview:<id>", "untitled:<n>"
  label: string;
  pinned?: boolean;
  isUntitled?: boolean;
}

export interface EditorGroupState {
  id: string;
  tabs: EditorTabEntry[];
  activeTabKey: string | null;
  mru: string[];
}

export interface WorkbenchSettings {
  themeId: string;
  fontSize: number;
  fontFamily: string;
  fontLigatures: boolean;
  lineHeight: number;
  tabSize: 2 | 4;
  wordWrap: boolean;
  minimap: boolean;
  lineNumbers: "on" | "relative" | "off";
  stickyScroll: boolean;
  bracketPairColorization: boolean;
  indentGuides: boolean;
  renderWhitespace: "none" | "boundary" | "all";
  breadcrumbs: boolean;
  autoSave: boolean;
  formatOnSave: boolean;
  eol: "LF" | "CRLF";
  defaultShell: ShellProfileId;
  confirmDelete: boolean;
  showStatusTrust: boolean;
  showStatusWakatime: boolean;
  showStatusEol: boolean;
  showStatusEncoding: boolean;
  showStatusIndentation: boolean;
  showStatusLanguage: boolean;
}

export interface NotificationRecord {
  id: string;
  title: string;
  message: string;
  kind: "info" | "success" | "warning" | "error";
  timestamp: string;
  read: boolean;
}

export interface ExplorerAccordionState {
  openEditors: boolean;
  workspace: boolean;
  outline: boolean;
  timeline: boolean;
}

export interface SearchOptionsState {
  replaceOpen: boolean;
  replaceText: string;
  matchCase: boolean;
  wholeWord: boolean;
  useRegex: boolean;
  showFilters: boolean;
  filesInclude: string;
  filesExclude: string;
}

export interface RenameModalState {
  filePath: string;
  symbolName: string;
  from: number;
  to: number;
}

const LAYOUT_STORAGE_KEY = "mcode.workbench.layout.v1";
const SETTINGS_STORAGE_KEY = "mcode.workbench.settings.v1";

export const DEFAULT_WORKBENCH_SETTINGS: WorkbenchSettings = {
  themeId: DEFAULT_THEME_ID,
  fontSize: 13,
  fontFamily: '"JetBrains Mono", "Cascadia Code", "Fira Code", Consolas, monospace',
  fontLigatures: true,
  lineHeight: 1.5,
  tabSize: 2,
  wordWrap: false,
  minimap: true,
  lineNumbers: "on",
  stickyScroll: true,
  bracketPairColorization: true,
  indentGuides: true,
  renderWhitespace: "none",
  breadcrumbs: true,
  autoSave: false,
  formatOnSave: false,
  eol: "LF",
  defaultShell: typeof navigator !== "undefined" && /Win/i.test(navigator.platform) ? "powershell.exe" : "bash",
  confirmDelete: true,
  showStatusTrust: true,
  showStatusWakatime: true,
  showStatusEol: true,
  showStatusEncoding: true,
  showStatusIndentation: true,
  showStatusLanguage: true,
};

interface PersistedLayout {
  primarySideBarOpen: boolean;
  primarySideBarWidth: number;
  primarySideBarView: PrimarySideBarView;
  secondarySideBarOpen: boolean;
  secondarySideBarWidth: number;
  secondarySideBarView: SecondarySideBarView;
  panelOpen: boolean;
  panelHeight: number;
  panelTab: PanelTabId;
  centeredLayout: boolean;
  explorerSections: ExplorerAccordionState;
}

const DEFAULT_LAYOUT: PersistedLayout = {
  primarySideBarOpen: true,
  primarySideBarWidth: 260,
  primarySideBarView: "explorer",
  secondarySideBarOpen: false,
  secondarySideBarWidth: 340,
  secondarySideBarView: "ai",
  panelOpen: false,
  panelHeight: 240,
  panelTab: "terminal",
  centeredLayout: false,
  explorerSections: {
    openEditors: false,
    workspace: true,
    outline: false,
    timeline: false,
  },
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<T>;
      if (parsed && typeof parsed === "object") {
        return { ...fallback, ...parsed };
      }
    }
  } catch {
    // ignore corrupted data
  }
  return fallback;
}

function persistJson(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore quota errors
  }
}

const initialLayout = loadJson<PersistedLayout>(LAYOUT_STORAGE_KEY, DEFAULT_LAYOUT);
const loadedSettings = loadJson<WorkbenchSettings>(SETTINGS_STORAGE_KEY, DEFAULT_WORKBENCH_SETTINGS);
const GLASS_MIGRATION_KEY = "mcode.theme.glassDefault.v1";
const initialSettings: WorkbenchSettings = (() => {
  try {
    if (!localStorage.getItem(GLASS_MIGRATION_KEY)) {
      localStorage.setItem(GLASS_MIGRATION_KEY, "true");
      if (loadedSettings.themeId === "vscode-dark-modern") {
        const migrated = { ...loadedSettings, themeId: DEFAULT_THEME_ID };
        persistJson(SETTINGS_STORAGE_KEY, migrated);
        return migrated;
      }
    }
  } catch {
    // ignore storage error
  }
  return loadedSettings;
})();

function persistLayoutSlice(state: LayoutStoreState): void {
  if (state.isResizing) return;
  persistJson(LAYOUT_STORAGE_KEY, {
    primarySideBarOpen: state.primarySideBarOpen,
    primarySideBarWidth: state.primarySideBarWidth,
    primarySideBarView: state.primarySideBarView,
    secondarySideBarOpen: state.secondarySideBarOpen,
    secondarySideBarWidth: state.secondarySideBarWidth,
    secondarySideBarView: state.secondarySideBarView,
    panelOpen: state.panelOpen,
    panelHeight: state.panelHeight,
    panelTab: state.panelTab,
    centeredLayout: state.centeredLayout,
    explorerSections: state.explorerSections,
  } satisfies PersistedLayout);
}

let untitledCounter = 1;
let groupCounter = 2;

export interface LayoutStoreState {
  // Chrome dimensions & visibility
  primarySideBarOpen: boolean;
  primarySideBarWidth: number;
  primarySideBarView: PrimarySideBarView;
  secondarySideBarOpen: boolean;
  secondarySideBarWidth: number;
  secondarySideBarView: SecondarySideBarView;
  panelOpen: boolean;
  panelHeight: number;
  panelMaximized: boolean;
  panelTab: PanelTabId;
  zenMode: boolean;
  centeredLayout: boolean;
  prevLayoutBeforeZen: {
    primarySideBarOpen: boolean;
    secondarySideBarOpen: boolean;
    panelOpen: boolean;
  } | null;

  // Resizing state disables panel CSS transitions strictly while dragging
  isResizing: "primary" | "secondary" | "panel" | "group" | null;

  // Explorer accordions & search options
  explorerSections: ExplorerAccordionState;
  searchOptions: SearchOptionsState;

  // Split Editor Groups
  groups: EditorGroupState[];
  activeGroupId: string;
  splitDirection: SplitDirection;
  groupSizes: number[]; // percentages summing to 100
  closedTabHistory: EditorTabEntry[];
  draggingTab: { fromGroupId: string; tabKey: string } | null;

  // Source Control staged state tracking (mirrors git stage/unstage actions)
  stagedFiles: Record<string, boolean>;
  scmViewMode: "list" | "tree";
  diffViewMode: "side-by-side" | "inline";

  // Terminal splits
  splitTerminalIds: string[]; // secondary visible terminal tab id alongside active
  terminalShells: Record<string, ShellProfileId>;

  // Workbench Settings
  settings: WorkbenchSettings;
  settingsMode: "ui" | "json";
  settingsCategory: string;

  // Notifications & Status Bar messages
  notifications: NotificationRecord[];
  notificationCenterOpen: boolean;
  statusMessage: string | null;
  pendingChordLabel: string | null;

  // Inline modals
  renameModal: RenameModalState | null;
  activeSymbolName: string | null;

  // Actions
  setPrimarySideBarOpen: (open: boolean) => void;
  setPrimarySideBarWidth: (w: number) => void;
  selectPrimaryView: (view: PrimarySideBarView, forceOpen?: boolean) => void;
  setSecondarySideBarOpen: (open: boolean) => void;
  setSecondarySideBarWidth: (w: number) => void;
  setSecondarySideBarView: (view: SecondarySideBarView) => void;
  setPanelOpen: (open: boolean) => void;
  setPanelHeight: (h: number) => void;
  setPanelMaximized: (max: boolean) => void;
  setPanelTab: (tab: PanelTabId) => void;
  toggleZenMode: () => void;
  toggleCenteredLayout: () => void;
  setIsResizing: (target: LayoutStoreState["isResizing"]) => void;

  toggleExplorerSection: (section: keyof ExplorerAccordionState) => void;
  patchSearchOptions: (partial: Partial<SearchOptionsState>) => void;

  // Editor Groups & Tabs
  openTabInGroup: (entry: EditorTabEntry, groupId?: string) => void;
  setActiveTabInGroup: (groupId: string, tabKey: string) => void;
  focusGroup: (groupId: string) => void;
  focusGroupByIndex: (index: number) => void;
  splitGroup: (direction: SplitDirection, tabEntry?: EditorTabEntry) => void;
  closeGroup: (groupId: string) => void;
  setGroupSizes: (sizes: number[]) => void;
  closeTabInGroup: (groupId: string, tabKey: string) => string | null;
  closeOtherTabsInGroup: (groupId: string, keepKey: string) => void;
  closeTabsToRightInGroup: (groupId: string, fromKey: string) => void;
  closeSavedTabsInGroup: (groupId: string, isDirtyFn: (key: string) => boolean) => void;
  closeAllTabsInGroup: (groupId: string) => void;
  closeAllTabsAllGroups: () => void;
  togglePinTab: (groupId: string, tabKey: string) => void;
  reorderTabInGroup: (groupId: string, fromKey: string, toKey: string) => void;
  moveTabToGroup: (fromGroupId: string, toGroupId: string, tabKey: string, index?: number) => void;
  removeTabFromAllGroups: (tabKey: string) => void;
  renameTabKey: (oldKey: string, newKey: string, newLabel: string) => void;
  reopenClosedTab: () => EditorTabEntry | null;
  cycleTab: (direction: "next" | "prev") => string | null;
  setDraggingTab: (payload: { fromGroupId: string; tabKey: string } | null) => void;
  nextUntitledKey: () => { key: string; label: string };

  // Source Control & Diff
  setFileStaged: (path: string, staged: boolean) => void;
  setAllStaged: (paths: string[], staged: boolean) => void;
  clearStagedFiles: () => void;
  setScmViewMode: (mode: "list" | "tree") => void;
  setDiffViewMode: (mode: "side-by-side" | "inline") => void;

  // Terminal
  setSplitTerminalIds: (ids: string[]) => void;
  setTerminalShell: (tabId: string, shell: ShellProfileId) => void;

  // Settings
  updateSettings: (partial: Partial<WorkbenchSettings>) => void;
  resetSettings: () => void;
  setSettingsMode: (mode: "ui" | "json") => void;
  setSettingsCategory: (category: string) => void;

  // Notifications & status
  addNotification: (n: Omit<NotificationRecord, "id" | "timestamp" | "read">) => void;
  markAllNotificationsRead: () => void;
  clearNotifications: () => void;
  setNotificationCenterOpen: (open: boolean) => void;
  setStatusMessage: (msg: string | null, autoClearMs?: number) => void;
  setPendingChordLabel: (label: string | null) => void;
  setRenameModal: (modal: RenameModalState | null) => void;
  setActiveSymbolName: (name: string | null) => void;
}

let statusMsgTimer: number | null = null;

export const useLayoutStore = create<LayoutStoreState>((set, get) => ({
  ...initialLayout,
  panelMaximized: false,
  zenMode: false,
  prevLayoutBeforeZen: null,
  isResizing: null,

  searchOptions: {
    replaceOpen: false,
    replaceText: "",
    matchCase: false,
    wholeWord: false,
    useRegex: false,
    showFilters: false,
    filesInclude: "",
    filesExclude: "",
  },

  groups: [{ id: "group-1", tabs: [], activeTabKey: null, mru: [] }],
  activeGroupId: "group-1",
  splitDirection: "horizontal",
  groupSizes: [100],
  closedTabHistory: [],
  draggingTab: null,

  stagedFiles: {},
  scmViewMode: "list",
  diffViewMode: "side-by-side",

  splitTerminalIds: [],
  terminalShells: {},

  settings: initialSettings,
  settingsMode: "ui",
  settingsCategory: "common",

  notifications: [],
  notificationCenterOpen: false,
  statusMessage: null,
  pendingChordLabel: null,

  renameModal: null,
  activeSymbolName: null,

  setPrimarySideBarOpen: (primarySideBarOpen) => {
    set({ primarySideBarOpen });
    persistLayoutSlice(get());
  },

  setPrimarySideBarWidth: (w) => {
    const clamped = Math.max(170, Math.min(600, Math.round(w)));
    set({ primarySideBarWidth: clamped });
    persistLayoutSlice(get());
  },

  selectPrimaryView: (view, forceOpen = false) => {
    const s = get();
    if (!forceOpen && s.primarySideBarOpen && s.primarySideBarView === view) {
      set({ primarySideBarOpen: false });
    } else {
      set({ primarySideBarOpen: true, primarySideBarView: view });
    }
    persistLayoutSlice(get());
  },

  setSecondarySideBarOpen: (secondarySideBarOpen) => {
    set({ secondarySideBarOpen });
    persistLayoutSlice(get());
  },

  setSecondarySideBarWidth: (w) => {
    const clamped = Math.max(220, Math.min(640, Math.round(w)));
    set({ secondarySideBarWidth: clamped });
    persistLayoutSlice(get());
  },

  setSecondarySideBarView: (secondarySideBarView) => {
    set({ secondarySideBarView, secondarySideBarOpen: true });
    persistLayoutSlice(get());
  },

  setPanelOpen: (panelOpen) => {
    set({ panelOpen, panelMaximized: panelOpen ? get().panelMaximized : false });
    persistLayoutSlice(get());
  },

  setPanelHeight: (h) => {
    const clamped = Math.max(120, Math.min(700, Math.round(h)));
    set({ panelHeight: clamped });
    persistLayoutSlice(get());
  },

  setPanelMaximized: (panelMaximized) => {
    set({ panelMaximized, panelOpen: true });
  },

  setPanelTab: (panelTab) => {
    set({ panelTab, panelOpen: true });
    persistLayoutSlice(get());
  },

  toggleZenMode: () => {
    const s = get();
    if (!s.zenMode) {
      set({
        zenMode: true,
        prevLayoutBeforeZen: {
          primarySideBarOpen: s.primarySideBarOpen,
          secondarySideBarOpen: s.secondarySideBarOpen,
          panelOpen: s.panelOpen,
        },
        primarySideBarOpen: false,
        secondarySideBarOpen: false,
        panelOpen: false,
        panelMaximized: false,
      });
    } else {
      const prev = s.prevLayoutBeforeZen;
      set({
        zenMode: false,
        prevLayoutBeforeZen: null,
        primarySideBarOpen: prev?.primarySideBarOpen ?? true,
        secondarySideBarOpen: prev?.secondarySideBarOpen ?? false,
        panelOpen: prev?.panelOpen ?? false,
      });
    }
  },

  toggleCenteredLayout: () => {
    set((s) => ({ centeredLayout: !s.centeredLayout }));
    persistLayoutSlice(get());
  },

  setIsResizing: (isResizing) => {
    set({ isResizing });
    if (!isResizing) persistLayoutSlice(get());
  },

  toggleExplorerSection: (section) => {
    set((s) => ({
      explorerSections: { ...s.explorerSections, [section]: !s.explorerSections[section] },
    }));
    persistLayoutSlice(get());
  },

  patchSearchOptions: (partial) => {
    set((s) => ({ searchOptions: { ...s.searchOptions, ...partial } }));
  },

  openTabInGroup: (entry, groupId) => {
    set((state) => {
      const targetId =
        groupId && state.groups.some((g) => g.id === groupId)
          ? groupId
          : state.activeGroupId;
      const groups = state.groups.map((g) => {
        if (g.id !== targetId) return g;
        const exists = g.tabs.some((t) => t.key === entry.key);
        const tabs = exists
          ? g.tabs.map((t) => (t.key === entry.key ? { ...t, label: entry.label } : t))
          : [...g.tabs, entry];
        const mru = [entry.key, ...g.mru.filter((k) => k !== entry.key)];
        return { ...g, tabs, activeTabKey: entry.key, mru };
      });
      return { groups, activeGroupId: targetId };
    });
  },

  setActiveTabInGroup: (groupId, tabKey) => {
    set((state) => ({
      activeGroupId: groupId,
      groups: state.groups.map((g) =>
        g.id === groupId
          ? {
              ...g,
              activeTabKey: tabKey,
              mru: [tabKey, ...g.mru.filter((k) => k !== tabKey)],
            }
          : g
      ),
    }));
  },

  focusGroup: (groupId) => {
    if (get().groups.some((g) => g.id === groupId)) {
      set({ activeGroupId: groupId });
    }
  },

  focusGroupByIndex: (index) => {
    const g = get().groups[index];
    if (g) set({ activeGroupId: g.id });
  },

  splitGroup: (direction, tabEntry) => {
    set((state) => {
      const activeGroup = state.groups.find((g) => g.id === state.activeGroupId) ?? state.groups[0];
      const seedTab =
        tabEntry ??
        activeGroup?.tabs.find((t) => t.key === activeGroup.activeTabKey) ??
        null;
      const newGroupId = `group-${groupCounter++}`;
      const newGroup: EditorGroupState = {
        id: newGroupId,
        tabs: seedTab ? [{ ...seedTab, pinned: false }] : [],
        activeTabKey: seedTab ? seedTab.key : null,
        mru: seedTab ? [seedTab.key] : [],
      };
      const nextGroups = [...state.groups, newGroup];
      const even = nextGroups.map(() => 100 / nextGroups.length);
      return {
        groups: nextGroups,
        activeGroupId: newGroupId,
        splitDirection: direction,
        groupSizes: even,
      };
    });
  },

  closeGroup: (groupId) => {
    set((state) => {
      if (state.groups.length <= 1) return {};
      const nextGroups = state.groups.filter((g) => g.id !== groupId);
      const nextActive =
        state.activeGroupId === groupId ? nextGroups[0].id : state.activeGroupId;
      const even = nextGroups.map(() => 100 / nextGroups.length);
      return { groups: nextGroups, activeGroupId: nextActive, groupSizes: even };
    });
  },

  setGroupSizes: (groupSizes) => set({ groupSizes }),

  closeTabInGroup: (groupId, tabKey) => {
    let nextActiveKey: string | null = null;
    set((state) => {
      const g = state.groups.find((gr) => gr.id === groupId);
      const removedTab = g?.tabs.find((t) => t.key === tabKey);
      const nextClosed = removedTab
        ? [removedTab, ...state.closedTabHistory.filter((t) => t.key !== tabKey)].slice(0, 20)
        : state.closedTabHistory;

      let groups = state.groups.map((gr) => {
        if (gr.id !== groupId) return gr;
        const idx = gr.tabs.findIndex((t) => t.key === tabKey);
        const tabs = gr.tabs.filter((t) => t.key !== tabKey);
        const mru = gr.mru.filter((k) => k !== tabKey);
        let activeTabKey = gr.activeTabKey;
        if (activeTabKey === tabKey) {
          activeTabKey = mru[0] ?? tabs[Math.max(0, idx - 1)]?.key ?? tabs[0]?.key ?? null;
        }
        nextActiveKey = activeTabKey;
        return { ...gr, tabs, mru, activeTabKey };
      });

      let activeGroupId = state.activeGroupId;
      let groupSizes = state.groupSizes;
      // Auto-collapse secondary split group when it becomes empty
      if (groups.length > 1) {
        const target = groups.find((gr) => gr.id === groupId);
        if (target && target.tabs.length === 0) {
          groups = groups.filter((gr) => gr.id !== groupId);
          activeGroupId = groups[groups.length - 1].id;
          nextActiveKey = groups[groups.length - 1].activeTabKey;
          groupSizes = groups.map(() => 100 / groups.length);
        }
      }

      return { groups, activeGroupId, groupSizes, closedTabHistory: nextClosed };
    });
    return nextActiveKey;
  },

  closeOtherTabsInGroup: (groupId, keepKey) => {
    set((state) => ({
      groups: state.groups.map((g) => {
        if (g.id !== groupId) return g;
        const tabs = g.tabs.filter((t) => t.key === keepKey || t.pinned);
        return {
          ...g,
          tabs,
          activeTabKey: keepKey,
          mru: [keepKey, ...g.mru.filter((k) => k !== keepKey && tabs.some((t) => t.key === k))],
        };
      }),
    }));
  },

  closeTabsToRightInGroup: (groupId, fromKey) => {
    set((state) => ({
      groups: state.groups.map((g) => {
        if (g.id !== groupId) return g;
        const idx = g.tabs.findIndex((t) => t.key === fromKey);
        if (idx === -1) return g;
        const tabs = g.tabs.filter((t, i) => i <= idx || t.pinned);
        const activeTabKey = tabs.some((t) => t.key === g.activeTabKey)
          ? g.activeTabKey
          : tabs[tabs.length - 1]?.key ?? null;
        return { ...g, tabs, activeTabKey, mru: g.mru.filter((k) => tabs.some((t) => t.key === k)) };
      }),
    }));
  },

  closeSavedTabsInGroup: (groupId, isDirtyFn) => {
    set((state) => ({
      groups: state.groups.map((g) => {
        if (g.id !== groupId) return g;
        const tabs = g.tabs.filter((t) => t.pinned || isDirtyFn(t.key));
        const activeTabKey = tabs.some((t) => t.key === g.activeTabKey)
          ? g.activeTabKey
          : tabs[tabs.length - 1]?.key ?? null;
        return { ...g, tabs, activeTabKey, mru: g.mru.filter((k) => tabs.some((t) => t.key === k)) };
      }),
    }));
  },

  closeAllTabsInGroup: (groupId) => {
    set((state) => {
      let groups = state.groups.map((g) =>
        g.id === groupId ? { ...g, tabs: [], activeTabKey: null, mru: [] } : g
      );
      let activeGroupId = state.activeGroupId;
      let groupSizes = state.groupSizes;
      if (groups.length > 1) {
        groups = groups.filter((g) => g.id !== groupId);
        activeGroupId = groups[0].id;
        groupSizes = groups.map(() => 100 / groups.length);
      }
      return { groups, activeGroupId, groupSizes };
    });
  },

  closeAllTabsAllGroups: () => {
    set({
      groups: [{ id: "group-1", tabs: [], activeTabKey: null, mru: [] }],
      activeGroupId: "group-1",
      groupSizes: [100],
    });
  },

  togglePinTab: (groupId, tabKey) => {
    set((state) => ({
      groups: state.groups.map((g) => {
        if (g.id !== groupId) return g;
        const updated = g.tabs.map((t) =>
          t.key === tabKey ? { ...t, pinned: !t.pinned } : t
        );
        // Keep pinned tabs sorted to the left preserving relative order
        const pinned = updated.filter((t) => t.pinned);
        const regular = updated.filter((t) => !t.pinned);
        return { ...g, tabs: [...pinned, ...regular] };
      }),
    }));
  },

  reorderTabInGroup: (groupId, fromKey, toKey) => {
    if (fromKey === toKey) return;
    set((state) => ({
      groups: state.groups.map((g) => {
        if (g.id !== groupId) return g;
        const fromIdx = g.tabs.findIndex((t) => t.key === fromKey);
        const toIdx = g.tabs.findIndex((t) => t.key === toKey);
        if (fromIdx === -1 || toIdx === -1) return g;
        const next = [...g.tabs];
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        return { ...g, tabs: next };
      }),
    }));
  },

  moveTabToGroup: (fromGroupId, toGroupId, tabKey, index) => {
    set((state) => {
      const fromGroup = state.groups.find((g) => g.id === fromGroupId);
      const tab = fromGroup?.tabs.find((t) => t.key === tabKey);
      if (!tab) return {};
      if (fromGroupId === toGroupId) return {};

      let groups = state.groups.map((g) => {
        if (g.id === fromGroupId) {
          const tabs = g.tabs.filter((t) => t.key !== tabKey);
          const mru = g.mru.filter((k) => k !== tabKey);
          const activeTabKey =
            g.activeTabKey === tabKey ? mru[0] ?? tabs[0]?.key ?? null : g.activeTabKey;
          return { ...g, tabs, mru, activeTabKey };
        }
        if (g.id === toGroupId) {
          const filtered = g.tabs.filter((t) => t.key !== tabKey);
          if (index !== undefined && index >= 0 && index <= filtered.length) {
            filtered.splice(index, 0, tab);
          } else {
            filtered.push(tab);
          }
          const mru = [tabKey, ...g.mru.filter((k) => k !== tabKey)];
          return { ...g, tabs: filtered, mru, activeTabKey: tabKey };
        }
        return g;
      });

      let groupSizes = state.groupSizes;
      if (groups.length > 1) {
        const cleaned = groups.filter((g) => g.tabs.length > 0 || g.id === toGroupId);
        if (cleaned.length !== groups.length) {
          groups = cleaned;
          groupSizes = groups.map(() => 100 / groups.length);
        }
      }
      return { groups, activeGroupId: toGroupId, groupSizes };
    });
  },

  removeTabFromAllGroups: (tabKey) => {
    set((state) => {
      let groups = state.groups.map((g) => {
        if (!g.tabs.some((t) => t.key === tabKey)) return g;
        const tabs = g.tabs.filter((t) => t.key !== tabKey);
        const mru = g.mru.filter((k) => k !== tabKey);
        const activeTabKey =
          g.activeTabKey === tabKey ? mru[0] ?? tabs[0]?.key ?? null : g.activeTabKey;
        return { ...g, tabs, mru, activeTabKey };
      });
      if (groups.length > 1) {
        const nonEmpty = groups.filter((g) => g.tabs.length > 0);
        if (nonEmpty.length > 0) groups = nonEmpty;
      }
      const activeGroupId = groups.some((g) => g.id === state.activeGroupId)
        ? state.activeGroupId
        : groups[0].id;
      const groupSizes = groups.length === state.groupSizes.length
        ? state.groupSizes
        : groups.map(() => 100 / groups.length);
      return { groups, activeGroupId, groupSizes };
    });
  },

  renameTabKey: (oldKey, newKey, newLabel) => {
    set((state) => ({
      groups: state.groups.map((g) => ({
        ...g,
        tabs: g.tabs.map((t) =>
          t.key === oldKey ? { key: newKey, label: newLabel, pinned: t.pinned, isUntitled: false } : t
        ),
        activeTabKey: g.activeTabKey === oldKey ? newKey : g.activeTabKey,
        mru: g.mru.map((k) => (k === oldKey ? newKey : k)),
      })),
    }));
  },

  reopenClosedTab: () => {
    const history = get().closedTabHistory;
    if (history.length === 0) return null;
    const [last, ...rest] = history;
    set({ closedTabHistory: rest });
    get().openTabInGroup(last);
    return last;
  },

  cycleTab: (direction) => {
    const s = get();
    const g = s.groups.find((gr) => gr.id === s.activeGroupId) ?? s.groups[0];
    if (!g || g.tabs.length < 2) return g?.activeTabKey ?? null;
    const idx = Math.max(0, g.tabs.findIndex((t) => t.key === g.activeTabKey));
    const nextIdx =
      direction === "next"
        ? (idx + 1) % g.tabs.length
        : (idx - 1 + g.tabs.length) % g.tabs.length;
    const nextKey = g.tabs[nextIdx].key;
    get().setActiveTabInGroup(g.id, nextKey);
    return nextKey;
  },

  setDraggingTab: (draggingTab) => set({ draggingTab }),

  nextUntitledKey: () => {
    const n = untitledCounter++;
    return { key: `untitled:Untitled-${n}`, label: `Untitled-${n}` };
  },

  setFileStaged: (path, staged) => {
    set((s) => {
      const next = { ...s.stagedFiles };
      if (staged) next[path] = true;
      else delete next[path];
      return { stagedFiles: next };
    });
  },

  setAllStaged: (paths, staged) => {
    set((s) => {
      const next = { ...s.stagedFiles };
      for (const p of paths) {
        if (staged) next[p] = true;
        else delete next[p];
      }
      return { stagedFiles: next };
    });
  },

  clearStagedFiles: () => set({ stagedFiles: {} }),
  setScmViewMode: (scmViewMode) => set({ scmViewMode }),
  setDiffViewMode: (diffViewMode) => set({ diffViewMode }),

  setSplitTerminalIds: (splitTerminalIds) => set({ splitTerminalIds }),
  setTerminalShell: (tabId, shell) =>
    set((s) => ({ terminalShells: { ...s.terminalShells, [tabId]: shell } })),

  updateSettings: (partial) => {
    const next = { ...get().settings, ...partial };
    persistJson(SETTINGS_STORAGE_KEY, next);
    set({ settings: next });
  },

  resetSettings: () => {
    persistJson(SETTINGS_STORAGE_KEY, DEFAULT_WORKBENCH_SETTINGS);
    set({ settings: { ...DEFAULT_WORKBENCH_SETTINGS } });
  },

  setSettingsMode: (settingsMode) => set({ settingsMode }),
  setSettingsCategory: (settingsCategory) => set({ settingsCategory }),

  addNotification: (n) => {
    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const entry: NotificationRecord = {
      ...n,
      id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now,
      read: false,
    };
    set((s) => ({ notifications: [entry, ...s.notifications].slice(0, 50) }));
  },

  markAllNotificationsRead: () =>
    set((s) => ({ notifications: s.notifications.map((n) => ({ ...n, read: true })) })),

  clearNotifications: () => set({ notifications: [] }),
  setNotificationCenterOpen: (notificationCenterOpen) => {
    set({ notificationCenterOpen });
    if (notificationCenterOpen) {
      get().markAllNotificationsRead();
    }
  },

  setStatusMessage: (msg, autoClearMs = 2400) => {
    if (statusMsgTimer !== null) {
      window.clearTimeout(statusMsgTimer);
      statusMsgTimer = null;
    }
    set({ statusMessage: msg });
    if (msg && autoClearMs > 0) {
      statusMsgTimer = window.setTimeout(() => {
        if (get().statusMessage === msg) {
          set({ statusMessage: null });
        }
      }, autoClearMs);
    }
  },

  setPendingChordLabel: (pendingChordLabel) => set({ pendingChordLabel }),
  setRenameModal: (renameModal) => set({ renameModal }),
  setActiveSymbolName: (activeSymbolName) => set({ activeSymbolName }),
}));
