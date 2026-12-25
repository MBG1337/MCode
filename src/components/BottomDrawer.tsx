import { useState } from "react";
import {
  AlertTriangle,
  Bug,
  Copy,
  Globe,
  Play,
  Plus,
  RefreshCw,
  Square,
  StepForward,
  TerminalSquare,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { collabClient } from "../lib/collabClient";
import { useIdeStore } from "../store/useIdeStore";
import type { BottomTabId } from "../types/workspace";
import {
  connectRemoteHost,
  listRemoteDir,
  sendDapAction,
  startDebugSession,
  stopDebugSession,
} from "../vscode/cmPluginBridge";
import { TerminalTab } from "./TerminalTab";

export interface TerminalSessionTab {
  id: string;
  title: string;
  ptyId?: string;
}

export function BottomDrawer() {
  const height = useIdeStore((s) => s.drawerHeight);
  const activeTab = useIdeStore((s) => s.bottomTab);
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
  const envInfo = useIdeStore((s) => s.envInfo);
  const extOutputChannels = useIdeStore((s) => s.extOutputChannels);
  const outputChannelNames = Object.keys(extOutputChannels);
  const [selectedOutput, setSelectedOutput] = useState("");
  const activeOutputName = outputChannelNames.includes(selectedOutput)
    ? selectedOutput
    : outputChannelNames[0] ?? "";
  const debugSession = useIdeStore((s) => s.debugSession);
  const debugOutput = useIdeStore((s) => s.debugOutput);
  const debugFrames = useIdeStore((s) => s.debugFrames);
  const breakpointsByFile = useIdeStore((s) => s.breakpointsByFile);
  const remoteStatus = useIdeStore((s) => s.remoteStatus);
  const remoteDir = useIdeStore((s) => s.remoteDir);
  const activeCenterTarget = useIdeStore((s) => s.activeCenterTarget);
  const collabHost = useIdeStore((s) => s.collabHost);
  const collabConnected = useIdeStore((s) => s.collabConnected);
  const collabPeers = useIdeStore((s) => s.collabPeers);
  const collabChat = useIdeStore((s) => s.collabChat);
  const hostCollabSession = useIdeStore((s) => s.hostCollabSession);
  const stopCollabSession = useIdeStore((s) => s.stopCollabSession);
  const joinCollabSession = useIdeStore((s) => s.joinCollabSession);
  const leaveCollabSession = useIdeStore((s) => s.leaveCollabSession);

  const setBottomTab = useIdeStore((s) => s.setBottomTab);
  const addTerminal = useIdeStore((s) => s.addTerminal);
  const selectTerminal = useIdeStore((s) => s.selectTerminal);
  const closeTerminal = useIdeStore((s) => s.closeTerminal);
  const setPtyId = useIdeStore((s) => s.setPtyId);
  const consumeQueuedCommand = useIdeStore((s) => s.consumeQueuedCommand);
  const runInTerminal = useIdeStore((s) => s.runInTerminal);
  const runEslintScan = useIdeStore((s) => s.runEslintScan);
  const openFile = useIdeStore((s) => s.openFile);
  const setBottomOpen = useIdeStore((s) => s.setBottomOpen);

  const [severityFilter, setSeverityFilter] = useState<"all" | "errors">("all");
  const [debugType, setDebugType] = useState("node");
  const [remoteMode, setRemoteMode] = useState<"wsl" | "ssh">("wsl");
  const [remoteTarget, setRemoteTarget] = useState("");
  const [collabName, setCollabName] = useState("Dev");
  const [joinUrl, setJoinUrl] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [chatText, setChatText] = useState("");

  const filteredDiagnostics =
    severityFilter === "errors"
      ? diagnostics.filter((d) => d.severity === 2)
      : diagnostics;

  return (
    <section
      data-tour="terminal"
      style={{ height }}
      className="shrink-0 mcode-region-recessed flex flex-col overflow-hidden"
    >
      {/* Drawer header */}
      <div
        className="h-10 px-2 border-b flex items-center justify-between gap-2 shrink-0"
        style={{ borderColor: "var(--line)" }}
      >
        <div className="flex items-center gap-1 tabular-nums">
          <DrawerTabBtn
            active={activeTab === "terminal"}
            onClick={() => setBottomTab("terminal")}
            icon={<TerminalSquare className="w-3.5 h-3.5" strokeWidth={1.5} />}
            label={`Terminal (${terminalTabs.length})`}
          />
          <DrawerTabBtn
            active={activeTab === "eslint"}
            onClick={() => setBottomTab("eslint")}
            icon={<AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.5} />}
            label={`ESLint (${diagnostics.length})`}
          />
          <DrawerTabBtn
            active={activeTab === "devtools"}
            onClick={() => setBottomTab("devtools")}
            icon={<Wrench className="w-3.5 h-3.5" strokeWidth={1.5} />}
            label="Tools"
          />
          <DrawerTabBtn
            active={activeTab === "debug"}
            onClick={() => setBottomTab("debug")}
            icon={<Bug className="w-3.5 h-3.5" strokeWidth={1.5} />}
            label={debugSession ? `Debug (${debugSession.name})` : "Debug & Remote"}
          />
          <DrawerTabBtn
            active={activeTab === "collab"}
            onClick={() => setBottomTab("collab")}
            icon={<Users className="w-3.5 h-3.5" strokeWidth={1.5} />}
            label={collabConnected ? `Collab (${collabPeers.length})` : "Collab"}
          />
        </div>

        <div className="flex items-center gap-2">
          {activeTab === "terminal" && (
            <div className="flex items-center gap-1 overflow-x-auto">
              {terminalTabs.map((tab) => {
                const active = tab.id === activeTerminalId;
                return (
                  <div
                    key={tab.id}
                    onClick={() => selectTerminal(tab.id)}
                    className="h-7 flex items-center gap-2 px-2.5 rounded-lg text-[12px] cursor-pointer hover:bg-[var(--hover)]"
                    style={{
                      background: active ? "var(--pressed)" : "transparent",
                      color: active ? "var(--text-primary)" : "var(--text-muted)",
                      boxShadow: active ? "inset 0 0 0 1px var(--line)" : "none",
                    }}
                  >
                    <span>{tab.title}</span>
                    {terminalTabs.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          closeTerminal(tab.id);
                        }}
                        className="hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                    )}
                  </div>
                );
              })}
              <button
                type="button"
                onClick={addTerminal}
                title="New terminal"
                className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--hover)] transition-colors cursor-pointer"
                style={{ color: "var(--text-muted)" }}
              >
                <Plus className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
          )}

          {activeTab === "eslint" && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSeverityFilter((f) => (f === "all" ? "errors" : "all"))}
                className="h-7 px-2 rounded-md text-[12px] border transition-colors cursor-pointer"
                style={{ borderColor: "var(--line)", color: "var(--text-muted)" }}
              >
                {severityFilter === "all" ? "All" : "Errors only"}
              </button>
              <button
                type="button"
                onClick={() => void runEslintScan()}
                disabled={lintLoading}
                className="h-7 flex items-center gap-1 px-2 rounded-md text-[12px] border hover:bg-[var(--hover)] transition-colors cursor-pointer"
                style={{ borderColor: "var(--line)", color: "var(--text-primary)" }}
              >
                <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>{lintLoading ? "Scanning" : "Run ESLint"}</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setBottomOpen(false)}
            title="Close panel"
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--hover)] transition-colors cursor-pointer"
            style={{ color: "var(--text-muted)" }}
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-hidden relative">
        <div className={activeTab === "terminal" ? "w-full h-full" : "hidden"}>
          {terminalTabs.map((tab) => (
            <TerminalTab
              key={tab.id}
              tabId={tab.id}
              cwd={projectPath}
              active={activeTab === "terminal" && tab.id === activeTerminalId}
              isLightTheme={isLightTheme}
              accentColor={accentColor}
              queuedCommand={tab.id === activeTerminalId ? queuedCommand : null}
              onConsumeQueuedCommand={consumeQueuedCommand}
              onPtySpawned={setPtyId}
            />
          ))}
        </div>

        {activeTab === "eslint" && (
          <div className="h-full overflow-y-auto p-3 space-y-1 text-[13px] select-text">
            {lintError && (
              <div
                className="p-3 rounded-md border text-[12px]"
                style={{
                  borderColor: "var(--accent-border)",
                  background: "var(--surface-card)",
                  color: "var(--sem-warning)",
                }}
              >
                {lintError}
              </div>
            )}
            {!lintError && filteredDiagnostics.length === 0 && (
              <div className="flex items-center gap-2 py-8 justify-center text-[13px]" style={{ color: "var(--text-muted)" }}>
                <span className="w-2 h-2 rounded-full" style={{ background: "var(--sem-positive)" }} />
                <span>No ESLint issues</span>
              </div>
            )}
            {filteredDiagnostics.map((d, idx) => (
              <button
                key={`${d.filePath}-${d.line}-${idx}`}
                type="button"
                onClick={() => void openFile(d.filePath)}
                className="w-full t3-card px-3 py-2 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-[var(--hover)]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{
                        background: d.severity === 2 ? "var(--sem-negative)" : "var(--sem-warning)",
                      }}
                    />
                    <span className="truncate">{d.message}</span>
                  </div>
                  <div className="text-[12px] mono-font mt-1 truncate tabular-nums" style={{ color: "var(--text-muted)" }}>
                    {d.filePath}:{d.line}:{d.column}
                  </div>
                </div>
                {d.ruleId && (
                  <span className="mono-font text-[12px] shrink-0" style={{ color: "var(--text-muted)" }}>
                    {d.ruleId}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        {activeTab === "devtools" && (
          <div className="h-full overflow-y-auto p-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-[13px]">
            <div className="t3-card p-3 space-y-2">
              <div className="font-medium">Quick commands</div>
              <div className="flex flex-wrap gap-2">
                {[
                  { label: "pnpm dev", cmd: "pnpm dev\r" },
                  { label: "pnpm build", cmd: "pnpm build\r" },
                  { label: "git status", cmd: "git status\r" },
                  { label: "cargo check", cmd: "cargo check --manifest-path src-tauri/Cargo.toml\r" },
                  { label: "opencode", cmd: "opencode\r" },
                ].map((action) => (
                  <button
                    key={action.label}
                    type="button"
                    onClick={() => runInTerminal(action.cmd)}
                    className="h-7 flex items-center gap-2 px-2 rounded-md border cursor-pointer hover:bg-[var(--hover)] transition-colors mono-font text-[12px]"
                    style={{ borderColor: "var(--line)", background: "var(--surface-base)" }}
                  >
                    <Play className="w-3.5 h-3.5" strokeWidth={1.5} style={{ color: "var(--text-muted)" }} />
                    <span>{action.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="t3-card p-3 space-y-2">
              <div className="font-medium">Detected tools</div>
              <div className="flex flex-wrap gap-2">
                {[...envInfo.agents, ...envInfo.runtimes].map((t) => (
                  <span
                    key={t.name}
                    title={t.path ?? "Missing"}
                    className="h-7 px-2 rounded-md border mono-font text-[12px] inline-flex items-center gap-2"
                    style={{
                      borderColor: "var(--line)",
                      color: t.available ? "var(--text-primary)" : "var(--text-muted)",
                    }}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ background: t.available ? "var(--sem-positive)" : "var(--text-muted)" }}
                    />
                    <span>{t.name}</span>
                  </span>
                ))}
              </div>
            </div>

            {outputChannelNames.length > 0 && (
              <div className="t3-card p-3 space-y-2 md:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-medium text-[12px]">Extension Output Channels</div>
                  <select
                    value={activeOutputName}
                    onChange={(e) => setSelectedOutput(e.target.value)}
                    className="h-6 px-2 rounded border bg-transparent text-[11px] mono-font outline-none"
                    style={{ borderColor: "var(--line)" }}
                  >
                    {outputChannelNames.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </div>
                <pre
                  className="max-h-36 overflow-y-auto rounded border p-2 mono-font text-[11px] whitespace-pre-wrap"
                  style={{ borderColor: "var(--line)", background: "var(--surface-base)" }}
                >
                  {extOutputChannels[activeOutputName] || ""}
                </pre>
              </div>
            )}
          </div>
        )}

        {activeTab === "debug" && (
          <div className="h-full overflow-y-auto p-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-[12px]">
            <div className="t3-card p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="font-medium flex items-center gap-1.5">
                  <Bug className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                  <span>Debug Adapter (DAP)</span>
                </div>
                <div className="flex items-center gap-1">
                  <input
                    value={debugType}
                    onChange={(e) => setDebugType(e.target.value)}
                    placeholder="type (node, python...)"
                    className="h-7 w-24 px-2 rounded-md border bg-transparent text-[11px] mono-font outline-none"
                    style={{ borderColor: "var(--line)" }}
                  />
                  {!debugSession ? (
                    <button
                      type="button"
                      onClick={() =>
                        startDebugSession({
                          type: debugType || "node",
                          name: `Launch (${debugType || "node"})`,
                          request: "launch",
                          program:
                            activeCenterTarget && !activeCenterTarget.startsWith("special:")
                              ? activeCenterTarget
                              : undefined,
                          cwd: projectPath,
                        })
                      }
                      className="h-7 px-2.5 rounded-md border flex items-center gap-1 cursor-pointer hover:bg-[var(--hover)]"
                      style={{ borderColor: "var(--line)" }}
                    >
                      <Play className="w-3 h-3" />
                      <span>Start</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          sendDapAction("continue", { threadId: debugSession.pausedThreadId ?? 1 })
                        }
                        title="Continue"
                        className="h-7 px-2 rounded-md border cursor-pointer hover:bg-[var(--hover)]"
                        style={{ borderColor: "var(--line)" }}
                      >
                        <Play className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          sendDapAction("next", { threadId: debugSession.pausedThreadId ?? 1 })
                        }
                        title="Step Over"
                        className="h-7 px-2 rounded-md border cursor-pointer hover:bg-[var(--hover)]"
                        style={{ borderColor: "var(--line)" }}
                      >
                        <StepForward className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => stopDebugSession()}
                        title="Stop"
                        className="h-7 px-2 rounded-md border cursor-pointer hover:bg-[var(--hover)]"
                        style={{ borderColor: "var(--line)", color: "#ef4444" }}
                      >
                        <Square className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 text-[11px] mono-font" style={{ color: "var(--text-muted)" }}>
                <span>
                  Breakpoints:{" "}
                  {Object.values(breakpointsByFile).reduce((acc, arr) => acc + arr.length, 0)}
                </span>
                {debugFrames.length > 0 && (
                  <span>
                    · Frame: {debugFrames[0].name}:{debugFrames[0].line}
                  </span>
                )}
              </div>

              <div
                className="flex-1 min-h-[72px] max-h-[110px] overflow-y-auto rounded-md border p-2 mono-font text-[11px] whitespace-pre-wrap"
                style={{ borderColor: "var(--line)", background: "var(--surface-base)" }}
              >
                {debugOutput.length === 0 ? (
                  <span style={{ color: "var(--text-muted)" }}>
                    Click the editor gutter to set breakpoints, then click Start (uses installed VS Code debug adapters).
                  </span>
                ) : (
                  debugOutput.join("\n")
                )}
              </div>
            </div>

            <div className="t3-card p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="font-medium flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                  <span>Remote (WSL / SSH)</span>
                </div>
                <span className="text-[11px] mono-font" style={{ color: remoteStatus.connected ? "#4cc38a" : "var(--text-muted)" }}>
                  {remoteStatus.connected ? `${remoteStatus.mode}: ${remoteStatus.target || "default"}` : "Local"}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <select
                  value={remoteMode}
                  onChange={(e) => setRemoteMode(e.target.value as "wsl" | "ssh")}
                  className="h-7 px-2 rounded-md border bg-transparent text-[11px] outline-none"
                  style={{ borderColor: "var(--line)" }}
                >
                  <option value="wsl">WSL</option>
                  <option value="ssh">SSH</option>
                </select>
                <input
                  value={remoteTarget}
                  onChange={(e) => setRemoteTarget(e.target.value)}
                  placeholder={remoteMode === "wsl" ? "Ubuntu (optional)" : "user@host"}
                  className="h-7 flex-1 px-2 rounded-md border bg-transparent text-[11px] mono-font outline-none"
                  style={{ borderColor: "var(--line)" }}
                />
                <button
                  type="button"
                  onClick={() =>
                    remoteStatus.connected
                      ? connectRemoteHost("local", "")
                      : connectRemoteHost(remoteMode, remoteTarget)
                  }
                  className="h-7 px-2.5 rounded-md border cursor-pointer hover:bg-[var(--hover)] text-[11px]"
                  style={{ borderColor: "var(--line)" }}
                >
                  {remoteStatus.connected ? "Disconnect" : "Connect"}
                </button>
              </div>

              <div
                className="flex-1 min-h-[72px] max-h-[110px] overflow-y-auto rounded-md border p-2 mono-font text-[11px]"
                style={{ borderColor: "var(--line)", background: "var(--surface-base)" }}
              >
                {!remoteStatus.connected ? (
                  <span style={{ color: "var(--text-muted)" }}>
                    Connect to a WSL distro or SSH host to browse remote files and set `vscode.env.remoteName`.
                  </span>
                ) : remoteDir && remoteDir.entries.length > 0 ? (
                  <div className="space-y-0.5">
                    {remoteDir.entries.slice(0, 40).map((ent) => (
                      <button
                        key={ent.name}
                        type="button"
                        onClick={() => {
                          if (ent.isDir) {
                            const nextDir = remoteDir.dir === "~" ? `~/${ent.name}` : `${remoteDir.dir}/${ent.name}`;
                            listRemoteDir(nextDir);
                          }
                        }}
                        className="w-full text-left px-1 py-0.5 rounded hover:bg-[var(--hover)] cursor-pointer flex items-center gap-1.5"
                      >
                        <span>{ent.isDir ? "📁" : "📄"}</span>
                        <span className="truncate">{ent.name}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <span style={{ color: "var(--text-muted)" }}>
                    {remoteStatus.info || "Connected. Waiting for directory listing..."}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === "collab" && (
          <div className="h-full overflow-y-auto p-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-[12px]">
            <div className="t3-card p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="font-medium flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                  <span>Live Collab (Host / Join)</span>
                </div>
                <span
                  className="text-[11px] mono-font"
                  style={{ color: collabConnected ? "#4cc38a" : "var(--text-muted)" }}
                >
                  {collabHost?.active ? `Hosting :${collabHost.port}` : collabConnected ? "Connected" : "Offline"}
                </span>
              </div>

              {!collabHost?.active ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    <input
                      value={collabName}
                      onChange={(e) => setCollabName(e.target.value)}
                      placeholder="Your name"
                      className="h-7 w-28 px-2 rounded-md border bg-transparent text-[11px] outline-none"
                      style={{ borderColor: "var(--line)" }}
                    />
                    <button
                      type="button"
                      onClick={() => void hostCollabSession(collabName)}
                      className="h-7 px-3 rounded-md text-[11px] font-medium cursor-pointer"
                      style={{ background: "var(--accent)", color: "#fff" }}
                    >
                      Host & Auto Port-Forward
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      value={joinUrl}
                      onChange={(e) => setJoinUrl(e.target.value)}
                      placeholder="ws://192.168.1.x:43120 or wss://..."
                      className="h-7 flex-1 px-2 rounded-md border bg-transparent text-[11px] mono-font outline-none"
                      style={{ borderColor: "var(--line)" }}
                    />
                    <input
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value)}
                      placeholder="CODE"
                      className="h-7 w-20 px-2 rounded-md border bg-transparent text-[11px] mono-font uppercase outline-none"
                      style={{ borderColor: "var(--line)" }}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        collabConnected
                          ? leaveCollabSession()
                          : joinCollabSession(joinUrl, joinCode, collabName)
                      }
                      className="h-7 px-2.5 rounded-md border cursor-pointer hover:bg-[var(--hover)] text-[11px]"
                      style={{ borderColor: "var(--line)" }}
                    >
                      {collabConnected ? "Leave" : "Join"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5 mono-font text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      Room: <strong>{collabHost.roomCode}</strong> · {collabHost.portForwardStatus}
                    </span>
                    <button
                      type="button"
                      onClick={() => void stopCollabSession()}
                      className="h-6 px-2 rounded border cursor-pointer hover:bg-[var(--hover)]"
                      style={{ borderColor: "var(--line)", color: "#ef4444" }}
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
                        const shareUrl = collabHost.publicUrl || collabHost.lanUrl || collabHost.localUrl;
                        void navigator.clipboard.writeText(`${shareUrl} | Code: ${collabHost.roomCode}`);
                      }}
                      className="h-6 px-2 rounded border flex items-center gap-1 cursor-pointer hover:bg-[var(--hover)]"
                      style={{ borderColor: "var(--line)" }}
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy Invite</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="t3-card p-3 flex flex-col gap-2">
              <div className="font-medium text-[12px]">
                Peers ({collabPeers.length}) & Live Chat
              </div>
              <div
                className="flex-1 min-h-[64px] max-h-[92px] overflow-y-auto rounded-md border p-2 text-[11px] space-y-1"
                style={{ borderColor: "var(--line)", background: "var(--surface-base)" }}
              >
                {collabChat.length === 0 ? (
                  <span style={{ color: "var(--text-muted)" }}>
                    Live edits sync automatically across connected MCode devices.
                  </span>
                ) : (
                  collabChat.map((c, idx) => (
                    <div key={idx}>
                      <span className="font-medium" style={{ color: "var(--accent)" }}>
                        {c.sender}:{" "}
                      </span>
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
                className="flex items-center gap-1.5"
              >
                <input
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  placeholder="Message peers..."
                  className="h-7 flex-1 px-2 rounded-md border bg-transparent text-[11px] outline-none"
                  style={{ borderColor: "var(--line)" }}
                />
                <button
                  type="submit"
                  className="h-7 px-2.5 rounded-md border cursor-pointer hover:bg-[var(--hover)] text-[11px]"
                  style={{ borderColor: "var(--line)" }}
                >
                  Send
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function DrawerTabBtn({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="pressable h-7 flex items-center gap-2 px-2.5 rounded-lg text-[12px] font-medium cursor-pointer hover:bg-[var(--hover)]"
      style={{
        background: active ? "var(--pressed)" : "transparent",
        color: active ? "var(--text-primary)" : "var(--text-muted)",
        boxShadow: active ? "inset 0 0 0 1px var(--line)" : "none",
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

export type { BottomTabId };
