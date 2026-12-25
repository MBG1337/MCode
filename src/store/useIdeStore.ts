import { create } from "zustand";
import type { LeftSidebarTab } from "../components/ActivityBar";
import type { TerminalSessionTab } from "../components/BottomDrawer";
import type { SpecialCenterTab } from "../components/CenterWorkbench";
import {
  activateExtensionEvent,
  checkForUpdates,
  createFsEntry,
  createGitWorktree,
  detectWorkspaceTasks,
  downloadAndInstallUpdate,
  ensureLspForFile,
  getCommitDetails,
  getExtensionHostStatus,
  getExtensionStores,
  getGitHistory,
  getGitOverview,
  githubGetProfile,
  githubSignInToken,
  githubSignOut,
  installLocalVsix,
  installVsixUrl,
  killPty,
  killPtyByTab,
  listenExtInstallProgress,
  listDirChildren,
  listDirTree,
  listInstalledExtensions,
  lspDidOpen,
  pickFolderDialog,
  pickVsixDialog,
  readTextFile,
  registerWorkspaceRoot,
  restartExtensionHost,
  runEslint,
  saveExtensionStores,
  setExtensionEnabled,
  saveHistorySnapshot,
  searchOpenVsx,
  searchWorkspaceText,
  sendNodeExtensionHost,
  setEcoMode as setBackendEcoMode,
  startCollabHost,
  stopCollabHost,
  streamWorkspaceFiles,
  uninstallExtension,
  watchWorkspace,
  writeTextFile,
  type CollabHostInfo,
  type UpdateCheckResult,
} from "../types/tauri";
import { collabClient, type CollabMessage } from "../lib/collabClient";
import type {
  ActiveFileStats,
  AgentProviderId,
  AppToast,
  AppearanceConfig,
  BottomTabId,
  DiscordRpcConfig,
  DiscordRpcStatus,
  EnvironmentInfo,
  ExtensionHostStatus,
  ExtensionStoreConfig,
  FileNode,
  GeneralSettings,
  GitCommitDetail,
  GitCommitNode,
  GitHubProfile,
  GitOverview,
  IndexedFileItem,
  InstalledExtension,
  LintDiagnostic,
  LspStatus,
  OpenEditorTabMeta,
  OpenVsxItem,
  ProjectEntry,
  SearchMatchItem,
  ThreadEntry,
  WorkspaceTask,
} from "../types/workspace";
import {
  hasActiveCodeExtensions,
  loadInstalledPluginsIntoRegistry,
  setHostHasActiveExtensions,
  syncFileBreakpoints,
  type DebugEventPayload,
  type ExtOutputEvent,
  type ExtProgressEvent,
  type ExtStatusBarItem,
  type ExtTreeItemNode,
  type ExtTreeViewData,
  type ExtWebviewPanelData,
  type PluginRegistrySnapshot,
  type RemoteDirPayload,
  type RemoteStatusPayload,
} from "../vscode/cmPluginBridge";
import { DEFAULT_APPEARANCE, applyAppearanceToDom } from "./appearancePresets";
import { getRegisteredEditorView } from "../lib/aiContext";
import {
  DEFAULT_KEYBINDINGS,
  type KeybindingMap,
  type KeyCommandId,
} from "../lib/keybindings";

const APPEARANCE_STORAGE_KEY = "mcode.appearance.v8";
const KEYBINDINGS_STORAGE_KEY = "mcode.keybindings.v1";
const RPC_STORAGE_KEY = "mcode.discordRpc.v2";
const PLUGIN_THEME_STORAGE_KEY = "mcode.pluginTheme.v1";
const ICON_THEME_STORAGE_KEY = "mcode.iconTheme.v1";
const ECO_STORAGE_KEY = "mcode.ecoMode.v1";
const SETUP_STORAGE_KEY = "mcode.setupComplete.v1";
const RECENT_PROJECTS_KEY = "mcode.recentProjects.v1";
const LAST_TASK_STORAGE_KEY = "mcode.lastTaskId.v1";
const CUSTOM_TASKS_STORAGE_KEY = "mcode.customTasks.v1";
const TRUSTED_WORKSPACES_STORAGE_KEY = "mcode.trustedWorkspaces.v1";

function normalizeTrustPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function isWorkspacePathTrusted(path: string, trusted: string[]): boolean {
  if (!path) return true;
  const norm = normalizeTrustPath(path);
  return trusted.some((t) => {
    const nt = normalizeTrustPath(t);
    return norm === nt || norm.startsWith(`${nt}/`);
  });
}

export interface CustomTask {
  id: string;
  label: string;
  command: string;
  shortcut?: string;
  source: "custom";
}

export const DEFAULT_RPC_CONFIG: DiscordRpcConfig = {
  enabled: true,
  clientId: "1575578607982481428",
  smallImageKey: "mcode_badge",
  showFileName: true,
  showWorkspace: true,
  showBranch: true,
  showElapsedTime: true,
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(fallback)) {
        return (Array.isArray(parsed) ? parsed : fallback) as T;
      }
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { ...fallback, ...(parsed as Partial<T>) };
      }
    }
  } catch {
    // Ignore invalid storage
  }
  return fallback;
}

function loadBool(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) return raw === "true";
  } catch {
    // Ignore storage error
  }
  return fallback;
}

function insertChildrenIntoTree(
  nodes: FileNode[],
  dirPath: string,
  children: FileNode[]
): FileNode[] {
  return nodes.map((n) => {
    if (n.path === dirPath) {
      return { ...n, children };
    }
    if (n.isDir && n.children && n.children.length > 0) {
      return { ...n, children: insertChildrenIntoTree(n.children, dirPath, children) };
    }
    return n;
  });
}

function mergeExpandedChildren(
  freshNodes: FileNode[],
  prevNodes: FileNode[],
  expandedDirs: Record<string, boolean>
): FileNode[] {
  const prevByPath = new Map(prevNodes.map((n) => [n.path, n]));
  return freshNodes.map((node) => {
    if (!node.isDir) return node;
    const prev = prevByPath.get(node.path);
    if (expandedDirs[node.path] && prev?.children && prev.children.length > 0) {
      return {
        ...node,
        children:
          node.children && node.children.length > 0
            ? mergeExpandedChildren(node.children, prev.children, expandedDirs)
            : prev.children,
      };
    }
    return node;
  });
}

let statsDebounceTimer: number | null = null;
let searchRunId = 0;

interface IdeState {
  appearance: AppearanceConfig;
  appearanceOpen: boolean;
  paletteOpen: boolean;
  palettePrefix: string;
  setupOpen: boolean;

  ecoMode: boolean;
  lspStatus: LspStatus;
  keybindings: KeybindingMap;

  rpcConfig: DiscordRpcConfig;
  rpcStatus: DiscordRpcStatus;
  githubProfile: GitHubProfile | null;
  updateInfo: UpdateCheckResult | null;
  checkingUpdate: boolean;
  installingUpdate: boolean;
  updateError: string | null;

  projects: ProjectEntry[];
  recentProjects: ProjectEntry[];
  activeProjectId: string;
  threads: ThreadEntry[];
  activeThreadId: string;

  fileTree: FileNode[];
  expandedDirs: Record<string, boolean>;
  indexedFiles: IndexedFileItem[];

  searchQuery: string;
  searchCaseSensitive: boolean;
  searchResults: SearchMatchItem[];
  searchFilesScanned: number;
  searchingWorkspace: boolean;

  openTabs: OpenEditorTabMeta[];
  drafts: Record<string, string>;
  activeCenterTarget: string | null;
  activeFileStats: ActiveFileStats;
  cursorPos: { line: number; col: number; selected: number };
  wordWrap: boolean;
  tabSize: 2 | 4;
  autoSave: boolean;
  navHistory: string[];
  navIndex: number;

  diffTabOpen: boolean;
  previewTabOpen: boolean;
  splitPreview: boolean;
  detectedPreviewUrl: string | null;

  leftBarOpen: boolean;
  leftBarTab: LeftSidebarTab;
  rightAiOpen: boolean;
  bottomOpen: boolean;
  bottomTab: BottomTabId;

  leftBarWidth: number;
  rightAiWidth: number;
  drawerHeight: number;

  terminalTabs: TerminalSessionTab[];
  activeTerminalId: string;
  queuedCommand: string | null;
  workspaceTasks: WorkspaceTask[];
  customTasks: CustomTask[];
  lastTaskId: string | null;
  pendingAiMerge: { filePath: string; original: string; modified: string } | null;

  gitOverview: GitOverview;
  gitHistory: GitCommitNode[];
  selectedCommit: GitCommitDetail | null;

  installedExtensions: InstalledExtension[];
  pluginRegistry: PluginRegistrySnapshot;
  activePluginThemeId: string | null;
  activeIconThemeId: string | null;
  extTreeViews: Record<string, ExtTreeViewData>;
  extWebviews: ExtWebviewPanelData[];
  extHostStatus: ExtensionHostStatus | null;
  extStores: ExtensionStoreConfig[];
  activeExtStoreId: string;
  extStatusBarItems: Record<string, ExtStatusBarItem>;
  extOutputChannels: Record<string, string>;
  extProgress: Record<string, { title: string; message?: string }>;
  breakpointsByFile: Record<string, number[]>;
  debugSession: { sessionId: string; name: string; type: string; pausedThreadId?: number } | null;
  debugOutput: string[];
  debugFrames: Array<{ id: number; name: string; line: number; source?: { path?: string } }>;
  remoteStatus: RemoteStatusPayload;
  remoteDir: RemoteDirPayload | null;
  trustedWorkspaces: string[];
  restrictedWorkspaces: string[];
  collabHost: CollabHostInfo | null;
  collabConnected: boolean;
  collabPeers: string[];
  collabChat: Array<{ sender: string; text: string }>;
  extSearchResults: OpenVsxItem[];
  extSearching: boolean;
  extInstallingId: string | null;
  extInstallProgress: number | null;
  extError: string | null;

  envInfo: EnvironmentInfo;
  diagnostics: LintDiagnostic[];
  lintLoading: boolean;
  lintError: string | null;

  // Actions
  setAppearance: (next: AppearanceConfig) => void;
  setAppearanceOpen: (open: boolean) => void;
  setPaletteOpen: (open: boolean, prefix?: string) => void;
  setSetupOpen: (open: boolean) => void;
  completeSetup: () => void;
  setKeybinding: (id: KeyCommandId, binding: string) => void;
  resetKeybindings: () => void;
  setLowEndMode: (enabled: boolean) => Promise<void>;
  setRpcConfig: (next: DiscordRpcConfig) => void;
  setRpcStatus: (status: DiscordRpcStatus) => void;
  loadGithubProfile: () => Promise<void>;
  signInGithubToken: (token: string) => Promise<GitHubProfile>;
  signOutGithub: () => Promise<void>;
  checkUpdates: (silent?: boolean) => Promise<void>;
  installUpdate: () => Promise<void>;

  toggleEcoMode: () => Promise<void>;
  initWorkspace: (cwd: string) => Promise<void>;
  openWorkspaceFolder: (folder: string) => Promise<void>;
  refreshWorkspace: (projectPath?: string) => Promise<void>;
  syncOpenTabsFromDisk: (skipWorkspaceRefresh?: boolean) => Promise<void>;
  toggleTreeDir: (dirPath: string) => Promise<void>;

  runWorkspaceSearch: (query: string, caseSensitive: boolean) => Promise<void>;

  openFile: (path: string, name?: string) => Promise<void>;
  updateDraft: (path: string, content: string) => void;
  saveFile: (path: string) => Promise<void>;
  saveAllFiles: () => Promise<void>;
  createFile: (relName: string) => Promise<void>;
  closeFileTab: (path: string) => void;
  closeAllTabs: () => void;
  closeOtherTabs: (keepPath: string) => void;

  setCursorPos: (pos: { line: number; col: number; selected: number }) => void;
  toggleWordWrap: () => void;
  toggleTabSize: () => void;
  toggleAutoSave: () => void;
  revertFile: (path: string) => Promise<void>;
  closeFolder: () => void;
  goBack: () => void;
  goForward: () => void;
  setDetectedPreviewUrl: (url: string | null) => void;

  setActiveCenterTarget: (target: string | null) => void;
  openDiffInCenter: () => void;
  openPreviewInCenter: () => void;
  closeSpecialTab: (kind: SpecialCenterTab) => void;
  toggleSplitPreview: () => void;
  clearSelectedCommit: () => void;

  selectProject: (id: string) => void;
  addProject: () => Promise<void>;
  newThread: () => void;
  selectThread: (id: string) => void;
  togglePinThread: (id: string) => void;
  toggleSettleThread: (id: string) => void;
  changeThreadProvider: (provider: AgentProviderId) => void;
  sendThreadMessage: (content: string) => void;
  createWorktree: () => Promise<void>;
  selectCommit: (hash: string) => Promise<void>;

  setLeftBarOpen: (open: boolean) => void;
  setLeftBarTab: (tab: LeftSidebarTab) => void;
  selectLeftTab: (tab: LeftSidebarTab) => void;
  setRightAiOpen: (open: boolean) => void;
  setBottomOpen: (open: boolean) => void;
  setBottomTab: (tab: BottomTabId) => void;
  setLeftBarWidth: (w: number) => void;
  setRightAiWidth: (w: number) => void;
  setDrawerHeight: (h: number) => void;

  addTerminal: () => void;
  selectTerminal: (id: string) => void;
  closeTerminal: (id: string) => void;
  setPtyId: (tabId: string, ptyId: string) => void;
  runInTerminal: (cmd: string) => void;
  consumeQueuedCommand: () => void;
  runDetectedTask: (task?: WorkspaceTask | CustomTask) => void;
  setLastTaskId: (id: string) => void;
  addCustomTask: (label: string, command: string, shortcut?: string) => void;
  removeCustomTask: (id: string) => void;
  setPendingAiMerge: (merge: { filePath: string; original: string; modified: string } | null) => void;

  setEnvInfo: (env: EnvironmentInfo) => void;
  runEslintScan: () => Promise<void>;

  reloadPlugins: () => Promise<void>;
  searchExtensions: (query: string, category?: string) => Promise<void>;
  installExtFromUrl: (item: OpenVsxItem) => Promise<void>;
  installExtLocal: () => Promise<void>;
  uninstallExt: (id: string) => Promise<void>;
  setActivePluginThemeId: (id: string | null) => void;
  setActiveIconThemeId: (id: string | null) => void;
  setExtTreeView: (data: ExtTreeViewData) => void;
  mergeExtTreeChildren: (viewId: string, parentNodeId: string, items: ExtTreeItemNode[]) => void;
  upsertExtWebview: (panel: ExtWebviewPanelData) => void;
  closeExtWebview: (panelId: string) => void;
  setExtHostStatus: (status: ExtensionHostStatus | null) => void;
  refreshExtHostStatus: () => Promise<void>;
  restartExtHost: () => Promise<void>;
  toggleExtensionEnabled: (id: string, enabled: boolean) => Promise<void>;
  loadExtStores: () => Promise<void>;
  saveExtStores: (stores: ExtensionStoreConfig[]) => Promise<void>;
  setActiveExtStoreId: (id: string) => void;
  setExtStatusBarItem: (item: ExtStatusBarItem) => void;
  appendExtOutput: (ev: ExtOutputEvent) => void;
  updateExtProgress: (ev: ExtProgressEvent) => void;
  toggleBreakpoint: (filePath: string, line: number) => void;
  handleDebugEvent: (ev: DebugEventPayload) => void;
  clearDebugOutput: () => void;
  setRemoteStatus: (st: RemoteStatusPayload) => void;
  setRemoteDir: (dir: RemoteDirPayload | null) => void;
  trustWorkspace: (path: string) => void;
  restrictWorkspace: (path: string) => void;
  hostCollabSession: (hostName: string) => Promise<void>;
  stopCollabSession: () => Promise<void>;
  joinCollabSession: (url: string, roomCode: string, peerName: string) => void;
  leaveCollabSession: () => void;
  handleCollabMessage: (msg: CollabMessage) => void;
  setCollabConnected: (connected: boolean, error?: string) => void;

  generalSettings: GeneralSettings;
  toasts: AppToast[];
  setGeneralSettings: (partial: Partial<GeneralSettings>) => void;
  restoreGeneralDefaults: () => void;
  pushToast: (title: string, message: string, kind?: AppToast["kind"]) => void;
  dismissToast: (id: string) => void;
}

const GENERAL_SETTINGS_KEY = "mcode.general.v1";

export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
  threadNotifications: "off",
  inAppNotifications: true,
  projectGrouping: true,
  projectOrder: "last_message",
  workingSection: true,
  unpinConfirmation: false,
  archiveConfirmation: false,
  deleteConfirmation: true,
  terminalCloseConfirmation: true,
  quitShortcut: "hold",
  aiEditPermission: "always-ask",
};

const initialAppearance = loadJson(APPEARANCE_STORAGE_KEY, DEFAULT_APPEARANCE);
applyAppearanceToDom(initialAppearance);

function computeFastStats(text: string, knownBytes?: number): ActiveFileStats {
  let lines = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) lines++;
  }
  const words =
    text.length > 120_000
      ? Math.round(text.length / 6)
      : text.trim()
      ? text.trim().split(/\s+/).length
      : 0;
  return {
    lines,
    words,
    bytes: knownBytes ?? text.length,
  };
}

export function isHtmlPreviewFile(nameOrPath?: string | null): boolean {
  if (!nameOrPath) return false;
  const lower = nameOrPath.toLowerCase();
  return lower.endsWith(".html") || lower.endsWith(".htm") || lower.endsWith(".svg");
}

export function is3dModelFile(nameOrPath?: string | null): boolean {
  if (!nameOrPath) return false;
  const lower = nameOrPath.toLowerCase();
  return lower.endsWith(".glb") || lower.endsWith(".gltf");
}

export function isImageFile(nameOrPath?: string | null): boolean {
  if (!nameOrPath) return false;
  const lower = nameOrPath.toLowerCase();
  return (
    lower.endsWith(".png") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".webp") ||
    lower.endsWith(".gif") ||
    lower.endsWith(".svg") ||
    lower.endsWith(".bmp") ||
    lower.endsWith(".ico") ||
    lower.endsWith(".avif") ||
    lower.endsWith(".tif") ||
    lower.endsWith(".tiff")
  );
}

export const useIdeStore = create<IdeState>((set, get) => ({
  appearance: initialAppearance,
  appearanceOpen: false,
  paletteOpen: false,
  palettePrefix: "",
  setupOpen: !loadBool(SETUP_STORAGE_KEY, false),
  generalSettings: loadJson(GENERAL_SETTINGS_KEY, DEFAULT_GENERAL_SETTINGS),
  toasts: [],

  ecoMode: loadBool(ECO_STORAGE_KEY, false),
  lspStatus: { ecoMode: loadBool(ECO_STORAGE_KEY, false), activeServers: [], message: "LSP idle" },
  keybindings: {
    ...DEFAULT_KEYBINDINGS,
    ...loadJson<Partial<KeybindingMap>>(KEYBINDINGS_STORAGE_KEY, {}),
  },

  rpcConfig: loadJson<DiscordRpcConfig>(RPC_STORAGE_KEY, DEFAULT_RPC_CONFIG),
  rpcStatus: { enabled: true, connected: false, message: "Connecting" },
  githubProfile: null,
  updateInfo: null,
  checkingUpdate: false,
  installingUpdate: false,
  updateError: null,

  projects: [],
  recentProjects: (() => {
    try {
      const raw = localStorage.getItem(RECENT_PROJECTS_KEY);
      return raw ? (JSON.parse(raw) as ProjectEntry[]) : [];
    } catch {
      return [];
    }
  })(),
  activeProjectId: "",
  threads: [
    {
      id: "thread-1",
      projectId: "default",
      title: "New AI Thread",
      provider: "opencode",
      branch: "main",
      status: "idle",
      updatedAt: "now",
      messages: [],
    },
  ],
  activeThreadId: "thread-1",

  fileTree: [],
  expandedDirs: {},
  indexedFiles: [],

  searchQuery: "",
  searchCaseSensitive: false,
  searchResults: [],
  searchFilesScanned: 0,
  searchingWorkspace: false,

  openTabs: [],
  drafts: {},
  activeCenterTarget: null,
  activeFileStats: { lines: 0, words: 0, bytes: 0 },
  cursorPos: { line: 1, col: 1, selected: 0 },
  wordWrap: false,
  tabSize: 2,
  autoSave: false,
  navHistory: [],
  navIndex: -1,

  diffTabOpen: false,
  previewTabOpen: false,
  splitPreview: false,
  detectedPreviewUrl: null,

  leftBarOpen: false,
  leftBarTab: "explorer",
  rightAiOpen: false,
  bottomOpen: false,
  bottomTab: "terminal",

  leftBarWidth: 256,
  rightAiWidth: 400,
  drawerHeight: 215,

  terminalTabs: [{ id: "term-1", title: "PowerShell 1" }],
  activeTerminalId: "term-1",
  queuedCommand: null,
  workspaceTasks: [],
  customTasks: loadJson<CustomTask[]>(CUSTOM_TASKS_STORAGE_KEY, []),
  lastTaskId: (() => {
    try {
      return localStorage.getItem(LAST_TASK_STORAGE_KEY);
    } catch {
      return null;
    }
  })(),
  pendingAiMerge: null,

  gitOverview: { isRepo: false, branch: "main", changedFiles: [], worktrees: [] },
  gitHistory: [],
  selectedCommit: null,

  installedExtensions: [],
  pluginRegistry: { themes: [], iconThemes: [], grammars: [], snippets: [], commands: [], languageByExt: {} },
  activePluginThemeId: (() => {
    try {
      return localStorage.getItem(PLUGIN_THEME_STORAGE_KEY);
    } catch {
      return null;
    }
  })(),
  activeIconThemeId: (() => {
    try {
      return localStorage.getItem(ICON_THEME_STORAGE_KEY);
    } catch {
      return null;
    }
  })(),
  extTreeViews: {},
  extWebviews: [],
  extHostStatus: null,
  extStores: [],
  activeExtStoreId: "all",
  extStatusBarItems: {},
  extOutputChannels: {},
  extProgress: {},
  breakpointsByFile: {},
  debugSession: null,
  debugOutput: [],
  debugFrames: [],
  remoteStatus: { connected: false, mode: "local", target: "" },
  remoteDir: null,
  trustedWorkspaces: loadJson<string[]>(TRUSTED_WORKSPACES_STORAGE_KEY, []),
  restrictedWorkspaces: [],
  collabHost: null,
  collabConnected: false,
  collabPeers: [],
  collabChat: [],
  extSearchResults: [],
  extSearching: false,
  extInstallingId: null,
  extInstallProgress: null,
  extError: null,

  envInfo: { agents: [], runtimes: [] },
  diagnostics: [],
  lintLoading: false,
  lintError: null,

  setAppearance: (next) => {
    const activeTheme =
      get().pluginRegistry.themes.find((t) => t.id === get().activePluginThemeId) ?? null;
    applyAppearanceToDom(next, activeTheme);
    try {
      localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
    set({ appearance: next });
  },

  setAppearanceOpen: (open) => set({ appearanceOpen: open }),
  setPaletteOpen: (open, prefix = "") => set({ paletteOpen: open, palettePrefix: prefix }),
  setSetupOpen: (setupOpen) => set({ setupOpen }),
  setKeybinding: (id, binding) => {
    const next = { ...get().keybindings, [id]: binding };
    try {
      localStorage.setItem(KEYBINDINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
    set({ keybindings: next });
  },
  resetKeybindings: () => {
    try {
      localStorage.setItem(KEYBINDINGS_STORAGE_KEY, JSON.stringify(DEFAULT_KEYBINDINGS));
    } catch {
      // Ignore quota errors
    }
    set({ keybindings: { ...DEFAULT_KEYBINDINGS } });
  },
  completeSetup: () => {
    try {
      localStorage.setItem(SETUP_STORAGE_KEY, "true");
    } catch {
      // Ignore storage error
    }
    set({ setupOpen: false });
  },

  setLowEndMode: async (enabled) => {
    try {
      localStorage.setItem(ECO_STORAGE_KEY, String(enabled));
    } catch {
      // Ignore storage error
    }
    const nextApp: AppearanceConfig = {
      ...get().appearance,
      animationLevel: enabled ? "off" : "full",
    };
    get().setAppearance(nextApp);
    const lspStatus = await setBackendEcoMode(enabled);
    set({ ecoMode: enabled, lspStatus });
  },

  setRpcConfig: (next) => {
    try {
      localStorage.setItem(RPC_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
    set({ rpcConfig: next });
  },

  setRpcStatus: (rpcStatus) => set({ rpcStatus }),

  loadGithubProfile: async () => {
    const profile = await githubGetProfile().catch(() => null);
    set({ githubProfile: profile });
  },

  signInGithubToken: async (token) => {
    const profile = await githubSignInToken(token);
    set({ githubProfile: profile });
    return profile;
  },

  signOutGithub: async () => {
    await githubSignOut();
    set({ githubProfile: null });
  },

  checkUpdates: async (silent = true) => {
    if (get().checkingUpdate) return;
    set({ checkingUpdate: true, updateError: null });
    try {
      const info = await checkForUpdates();
      set({ updateInfo: info, checkingUpdate: false });
      if (info?.updateAvailable) {
        get().pushToast(
          `Update available: v${info.latestVersion}`,
          "Click Update in the title bar or Settings → About to install.",
          "info"
        );
      } else if (!silent && info) {
        get().pushToast("MCode is up to date", `Running v${info.currentVersion}.`, "success");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ checkingUpdate: false, updateError: msg });
      if (!silent) {
        get().pushToast("Update check failed", msg.slice(0, 120), "warning");
      }
    }
  },

  installUpdate: async () => {
    const info = get().updateInfo;
    if (!info?.installerUrl || !info.installerName || get().installingUpdate) return;
    set({ installingUpdate: true, updateError: null });
    try {
      await downloadAndInstallUpdate(info.installerUrl, info.installerName);
      set({ installingUpdate: false });
      get().pushToast(
        `Installing MCode v${info.latestVersion}`,
        "Installer launched. Follow the prompt to finish updating.",
        "success"
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ installingUpdate: false, updateError: msg });
      get().pushToast("Update install failed", msg.slice(0, 120), "warning");
    }
  },

  toggleEcoMode: async () => {
    const next = !get().ecoMode;
    await get().setLowEndMode(next);
  },

  initWorkspace: async (cwd) => {
    await get().openWorkspaceFolder(cwd);
  },

  openWorkspaceFolder: async (folder) => {
    const existing = get().projects.find((p) => p.path === folder);
    if (existing) {
      get().selectProject(existing.id);
      return;
    }
    const name = folder.split(/[\\/]/).filter(Boolean).pop() ?? folder;
    const newId = `proj-${Date.now()}`;
    const newThreadId = `thread-${Date.now()}`;
    const entry: ProjectEntry = { id: newId, name, path: folder };
    const nextRecent = [entry, ...get().recentProjects.filter((r) => r.path !== folder)].slice(0, 8);
    try {
      localStorage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(nextRecent));
    } catch {
      // Ignore storage error
    }
    set((state) => ({
      projects: [...state.projects, entry],
      recentProjects: nextRecent,
      threads: [
        {
          id: newThreadId,
          projectId: newId,
          title: "New AI Thread",
          provider: "opencode",
          branch: "main",
          status: "idle",
          updatedAt: "now",
          messages: [],
        },
        ...state.threads,
      ],
      activeProjectId: newId,
      activeThreadId: newThreadId,
      openTabs: [],
      drafts: {},
      activeCenterTarget: null,
      selectedCommit: null,
      expandedDirs: {},
      leftBarOpen: true,
      leftBarTab: "explorer",
    }));
    const eco = get().ecoMode;
    try {
      const lspStatus = await setBackendEcoMode(eco);
      set({ lspStatus });
    } catch {
      // Eco mode change failed non-fatally; continue opening the folder
    }
    // Always load the file tree first so the UI never shows a blank screen.
    // Extension host startup is fire-and-forget: it must never block folder open.
    await get().refreshWorkspace(folder).catch(() => {
      // Refresh failure must not leave a blank screen
    });
    // RSCode-style lazy event-driven activation:
    // Never spawns the JS runtime if only declarative themes/icons/grammars/snippets are installed.
    void (async () => {
      try {
        await activateExtensionEvent("onStartupFinished", folder);
        await activateExtensionEvent("workspaceContains", folder);
        const st = await getExtensionHostStatus();
        if (st) set({ extHostStatus: st });
      } catch {
        // Extension host activation failure is non-fatal
      }
    })();
  },

  refreshWorkspace: async (projectPath) => {
    const s = get();
    const targetPath =
      projectPath ??
      s.projects.find((p) => p.id === s.activeProjectId)?.path;
    if (!targetPath) return;

    await registerWorkspaceRoot(targetPath).catch(() => {});
    void watchWorkspace(targetPath).catch(() => {});

    const treePromise = listDirTree(targetPath, 0)
      .then(async (tree) => {
        const cur = get();
        const merged = mergeExpandedChildren(tree, cur.fileTree, cur.expandedDirs);
        set({ fileTree: merged });
        const openDirs = Object.entries(cur.expandedDirs)
          .filter(([, isOpen]) => isOpen)
          .map(([dirPath]) => dirPath)
          .slice(0, 24);
        if (openDirs.length > 0) {
          const updates = await Promise.all(
            openDirs.map(async (dirPath) => ({
              dirPath,
              children: await listDirChildren(dirPath).catch(() => null),
            }))
          );
          set((state) => {
            let nextTree = state.fileTree;
            for (const u of updates) {
              if (u.children && state.expandedDirs[u.dirPath]) {
                nextTree = insertChildrenIntoTree(nextTree, u.dirPath, u.children);
              }
            }
            return { fileTree: nextTree };
          });
        }
      })
      .catch(() => {});

    const gitPromise = getGitOverview(targetPath)
      .then((git) => {
        set({ gitOverview: git });
      })
      .catch(() => {});

    const historyPromise = getGitHistory(targetPath, 80)
      .then((history) => {
        set({ gitHistory: history });
      })
      .catch(() => {});

    const tasksPromise = detectWorkspaceTasks(targetPath)
      .then((tasks) => {
        set({ workspaceTasks: tasks });
      })
      .catch(() => {});

    const collected: IndexedFileItem[] = [];
    const indexPromise = streamWorkspaceFiles(targetPath, (batch) => {
      if (batch.items.length > 0) {
        collected.push(...batch.items);
      }
      if (batch.done || collected.length % 1500 === 0) {
        set({ indexedFiles: [...collected] });
      }
    }).catch(() => {});

    await Promise.all([treePromise, gitPromise, historyPromise, tasksPromise, indexPromise]);
  },

  syncOpenTabsFromDisk: async (skipWorkspaceRefresh = false) => {
    const cleanTabs = get().openTabs.filter(
      (t) => !t.isDirty && !is3dModelFile(t.name) && !isImageFile(t.name)
    );
    if (cleanTabs.length > 0) {
      // Bound concurrent IPC buffers when a watcher event touches a large workspace.
      const changed = new Map<typeof cleanTabs[number], { content: string; bytes: number }>();
      const pending = cleanTabs.values();
      const readNext = async () => {
        for (const tab of pending) {
          try {
            const res = await readTextFile(tab.path);
            if (res.content !== tab.savedContent) changed.set(tab, res);
          } catch {
            // File may have been deleted or moved
          }
        }
      };
      await Promise.all([readNext(), readNext()]);
      if (changed.size > 0) {
        set((state) => {
          const nextDrafts = { ...state.drafts };
          let nextStats = state.activeFileStats;
          const nextTabs = state.openTabs.map((t) => {
            // A dirty, saved, or reopened tab has a new identity. Never
            // overwrite it with the result of an earlier read.
            const hit = changed.get(t);
            if (!hit) return t;
            nextDrafts[t.path] = hit.content;
            if (state.activeCenterTarget === t.path) {
              nextStats = computeFastStats(hit.content, hit.bytes);
            }
            const view = getRegisteredEditorView(t.path);
            if (view) {
              const oldText = view.state.doc.toString();
              if (oldText !== hit.content) {
                let prefix = 0;
                const minLen = Math.min(oldText.length, hit.content.length);
                while (prefix < minLen && oldText.charCodeAt(prefix) === hit.content.charCodeAt(prefix)) {
                  prefix++;
                }
                let oldSuffix = oldText.length;
                let newSuffix = hit.content.length;
                while (
                  oldSuffix > prefix &&
                  newSuffix > prefix &&
                  oldText.charCodeAt(oldSuffix - 1) === hit.content.charCodeAt(newSuffix - 1)
                ) {
                  oldSuffix--;
                  newSuffix--;
                }
                view.dispatch({
                  changes: {
                    from: prefix,
                    to: oldSuffix,
                    insert: hit.content.slice(prefix, newSuffix),
                  },
                });
              }
            }
            return { ...t, savedContent: hit.content, bytes: hit.bytes };
          });
          return { openTabs: nextTabs, drafts: nextDrafts, activeFileStats: nextStats };
        });
      }
    }
    if (!skipWorkspaceRefresh) {
      await get().refreshWorkspace();
    }
  },

  toggleTreeDir: async (dirPath) => {
    const wasOpen = !!get().expandedDirs[dirPath];
    set((state) => ({
      expandedDirs: { ...state.expandedDirs, [dirPath]: !wasOpen },
    }));
    if (!wasOpen) {
      const children = await listDirChildren(dirPath).catch(() => []);
      set((state) => ({
        fileTree: insertChildrenIntoTree(state.fileTree, dirPath, children),
      }));
    }
  },

  runWorkspaceSearch: async (query, caseSensitive) => {
    const activeProj = get().projects.find((p) => p.id === get().activeProjectId);
    if (!activeProj) return;
    const runId = ++searchRunId;
    set({
      searchQuery: query,
      searchCaseSensitive: caseSensitive,
      searchResults: [],
      searchFilesScanned: 0,
      searchingWorkspace: query.trim().length > 0,
    });

    if (!query.trim()) return;

    const acc: SearchMatchItem[] = [];
    await searchWorkspaceText(activeProj.path, query, caseSensitive, (batch) => {
      if (runId !== searchRunId) return;
      if (batch.items.length > 0) {
        acc.push(...batch.items);
      }
      set({
        searchResults: [...acc],
        searchFilesScanned: batch.totalFilesScanned,
        searchingWorkspace: !batch.done,
      });
    }).catch(() => {
      if (runId === searchRunId) set({ searchingWorkspace: false });
    });
  },

  openFile: async (path, name) => {
    const s = get();
    const existing = s.openTabs.find((t) => t.path === path);

    if (existing) {
      const text = s.drafts[path] ?? existing.savedContent;
      set({
        activeCenterTarget: path,
        activeFileStats: computeFastStats(text, existing.bytes),
      });
      return;
    }

    const fileName = name ?? path.split(/[\\/]/).filter(Boolean).pop() ?? path;
    if (is3dModelFile(fileName) || isImageFile(fileName)) {
      set((state) => ({
        openTabs: [
          ...state.openTabs,
          {
            path,
            name: fileName,
            savedContent: "",
            isDirty: false,
            bytes: 0,
          },
        ],
        activeCenterTarget: path,
        activeFileStats: { lines: 0, words: 0, bytes: 0 },
      }));
      return;
    }

    const res = await readTextFile(path);
    set((state) => ({
      openTabs: [
        ...state.openTabs,
        {
          path: res.path,
          name: fileName,
          savedContent: res.content,
          isDirty: false,
          bytes: res.bytes,
        },
      ],
      drafts: { ...state.drafts, [res.path]: res.content },
      activeCenterTarget: res.path,
      activeFileStats: computeFastStats(res.content, res.bytes),
    }));

    // Lazy LSP spawn in background so file switching never waits on language servers
    const activeProj = get().projects.find((p) => p.id === get().activeProjectId);
    if (activeProj && !get().ecoMode) {
      const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
      const lang =
        ext === "rs" ? "rust"
        : ext === "ts" || ext === "tsx" ? "typescript"
        : ext === "js" || ext === "jsx" || ext === "mjs" ? "javascript"
        : ext === "py" ? "python"
        : ext;
      void activateExtensionEvent(`onLanguage:${lang}`, activeProj.path)
        .then((activated) => {
          if (activated.length > 0 || get().extHostStatus?.state === "ready") {
            return sendNodeExtensionHost({
              type: "doc-open",
              path: res.path,
              content: res.content,
              languageId: lang,
            });
          }
        })
        .catch(() => {});
      void ensureLspForFile(activeProj.path, res.path)
        .then((status) => {
          set({ lspStatus: status });
          return lspDidOpen(res.path, lang, res.content);
        })
        .catch(() => {});
    }
  },

  updateDraft: (path, content) => {
    set((state) => {
      const tab = state.openTabs.find((t) => t.path === path);
      const nextDirty = tab ? content !== tab.savedContent : false;
      const dirtyChanged = tab ? tab.isDirty !== nextDirty : false;
      return {
        drafts: { ...state.drafts, [path]: content },
        openTabs: dirtyChanged
          ? state.openTabs.map((t) => (t.path === path ? { ...t, isDirty: nextDirty } : t))
          : state.openTabs,
      };
    });

    if (collabClient.isConnected()) {
      const root = get().projects.find((p) => p.id === get().activeProjectId)?.path ?? "";
      const normPath = path.replace(/\\/g, "/");
      const normRoot = root.replace(/\\/g, "/").replace(/\/+$/, "");
      const rel = normRoot && normPath.startsWith(normRoot + "/") ? normPath.slice(normRoot.length + 1) : normPath;
      collabClient.sendFileSync(rel, content);
    }

    // Debounce file stats; true incremental deltas are sent straight from CodeMirror (zero full-text IPC).
    if (statsDebounceTimer !== null) window.clearTimeout(statsDebounceTimer);
    statsDebounceTimer = window.setTimeout(() => {
      if (get().activeCenterTarget !== path) return;
      set({ activeFileStats: computeFastStats(content) });
      if (get().autoSave) {
        void get().saveFile(path);
      }
    }, 200);
  },

  saveFile: async (path) => {
    const s = get();
    const content = s.drafts[path];
    if (content === undefined) return;
    await writeTextFile(path, content);
    void saveHistorySnapshot(path, content).catch(() => {});
    set((state) => ({
      openTabs: state.openTabs.map((t) =>
        t.path === path
          ? { ...t, savedContent: content, isDirty: false, bytes: new Blob([content]).size }
          : t
      ),
    }));
    if (!s.ecoMode) {
      void sendNodeExtensionHost({ type: "doc-save", path }).catch(() => {});
    }
    const activeProj = s.projects.find((p) => p.id === s.activeProjectId);
    if (activeProj) {
      void getGitOverview(activeProj.path).then((gitOverview) => set({ gitOverview }));
    }
  },

  createFile: async (relName) => {
    const activeProj = get().projects.find((p) => p.id === get().activeProjectId);
    if (!activeProj) return;
    const sep = activeProj.path.includes("\\") ? "\\" : "/";
    const fullPath = `${activeProj.path.replace(/[\\/]+$/, "")}${sep}${relName.replace(/^[\\/]+/, "")}`;
    await createFsEntry(fullPath, false);
    await get().refreshWorkspace(activeProj.path);
    await get().openFile(fullPath, relName.split(/[\\/]/).pop() ?? relName);
  },

  closeFileTab: (path) => {
    if (hasActiveCodeExtensions()) {
      void sendNodeExtensionHost({ type: "doc-close", path }).catch(() => {});
    }
    set((state) => {
      const nextTabs = state.openTabs.filter((t) => t.path !== path);
      const nextDrafts = { ...state.drafts };
      delete nextDrafts[path];
      let nextTarget = state.activeCenterTarget;
      if (nextTarget === path) {
        nextTarget =
          nextTabs[nextTabs.length - 1]?.path ??
          (state.diffTabOpen ? "special:diff" : state.previewTabOpen ? "special:preview" : null);
      }
      return { openTabs: nextTabs, drafts: nextDrafts, activeCenterTarget: nextTarget };
    });
  },

  setActiveCenterTarget: (target) => {
    set((state) => {
      const prev = state.activeCenterTarget;
      if (!target || target === prev || target.startsWith("special:")) {
        return { activeCenterTarget: target };
      }
      const sliced = state.navHistory.slice(0, state.navIndex + 1);
      if (sliced[sliced.length - 1] !== target) {
        sliced.push(target);
      }
      return {
        activeCenterTarget: target,
        navHistory: sliced.slice(-40),
        navIndex: Math.min(sliced.length - 1, 39),
      };
    });

    if (target && !target.startsWith("special:")) {
      const text = get().drafts[target] ?? "";
      set({
        activeFileStats: {
          lines: text.split("\n").length,
          words: text.trim() ? text.trim().split(/\s+/).length : 0,
          bytes: new Blob([text]).size,
        },
      });
      if (!get().ecoMode) {
        void sendNodeExtensionHost({ type: "active-editor", path: target }).catch(() => {});
      }
    }
  },
  toggleAutoSave: () => set((state) => ({ autoSave: !state.autoSave })),
  revertFile: async (path) => {
    try {
      const res = await readTextFile(path);
      set((state) => {
        const view = getRegisteredEditorView(path);
        if (view && view.state.doc.toString() !== res.content) {
          view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: res.content },
          });
        }
        return {
          drafts: { ...state.drafts, [path]: res.content },
          openTabs: state.openTabs.map((t) =>
            t.path === path
              ? { ...t, savedContent: res.content, isDirty: false, bytes: res.bytes }
              : t
          ),
          activeFileStats: computeFastStats(res.content, res.bytes),
        };
      });
    } catch {
      // Ignore missing/binary revert
    }
  },
  closeFolder: () =>
    set({
      activeProjectId: "",
      fileTree: [],
      expandedDirs: {},
      openTabs: [],
      drafts: {},
      activeCenterTarget: null,
      diffTabOpen: false,
      previewTabOpen: false,
      splitPreview: false,
      detectedPreviewUrl: null,
      activeFileStats: { lines: 0, words: 0, bytes: 0 },
    }),
  goBack: () => {
    const s = get();
    if (s.navIndex <= 0) return;
    const nextIdx = s.navIndex - 1;
    const target = s.navHistory[nextIdx];
    if (target) {
      set({ navIndex: nextIdx, activeCenterTarget: target });
    }
  },
  goForward: () => {
    const s = get();
    if (s.navIndex >= s.navHistory.length - 1) return;
    const nextIdx = s.navIndex + 1;
    const target = s.navHistory[nextIdx];
    if (target) {
      set({ navIndex: nextIdx, activeCenterTarget: target });
    }
  },

  openDiffInCenter: () =>
    set({ selectedCommit: null, diffTabOpen: true, activeCenterTarget: "special:diff" }),

  openPreviewInCenter: () =>
    set({ previewTabOpen: true, activeCenterTarget: "special:preview" }),

  closeSpecialTab: (kind) =>
    set((state) => {
      if (kind === "diff") {
        const nextTarget =
          state.activeCenterTarget === "special:diff"
            ? state.openTabs[0]?.path ?? (state.previewTabOpen ? "special:preview" : null)
            : state.activeCenterTarget;
        return { diffTabOpen: false, selectedCommit: null, activeCenterTarget: nextTarget };
      }
      const nextTarget =
        state.activeCenterTarget === "special:preview"
          ? state.openTabs[0]?.path ?? (state.diffTabOpen ? "special:diff" : null)
          : state.activeCenterTarget;
      return { previewTabOpen: false, activeCenterTarget: nextTarget };
    }),

  toggleSplitPreview: () => set((state) => ({ splitPreview: !state.splitPreview })),
  clearSelectedCommit: () => set({ selectedCommit: null }),
  setCursorPos: (pos) => {
    const prev = get().cursorPos;
    if (prev.line !== pos.line || prev.col !== pos.col || prev.selected !== pos.selected) {
      set({ cursorPos: pos });
    }
  },
  toggleWordWrap: () => set((state) => ({ wordWrap: !state.wordWrap })),
  toggleTabSize: () => set((state) => ({ tabSize: state.tabSize === 2 ? 4 : 2 })),
  setDetectedPreviewUrl: (url) =>
    set((state) => ({
      detectedPreviewUrl: url,
      // A dev server URL is the clearest signal that a preview is useful, so
      // surface it next to the editor without stealing the active tab.
      splitPreview:
        url && state.projects.length > 0 ? true : state.splitPreview,
    })),
  saveAllFiles: async () => {
    const dirtyTabs = get().openTabs.filter((t) => t.isDirty);
    for (const tab of dirtyTabs) {
      await get().saveFile(tab.path);
    }
  },
  closeAllTabs: () =>
    set({
      openTabs: [],
      drafts: {},
      activeCenterTarget: null,
      diffTabOpen: false,
      previewTabOpen: false,
      splitPreview: false,
      activeFileStats: { lines: 0, words: 0, bytes: 0 },
    }),
  closeOtherTabs: (keepPath) =>
    set((state) => {
      const keep = state.openTabs.find((t) => t.path === keepPath);
      if (!keep) return {};
      const nextDrafts: Record<string, string> = {};
      if (state.drafts[keepPath] !== undefined) nextDrafts[keepPath] = state.drafts[keepPath];
      return {
        openTabs: [keep],
        drafts: nextDrafts,
        activeCenterTarget: keepPath,
      };
    }),

  selectProject: (id) => {
    set({ activeProjectId: id, selectedCommit: null, expandedDirs: {} });
    const p = get().projects.find((item) => item.id === id);
    if (p) void get().refreshWorkspace(p.path);
  },

  addProject: async () => {
    const folder = await pickFolderDialog();
    if (!folder) return;
    await get().openWorkspaceFolder(folder);
  },

  newThread: () =>
    set((state) => {
      const id = `thread-${Date.now()}`;
      return {
        threads: [
          {
            id,
            projectId: state.activeProjectId,
            title: `Thread #${state.threads.length + 1}`,
            provider: "opencode",
            branch: state.gitOverview.branch || "main",
            status: "idle",
            updatedAt: "now",
            messages: [],
          },
          ...state.threads,
        ],
        activeThreadId: id,
        rightAiOpen: true,
      };
    }),

  selectThread: (id) => set({ activeThreadId: id }),

  togglePinThread: (id) =>
    set((state) => ({
      threads: state.threads.map((t) => (t.id === id ? { ...t, pinned: !t.pinned } : t)),
    })),

  toggleSettleThread: (id) =>
    set((state) => ({
      threads: state.threads.map((t) =>
        t.id === id ? { ...t, status: t.status === "settled" ? "idle" : "settled" } : t
      ),
    })),

  changeThreadProvider: (provider) =>
    set((state) => ({
      threads: state.threads.map((t) =>
        t.id === state.activeThreadId ? { ...t, provider } : t
      ),
    })),

  sendThreadMessage: (content) =>
    set((state) => {
      const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const firstLine = content.split("\n")[0].slice(0, 38);
      const projName =
        state.projects.find((p) => p.id === state.activeProjectId)?.name ?? "workspace";
      return {
        threads: state.threads.map((t) =>
          t.id === state.activeThreadId
            ? {
                ...t,
                title: t.messages.length === 0 ? firstLine : t.title,
                updatedAt: now,
                messages: [
                  ...t.messages,
                  { id: `u-${Date.now()}`, role: "user", content, timestamp: now },
                  {
                    id: `a-${Date.now() + 1}`,
                    role: "assistant",
                    provider: t.provider,
                    timestamp: now,
                    content: `[${t.provider}] · ${t.branch} — Thread queued on ${projName}`,
                  },
                ],
              }
            : t
        ),
      };
    }),

  createWorktree: async () => {
    const s = get();
    const activeProj = s.projects.find((p) => p.id === s.activeProjectId);
    if (!activeProj || !s.gitOverview.isRepo) return;
    const slug = `t3/thread-${Math.random().toString(36).slice(2, 7)}`;
    const wtPath = await createGitWorktree(activeProj.path, slug);
    set((state) => ({
      threads: state.threads.map((t) =>
        t.id === state.activeThreadId ? { ...t, branch: slug, worktreePath: wtPath } : t
      ),
    }));
    await s.refreshWorkspace(activeProj.path);
  },

  selectCommit: async (hash) => {
    const s = get();
    const activeThread = s.threads.find((t) => t.id === s.activeThreadId);
    const activeProj = s.projects.find((p) => p.id === s.activeProjectId);
    const repo = activeThread?.worktreePath ?? activeProj?.path;
    if (!repo) return;
    const detail = await getCommitDetails(repo, hash);
    set({ selectedCommit: detail, diffTabOpen: true, activeCenterTarget: "special:diff" });
  },

  setLeftBarOpen: (leftBarOpen) => set({ leftBarOpen }),
  setLeftBarTab: (leftBarTab) => set({ leftBarTab }),
  selectLeftTab: (tab) =>
    set((state) =>
      state.leftBarOpen && state.leftBarTab === tab
        ? { leftBarOpen: false }
        : { leftBarOpen: true, leftBarTab: tab }
    ),
  setRightAiOpen: (rightAiOpen) => set({ rightAiOpen }),
  setBottomOpen: (bottomOpen) => set({ bottomOpen }),
  setBottomTab: (bottomTab) => set({ bottomTab }),
  setLeftBarWidth: (leftBarWidth) => set({ leftBarWidth }),
  setRightAiWidth: (rightAiWidth) => set({ rightAiWidth }),
  setDrawerHeight: (drawerHeight) => set({ drawerHeight }),

  addTerminal: () =>
    set((state) => {
      const id = `term-${Date.now()}`;
      return {
        terminalTabs: [
          ...state.terminalTabs,
          { id, title: `PowerShell ${state.terminalTabs.length + 1}` },
        ],
        activeTerminalId: id,
      };
    }),

  selectTerminal: (activeTerminalId) => set({ activeTerminalId }),

  closeTerminal: (id) => {
    const target = get().terminalTabs.find((t) => t.id === id);
    if (target?.ptyId) void killPty(target.ptyId).catch(() => {});
    void killPtyByTab(id).catch(() => {});
    set((state) => {
      const next = state.terminalTabs.filter((t) => t.id !== id);
      const nextActive =
        state.activeTerminalId === id && next[0] ? next[0].id : state.activeTerminalId;
      return { terminalTabs: next, activeTerminalId: nextActive };
    });
  },

  setPtyId: (tabId, ptyId) =>
    set((state) => ({
      terminalTabs: state.terminalTabs.map((t) => (t.id === tabId ? { ...t, ptyId } : t)),
    })),

  runInTerminal: (cmd) => set({ bottomOpen: true, bottomTab: "terminal", queuedCommand: cmd }),
  consumeQueuedCommand: () => set({ queuedCommand: null }),
  setLastTaskId: (id) => {
    try {
      localStorage.setItem(LAST_TASK_STORAGE_KEY, id);
    } catch {
      // Ignore storage error
    }
    set({ lastTaskId: id });
  },

  addCustomTask: (label, command, shortcut) => {
    const cleanCmd = command.trim();
    if (!cleanCmd) return;
    const item: CustomTask = {
      id: `custom-${Date.now()}`,
      label: label.trim() || cleanCmd,
      command: cleanCmd.endsWith("\r") ? cleanCmd : `${cleanCmd}\r`,
      shortcut: shortcut?.trim() || undefined,
      source: "custom",
    };
    const next = [...get().customTasks, item];
    try {
      localStorage.setItem(CUSTOM_TASKS_STORAGE_KEY, JSON.stringify(next));
      localStorage.setItem(LAST_TASK_STORAGE_KEY, item.id);
    } catch {
      // Ignore storage error
    }
    set({ customTasks: next, lastTaskId: item.id });
  },

  removeCustomTask: (id) => {
    const next = get().customTasks.filter((t) => t.id !== id);
    try {
      localStorage.setItem(CUSTOM_TASKS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
    set({
      customTasks: next,
      lastTaskId: get().lastTaskId === id ? null : get().lastTaskId,
    });
  },

  runDetectedTask: (task) => {
    const s = get();
    const activeProj = s.projects.find((p) => p.id === s.activeProjectId);
    if (activeProj && !isWorkspacePathTrusted(activeProj.path, s.trustedWorkspaces)) {
      s.pushToast("Restricted Mode", "Trust this workspace folder to run tasks and scripts.", "warning");
      return;
    }
    const all = [...s.workspaceTasks, ...s.customTasks];
    const target =
      task ??
      all.find((t) => t.id === s.lastTaskId) ??
      s.workspaceTasks[0] ??
      s.customTasks[0];
    if (!target) return;
    try {
      localStorage.setItem(LAST_TASK_STORAGE_KEY, target.id);
    } catch {
      // Ignore storage error
    }
    set({
      lastTaskId: target.id,
      bottomOpen: true,
      bottomTab: "terminal",
      queuedCommand: target.command,
    });
  },
  setPendingAiMerge: (pendingAiMerge) => set({ pendingAiMerge }),

  setEnvInfo: (envInfo) => set({ envInfo }),

  runEslintScan: async () => {
    const activeProj = get().projects.find((p) => p.id === get().activeProjectId);
    if (!activeProj) return;
    set({ lintLoading: true, lintError: null, bottomOpen: true, bottomTab: "eslint" });
    try {
      const diagnostics = await runEslint(activeProj.path);
      set({ diagnostics, lintLoading: false });
    } catch (err) {
      set({
        lintError: err instanceof Error ? err.message : String(err),
        lintLoading: false,
      });
    }
  },

  reloadPlugins: async () => {
    const installed = await listInstalledExtensions();
    const snapshot = await loadInstalledPluginsIntoRegistry(installed);
    const activeTheme =
      snapshot.themes.find((t) => t.id === get().activePluginThemeId) ?? null;
    applyAppearanceToDom(get().appearance, activeTheme);
    let nextIconThemeId = get().activeIconThemeId;
    if (nextIconThemeId && !snapshot.iconThemes.some((i) => i.id === nextIconThemeId)) {
      nextIconThemeId = null;
    }
    if (!nextIconThemeId && snapshot.iconThemes.length > 0) {
      nextIconThemeId = snapshot.iconThemes[0].id;
    }
    set({ installedExtensions: installed, pluginRegistry: snapshot, activeIconThemeId: nextIconThemeId });
  },

  setActiveIconThemeId: (id) => {
    try {
      if (id) localStorage.setItem(ICON_THEME_STORAGE_KEY, id);
      else localStorage.removeItem(ICON_THEME_STORAGE_KEY);
    } catch {
      // Ignore storage error
    }
    set({ activeIconThemeId: id });
  },

  setExtTreeView: (data) =>
    set((state) => ({
      extTreeViews: { ...state.extTreeViews, [data.viewId]: data },
    })),

  mergeExtTreeChildren: (viewId, parentNodeId, items) =>
    set((state) => {
      const view = state.extTreeViews[viewId];
      if (!view) return {};
      const attach = (nodes: ExtTreeItemNode[]): ExtTreeItemNode[] =>
        nodes.map((n) =>
          n.nodeId === parentNodeId
            ? { ...n, children: items }
            : n.children
            ? { ...n, children: attach(n.children) }
            : n
        );
      return {
        extTreeViews: {
          ...state.extTreeViews,
          [viewId]: { ...view, items: attach(view.items) },
        },
      };
    }),

  setExtHostStatus: (status) => {
    setHostHasActiveExtensions((status?.activeExtensions.length ?? 0) > 0);
    set({ extHostStatus: status });
  },

  refreshExtHostStatus: async () => {
    const st = await getExtensionHostStatus().catch(() => null);
    if (st) set({ extHostStatus: st });
  },

  restartExtHost: async () => {
    const folder = get().projects.find((p) => p.id === get().activeProjectId)?.path ?? "";
    const st = await restartExtensionHost(folder).catch(() => null);
    if (st) set({ extHostStatus: st });
    get().pushToast("Extension Host", st?.runtime ? `Restarted (${st.runtime})` : "Restarted", "info");
  },

  toggleExtensionEnabled: async (id, enabled) => {
    try {
      const updated = await setExtensionEnabled(id, enabled);
      set({ installedExtensions: updated });
      await get().reloadPlugins();
      await get().refreshExtHostStatus();
    } catch (err) {
      set({ extError: err instanceof Error ? err.message : String(err) });
    }
  },

  loadExtStores: async () => {
    const stores = await getExtensionStores().catch(() => []);
    if (stores.length > 0) set({ extStores: stores });
  },

  saveExtStores: async (stores) => {
    const saved = await saveExtensionStores(stores).catch(() => stores);
    set({ extStores: saved });
  },

  setActiveExtStoreId: (id) => set({ activeExtStoreId: id }),

  setExtStatusBarItem: (item) =>
    set((state) => {
      const next = { ...state.extStatusBarItems };
      if (!item.visible) {
        delete next[item.id];
      } else {
        next[item.id] = item;
      }
      return { extStatusBarItems: next };
    }),

  appendExtOutput: (ev) =>
    set((state) => {
      const prev = ev.clear ? "" : state.extOutputChannels[ev.channel] ?? "";
      const next = (prev + ev.text).slice(-12000);
      return {
        extOutputChannels: { ...state.extOutputChannels, [ev.channel]: next },
      };
    }),

  updateExtProgress: (ev) =>
    set((state) => {
      const next = { ...state.extProgress };
      if (ev.done) delete next[ev.id];
      else next[ev.id] = { title: ev.title ?? next[ev.id]?.title ?? "Working…", message: ev.message };
      return { extProgress: next };
    }),

  upsertExtWebview: (panel) =>
    set((state) => {
      const exists = state.extWebviews.some((p) => p.panelId === panel.panelId);
      const next = exists
        ? state.extWebviews.map((p) => (p.panelId === panel.panelId ? panel : p))
        : [...state.extWebviews, panel];
      return {
        extWebviews: next,
        activeCenterTarget: `special:webview:${panel.panelId}`,
      };
    }),

  closeExtWebview: (panelId) =>
    set((state) => {
      const next = state.extWebviews.filter((p) => p.panelId !== panelId);
      const targetKey = `special:webview:${panelId}`;
      const nextTarget =
        state.activeCenterTarget === targetKey
          ? state.openTabs[0]?.path ?? null
          : state.activeCenterTarget;
      return { extWebviews: next, activeCenterTarget: nextTarget };
    }),

  toggleBreakpoint: (filePath, line) =>
    set((state) => {
      const prev = state.breakpointsByFile[filePath] ?? [];
      const exists = prev.includes(line);
      const next = exists ? prev.filter((l) => l !== line) : [...prev, line].sort((a, b) => a - b);
      syncFileBreakpoints(filePath, next);
      return {
        breakpointsByFile: { ...state.breakpointsByFile, [filePath]: next },
      };
    }),

  handleDebugEvent: (ev) =>
    set((state) => {
      if (ev.kind === "session-started") {
        return {
          debugSession: {
            sessionId: ev.sessionId || "",
            name: ev.name || "Debug",
            type: ev.type || "",
          },
          debugOutput: [...state.debugOutput, `[Debug] Started: ${ev.name || ev.type}`],
          bottomOpen: true,
          bottomTab: "debug",
        };
      }
      if (ev.kind === "session-ended") {
        return {
          debugSession: null,
          debugFrames: [],
          debugOutput: [...state.debugOutput, `[Debug] Session ended.`],
        };
      }
      if (ev.kind === "output" && ev.output) {
        return {
          debugOutput: [...state.debugOutput.slice(-300), ev.output.replace(/\r?\n$/, "")],
        };
      }
      if (ev.kind === "dap-event") {
        if (ev.event === "stopped") {
          const threadId = typeof ev.body?.threadId === "number" ? ev.body.threadId : 1;
          return {
            debugSession: state.debugSession
              ? { ...state.debugSession, pausedThreadId: threadId }
              : null,
            debugOutput: [
              ...state.debugOutput,
              `[Stopped] reason=${String(ev.body?.reason ?? "pause")} thread=${threadId}`,
            ],
          };
        }
        if (ev.event === "continued") {
          return {
            debugSession: state.debugSession
              ? { ...state.debugSession, pausedThreadId: undefined }
              : null,
            debugFrames: [],
          };
        }
        if (ev.event === "output" && typeof ev.body?.output === "string") {
          return {
            debugOutput: [...state.debugOutput.slice(-300), ev.body.output.replace(/\r?\n$/, "")],
          };
        }
      }
      if (ev.kind === "dap-response" && ev.command === "stackTrace") {
        const frames = (ev.body?.stackFrames as Array<{ id: number; name: string; line: number; source?: { path?: string } }>) ?? [];
        return { debugFrames: frames };
      }
      return {};
    }),

  clearDebugOutput: () => set({ debugOutput: [] }),

  setRemoteStatus: (st) => set({ remoteStatus: st }),
  setRemoteDir: (dir) => set({ remoteDir: dir }),

  trustWorkspace: (path) => {
    if (!path) return;
    const prev = get().trustedWorkspaces;
    const norm = normalizeTrustPath(path);
    const next = prev.some((t) => normalizeTrustPath(t) === norm) ? prev : [...prev, path];
    try {
      localStorage.setItem(TRUSTED_WORKSPACES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
    set((state) => ({
      trustedWorkspaces: next,
      restrictedWorkspaces: state.restrictedWorkspaces.filter((r) => normalizeTrustPath(r) !== norm),
    }));
    void sendNodeExtensionHost({ type: "workspace-trust", trusted: true }).catch(() => {});
    get().pushToast("Workspace Trusted", "Tasks, debuggers, and extensions are enabled.", "info");
  },

  restrictWorkspace: (path) => {
    if (!path) return;
    const norm = normalizeTrustPath(path);
    const next = get().trustedWorkspaces.filter((t) => normalizeTrustPath(t) !== norm);
    try {
      localStorage.setItem(TRUSTED_WORKSPACES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
    set((state) => ({
      trustedWorkspaces: next,
      restrictedWorkspaces: state.restrictedWorkspaces.some((r) => normalizeTrustPath(r) === norm)
        ? state.restrictedWorkspaces
        : [...state.restrictedWorkspaces, path],
    }));
    void sendNodeExtensionHost({ type: "workspace-trust", trusted: false }).catch(() => {});
    get().pushToast("Restricted Mode", "Task execution is disabled for this workspace.", "warning");
  },

  hostCollabSession: async (hostName) => {
    const s = get();
    const projectPath = s.projects.find((p) => p.id === s.activeProjectId)?.path ?? "";
    const name = hostName.trim() || "Host";
    try {
      const info = await startCollabHost(projectPath, name);
      collabClient.setListeners(
        (msg) => get().handleCollabMessage(msg),
        (connected, error) => get().setCollabConnected(connected, error)
      );
      collabClient.connect(info.localUrl, info.roomCode, name);
      set({ collabHost: info, collabPeers: [name], collabChat: [] });
      s.pushToast("Collab Server Started", `Room ${info.roomCode} · ${info.portForwardStatus}`, "info");
    } catch (err) {
      s.pushToast("Collab Error", err instanceof Error ? err.message : String(err), "warning");
    }
  },

  stopCollabSession: async () => {
    collabClient.disconnect();
    await stopCollabHost().catch(() => {});
    set({ collabHost: null, collabConnected: false, collabPeers: [] });
  },

  joinCollabSession: (url, roomCode, peerName) => {
    collabClient.setListeners(
      (msg) => get().handleCollabMessage(msg),
      (connected, error) => get().setCollabConnected(connected, error)
    );
    collabClient.connect(url, roomCode, peerName || "Peer");
  },

  leaveCollabSession: () => {
    collabClient.disconnect();
    set({ collabConnected: false, collabPeers: [] });
  },

  setCollabConnected: (connected, error) => {
    set({ collabConnected: connected });
    if (error) {
      get().pushToast("Collab", error, "warning");
    }
  },

  handleCollabMessage: (msg) => {
    if (msg.type === "join") {
      set((state) => ({
        collabPeers: state.collabPeers.includes(msg.sender)
          ? state.collabPeers
          : [...state.collabPeers, msg.sender],
        collabChat: [...state.collabChat.slice(-100), { sender: "System", text: `${msg.sender} joined` }],
      }));
    } else if (msg.type === "leave") {
      set((state) => ({
        collabPeers: state.collabPeers.filter((p) => p !== msg.sender),
        collabChat: [...state.collabChat.slice(-100), { sender: "System", text: `${msg.sender} left` }],
      }));
    } else if (msg.type === "chat" && msg.text) {
      set((state) => ({
        collabChat: [...state.collabChat.slice(-100), { sender: msg.sender, text: msg.text! }],
      }));
    } else if (msg.type === "sync-file" && msg.relPath && typeof msg.content === "string") {
      const s = get();
      const root = s.projects.find((p) => p.id === s.activeProjectId)?.path ?? "";
      const rel = msg.relPath.replace(/\\/g, "/");
      const targetPath =
        s.openTabs.find((t) => t.path.replace(/\\/g, "/").endsWith("/" + rel) || t.path === rel)?.path ??
        (root ? `${root.replace(/[\\/]+$/, "")}/${rel}` : `collab://${rel}`);
      collabClient.markSuppressed(rel);
      set((state) => {
        const hasTab = state.openTabs.some((t) => t.path === targetPath);
        const fileName = rel.split("/").pop() || rel;
        return {
          drafts: { ...state.drafts, [targetPath]: msg.content! },
          openTabs: hasTab
            ? state.openTabs
            : [
                ...state.openTabs,
                { path: targetPath, name: fileName, isDirty: true, savedContent: msg.content!, bytes: msg.content!.length },
              ],
        };
      });
    }
  },

  searchExtensions: async (query, category) => {
    set({ extSearching: true, extError: null });
    try {
      const storeId = get().activeExtStoreId;
      const extSearchResults = await searchOpenVsx(query, category, storeId === "all" ? undefined : storeId);
      set({ extSearchResults, extSearching: false });
    } catch (err) {
      set({
        extError: err instanceof Error ? err.message : String(err),
        extSearching: false,
      });
    }
  },

  installExtFromUrl: async (item) => {
    set({ extInstallingId: item.id, extInstallProgress: 1, extError: null });
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await listenExtInstallProgress((ev) => {
        if (ev.id === item.id) {
          set({ extInstallProgress: ev.percent });
        }
      });
      await installVsixUrl(item.downloadUrl, item.id);
      await get().reloadPlugins();
    } catch (err) {
      set({ extError: err instanceof Error ? err.message : String(err) });
    } finally {
      unlisten?.();
      set({ extInstallingId: null, extInstallProgress: null });
    }
  },

  installExtLocal: async () => {
    const file = await pickVsixDialog();
    if (!file) return;
    set({ extError: null });
    try {
      await installLocalVsix(file);
      await get().reloadPlugins();
    } catch (err) {
      set({ extError: err instanceof Error ? err.message : String(err) });
    }
  },

  uninstallExt: async (id) => {
    set({ extError: null });
    try {
      if (get().activePluginThemeId?.startsWith(`${id}::`)) {
        get().setActivePluginThemeId(null);
      }
      await uninstallExtension(id);
      await get().reloadPlugins();
    } catch (err) {
      set({ extError: err instanceof Error ? err.message : String(err) });
    }
  },

  setActivePluginThemeId: (id) => {
    try {
      if (id) localStorage.setItem(PLUGIN_THEME_STORAGE_KEY, id);
      else localStorage.removeItem(PLUGIN_THEME_STORAGE_KEY);
    } catch {
      // Ignore storage error
    }
    const activeTheme = get().pluginRegistry.themes.find((t) => t.id === id) ?? null;
    applyAppearanceToDom(get().appearance, activeTheme);
    set({ activePluginThemeId: id });
  },

  setGeneralSettings: (partial) => {
    const next = { ...get().generalSettings, ...partial };
    try {
      localStorage.setItem(GENERAL_SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
    set({ generalSettings: next });
  },

  restoreGeneralDefaults: () => {
    try {
      localStorage.setItem(GENERAL_SETTINGS_KEY, JSON.stringify(DEFAULT_GENERAL_SETTINGS));
    } catch {
      // Ignore storage error
    }
    set({ generalSettings: DEFAULT_GENERAL_SETTINGS });
  },

  pushToast: (title, message, kind = "info") => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((state) => ({
      toasts: [...state.toasts.slice(-3), { id, title, message, kind }],
    }));
    window.dispatchEvent(
      new CustomEvent("mcode:notification", { detail: { title, message, kind } })
    );
    window.setTimeout(() => {
      get().dismissToast(id);
    }, 4500);
  },

  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),
}));
