export interface FileNode {
  name: string;
  path: string;
  isDir: boolean;
  children?: FileNode[];
}

export interface FileContent {
  path: string;
  content: string;
  bytes: number;
}

export interface IndexedFileItem {
  path: string;
  relPath: string;
  name: string;
}

export interface FileIndexBatch {
  items: IndexedFileItem[];
  done: boolean;
}

export interface SearchMatchItem {
  path: string;
  relPath: string;
  line: number;
  column: number;
  preview: string;
}

export interface SearchMatchBatch {
  items: SearchMatchItem[];
  totalFilesScanned: number;
  done: boolean;
}

export interface GitChangedFile {
  status: string;
  path: string;
}

export interface GitOverview {
  isRepo: boolean;
  branch: string;
  changedFiles: GitChangedFile[];
  worktrees: string[];
}

export interface GitCommitNode {
  hash: string;
  shortHash: string;
  parents: string[];
  author: string;
  email: string;
  relativeTime: string;
  refs: string[];
  subject: string;
}

export interface GitCommitDetail {
  hash: string;
  author: string;
  email: string;
  date: string;
  subject: string;
  body: string;
  files: GitChangedFile[];
  diff: string;
}

export interface DiscordRpcConfig {
  enabled: boolean;
  clientId: string;
  smallImageKey: string;
  showFileName: boolean;
  showWorkspace: boolean;
  showBranch: boolean;
  showElapsedTime: boolean;
}

export interface VsCodeImportData {
  found: boolean;
  settingsPath: string | null;
  colorTheme: string | null;
  fontSize: number | null;
  isLightTheme: boolean;
  extensions: string[];
}

export interface GitHubProfile {
  login: string;
  name: string | null;
  avatarUrl: string;
  source: string;
}

export interface GitLineMarker {
  line: number;
  kind: "added" | "modified" | "deleted";
}

export interface GitBlameInfo {
  author: string;
  summary: string;
  timeAgo: string;
  shortHash: string;
}

export interface FuzzyFileResult {
  path: string;
  relPath: string;
  name: string;
  score: number;
}

export interface FileSymbolItem {
  name: string;
  kind: string;
  line: number;
}

export interface WorkspaceTask {
  id: string;
  label: string;
  command: string;
  source: string;
}

export interface HistorySnapshotMeta {
  id: string;
  timestampMs: number;
  sizeBytes: number;
}

export type CliAgentId = "claude" | "codex" | "gemini" | "agy" | "opencode";

export interface CliAgentStatus {
  id: CliAgentId;
  label: string;
  binary: string;
  installed: boolean;
  signedIn: boolean;
  installCmd: string;
  loginCmd: string;
}

export interface DiscordRpcStatus {
  enabled: boolean;
  connected: boolean;
  message: string;
}

export interface LspStatus {
  ecoMode: boolean;
  activeServers: string[];
  message: string;
}

export interface OpenVsxItem {
  id: string;
  namespace: string;
  name: string;
  displayName: string;
  description: string;
  version: string;
  downloadUrl: string;
  iconUrl: string | null;
  downloadCount: number;
  storeName?: string;
}

export interface ScannedContributionsSummary {
  themes: number;
  iconThemes: number;
  productIconThemes: number;
  languages: number;
  grammars: number;
  snippets: number;
  commands: number;
  keybindings: number;
  debuggers: number;
  views: number;
  menus: number;
  configurations: number;
}

export interface ExtensionStoreConfig {
  id: string;
  name: string;
  apiUrl: string;
  enabled: boolean;
  kind: string;
}

export interface ExtensionHostStatus {
  state: "stopped" | "starting" | "ready" | "crashed";
  runtime: string | null;
  runtimePath: string | null;
  runtimeVersion: string | null;
  pid: number | null;
  ipcHook: string | null;
  workspacePath: string;
  activeExtensions: string[];
  pendingExtensions: string[];
  declarativeCount: number;
  uptimeMs: number;
  restartCount: number;
  logs: string[];
}

export interface InstalledExtension {
  id: string;
  dir: string;
  publisher?: string;
  name?: string;
  displayName?: string;
  description?: string;
  version?: string;
  hasCode?: boolean;
  isDeclarativeOnly?: boolean;
  enabled?: boolean;
  activationEvents?: string[];
  extensionDependencies?: string[];
  extensionPack?: string[];
  summary?: ScannedContributionsSummary;
  manifest: Record<string, unknown>;
  files: string[];
}

export interface VsCodeExtensionCandidate {
  id: string;
  displayName: string;
  version: string;
  description: string;
  dirName: string;
  sourcePath: string;
  alreadyInstalled: boolean;
  blocked: boolean;
  blockedReason: string | null;
  summary: string;
}

export interface ImportVsCodeResult {
  imported: InstalledExtension[];
  skipped: string[];
  failed: string[];
  sourceDir: string | null;
}

export interface ToolAvailability {
  name: string;
  available: boolean;
  path: string | null;
}

export interface EnvironmentInfo {
  agents: ToolAvailability[];
  runtimes: ToolAvailability[];
}

export interface LintDiagnostic {
  filePath: string;
  line: number;
  column: number;
  severity: number;
  message: string;
  ruleId: string | null;
}

export interface ProjectEntry {
  id: string;
  name: string;
  path: string;
}

export type AgentProviderId =
  | "opencode"
  | "claude"
  | "codex"
  | "gemini"
  | "direct-anthropic"
  | "direct-openai"
  | "direct-gemini";

export type ThreadStatus = "idle" | "running" | "approval" | "settled";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: string;
  provider?: AgentProviderId;
}

export interface ThreadEntry {
  id: string;
  projectId: string;
  title: string;
  provider: AgentProviderId;
  branch: string;
  worktreePath?: string;
  status: ThreadStatus;
  pinned?: boolean;
  updatedAt: string;
  messages: ChatMessage[];
}

export interface OpenEditorTabMeta {
  path: string;
  name: string;
  savedContent: string;
  isDirty: boolean;
  bytes: number;
}

export interface ActiveFileStats {
  lines: number;
  words: number;
  bytes: number;
}

export type BottomTabId = "terminal" | "eslint" | "devtools" | "debug" | "collab";
export type AnimationLevel = "full" | "reduced" | "off";
export type DensityMode = "compact" | "comfortable" | "spacious";

export interface AppearanceConfig {
  presetId: string;
  borderRadius: number;
  surfaceBase: string;
  surfaceElevated: string;
  textPrimary: string;
  textMuted: string;
  accentColor: string;
  density: DensityMode;
  uiFontSize: number;
  editorFontSize: number;
  animationLevel: AnimationLevel;
  windowAnimDuration: number;
  isLightTheme: boolean;
}

export type ThreadNotificationMode = "off" | "failures_and_completions" | "all";
export type ProjectOrderMode = "last_message" | "name";
export type QuitShortcutMode = "hold" | "double_press" | "instant";

export type AiEditPermissionMode = "always-ask" | "always-allow";

export interface GeneralSettings {
  threadNotifications: ThreadNotificationMode;
  inAppNotifications: boolean;
  projectGrouping: boolean;
  projectOrder: ProjectOrderMode;
  workingSection: boolean;
  unpinConfirmation: boolean;
  archiveConfirmation: boolean;
  deleteConfirmation: boolean;
  terminalCloseConfirmation: boolean;
  quitShortcut: QuitShortcutMode;
  aiEditPermission: AiEditPermissionMode;
}

export interface AppToast {
  id: string;
  title: string;
  message: string;
  kind: "info" | "success" | "warning";
}

export type AiProviderId =
  | "gemini"
  | "anthropic"
  | "openai"
  | "groq"
  | "openrouter"
  | "deepseek"
  | "ollama"
  | "custom";

export interface AiCustomSettings {
  customBaseUrl: string;
  customModels: string[];
  ollamaBaseUrl: string;
}

export interface AiStreamChunk {
  activity?: string | null;
  requestId: string;
  delta: string;
  done: boolean;
  error: string | null;
}

export interface PtyErrorEvent {
  id: string;
  errorLine: string;
  exitCode: number | null;
  recentLines: string[];
}

export interface AiFixTarget {
  filePath: string;
  fromLine: number;
  toLine: number;
}

export interface AiChatMessage {
  activity?: string[];
  requestId?: string;
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  provider?: AiProviderId;
  model?: string;
  fixTarget?: AiFixTarget;
}

export interface AiThread {
  id: string;
  projectId: string;
  title: string;
  branch: string;
  worktreePath?: string;
  pinned?: boolean;
  settled?: boolean;
  messages: AiChatMessage[];
}
