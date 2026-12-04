import { useState } from "react";
import {
  AlertTriangle,
  Play,
  Plus,
  RefreshCw,
  TerminalSquare,
  Wrench,
  X,
} from "lucide-react";
import { useIdeStore } from "../store/useIdeStore";
import type { BottomTabId } from "../types/workspace";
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
