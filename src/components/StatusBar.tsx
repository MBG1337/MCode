import { Broadcast, Cpu, GitBranch, Palette, Sparkle, TerminalWindow } from "@phosphor-icons/react";
import { APPEARANCE_PRESETS } from "../store/appearancePresets";
import { useAiStore } from "../store/useAiStore";
import { useIdeStore } from "../store/useIdeStore";

function detectLang(name?: string): string {
  if (!name) return "Plain Text";
  const lower = name.toLowerCase();
  if (lower.endsWith(".tsx")) return "TypeScript React";
  if (lower.endsWith(".ts")) return "TypeScript";
  if (lower.endsWith(".jsx")) return "JavaScript React";
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "JavaScript";
  if (lower.endsWith(".rs")) return "Rust";
  if (lower.endsWith(".json")) return "JSON";
  if (lower.endsWith(".css")) return "CSS";
  if (lower.endsWith(".html")) return "HTML";
  if (lower.endsWith(".md")) return "Markdown";
  return "Text";
}

export function StatusBar() {
  const gitBranch = useIdeStore((s) => s.gitOverview.branch);
  const activeThreadBranch = useIdeStore((s) => {
    const t = s.threads.find((item) => item.id === s.activeThreadId);
    return t?.worktreePath ? t.branch : null;
  });
  const lintCount = useIdeStore((s) => s.diagnostics.length);
  const activeFileName = useIdeStore((s) => {
    if (!s.activeCenterTarget || s.activeCenterTarget.startsWith("special:")) return null;
    return s.openTabs.find((t) => t.path === s.activeCenterTarget)?.name ?? null;
  });
  const activeFileStats = useIdeStore((s) => s.activeFileStats);
  const agents = useIdeStore((s) => s.envInfo.agents);
  const ecoMode = useIdeStore((s) => s.ecoMode);
  const lspStatus = useIdeStore((s) => s.lspStatus);
  const rpcStatus = useIdeStore((s) => s.rpcStatus);
  const presetId = useIdeStore((s) => s.appearance.presetId);
  const authMode = useAiStore((s) => s.authMode);
  const selectedAgent = useAiStore((s) => s.selectedAgent);
  const agentStatuses = useAiStore((s) => s.agentStatuses);
  const aiProvider = useAiStore((s) => s.provider);
  const aiModelId = useAiStore((s) => s.modelId);
  const aiPillLabel =
    authMode === "agent"
      ? agentStatuses.find((a) => a.id === selectedAgent)?.label ?? selectedAgent
      : aiModelId || aiProvider;
  const rightAiOpen = useIdeStore((s) => s.rightAiOpen);
  const setRightAiOpen = useIdeStore((s) => s.setRightAiOpen);
  const activePluginThemeLabel = useIdeStore((s) => {
    if (!s.activePluginThemeId) return null;
    return s.pluginRegistry.themes.find((t) => t.id === s.activePluginThemeId)?.label ?? null;
  });

  const toggleEcoMode = useIdeStore((s) => s.toggleEcoMode);
  const runEslintScan = useIdeStore((s) => s.runEslintScan);
  const bottomOpen = useIdeStore((s) => s.bottomOpen);
  const setBottomOpen = useIdeStore((s) => s.setBottomOpen);
  const setAppearanceOpen = useIdeStore((s) => s.setAppearanceOpen);

  const branch = activeThreadBranch ?? gitBranch;
  const readyAgents = agents.filter((a) => a.available).map((a) => a.name);
  const themeLabel =
    activePluginThemeLabel ??
    APPEARANCE_PRESETS.find((p) => p.id === presetId)?.name ??
    "Custom";

  return (
    <footer
      className="h-7 shrink-0 border-t px-3 flex items-center justify-between text-[12px] leading-none tabular-nums overflow-hidden"
      style={{
        background: "var(--surface-sidebar)",
        borderColor: "var(--glass-border)",
        color: "var(--text-muted)",
      }}
    >
      <div className="flex items-center gap-4 min-w-0">
        <span className="flex items-center gap-1 mono-font">
          <GitBranch size={13} weight="bold" />
          <span>{branch}</span>
        </span>

        <button
          type="button"
          onClick={() => void runEslintScan()}
          className="flex items-center gap-2 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          title="Run ESLint"
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ background: lintCount > 0 ? "var(--sem-warning)" : "var(--sem-positive)" }}
          />
          <span>{lintCount > 0 ? `${lintCount} ESLint` : "ESLint 0"}</span>
        </button>

        <span className="hidden sm:inline truncate">
          {readyAgents.length > 0 ? `CLI: ${readyAgents.join(", ")}` : "CLI: local"}
        </span>
      </div>

      <div className="flex items-center gap-4 shrink-0">
        {activeFileName && (
          <>
            <span className="hidden md:inline mono-font">
              {activeFileStats.lines} ln · {activeFileStats.words} w · {activeFileStats.bytes} B
            </span>
            <span>{detectLang(activeFileName)}</span>
          </>
        )}

        <button
          type="button"
          onClick={() => setRightAiOpen(!rightAiOpen)}
          title="Toggle AI Panel & Model"
          className="flex items-center gap-1.5 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
        >
          <Sparkle size={13} weight="duotone" style={{ color: "var(--accent)" }} />
          <span className="mono-font truncate max-w-36">{aiPillLabel}</span>
        </button>

        <button
          type="button"
          onClick={() => void toggleEcoMode()}
          title={lspStatus.message}
          className="flex items-center gap-1.5 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
        >
          <Cpu
            size={13}
            weight="regular"
            style={{ color: ecoMode ? "var(--sem-positive)" : "var(--text-muted)" }}
          />
          <span>
            {ecoMode
              ? "Low-End"
              : lspStatus.activeServers.length > 0
              ? `LSP: ${lspStatus.activeServers.join(", ")}`
              : "LSP idle"}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setAppearanceOpen(true)}
          title={rpcStatus.message}
          className="flex items-center gap-1.5 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{
              background: rpcStatus.connected
                ? "var(--sem-positive)"
                : rpcStatus.enabled
                ? "var(--sem-warning)"
                : "var(--text-muted)",
            }}
          />
          <Broadcast size={13} weight="regular" />
          <span className="hidden sm:inline">Discord RPC</span>
        </button>

        <button
          type="button"
          onClick={() => setBottomOpen(!bottomOpen)}
          className="flex items-center gap-1 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
        >
          <TerminalWindow size={13} weight="regular" />
          <span>PTY</span>
        </button>

        <button
          type="button"
          onClick={() => setAppearanceOpen(true)}
          className="flex items-center gap-1 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          title="Settings"
        >
          <Palette size={13} weight="regular" />
          <span className="hidden sm:inline">{themeLabel}</span>
        </button>

        <span
          className="hidden md:inline pl-2 border-l text-[11px]"
          style={{ borderColor: "var(--glass-border)", color: "var(--text-muted)" }}
        >
          Made by MBG
        </span>
      </div>
    </footer>
  );
}
