import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  Braces,
  Clock,
  GitBranch,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  Users,
  XCircle,
  ArrowLeftRight,
  Trash2,
  X,
} from "lucide-react";
import { commandRegistry } from "../../core/commands";
import { useLayoutStore } from "../../core/layoutStore";
import { isWorkspacePathTrusted, useIdeStore } from "../../store/useIdeStore";
import {
  gitFetch,
  sendNodeExtensionHost,
  wakatimeGetStatus,
  wakatimeSendHeartbeat,
} from "../../types/tauri";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";

export function detectLanguageLabel(name?: string | null): string {
  if (!name) return "Plain Text";
  const lower = name.toLowerCase();
  if (lower.endsWith(".tsx")) return "TypeScript JSX";
  if (lower.endsWith(".ts")) return "TypeScript";
  if (lower.endsWith(".jsx")) return "JavaScript JSX";
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) return "JavaScript";
  if (lower.endsWith(".rs")) return "Rust";
  if (lower.endsWith(".py") || lower.endsWith(".pyw")) return "Python";
  if (lower.endsWith(".go")) return "Go";
  if (lower.endsWith(".php")) return "PHP";
  if (lower.endsWith(".cpp") || lower.endsWith(".cc") || lower.endsWith(".cxx") || lower.endsWith(".hpp")) return "C++";
  if (lower.endsWith(".c") || lower.endsWith(".h")) return "C";
  if (lower.endsWith(".java")) return "Java";
  if (lower.endsWith(".sql")) return "SQL";
  if (lower.endsWith(".svg")) return "SVG";
  if (lower.endsWith(".xml")) return "XML";
  if (lower.endsWith(".yml") || lower.endsWith(".yaml")) return "YAML";
  if (lower.endsWith(".toml")) return "TOML";
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return "JSON";
  if (lower.endsWith(".css")) return "CSS";
  if (lower.endsWith(".scss")) return "SCSS";
  if (lower.endsWith(".sass")) return "Sass";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "HTML";
  if (lower.endsWith(".astro")) return "Astro";
  if (lower.endsWith(".md") || lower.endsWith(".mdx")) return "Markdown";
  if (lower.endsWith(".ps1")) return "PowerShell";
  if (lower.endsWith(".sh")) return "Shell Script";
  if (lower.endsWith(".glb")) return "3D Model (GLB)";
  if (lower.endsWith(".gltf")) return "3D Model (glTF)";
  if (lower.endsWith(".png") || lower.endsWith(".webp") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".gif") || lower.endsWith(".ico")) {
    return "Image";
  }
  return "Plain Text";
}

export function StatusBar() {
  const gitBranch = useIdeStore((s) => s.gitOverview.branch);
  const gitIsRepo = useIdeStore((s) => s.gitOverview.isRepo);
  const activeThreadBranch = useIdeStore((s) => {
    const t = s.threads.find((item) => item.id === s.activeThreadId);
    return t?.worktreePath ? t.branch : null;
  });
  const diagnostics = useIdeStore((s) => s.diagnostics);
  const errorCount = diagnostics.filter((d) => d.severity === 2).length;
  const warningCount = diagnostics.filter((d) => d.severity !== 2).length;

  const activeProject = useIdeStore((s) =>
    s.projects.find((p) => p.id === s.activeProjectId)
  );
  const trustedWorkspaces = useIdeStore((s) => s.trustedWorkspaces);
  const trustWorkspace = useIdeStore((s) => s.trustWorkspace);
  const restrictWorkspace = useIdeStore((s) => s.restrictWorkspace);
  const remoteStatus = useIdeStore((s) => s.remoteStatus);
  const collabConnected = useIdeStore((s) => s.collabConnected);
  const collabHost = useIdeStore((s) => s.collabHost);
  const collabPeers = useIdeStore((s) => s.collabPeers);
  const extHostStatus = useIdeStore((s) => s.extHostStatus);
  const extStatusBarItems = useIdeStore((s) => s.extStatusBarItems);
  const extProgress = useIdeStore((s) => s.extProgress);
  const cursorPos = useIdeStore((s) => s.cursorPos);
  const tabSize = useIdeStore((s) => s.tabSize);
  const toggleTabSize = useIdeStore((s) => s.toggleTabSize);
  const refreshWorkspace = useIdeStore((s) => s.refreshWorkspace);

  const activeGroup = useLayoutStore((s) =>
    s.groups.find((g) => g.id === s.activeGroupId) ?? s.groups[0]
  );
  const activeTabKey = activeGroup?.activeTabKey ?? null;
  const activeFileName =
    activeTabKey && !activeTabKey.startsWith("special:")
      ? activeGroup?.tabs.find((t) => t.key === activeTabKey)?.label ?? null
      : null;

  const settings = useLayoutStore((s) => s.settings);
  const updateSettings = useLayoutStore((s) => s.updateSettings);
  const notifications = useLayoutStore((s) => s.notifications);
  const unreadCount = notifications.filter((n) => !n.read).length;
  const notifOpen = useLayoutStore((s) => s.notificationCenterOpen);
  const setNotifOpen = useLayoutStore((s) => s.setNotificationCenterOpen);
  const clearNotifications = useLayoutStore((s) => s.clearNotifications);
  const pendingChordLabel = useLayoutStore((s) => s.pendingChordLabel);
  const statusMessage = useLayoutStore((s) => s.statusMessage);
  const setStatusMessage = useLayoutStore((s) => s.setStatusMessage);

  const [wakaText, setWakaText] = useState<string | null>(null);
  const [wakaConfigured, setWakaConfigured] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);

  const isTrusted = !activeProject || isWorkspacePathTrusted(activeProject.path, trustedWorkspaces);
  const branch = activeThreadBranch ?? gitBranch;
  const activeExtProgress = Object.values(extProgress)[0];
  const extItemsList = Object.values(extStatusBarItems);

  useEffect(() => {
    let cancelled = false;
    let lastCheck = 0;
    let pending = false;
    const loadWaka = () => {
      if (document.hidden || pending || Date.now() - lastCheck < 180_000) return;
      lastCheck = Date.now();
      pending = true;
      void wakatimeGetStatus()
        .then((res) => {
          if (cancelled) return;
          setWakaConfigured(res.configured);
          setWakaText(res.todayText);
        })
        .catch(() => {})
        .finally(() => { pending = false; });
    };
    let id: number | undefined;
    const schedule = () => {
      window.clearTimeout(id);
      if (document.hidden || cancelled) return;
      loadWaka();
      id = window.setTimeout(schedule, Math.max(1000, lastCheck + 180_000 - Date.now()));
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, []);

  useEffect(() => {
    if (!activeTabKey || activeTabKey.startsWith("special:") || activeTabKey.startsWith("untitled:") || !activeFileName) {
      return;
    }
    void wakatimeSendHeartbeat({
      entity: activeTabKey,
      project: activeProject?.name ?? "MCode",
      language: detectLanguageLabel(activeFileName),
      isWrite: false,
    }).catch(() => {});
  }, [activeTabKey, activeFileName, activeProject?.name]);

  const handleSync = async () => {
    if (!activeProject?.path || !gitIsRepo || syncing) return;
    setSyncing(true);
    setStatusMessage("Fetching remote…", 0);
    try {
      await gitFetch(activeProject.path);
      await refreshWorkspace(activeProject.path);
      setStatusMessage("Git synced", 2000);
    } catch {
      setStatusMessage("Git sync failed", 2600);
    } finally {
      setSyncing(false);
    }
  };

  const contextItems: ContextMenuEntry[] = [
    { kind: "item", label: "Workspace Trust", checked: settings.showStatusTrust, onClick: () => updateSettings({ showStatusTrust: !settings.showStatusTrust }) },
    { kind: "item", label: "Indentation", checked: settings.showStatusIndentation, onClick: () => updateSettings({ showStatusIndentation: !settings.showStatusIndentation }) },
    { kind: "item", label: "Encoding", checked: settings.showStatusEncoding, onClick: () => updateSettings({ showStatusEncoding: !settings.showStatusEncoding }) },
    { kind: "item", label: "End of Line", checked: settings.showStatusEol, onClick: () => updateSettings({ showStatusEol: !settings.showStatusEol }) },
    { kind: "item", label: "Language Mode", checked: settings.showStatusLanguage, onClick: () => updateSettings({ showStatusLanguage: !settings.showStatusLanguage }) },
    { kind: "item", label: "WakaTime", checked: settings.showStatusWakatime, onClick: () => updateSettings({ showStatusWakatime: !settings.showStatusWakatime }) },
  ];

  return (
    <>
      <footer
        data-tour="status"
        onContextMenu={(e) => {
          e.preventDefault();
          setCtxMenu({ x: e.clientX, y: e.clientY });
        }}
        className="glass-statusbar h-[22px] shrink-0 border-t flex items-center justify-between text-[11.5px] leading-none tabular-nums overflow-hidden select-none z-30"
        style={{
          color: "var(--bg-statusbar-text)",
        }}
      >
        {/* Left status items */}
        <div className="flex items-center h-full min-w-0">
          {/* Remote / Window indicator */}
          <button
            type="button"
            onClick={() => useLayoutStore.getState().setPanelTab("debug")}
            title={
              remoteStatus.connected
                ? `Connected to ${remoteStatus.mode}: ${remoteStatus.target || "default"}`
                : "Open a Remote Window (WSL / SSH)"
            }
            className="h-full px-2.5 flex items-center justify-center gap-1 cursor-pointer transition-colors hover:bg-[var(--bg-active)] shrink-0 border-r"
            style={{
              background: "var(--accent-soft)",
              borderColor: "var(--border-subtle)",
              color: "var(--accent)",
            }}
          >
            <ArrowLeftRight className="w-3 h-3" strokeWidth={1.8} />
            {remoteStatus.connected && (
              <span className="text-[11px] font-medium max-w-28 truncate">
                {remoteStatus.mode.toUpperCase()}
              </span>
            )}
          </button>

          {/* Git Branch + Sync */}
          <button
            type="button"
            onClick={() => useLayoutStore.getState().selectPrimaryView("scm", true)}
            title="Source Control (Ctrl+Shift+G)"
            className="h-[16px] mx-1 px-1.5 rounded-[3px] flex items-center gap-1 hover:bg-[var(--bg-active)] cursor-pointer min-w-0 transition-colors"
            style={{
              background: "rgba(122, 162, 247, 0.1)",
              color: "var(--accent)",
            }}
          >
            <GitBranch className="w-3 h-3 shrink-0" strokeWidth={1.7} />
            <span className="truncate max-w-36">{branch}</span>
          </button>

          {gitIsRepo && (
            <button
              type="button"
              onClick={() => void handleSync()}
              title="Synchronize Changes (git fetch)"
              className="h-full px-1.5 flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
            >
              <RefreshCw
                className={`w-3 h-3 ${syncing ? "animate-spin" : ""}`}
                strokeWidth={1.7}
              />
            </button>
          )}

          {/* Problems: Errors & Warnings */}
          <button
            type="button"
            onClick={() => {
              useLayoutStore.getState().setPanelTab("problems");
              void useIdeStore.getState().runEslintScan();
            }}
            title="Problems (Ctrl+Shift+M)"
            className="h-full px-2 flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          >
            <span className="flex items-center gap-0.5">
              <XCircle className="w-3 h-3" strokeWidth={1.7} style={{ color: errorCount > 0 ? "var(--sem-negative)" : undefined }} />
              <span>{errorCount}</span>
            </span>
            <span className="flex items-center gap-0.5">
              <AlertTriangle className="w-3 h-3" strokeWidth={1.7} style={{ color: warningCount > 0 ? "var(--sem-warning)" : undefined }} />
              <span>{warningCount}</span>
            </span>
          </button>

          {/* Workspace Trust */}
          {settings.showStatusTrust && activeProject && (
            <button
              type="button"
              onClick={() =>
                isTrusted
                  ? restrictWorkspace(activeProject.path)
                  : trustWorkspace(activeProject.path)
              }
              title={isTrusted ? "Workspace is Trusted (click to restrict)" : "Restricted Mode (click to trust)"}
              className="h-full px-2 hidden sm:flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
            >
              {isTrusted ? (
                <ShieldCheck className="w-3 h-3" style={{ color: "var(--sem-positive)" }} strokeWidth={1.8} />
              ) : (
                <ShieldAlert className="w-3 h-3" style={{ color: "var(--sem-warning)" }} strokeWidth={1.8} />
              )}
              <span>{isTrusted ? "Trusted" : "Restricted"}</span>
            </button>
          )}

          {/* Live Collab */}
          {(collabConnected || collabHost?.active) && (
            <button
              type="button"
              onClick={() => useLayoutStore.getState().setPanelTab("collab")}
              title="Live Collab"
              className="h-full px-2 flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
            >
              <Users className="w-3 h-3" style={{ color: "var(--sem-positive)" }} strokeWidth={1.8} />
              <span>
                {collabHost?.active ? `Collab (${collabHost.roomCode})` : `Collab (${collabPeers.length})`}
              </span>
            </button>
          )}

          {/* Extension Host indicator */}
          {extHostStatus && extHostStatus.state !== "stopped" && (
            <button
              type="button"
              onClick={() => useLayoutStore.getState().selectPrimaryView("extensions", true)}
              title={`Extension Host (${extHostStatus.runtime ?? "js"})`}
              className="h-full px-2 hidden lg:flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  background:
                    extHostStatus.state === "ready"
                      ? "var(--sem-positive)"
                      : extHostStatus.state === "crashed"
                      ? "var(--sem-negative)"
                      : "var(--sem-warning)",
                }}
              />
              <span>{extHostStatus.runtime ?? "ext"} ({extHostStatus.activeExtensions.length})</span>
            </button>
          )}

          {/* Pending chord hint or transient message */}
          {pendingChordLabel ? (
            <span className="h-full px-2.5 flex items-center font-medium truncate" style={{ color: "var(--accent)" }}>
              ({pendingChordLabel}) was pressed. Waiting for second key of chord…
            </span>
          ) : statusMessage ? (
            <span className="h-full px-2.5 flex items-center truncate opacity-90">
              {statusMessage}
            </span>
          ) : activeExtProgress ? (
            <span className="h-full px-2 flex items-center gap-1 truncate max-w-48" style={{ color: "var(--accent)" }}>
              <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: "var(--accent)" }} />
              <span className="truncate">{activeExtProgress.message || activeExtProgress.title}</span>
            </span>
          ) : null}

          {extItemsList.slice(0, 3).map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={!item.command}
              onClick={() => {
                if (item.command) {
                  void sendNodeExtensionHost({ type: "execute-command", id: item.command, args: [] });
                }
              }}
              title={item.tooltip || item.text || item.id}
              className="h-full px-2 hidden xl:flex items-center hover:bg-[var(--bg-hover)] cursor-pointer disabled:cursor-default truncate max-w-36"
            >
              <span className="truncate">{(item.text || "").replace(/\$\([^)]+\)\s*/g, "")}</span>
            </button>
          ))}
        </div>

        {/* Right status items */}
        <div className="flex items-center h-full shrink-0 pr-1">
          {activeFileName && (
            <>
              <button
                type="button"
                onClick={() => commandRegistry.execute("workbench.action.gotoLine")}
                title="Go to Line/Column (Ctrl+G)"
                className="h-full px-2 flex items-center hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                Ln {cursorPos.line}, Col {cursorPos.col}
                {cursorPos.selected > 0 ? ` (${cursorPos.selected} selected)` : ""}
              </button>

              {settings.showStatusIndentation && (
                <button
                  type="button"
                  onClick={() => {
                    toggleTabSize();
                    updateSettings({ tabSize: tabSize === 2 ? 4 : 2 });
                  }}
                  title="Select Indentation"
                  className="h-full px-2 hidden sm:flex items-center hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  Spaces: {tabSize}
                </button>
              )}

              {settings.showStatusEncoding && (
                <button
                  type="button"
                  onClick={() => setStatusMessage("Encoding: UTF-8")}
                  title="File Encoding"
                  className="h-full px-2 hidden md:flex items-center hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  UTF-8
                </button>
              )}

              {settings.showStatusEol && (
                <button
                  type="button"
                  onClick={() => updateSettings({ eol: settings.eol === "LF" ? "CRLF" : "LF" })}
                  title="Toggle End of Line Sequence"
                  className="h-full px-2 hidden md:flex items-center hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  {settings.eol}
                </button>
              )}

              {settings.showStatusLanguage && (
                <button
                  type="button"
                  onClick={() => commandRegistry.execute("workbench.action.showCommands")}
                  title="Language Mode"
                  className="h-full px-2 flex items-center hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  {detectLanguageLabel(activeFileName)}
                </button>
              )}

              <button
                type="button"
                onClick={() => commandRegistry.execute("editor.action.formatDocument")}
                title="Format Document (Shift+Alt+F)"
                className="h-full px-2 hidden lg:flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Braces className="w-3 h-3" strokeWidth={1.7} />
                <span>Prettier</span>
              </button>
            </>
          )}

          {settings.showStatusWakatime && (
            <button
              type="button"
              onClick={() => {
                useLayoutStore.getState().setSettingsCategory("wakatime");
                commandRegistry.execute("workbench.action.openSettings");
              }}
              title={wakaConfigured ? "WakaTime active" : "Configure WakaTime"}
              className="h-full px-2 hidden xl:flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Clock className="w-3 h-3" strokeWidth={1.7} style={{ color: wakaConfigured ? "var(--accent)" : undefined }} />
              <span>{wakaText ?? (wakaConfigured ? "WakaTime" : "0m")}</span>
            </button>
          )}

          {/* Notifications Bell */}
          <button
            type="button"
            onClick={() => setNotifOpen(!notifOpen)}
            title="Notifications"
            aria-label="Notifications"
            className="relative h-full px-2 flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Bell className="w-3 h-3" strokeWidth={1.7} />
            {unreadCount > 0 && (
              <span
                className="absolute top-[4px] right-[5px] w-1.5 h-1.5 rounded-full"
                style={{ background: "var(--accent)" }}
              />
            )}
          </button>
        </div>
      </footer>

      {/* Notification Center Popover */}
      {notifOpen && (
        <div
          className="glass-overlay vscode-menu-enter fixed bottom-[26px] right-2 z-[75] w-[360px] max-w-[calc(100vw-16px)] max-h-[380px] rounded-[6px] flex flex-col overflow-hidden"
        >
          <div
            className="h-[32px] px-3 border-b flex items-center justify-between text-[11px] uppercase tracking-[0.06em]"
            style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
          >
            <span>
              {notifications.length === 0 ? "No New Notifications" : `Notifications (${notifications.length})`}
            </span>
            <div className="flex items-center gap-1">
              {notifications.length > 0 && (
                <button
                  type="button"
                  onClick={clearNotifications}
                  title="Clear All"
                  className="w-6 h-6 rounded-[3px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setNotifOpen(false)}
                title="Hide Notifications"
                className="w-6 h-6 rounded-[3px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.6} />
              </button>
            </div>
          </div>

          <div className="overflow-y-auto divide-y" style={{ borderColor: "var(--border-subtle)" }}>
            {notifications.length === 0 ? (
              <div className="py-8 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
                You&apos;re all caught up.
              </div>
            ) : (
              notifications.map((n) => (
                <div key={n.id} className="px-3 py-2 text-[12px] space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium truncate" style={{ color: "var(--text-primary)" }}>
                      {n.title}
                    </span>
                    <span className="text-[10.5px] shrink-0" style={{ color: "var(--text-muted)" }}>
                      {n.timestamp}
                    </span>
                  </div>
                  <div className="text-[11.5px] break-words" style={{ color: "var(--text-secondary)" }}>
                    {n.message}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={contextItems}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </>
  );
}
