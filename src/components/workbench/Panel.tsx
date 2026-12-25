import { lazy, memo, Suspense, useEffect, useRef, useState, type ComponentProps } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Columns2,
  Copy,
  Play,
  Plus,
  RefreshCw,
  Square,
  StepForward,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { useLayoutStore, type PanelTabId, type ShellProfileId } from "../../core/layoutStore";
import { collabClient } from "../../lib/collabClient";
import { useIdeStore } from "../../store/useIdeStore";
import {
  connectRemoteHost,
  listRemoteDir,
  sendDapAction,
  startDebugSession,
  stopDebugSession,
} from "../../vscode/cmPluginBridge";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";

const TerminalTab = lazy(() => import("../TerminalTab").then(m => ({ default: m.TerminalTab })));

// Once opened, keep the shell alive when switching panel tabs.
const TerminalSlot = memo(function TerminalSlot(props: ComponentProps<typeof TerminalTab>) {
  const [opened, setOpened] = useState(props.active);
  useEffect(() => {
    if (props.active) setOpened(true);
  }, [props.active]);
  if (!opened && !props.active) return null;
  return <Suspense fallback={null}><TerminalTab {...props} /></Suspense>;
});

const SHELL_PROFILES: Array<{ id: ShellProfileId; label: string }> = [
  { id: "powershell.exe", label: "Windows PowerShell" },
  { id: "pwsh.exe", label: "PowerShell 7 (pwsh)" },
  { id: "cmd.exe", label: "Command Prompt (cmd)" },
  { id: "bash", label: "Bash" },
  { id: "zsh", label: "Zsh" },
  { id: "sh", label: "POSIX sh" },
];

export function Panel({ onOpenFile }: { onOpenFile: (path: string, name?: string) => void }) {
  const panelTab = useLayoutStore((s) => s.panelTab);
  const panelMaximized = useLayoutStore((s) => s.panelMaximized);
  const setPanelTab = useLayoutStore((s) => s.setPanelTab);
  const setPanelOpen = useLayoutStore((s) => s.setPanelOpen);
  const setPanelMaximized = useLayoutStore((s) => s.setPanelMaximized);
  const splitTerminalIds = useLayoutStore((s) => s.splitTerminalIds);
  const setSplitTerminalIds = useLayoutStore((s) => s.setSplitTerminalIds);
  const terminalShells = useLayoutStore((s) => s.terminalShells);
  const setTerminalShell = useLayoutStore((s) => s.setTerminalShell);
  const defaultShell = useLayoutStore((s) => s.settings.defaultShell);

  const projectPath = useIdeStore(
    (s) => s.projects.find((p) => p.id === s.activeProjectId)?.path ?? ""
  );
  const isLightTheme = useIdeStore((s) => s.appearance.isLightTheme);
  const accentColor = useIdeStore((s) => s.appearance.accentColor);
  const terminalTabs = useIdeStore((s) => s.terminalTabs);
  const activeTerminalId = useIdeStore((s) => s.activeTerminalId);
  const queuedCommand = useIdeStore((s) => s.queuedCommand);
  const diagnostics = useIdeStore((s) => s.diagnostics);
  const lintLoading = useIdeStore((s) => s.lintLoading);
  const lintError = useIdeStore((s) => s.lintError);
  const extOutputChannels = useIdeStore((s) => s.extOutputChannels);
  const debugSession = useIdeStore((s) => s.debugSession);
  const debugOutput = useIdeStore((s) => s.debugOutput);
  const debugFrames = useIdeStore((s) => s.debugFrames);
  const clearDebugOutput = useIdeStore((s) => s.clearDebugOutput);
  const remoteStatus = useIdeStore((s) => s.remoteStatus);
  const remoteDir = useIdeStore((s) => s.remoteDir);
  const collabHost = useIdeStore((s) => s.collabHost);
  const collabConnected = useIdeStore((s) => s.collabConnected);
  const collabPeers = useIdeStore((s) => s.collabPeers);
  const collabChat = useIdeStore((s) => s.collabChat);
  const hostCollabSession = useIdeStore((s) => s.hostCollabSession);
  const stopCollabSession = useIdeStore((s) => s.stopCollabSession);
  const joinCollabSession = useIdeStore((s) => s.joinCollabSession);
  const leaveCollabSession = useIdeStore((s) => s.leaveCollabSession);

  const addTerminal = useIdeStore((s) => s.addTerminal);
  const selectTerminal = useIdeStore((s) => s.selectTerminal);
  const closeTerminal = useIdeStore((s) => s.closeTerminal);
  const setPtyId = useIdeStore((s) => s.setPtyId);
  const consumeQueuedCommand = useIdeStore((s) => s.consumeQueuedCommand);
  const runEslintScan = useIdeStore((s) => s.runEslintScan);

  const [shellMenuOpen, setShellMenuOpen] = useState(false);
  const [selectedOutput, setSelectedOutput] = useState("");
  const [severityFilter, setSeverityFilter] = useState<"all" | "errors">("all");
  const [remoteMode, setRemoteMode] = useState<"wsl" | "ssh">("wsl");
  const [remoteTarget, setRemoteTarget] = useState("");
  const [collabName, setCollabName] = useState("Dev");
  const [joinUrl, setJoinUrl] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [chatText, setChatText] = useState("");
  const [tabCtx, setTabCtx] = useState<{ x: number; y: number } | null>(null);
  const shellMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!shellMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (shellMenuRef.current && !shellMenuRef.current.contains(e.target as Node)) {
        setShellMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [shellMenuOpen]);

  const errorCount = diagnostics.filter((d) => d.severity === 2).length;
  const warningCount = diagnostics.filter((d) => d.severity !== 2).length;
  const filteredDiagnostics =
    severityFilter === "errors" ? diagnostics.filter((d) => d.severity === 2) : diagnostics;

  const outputChannelNames = Object.keys(extOutputChannels);
  const activeOutputName = outputChannelNames.includes(selectedOutput)
    ? selectedOutput
    : outputChannelNames[0] ?? "";

  const spawnTerminalWithShell = (shell?: ShellProfileId) => {
    addTerminal();
    window.setTimeout(() => {
      const latest = useIdeStore.getState().activeTerminalId;
      if (shell) setTerminalShell(latest, shell);
      const label = SHELL_PROFILES.find((s) => s.id === (shell ?? defaultShell))?.label.split(" ")[0] ?? "Shell";
      useIdeStore.setState((state) => ({
        terminalTabs: state.terminalTabs.map((t) =>
          t.id === latest ? { ...t, title: `${label} ${state.terminalTabs.length}` } : t
        ),
      }));
    }, 0);
    setShellMenuOpen(false);
  };

  const handleSplitTerminal = () => {
    addTerminal();
    window.setTimeout(() => {
      const latest = useIdeStore.getState().activeTerminalId;
      setSplitTerminalIds([latest]);
    }, 0);
  };

  const headerTabs: Array<{ id: PanelTabId; label: string; badge?: React.ReactNode }> = [
    {
      id: "problems",
      label: "PROBLEMS",
      badge: (
        <span className="flex items-center gap-1 text-[10.5px] tabular-nums ml-1 opacity-85">
          {errorCount > 0 && <span style={{ color: "var(--sem-negative)" }}>{errorCount}</span>}
          {warningCount > 0 && <span style={{ color: "var(--sem-warning)" }}>{warningCount}</span>}
          {errorCount === 0 && warningCount === 0 && <span style={{ color: "var(--text-muted)" }}>0</span>}
        </span>
      ),
    },
    { id: "output", label: "OUTPUT" },
    { id: "debug", label: "DEBUG CONSOLE" },
    { id: "terminal", label: "TERMINAL" },
    {
      id: "collab",
      label: collabConnected ? `COLLAB (${collabPeers.length})` : "COLLAB",
    },
  ];

  const tabCtxItems: ContextMenuEntry[] = [
    { kind: "item", label: panelMaximized ? "Restore Panel Size" : "Maximize Panel Size", onClick: () => setPanelMaximized(!panelMaximized) },
    { kind: "item", label: "Hide Panel", onClick: () => setPanelOpen(false) },
  ];

  return (
    <section
      data-tour="terminal"
      style={{
        height: "100%",
      }}
      className="glass-panel w-full shrink-0 border-t flex flex-col overflow-hidden select-none"
    >
      {/* Panel Header */}
      <div
        className="h-[35px] px-2 border-b flex items-center justify-between gap-2 shrink-0"
        style={{ borderColor: "var(--border-subtle)" }}
        onContextMenu={(e) => {
          e.preventDefault();
          setTabCtx({ x: e.clientX, y: e.clientY });
        }}
      >
        <div className="flex items-center h-full gap-4 pl-2 min-w-0 overflow-x-auto no-scrollbar">
          {headerTabs.map((t) => {
            const active = panelTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setPanelTab(t.id)}
                className="relative h-full flex items-center text-[11px] tracking-[0.06em] uppercase whitespace-nowrap cursor-pointer transition-colors hover:text-[var(--text-primary)] shrink-0"
                style={{ color: active ? "var(--text-primary)" : "var(--text-muted)" }}
              >
                <span>{t.label}</span>
                {t.badge}
                {active && (
                  <span
                    aria-hidden
                    className="absolute left-0 right-0 bottom-0 h-[1.5px]"
                    style={{ background: "var(--accent)" }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Right Panel Actions */}
        <div className="flex items-center gap-1 shrink-0">
          {panelTab === "terminal" && (
            <div ref={shellMenuRef} className="relative flex items-center gap-0.5">
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => spawnTerminalWithShell(defaultShell)}
                  title="New Terminal (Ctrl+Shift+`)"
                  className="w-[22px] h-[22px] rounded-l-[3px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={1.7} />
                </button>
                <button
                  type="button"
                  onClick={() => setShellMenuOpen((v) => !v)}
                  title="Select Terminal Profile"
                  className="w-[16px] h-[22px] rounded-r-[3px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <ChevronDown className="w-3 h-3" strokeWidth={1.7} />
                </button>
              </div>

              <button
                type="button"
                onClick={handleSplitTerminal}
                title="Split Terminal"
                className="w-[22px] h-[22px] rounded-[3px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ color: "var(--text-secondary)" }}
              >
                <Columns2 className="w-3.5 h-3.5" strokeWidth={1.6} />
              </button>

              {terminalTabs.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    closeTerminal(activeTerminalId);
                    setSplitTerminalIds(splitTerminalIds.filter((id) => id !== activeTerminalId));
                  }}
                  title="Kill Terminal"
                  className="w-[22px] h-[22px] rounded-[3px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                </button>
              )}

              {shellMenuOpen && (
                <div
                  className="glass-overlay vscode-menu-enter absolute right-0 top-[26px] min-w-[210px] rounded-[6px] py-1 z-[90]"
                >
                  {SHELL_PROFILES.map((sh) => (
                    <button
                      key={sh.id}
                      type="button"
                      onClick={() => spawnTerminalWithShell(sh.id)}
                      className="w-full h-[24px] px-2.5 flex items-center justify-between text-[12px] hover:bg-[var(--accent)] hover:text-white cursor-pointer text-left"
                      style={{ color: "var(--text-primary)" }}
                    >
                      <span>{sh.label}</span>
                      {sh.id === defaultShell && <span className="text-[10px] opacity-70">Default</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {panelTab === "problems" && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setSeverityFilter((f) => (f === "all" ? "errors" : "all"))}
                className="h-[22px] px-2 rounded-[3px] border text-[11px] hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
              >
                {severityFilter === "all" ? "All" : "Errors Only"}
              </button>
              <button
                type="button"
                onClick={() => void runEslintScan()}
                disabled={lintLoading}
                className="h-[22px] px-2 rounded-[3px] border text-[11px] flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50"
                style={{ borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
              >
                <RefreshCw className={`w-3 h-3 ${lintLoading ? "animate-spin" : ""}`} />
                <span>{lintLoading ? "Scanning…" : "Scan"}</span>
              </button>
            </div>
          )}

          {panelTab === "debug" && debugOutput.length > 0 && (
            <button
              type="button"
              onClick={clearDebugOutput}
              title="Clear Console"
              className="w-[22px] h-[22px] rounded-[3px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{ color: "var(--text-muted)" }}
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
            </button>
          )}

          <button
            type="button"
            onClick={() => setPanelMaximized(!panelMaximized)}
            title={panelMaximized ? "Restore Panel Size" : "Maximize Panel Size"}
            className="w-[22px] h-[22px] rounded-[3px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ color: "var(--text-secondary)" }}
          >
            {panelMaximized ? (
              <ChevronDown className="w-4 h-4" strokeWidth={1.6} />
            ) : (
              <ChevronUp className="w-4 h-4" strokeWidth={1.6} />
            )}
          </button>

          <button
            type="button"
            onClick={() => setPanelOpen(false)}
            title="Close Panel (Ctrl+J)"
            className="w-[22px] h-[22px] rounded-[3px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ color: "var(--text-secondary)" }}
          >
            <X className="w-4 h-4" strokeWidth={1.6} />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-hidden relative flex">
        {/* TERMINAL */}
        <div className={panelTab === "terminal" ? "flex-1 min-w-0 flex overflow-hidden" : "hidden"}>
          <div className="flex-1 min-w-0 flex overflow-hidden">
            {terminalTabs.map((tab) => {
              const isSecondarySplit = splitTerminalIds.includes(tab.id) && tab.id !== activeTerminalId;
              const isVisible = panelTab === "terminal" && (tab.id === activeTerminalId || isSecondarySplit);
              return (
                <div
                  key={tab.id}
                  style={{ display: isVisible ? "flex" : "none" }}
                  className={[
                    "flex-1 min-w-0 h-full overflow-hidden",
                    isSecondarySplit ? "border-l" : "",
                  ].join(" ")}
                >
                  <TerminalSlot
                    key={JSON.stringify([projectPath, terminalShells[tab.id] ?? defaultShell])}
                    tabId={tab.id}
                    cwd={projectPath}
                    shell={terminalShells[tab.id] ?? defaultShell}
                    active={isVisible}
                    isLightTheme={isLightTheme}
                    accentColor={accentColor}
                    queuedCommand={tab.id === activeTerminalId ? queuedCommand : null}
                    onConsumeQueuedCommand={consumeQueuedCommand}
                    onPtySpawned={setPtyId}
                  />
                </div>
              );
            })}
          </div>

          {/* VS Code right-side terminal tab list */}
          <div
            className="w-[160px] shrink-0 border-l overflow-y-auto py-1 hidden sm:block"
            style={{ borderColor: "var(--border-subtle)", background: "rgba(0, 0, 0, 0.14)" }}
          >
            {terminalTabs.map((tab) => {
              const active = tab.id === activeTerminalId;
              return (
                <div
                  key={tab.id}
                  onClick={() => selectTerminal(tab.id)}
                  className="group h-[22px] px-2 flex items-center justify-between gap-1 text-[12px] cursor-pointer hover:bg-[var(--bg-hover)]"
                  style={{
                    background: active ? "var(--bg-selection)" : undefined,
                    color: active ? "var(--text-primary)" : "var(--text-secondary)",
                  }}
                >
                  <span className="truncate">{tab.title}</span>
                  {terminalTabs.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTerminal(tab.id);
                        setSplitTerminalIds(splitTerminalIds.filter((id) => id !== tab.id));
                      }}
                      className="opacity-0 group-hover:opacity-100 hover:text-white cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* PROBLEMS */}
        {panelTab === "problems" && (
          <div className="flex-1 overflow-y-auto py-1 select-text">
            {lintError && (
              <div className="mx-3 my-2 p-2 rounded-[3px] border text-[12px]" style={{ borderColor: "var(--sem-warning)", color: "var(--sem-warning)" }}>
                {lintError}
              </div>
            )}
            {!lintError && filteredDiagnostics.length === 0 && (
              <div className="h-full flex items-center justify-center text-[12px]" style={{ color: "var(--text-muted)" }}>
                No problems have been detected in the workspace.
              </div>
            )}
            {filteredDiagnostics.map((d, idx) => (
              <button
                key={`${d.filePath}-${d.line}-${idx}`}
                type="button"
                onClick={() => onOpenFile(d.filePath)}
                className="w-full h-[24px] px-3 flex items-center justify-between gap-3 text-[12px] hover:bg-[var(--bg-hover)] cursor-pointer text-left"
              >
                <span className="flex items-center gap-2 min-w-0">
                  {d.severity === 2 ? (
                    <XCircle className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--sem-negative)" }} />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--sem-warning)" }} />
                  )}
                  <span className="truncate" style={{ color: "var(--text-primary)" }}>{d.message}</span>
                  {d.ruleId && (
                    <span className="text-[11px] shrink-0" style={{ color: "var(--text-muted)" }}>
                      {d.ruleId}
                    </span>
                  )}
                </span>
                <span className="mono-font text-[11px] shrink-0" style={{ color: "var(--text-muted)" }}>
                  {d.filePath.split(/[\\/]/).pop()} [{d.line}, {d.column}]
                </span>
              </button>
            ))}
          </div>
        )}

        {/* OUTPUT */}
        {panelTab === "output" && (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden select-text">
            <div className="px-3 py-1.5 border-b flex items-center gap-2" style={{ borderColor: "var(--border-subtle)" }}>
              <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>Channel:</span>
              {outputChannelNames.length > 0 ? (
                <select
                  value={activeOutputName}
                  onChange={(e) => setSelectedOutput(e.target.value)}
                  className="h-[22px] px-1.5 rounded-[2px] border text-[11.5px] outline-none"
                  style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
                >
                  {outputChannelNames.map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              ) : (
                <span className="text-[11.5px]" style={{ color: "var(--text-secondary)" }}>MCode Log</span>
              )}
            </div>
            <pre className="flex-1 overflow-auto p-3 mono-font text-[11.5px] leading-[1.5] whitespace-pre-wrap" style={{ color: "var(--text-secondary)" }}>
              {activeOutputName ? extOutputChannels[activeOutputName] : "No extension output yet."}
            </pre>
          </div>
        )}

        {/* DEBUG CONSOLE & REMOTE */}
        {panelTab === "debug" && (
          <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x overflow-hidden select-text" style={{ borderColor: "var(--border-subtle)" }}>
            <div className="flex flex-col min-h-0 p-2 gap-1.5">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="font-medium" style={{ color: "var(--text-primary)" }}>
                  Debug Console {debugSession ? `· ${debugSession.name}` : ""}
                </span>
                <div className="flex items-center gap-1">
                  {!debugSession ? (
                    <button
                      type="button"
                      onClick={() => startDebugSession({ type: "node", name: "Launch Node", request: "launch", cwd: projectPath })}
                      className="h-[22px] px-2 rounded-[2px] border text-[11px] flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer"
                      style={{ borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
                    >
                      <Play className="w-3 h-3" /> Start
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => sendDapAction("continue", { threadId: debugSession.pausedThreadId ?? 1 })}
                        className="h-[22px] px-1.5 rounded-[2px] border cursor-pointer"
                        style={{ borderColor: "var(--border-strong)" }}
                      >
                        <Play className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => sendDapAction("next", { threadId: debugSession.pausedThreadId ?? 1 })}
                        className="h-[22px] px-1.5 rounded-[2px] border cursor-pointer"
                        style={{ borderColor: "var(--border-strong)" }}
                      >
                        <StepForward className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => stopDebugSession()}
                        className="h-[22px] px-1.5 rounded-[2px] border cursor-pointer"
                        style={{ borderColor: "var(--border-strong)", color: "var(--sem-negative)" }}
                      >
                        <Square className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </div>
              </div>
              <pre
                className="flex-1 overflow-auto p-2 rounded-[4px] border mono-font text-[11.5px] whitespace-pre-wrap"
                style={{ background: "var(--bg-input)", borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
              >
                {debugOutput.length > 0
                  ? debugOutput.join("\n")
                  : `Ready. ${debugFrames.length > 0 ? `Top frame: ${debugFrames[0].name}:${debugFrames[0].line}` : "Start a debug session from Run and Debug."}`}
              </pre>
            </div>

            <div className="flex flex-col min-h-0 p-2 gap-1.5">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="font-medium" style={{ color: "var(--text-primary)" }}>Remote (WSL / SSH)</span>
                <span className="mono-font text-[11px]" style={{ color: remoteStatus.connected ? "var(--sem-positive)" : "var(--text-muted)" }}>
                  {remoteStatus.connected ? `${remoteStatus.mode}: ${remoteStatus.target || "default"}` : "Local"}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  value={remoteMode}
                  onChange={(e) => setRemoteMode(e.target.value as "wsl" | "ssh")}
                  className="h-[24px] px-1.5 rounded-[2px] border text-[11.5px] outline-none"
                  style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
                >
                  <option value="wsl">WSL</option>
                  <option value="ssh">SSH</option>
                </select>
                <input
                  value={remoteTarget}
                  onChange={(e) => setRemoteTarget(e.target.value)}
                  placeholder={remoteMode === "wsl" ? "Ubuntu (optional)" : "user@host"}
                  className="flex-1 h-[24px] px-2 rounded-[2px] border text-[11.5px] mono-font outline-none"
                  style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
                />
                <button
                  type="button"
                  onClick={() =>
                    remoteStatus.connected
                      ? connectRemoteHost("local", "")
                      : connectRemoteHost(remoteMode, remoteTarget)
                  }
                  className="h-[24px] px-2.5 rounded-[2px] border text-[11.5px] hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{ borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
                >
                  {remoteStatus.connected ? "Disconnect" : "Connect"}
                </button>
              </div>
              <div
                className="flex-1 overflow-auto p-2 rounded-[4px] border mono-font text-[11px]"
                style={{ background: "var(--bg-input)", borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
              >
                {!remoteStatus.connected
                  ? "Connect to a WSL distribution or SSH host to browse remote files."
                  : remoteDir?.entries.length
                  ? remoteDir.entries.slice(0, 40).map((ent) => (
                      <button
                        key={ent.name}
                        type="button"
                        onClick={() => {
                          if (ent.isDir) {
                            listRemoteDir(remoteDir.dir === "~" ? `~/${ent.name}` : `${remoteDir.dir}/${ent.name}`);
                          }
                        }}
                        className="w-full text-left px-1 py-0.5 hover:bg-[var(--bg-hover)] cursor-pointer truncate"
                      >
                        {ent.isDir ? "▸ " : "  "}{ent.name}
                      </button>
                    ))
                  : remoteStatus.info || "Connected."}
              </div>
            </div>
          </div>
        )}

        {/* COLLAB */}
        {panelTab === "collab" && (
          <div className="flex-1 min-h-0 p-3 grid grid-cols-1 md:grid-cols-2 gap-3 overflow-y-auto select-text text-[12px]">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium">Live Collab (Host / Join)</span>
                <span className="mono-font text-[11px]" style={{ color: collabConnected ? "var(--sem-positive)" : "var(--text-muted)" }}>
                  {collabHost?.active ? `Hosting :${collabHost.port}` : collabConnected ? "Connected" : "Offline"}
                </span>
              </div>
              {!collabHost?.active ? (
                <div className="space-y-1.5">
                  <div className="flex gap-1.5">
                    <input
                      value={collabName}
                      onChange={(e) => setCollabName(e.target.value)}
                      placeholder="Your name"
                      className="h-[26px] w-28 px-2 rounded-[2px] border text-[11.5px] outline-none"
                      style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
                    />
                    <button
                      type="button"
                      onClick={() => void hostCollabSession(collabName)}
                      className="h-[26px] px-3 rounded-[2px] text-[11.5px] font-medium cursor-pointer"
                      style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                    >
                      Host Session
                    </button>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      value={joinUrl}
                      onChange={(e) => setJoinUrl(e.target.value)}
                      placeholder="ws://host:port"
                      className="flex-1 h-[26px] px-2 rounded-[2px] border text-[11.5px] mono-font outline-none"
                      style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
                    />
                    <input
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value)}
                      placeholder="CODE"
                      className="w-20 h-[26px] px-2 rounded-[2px] border text-[11.5px] mono-font uppercase outline-none"
                      style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        collabConnected
                          ? leaveCollabSession()
                          : joinCollabSession(joinUrl, joinCode, collabName)
                      }
                      className="h-[26px] px-2.5 rounded-[2px] border text-[11.5px] hover:bg-[var(--bg-hover)] cursor-pointer"
                      style={{ borderColor: "var(--border-strong)" }}
                    >
                      {collabConnected ? "Leave" : "Join"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5 mono-font text-[11.5px]">
                  <div className="flex items-center justify-between">
                    <span>Room: <strong>{collabHost.roomCode}</strong></span>
                    <button
                      type="button"
                      onClick={() => void stopCollabSession()}
                      className="h-[22px] px-2 rounded-[2px] border cursor-pointer"
                      style={{ borderColor: "var(--border-strong)", color: "var(--sem-negative)" }}
                    >
                      Stop
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="truncate flex-1" style={{ color: "var(--text-muted)" }}>
                      {collabHost.publicUrl || collabHost.lanUrl || collabHost.localUrl}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const url = collabHost.publicUrl || collabHost.lanUrl || collabHost.localUrl;
                        void navigator.clipboard?.writeText(`${url} | Code: ${collabHost.roomCode}`);
                      }}
                      className="h-[22px] px-2 rounded-[2px] border flex items-center gap-1 cursor-pointer"
                      style={{ borderColor: "var(--border-strong)" }}
                    >
                      <Copy className="w-3 h-3" /> Copy
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="font-medium">Peers ({collabPeers.length}) & Chat</div>
              <div
                className="flex-1 min-h-[60px] max-h-[110px] overflow-y-auto p-2 rounded-[4px] border text-[11.5px] space-y-1"
                style={{ background: "var(--bg-input)", borderColor: "var(--border-subtle)" }}
              >
                {collabChat.length === 0 ? (
                  <span style={{ color: "var(--text-muted)" }}>Live edits sync across peers.</span>
                ) : (
                  collabChat.map((c, idx) => (
                    <div key={idx}>
                      <span className="font-medium" style={{ color: "var(--accent)" }}>{c.sender}: </span>
                      <span>{c.text}</span>
                    </div>
                  ))
                )}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!chatText.trim()) return;
                  collabClient.sendChat(chatText);
                  useIdeStore.setState((s) => ({
                    collabChat: [...s.collabChat.slice(-100), { sender: collabName || "You", text: chatText.trim() }],
                  }));
                  setChatText("");
                }}
                className="flex gap-1.5"
              >
                <input
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  placeholder="Message peers…"
                  className="flex-1 h-[24px] px-2 rounded-[2px] border text-[11.5px] outline-none"
                  style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
                />
                <button
                  type="submit"
                  className="h-[24px] px-2.5 rounded-[2px] border text-[11.5px] hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{ borderColor: "var(--border-strong)" }}
                >
                  Send
                </button>
              </form>
            </div>
          </div>
        )}
      </div>

      {tabCtx && (
        <ContextMenu x={tabCtx.x} y={tabCtx.y} items={tabCtxItems} onClose={() => setTabCtx(null)} />
      )}
    </section>
  );
}
