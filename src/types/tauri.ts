import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  AiCustomSettings,
  AiStreamChunk,
  CliAgentStatus,
  DiscordRpcStatus,
  EnvironmentInfo,
  ExtensionHostStatus,
  ExtensionStoreConfig,
  FileContent,
  FileIndexBatch,
  FileNode,
  FileSymbolItem,
  FuzzyFileResult,
  GitBlameInfo,
  GitCommitDetail,
  GitCommitNode,
  GitHubProfile,
  GitLineMarker,
  GitOverview,
  HistorySnapshotMeta,
  InstalledExtension,
  LintDiagnostic,
  LspStatus,
  OpenVsxItem,
  PtyErrorEvent,
  SearchMatchBatch,
  VsCodeImportData,
  WorkspaceTask,
} from "../types/workspace";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function pickFolderDialog(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await open({ directory: true, multiple: false });
  return typeof selected === "string" ? selected : null;
}

export async function pickFileDialog(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await open({ directory: false, multiple: false });
  return typeof selected === "string" ? selected : null;
}

export async function getDefaultWorkspace(): Promise<string> {
  if (!isTauriRuntime()) return "c:\\Users\\Mindb\\Documents\\MCode";
  return invoke<string>("get_default_workspace");
}

export async function registerWorkspaceRoot(root: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("register_workspace_root", { root });
}

export async function listDirTree(root: string, maxDepth = 1): Promise<FileNode[]> {
  if (!isTauriRuntime()) return [];
  return invoke<FileNode[]>("list_dir_tree", { root, maxDepth });
}

export async function listDirChildren(dirPath: string): Promise<FileNode[]> {
  if (!isTauriRuntime()) return [];
  return invoke<FileNode[]>("list_dir_children", { dirPath });
}

export async function streamWorkspaceFiles(
  root: string,
  onBatch: (batch: FileIndexBatch) => void
): Promise<void> {
  if (!isTauriRuntime()) return;
  const onChunk = new Channel<FileIndexBatch>();
  onChunk.onmessage = onBatch;
  return invoke<void>("stream_workspace_files", { root, onChunk });
}

export async function searchWorkspaceText(
  root: string,
  query: string,
  caseSensitive: boolean,
  onBatch: (batch: SearchMatchBatch) => void,
  maxResults = 400
): Promise<void> {
  if (!isTauriRuntime()) return;
  const onChunk = new Channel<SearchMatchBatch>();
  onChunk.onmessage = onBatch;
  return invoke<void>("search_workspace_text", {
    root,
    query,
    caseSensitive,
    maxResults,
    onChunk,
  });
}

export async function watchWorkspace(root: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("watch_workspace", { root });
}

export async function listenFsChanged(cb: (root: string) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<{ root: string }>("fs-changed", (e) => cb(e.payload.root));
}

export async function setEcoMode(enabled: boolean): Promise<LspStatus> {
  if (!isTauriRuntime()) {
    return { ecoMode: enabled, activeServers: [], message: enabled ? "Power Saving Mode" : "Idle" };
  }
  return invoke<LspStatus>("set_eco_mode", { enabled });
}

export async function getLspStatus(): Promise<LspStatus> {
  if (!isTauriRuntime()) {
    return { ecoMode: false, activeServers: [], message: "LSP idle" };
  }
  return invoke<LspStatus>("get_lsp_status");
}

export async function ensureLspForFile(rootPath: string, filePath: string): Promise<LspStatus> {
  if (!isTauriRuntime()) {
    return { ecoMode: false, activeServers: [], message: "LSP idle" };
  }
  return invoke<LspStatus>("ensure_lsp_for_file", { rootPath, filePath });
}

export async function lspDidOpen(
  filePath: string,
  languageId: string,
  text: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("lsp_did_open", { filePath, languageId, text });
}

export async function readTextFile(path: string): Promise<FileContent> {
  return invoke<FileContent>("read_text_file", { path });
}

export async function readBinaryFile(path: string): Promise<Uint8Array> {
  const bytes = await invoke<number[]>("read_binary_file", { path });
  return new Uint8Array(bytes);
}

export async function writeTextFile(path: string, content: string): Promise<void> {
  return invoke<void>("write_text_file", { path, content });
}

export async function createFsEntry(path: string, isDir: boolean): Promise<void> {
  return invoke<void>("create_entry", { path, isDir });
}

export async function renameFsEntry(oldPath: string, newPath: string): Promise<void> {
  return invoke<void>("rename_entry", { oldPath, newPath });
}

export async function copyFsEntry(srcPath: string, dstPath: string): Promise<void> {
  return invoke<void>("copy_entry", { srcPath, dstPath });
}

export async function deleteFsEntry(path: string): Promise<void> {
  return invoke<void>("delete_entry", { path });
}

export async function revealInExplorer(path: string): Promise<void> {
  return invoke<void>("reveal_in_explorer", { path });
}

export async function getGitOverview(repoPath: string): Promise<GitOverview> {
  if (!isTauriRuntime()) {
    return { isRepo: false, branch: "browser", changedFiles: [], worktrees: [] };
  }
  return invoke<GitOverview>("get_git_overview", { repoPath });
}

export async function getGitDiff(repoPath: string, filePath?: string): Promise<string> {
  if (!isTauriRuntime()) return "Git diff requires Tauri runtime";
  return invoke<string>("get_git_diff", { repoPath, filePath: filePath ?? null });
}

export async function createGitWorktree(repoPath: string, branchName: string): Promise<string> {
  return invoke<string>("create_git_worktree", { repoPath, branchName });
}

export async function getGitHistory(repoPath: string, limit = 80): Promise<GitCommitNode[]> {
  if (!isTauriRuntime()) return [];
  return invoke<GitCommitNode[]>("get_git_history", { repoPath, limit });
}

export async function getCommitDetails(repoPath: string, hash: string): Promise<GitCommitDetail> {
  return invoke<GitCommitDetail>("get_commit_details", { repoPath, hash });
}

export async function updateDiscordRpc(
  enabled: boolean,
  clientId: string,
  details: string,
  stateText: string,
  largeImage?: string,
  largeText?: string,
  smallImage?: string,
  smallText?: string,
  showElapsed = true
): Promise<DiscordRpcStatus> {
  if (!isTauriRuntime()) {
    return { enabled, connected: false, message: "Tauri required" };
  }
  return invoke<DiscordRpcStatus>("update_discord_rpc", {
    enabled,
    clientId,
    details,
    stateText,
    largeImage: largeImage ?? null,
    largeText: largeText ?? null,
    smallImage: smallImage ?? null,
    smallText: smallText ?? null,
    showElapsed,
  });
}

export async function importVscodeSettings(): Promise<VsCodeImportData> {
  if (!isTauriRuntime()) {
    return {
      found: false,
      settingsPath: null,
      colorTheme: null,
      fontSize: null,
      isLightTheme: false,
      extensions: [],
    };
  }
  return invoke<VsCodeImportData>("import_vscode_settings");
}

export async function githubGetProfile(): Promise<GitHubProfile | null> {
  if (!isTauriRuntime()) return null;
  return invoke<GitHubProfile | null>("github_get_profile");
}

export async function githubSignInToken(token: string): Promise<GitHubProfile> {
  return invoke<GitHubProfile>("github_sign_in_token", { token });
}

export async function githubSignOut(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("github_sign_out");
}

export async function gitLineMarkers(filePath: string): Promise<GitLineMarker[]> {
  if (!isTauriRuntime()) return [];
  return invoke<GitLineMarker[]>("git_line_markers", { filePath });
}

export async function gitBlameLine(filePath: string, line: number): Promise<GitBlameInfo | null> {
  if (!isTauriRuntime()) return null;
  return invoke<GitBlameInfo | null>("git_blame_line", { filePath, line });
}

export async function gitStageFile(repoPath: string, filePath: string): Promise<string> {
  return invoke<string>("git_stage_file", { repoPath, filePath });
}

export async function gitUnstageFile(repoPath: string, filePath: string): Promise<string> {
  return invoke<string>("git_unstage_file", { repoPath, filePath });
}

export async function gitDiscardFile(repoPath: string, filePath: string): Promise<string> {
  return invoke<string>("git_discard_file", { repoPath, filePath });
}

export async function gitCommit(
  repoPath: string,
  message: string,
  amend = false,
  stageAll = true
): Promise<string> {
  return invoke<string>("git_commit", { repoPath, message, amend, stageAll });
}

export async function gitPull(repoPath: string, rebase = false): Promise<string> {
  return invoke<string>("git_pull", { repoPath, rebase });
}

export async function gitPush(repoPath: string, forceWithLease = false): Promise<string> {
  return invoke<string>("git_push", { repoPath, forceWithLease });
}

export async function gitFetch(repoPath: string): Promise<string> {
  return invoke<string>("git_fetch", { repoPath });
}

export async function gitRebase(repoPath: string, upstream: string): Promise<string> {
  return invoke<string>("git_rebase", { repoPath, upstream });
}

export async function gitListBranches(repoPath: string): Promise<string[]> {
  if (!isTauriRuntime()) return ["main"];
  return invoke<string[]>("git_list_branches", { repoPath });
}

export async function gitCheckoutBranch(
  repoPath: string,
  branch: string,
  create = false
): Promise<string> {
  return invoke<string>("git_checkout_branch", { repoPath, branch, create });
}

export async function gitStash(repoPath: string, pop = false): Promise<string> {
  return invoke<string>("git_stash", { repoPath, pop });
}

export async function fuzzySearchFiles(
  root: string,
  query: string,
  limit = 60
): Promise<FuzzyFileResult[]> {
  if (!isTauriRuntime()) return [];
  return invoke<FuzzyFileResult[]>("fuzzy_search_files", { root, query, limit });
}

export async function extractFileSymbols(filePath: string): Promise<FileSymbolItem[]> {
  if (!isTauriRuntime()) return [];
  return invoke<FileSymbolItem[]>("extract_file_symbols", { filePath });
}

export async function detectWorkspaceTasks(root: string): Promise<WorkspaceTask[]> {
  if (!isTauriRuntime()) return [];
  return invoke<WorkspaceTask[]>("detect_workspace_tasks", { root });
}

export async function saveHistorySnapshot(filePath: string, content: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("save_history_snapshot", { filePath, content });
}

export async function listFileHistory(filePath: string): Promise<HistorySnapshotMeta[]> {
  if (!isTauriRuntime()) return [];
  return invoke<HistorySnapshotMeta[]>("list_file_history", { filePath });
}

export async function readHistorySnapshot(
  filePath: string,
  snapshotId: string
): Promise<string> {
  return invoke<string>("read_history_snapshot", { filePath, snapshotId });
}

export async function agentCheckStatuses(): Promise<CliAgentStatus[]> {
  if (!isTauriRuntime()) {
    return [
      { id: "claude", label: "Claude Code", binary: "claude", installed: false, signedIn: false, installCmd: "npm install -g @anthropic-ai/claude-code", loginCmd: "claude login" },
      { id: "codex", label: "Codex", binary: "codex", installed: false, signedIn: false, installCmd: "npm install -g @openai/codex", loginCmd: "codex login" },
      { id: "gemini", label: "Gemini CLI", binary: "gemini", installed: false, signedIn: false, installCmd: "npm install -g @google/gemini-cli", loginCmd: "gemini" },
      { id: "agy", label: "Antigravity", binary: "agy", installed: false, signedIn: false, installCmd: "Install Antigravity CLI from antigravity.google", loginCmd: "agy" },
      { id: "opencode", label: "OpenCode", binary: "opencode", installed: false, signedIn: false, installCmd: "npm install -g opencode-ai", loginCmd: "opencode auth login" },
    ];
  }
  return invoke<CliAgentStatus[]>("agent_check_statuses");
}

export async function agentRunPrompt(
  requestId: string,
  agentId: string,
  prompt: string,
  workspacePath: string | null,
  onChunk: (chunk: AiStreamChunk) => void,
  model?: string
): Promise<void> {
  if (!isTauriRuntime()) {
    onChunk({
      requestId,
      delta: "Agent execution requires the Tauri desktop runtime.",
      done: true,
      error: null,
    });
    return;
  }
  const channel = new Channel<AiStreamChunk>();
  channel.onmessage = onChunk;
  return invoke<void>("agent_run_prompt", {
    requestId,
    agentId,
    prompt,
    workspacePath,
    model: model ?? null,
    onChunk: channel,
  });
}

export async function sendWindowsNotification(title: string, body: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("send_windows_notification", { title, body }).catch(() => {});
}

export async function agyListModels(): Promise<string[]> {
  const fallback = [
    "default",
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.8-pro",
    "claude-sonnet-4-6",
    "claude-opus-4-6",
  ];
  if (!isTauriRuntime()) return fallback;
  try {
    const res = await invoke<string[]>("agy_list_models");
    if (res.length === 0) return fallback;
    return res.includes("default") ? res : ["default", ...res];
  } catch {
    return fallback;
  }
}

export async function agentCancelRun(requestId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("agent_cancel_run", { requestId });
}

export interface AgentInstallProgress {
  status: string;
  done: boolean;
  installed: boolean;
  error: string | null;
}

export async function agentInstallAntigravity(
  onProgress: (p: AgentInstallProgress) => void
): Promise<boolean> {
  if (!isTauriRuntime()) {
    window.open("https://antigravity.google/download", "_blank", "noopener,noreferrer");
    return false;
  }
  const channel = new Channel<AgentInstallProgress>();
  channel.onmessage = onProgress;
  return invoke<boolean>("agent_install_antigravity", { onProgress: channel });
}

export async function agentStartAgyOauth(): Promise<string> {
  if (!isTauriRuntime()) {
    return "OAuth requires the desktop app.";
  }
  return invoke<string>("agent_start_agy_oauth");
}

export async function agentSaveGoogleKey(key: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("agent_save_google_key", { key });
}

export interface AgyConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
  messageCount: number;
}

export interface AgyTranscriptMsg {
  role: "user" | "assistant";
  content: string;
  timestamp: string;
}

export interface InstalledSkill {
  name: string;
  description: string;
  path: string;
  source: string;
  instructions: string;
}

export async function agyListHistory(): Promise<AgyConversationSummary[]> {
  if (!isTauriRuntime()) return [];
  return invoke<AgyConversationSummary[]>("agy_list_history");
}

export async function agyReadHistory(conversationId: string): Promise<AgyTranscriptMsg[]> {
  if (!isTauriRuntime()) return [];
  return invoke<AgyTranscriptMsg[]>("agy_read_history", { conversationId });
}

export async function listInstalledSkills(workspacePath: string | null): Promise<InstalledSkill[]> {
  if (!isTauriRuntime()) return [];
  return invoke<InstalledSkill[]>("list_installed_skills", { workspacePath });
}

export async function installSkill(
  sourcePath: string,
  workspacePath: string | null
): Promise<InstalledSkill> {
  return invoke<InstalledSkill>("install_skill", { sourcePath, workspacePath });
}

export async function savePastedImage(base64Data: string): Promise<string> {
  return invoke<string>("save_pasted_image", { base64Data });
}

export async function pickImageDialog(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await open({
    directory: false,
    multiple: false,
    filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  return invoke<void>("open_external_url", { url });
}

export interface CollabHostInfo {
  active: boolean;
  port: number;
  roomCode: string;
  hostName: string;
  workspacePath: string;
  localUrl: string;
  lanUrl: string | null;
  publicUrl: string | null;
  portForwardStatus: string;
}

export async function startCollabHost(workspacePath: string, hostName: string): Promise<CollabHostInfo> {
  if (!isTauriRuntime()) {
    throw new Error("Live Collab hosting requires the MCode desktop runtime.");
  }
  return invoke<CollabHostInfo>("start_collab_host", { workspacePath, hostName });
}

export async function stopCollabHost(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("stop_collab_host");
}

export async function getCollabStatus(): Promise<CollabHostInfo | null> {
  if (!isTauriRuntime()) return null;
  return invoke<CollabHostInfo>("get_collab_status");
}

export async function searchOpenVsx(
  query: string,
  category?: string,
  storeId?: string
): Promise<OpenVsxItem[]> {
  if (!isTauriRuntime()) return [];
  return invoke<OpenVsxItem[]>("search_openvsx", {
    query,
    category: category ?? null,
    storeId: storeId ?? null,
  });
}

export async function getExtensionStores(): Promise<ExtensionStoreConfig[]> {
  if (!isTauriRuntime()) return [];
  return invoke<ExtensionStoreConfig[]>("get_extension_stores");
}

export async function saveExtensionStores(
  stores: ExtensionStoreConfig[]
): Promise<ExtensionStoreConfig[]> {
  if (!isTauriRuntime()) return stores;
  return invoke<ExtensionStoreConfig[]>("save_extension_stores", { stores });
}

export async function setExtensionEnabled(
  extensionId: string,
  enabled: boolean
): Promise<InstalledExtension[]> {
  if (!isTauriRuntime()) return [];
  return invoke<InstalledExtension[]>("set_extension_enabled", { extensionId, enabled });
}

export async function readExtensionFileBase64(
  extDir: string,
  relPath: string
): Promise<string> {
  return invoke<string>("read_extension_file_base64", { extDir, relPath });
}

export async function getExtensionHostStatus(): Promise<ExtensionHostStatus | null> {
  if (!isTauriRuntime()) return null;
  return invoke<ExtensionHostStatus>("get_extension_host_status");
}

export async function activateExtensionEvent(
  event: string,
  workspacePath: string
): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  return invoke<string[]>("activate_extension_event", { event, workspacePath });
}

export async function restartExtensionHost(
  workspacePath: string
): Promise<ExtensionHostStatus | null> {
  if (!isTauriRuntime()) return null;
  return invoke<ExtensionHostStatus>("restart_extension_host", { workspacePath });
}

export async function stopExtensionHost(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("stop_extension_host");
}

export async function replyExtHostRpc(
  req: number,
  result: unknown,
  error?: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("reply_ext_host_rpc", { req, result: result ?? null, error: error ?? null });
}

export async function listenExtHostStatus(
  cb: (status: ExtensionHostStatus) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<ExtensionHostStatus>("ext-host-status", (e) => cb(e.payload));
}

export async function listenExtHostRpc(
  cb: (payload: { req: number; rpcId: string; method: string; args: unknown[]; blocking: boolean }) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<{ req: number; rpcId: string; method: string; args: unknown[]; blocking: boolean }>(
    "ext-host-rpc",
    (e) => cb(e.payload)
  );
}

export async function installVsixUrl(
  downloadUrl: string,
  extensionId: string
): Promise<InstalledExtension> {
  return invoke<InstalledExtension>("install_vsix_url", { downloadUrl, extensionId });
}

export async function listenExtInstallProgress(
  handler: (payload: { id: string; percent: number }) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<{ id: string; percent: number }>("ext-install-progress", (ev) => {
    handler(ev.payload);
  });
}

export async function installLocalVsix(vsixPath: string): Promise<InstalledExtension> {
  return invoke<InstalledExtension>("install_local_vsix", { vsixPath });
}

export async function listVscodeExtensions(): Promise<import("./workspace").VsCodeExtensionCandidate[]> {
  if (!isTauriRuntime()) return [];
  return invoke<import("./workspace").VsCodeExtensionCandidate[]>("list_vscode_extensions");
}

export async function importVscodeExtensions(
  extensionIds?: string[]
): Promise<import("./workspace").ImportVsCodeResult> {
  if (!isTauriRuntime()) {
    return { imported: [], skipped: [], failed: [], sourceDir: null };
  }
  return invoke<import("./workspace").ImportVsCodeResult>("import_vscode_extensions", {
    extensionIds: extensionIds ?? null,
  });
}

export async function listInstalledExtensions(): Promise<InstalledExtension[]> {
  if (!isTauriRuntime()) return [];
  return invoke<InstalledExtension[]>("list_installed_extensions");
}

export async function readExtensionFile(extDir: string, relPath: string): Promise<string> {
  return invoke<string>("read_extension_file", { extDir, relPath });
}

export async function uninstallExtension(extensionId: string): Promise<void> {
  return invoke<void>("uninstall_extension", { extensionId });
}

export async function pickVsixDialog(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await open({
    directory: false,
    multiple: false,
    filters: [{ name: "VS Code Extension", extensions: ["vsix"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function startNodeExtensionHost(workspacePath: string): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("start_node_extension_host", { workspacePath });
}

export async function sendNodeExtensionHost(payload: Record<string, unknown>): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("send_node_extension_host", { payload: JSON.stringify(payload) });
}

export async function listenExtHostMessages(
  cb: (payload: { line: string }) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<{ line: string }>("ext-host-msg", (e) => cb(e.payload));
}

export async function detectEnvironment(): Promise<EnvironmentInfo> {
  if (!isTauriRuntime()) {
    return { agents: [], runtimes: [] };
  }
  return invoke<EnvironmentInfo>("detect_environment");
}

export async function runEslint(projectPath: string): Promise<LintDiagnostic[]> {
  if (!isTauriRuntime()) return [];
  return invoke<LintDiagnostic[]>("run_eslint", { projectPath });
}

export async function spawnPty(
  cwd?: string,
  shell?: string,
  cols = 100,
  rows = 24,
  tabId?: string
): Promise<string> {
  return invoke<string>("spawn_pty", {
    cwd: cwd ?? null,
    shell: shell ?? null,
    cols,
    rows,
    tabId: tabId ?? null,
  });
}

export async function writePty(id: string, data: string): Promise<void> {
  return invoke<void>("write_pty", { id, data });
}

export async function resizePty(id: string, cols: number, rows: number): Promise<void> {
  return invoke<void>("resize_pty", { id, cols, rows });
}

export async function killPty(id: string): Promise<void> {
  return invoke<void>("kill_pty", { id });
}

export async function killPtyByTab(tabId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("kill_pty_by_tab", { tabId });
}

export async function killAllPtys(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("kill_all_ptys");
}

export async function listenPtyOutput(
  cb: (payload: { id: string; data: string }) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<{ id: string; data: string }>("pty-output", (e) => cb(e.payload));
}

export function getWindowHandle() {
  return isTauriRuntime() ? getCurrentWindow() : null;
}

export async function listenPtyError(
  cb: (payload: PtyErrorEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<PtyErrorEvent>("pty-error", (e) => cb(e.payload));
}

export async function aiSetApiKey(provider: string, apiKey: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("ai_set_api_key", { provider, apiKey });
}

export async function aiHasApiKey(provider: string): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("ai_has_api_key", { provider });
}

export async function aiDeleteApiKey(provider: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("ai_delete_api_key", { provider });
}

export async function aiLoadSettings(): Promise<AiCustomSettings> {
  if (!isTauriRuntime()) {
    return { customBaseUrl: "", customModels: [], ollamaBaseUrl: "http://localhost:11434" };
  }
  return invoke<AiCustomSettings>("ai_load_settings");
}

export async function aiSaveSettings(settings: AiCustomSettings): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("ai_save_settings", { settings });
}

export async function aiListOllamaModels(baseUrl?: string): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  return invoke<string[]>("ai_list_ollama_models", { baseUrl: baseUrl ?? null });
}

export async function aiListModels(provider: string, baseUrl?: string): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  return invoke<string[]>("ai_list_models", { provider, baseUrl: baseUrl ?? null });
}

export interface AiChatRequestPayload {
  requestId: string;
  provider: string;
  model: string;
  baseUrl?: string;
  temperature?: number;
  systemPrompt?: string;
  messages: { role: string; content: string }[];
}

export async function aiStreamChat(
  request: AiChatRequestPayload,
  onChunk: (chunk: AiStreamChunk) => void
): Promise<void> {
  if (!isTauriRuntime()) {
    onChunk({
      requestId: request.requestId,
      delta: "AI streaming requires the Tauri desktop runtime.",
      done: true,
      error: null,
    });
    return;
  }
  const channel = new Channel<AiStreamChunk>();
  channel.onmessage = onChunk;
  return invoke<void>("ai_stream_chat", { request, onChunk: channel });
}

export async function aiCancelStream(requestId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("ai_cancel_stream", { requestId });
}

export async function ensurePreviewProxy(targetPort: number): Promise<number | null> {
  if (!isTauriRuntime()) return null;
  return invoke<number>("ensure_preview_proxy", { targetPort });
}

export interface WakaTimeStatus {
  configured: boolean;
  source: string;
  todayText: string | null;
}

export async function wakatimeGetStatus(): Promise<WakaTimeStatus> {
  if (!isTauriRuntime()) return { configured: false, source: "none", todayText: null };
  return invoke<WakaTimeStatus>("wakatime_get_status");
}

export async function wakatimeSaveKey(apiKey: string): Promise<WakaTimeStatus> {
  return invoke<WakaTimeStatus>("wakatime_save_key", { apiKey });
}

export async function wakatimeRemoveKey(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("wakatime_remove_key");
}

export async function wakatimeSendHeartbeat(params: {
  entity: string;
  project: string;
  language?: string | null;
  isWrite: boolean;
}): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("wakatime_send_heartbeat", params);
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseName: string;
  releaseNotes: string;
  htmlUrl: string;
  installerUrl: string | null;
  installerName: string | null;
}

export async function checkForUpdates(): Promise<UpdateCheckResult | null> {
  if (!isTauriRuntime()) return null;
  return invoke<UpdateCheckResult>("check_for_updates");
}

export async function downloadAndInstallUpdate(
  installerUrl: string,
  installerName: string
): Promise<string> {
  return invoke<string>("download_and_install_update", { installerUrl, installerName });
}

export async function isGpuiAvailable(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("is_gpui_available");
}

export async function switchToGpuiMode(workspacePath?: string | null): Promise<string> {
  return invoke<string>("switch_to_gpui_mode", {
    workspacePath: workspacePath ?? null,
  });
}
