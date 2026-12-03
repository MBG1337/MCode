import { useState } from "react";
import { motion } from "framer-motion";
import { Bot, Check, Cpu, Download, Layers, LogIn, Radio, RefreshCw, X } from "lucide-react";
import { spring } from "../lib/motion";
import { APPEARANCE_PRESETS } from "../store/appearancePresets";
import { useAiStore } from "../store/useAiStore";
import { useIdeStore } from "../store/useIdeStore";
import { importVscodeSettings } from "../types/tauri";
import type { VsCodeImportData } from "../types/workspace";

export function SetupWizard() {
  const open = useIdeStore((s) => s.setupOpen);
  const completeSetup = useIdeStore((s) => s.completeSetup);
  const appearance = useIdeStore((s) => s.appearance);
  const ecoMode = useIdeStore((s) => s.ecoMode);
  const setAppearance = useIdeStore((s) => s.setAppearance);
  const setLowEndMode = useIdeStore((s) => s.setLowEndMode);
  const rpcConfig = useIdeStore((s) => s.rpcConfig);
  const setRpcConfig = useIdeStore((s) => s.setRpcConfig);

  const agentStatuses = useAiStore((s) => s.agentStatuses);
  const refreshAgentStatuses = useAiStore((s) => s.refreshAgentStatuses);
  const signInAgent = useAiStore((s) => s.signInAgent);
  const installAgent = useAiStore((s) => s.installAgent);

  const [step, setStep] = useState(0);
  const [vscData, setVscData] = useState<VsCodeImportData | null>(null);
  const [vscLoading, setVscLoading] = useState(false);
  const [vscImported, setVscImported] = useState(false);

  if (!open) return null;

  const scanVsCode = async () => {
    setVscLoading(true);
    try {
      const data = await importVscodeSettings();
      setVscData(data);
    } finally {
      setVscLoading(false);
    }
  };

  const applyVsCodeImport = () => {
    if (!vscData) return;
    const basePreset = vscData.isLightTheme
      ? APPEARANCE_PRESETS.find((p) => p.id === "paper-light")?.config ?? appearance
      : APPEARANCE_PRESETS.find((p) => p.id === "obsidian-ink")?.config ?? appearance;

    setAppearance({
      ...basePreset,
      liquidGlass: appearance.liquidGlass,
      editorFontSize: vscData.fontSize ?? appearance.editorFontSize,
    });
    setVscImported(true);
  };

  const steps = ["Mode", "VS Code", "Agents", "Discord RPC"];

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px]"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.965, y: 12, filter: "blur(8px)" }}
        animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }}
        exit={{ opacity: 0, scale: 0.97, y: 8, filter: "blur(6px)" }}
        transition={spring.gentle}
        className="mcode-glass-palette w-full max-w-2xl overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div
          className="px-5 py-4 border-b flex items-center justify-between gap-3"
          style={{ borderColor: "var(--line)" }}
        >
          <div>
            <h2 className="text-[15px] font-semibold">Welcome to MCode</h2>
            <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>
              Set up your workspace preferences.
            </p>
          </div>
          <button
            type="button"
            onClick={completeSetup}
            title="Skip setup"
            className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
            style={{ color: "var(--text-muted)" }}
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        {/* Stepper */}
        <div
          className="px-5 py-2.5 border-b flex items-center gap-2 text-[12px]"
          style={{ borderColor: "var(--line)", background: "var(--region-recessed)" }}
        >
          {steps.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => setStep(idx)}
              className="pressable h-7 px-3 rounded-lg flex items-center gap-1.5 cursor-pointer hover:bg-[var(--hover)]"
              style={{
                background: step === idx ? "var(--accent-soft)" : "transparent",
                color: step === idx ? "var(--accent)" : "var(--text-muted)",
                boxShadow:
                  step === idx
                    ? "inset 0 0 0 1px color-mix(in srgb, var(--accent) 24%, transparent)"
                    : "none",
              }}
            >
              <span className="mono-font text-[11px]">{idx + 1}.</span>
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* Content */}
        <motion.div
          key={step}
          initial={{ opacity: 0, x: 8 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="p-5 space-y-4 min-h-64"
        >
          {step === 0 && (
            <div className="space-y-3">
              <div className="text-[13px] font-medium">Choose how MCode looks and runs</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => void setLowEndMode(false)}
                  className="t3-card p-4 text-left space-y-2 cursor-pointer"
                  style={{
                    borderColor: !ecoMode ? "var(--accent-border)" : "var(--line)",
                    background: !ecoMode ? "var(--surface-elevated)" : "var(--surface-base)",
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium flex items-center gap-2">
                      <Layers className="w-4 h-4" strokeWidth={1.5} style={{ color: "var(--accent)" }} />
                      <span>Glassmorphism</span>
                    </span>
                    {!ecoMode && <Check className="w-4 h-4" strokeWidth={1.5} style={{ color: "var(--accent)" }} />}
                  </div>
                  <p className="text-[12px] leading-4" style={{ color: "var(--text-muted)" }}>
                    Translucent panels, smooth animations, and full editor features.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => void setLowEndMode(true)}
                  className="t3-card p-4 text-left space-y-2 cursor-pointer"
                  style={{
                    borderColor: ecoMode ? "var(--accent-border)" : "var(--line)",
                    background: ecoMode ? "var(--surface-elevated)" : "var(--surface-base)",
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium flex items-center gap-2">
                      <Cpu className="w-4 h-4" strokeWidth={1.5} style={{ color: "var(--sem-positive)" }} />
                      <span>Power Saving Mode</span>
                    </span>
                    {ecoMode && <Check className="w-4 h-4" strokeWidth={1.5} style={{ color: "var(--sem-positive)" }} />}
                  </div>
                  <p className="text-[12px] leading-4" style={{ color: "var(--text-muted)" }}>
                    Opaque surfaces, no animations, and no background language servers.
                  </p>
                </button>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[13px] font-medium">Import from VS Code</div>
                  <div className="text-[12px]" style={{ color: "var(--text-muted)" }}>
                    Brings over your VS Code theme, font size, and extensions list.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void scanVsCode()}
                  disabled={vscLoading}
                  className="h-8 px-3 rounded-md text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
                  style={{ background: "var(--text-primary)", color: "var(--surface-base)" }}
                >
                  <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>{vscLoading ? "Scanning…" : "Scan VS Code"}</span>
                </button>
              </div>

              {vscData && (
                <div
                  className="p-3 rounded-md border space-y-2 text-[12px]"
                  style={{ borderColor: "var(--line)", background: "var(--surface-base)" }}
                >
                  {vscData.found ? (
                    <>
                      <div>Theme: <span className="mono-font">{vscData.colorTheme ?? "Default"}</span></div>
                      <div>Editor font size: <span className="mono-font">{vscData.fontSize ?? 13}px</span></div>
                      <div>Extensions found: <span className="mono-font">{vscData.extensions.length}</span></div>
                      <button
                        type="button"
                        onClick={applyVsCodeImport}
                        className="h-7 px-3 rounded-md text-[12px] font-medium cursor-pointer mt-1"
                        style={{
                          background: "var(--accent-soft)",
                          color: "var(--accent)",
                          border: "1px solid var(--accent-border)",
                        }}
                      >
                        {vscImported ? "Applied to MCode" : "Apply Theme & Font Size"}
                      </button>
                    </>
                  ) : (
                    <div style={{ color: "var(--text-muted)" }}>No VS Code configuration found on this PC.</div>
                  )}
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[13px] font-medium flex items-center gap-2">
                    <Bot className="w-4 h-4" strokeWidth={1.5} style={{ color: "var(--accent)" }} />
                    <span>Sign in to Coding Agents</span>
                  </div>
                  <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>
                    Use your Claude Code, Codex, Gemini CLI, or Antigravity account directly.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshAgentStatuses()}
                  className="h-7 px-2.5 rounded-md text-[12px] border flex items-center gap-1.5 hover:bg-[var(--hover)] cursor-pointer"
                  style={{ borderColor: "var(--line)" }}
                >
                  <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="space-y-1.5">
                {agentStatuses.map((agent) => (
                  <div
                    key={agent.id}
                    className="t3-card px-3 py-2 flex items-center justify-between gap-2 text-[12px]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{
                          background: agent.signedIn
                            ? "var(--sem-positive)"
                            : agent.installed
                            ? "var(--sem-warning)"
                            : "var(--text-muted)",
                        }}
                      />
                      <span className="font-medium truncate">{agent.label}</span>
                      <span className="mono-font text-[11px]" style={{ color: "var(--text-muted)" }}>
                        {agent.signedIn ? "Signed in" : agent.installed ? "Needs sign-in" : "Not installed"}
                      </span>
                    </div>

                    {!agent.installed ? (
                      <button
                        type="button"
                        onClick={() => installAgent(agent.id)}
                        className="h-7 px-2.5 rounded-md text-[11px] border hover:bg-[var(--hover)] cursor-pointer shrink-0"
                        style={{ borderColor: "var(--line)", color: "var(--text-secondary)" }}
                      >
                        Install
                      </button>
                    ) : !agent.signedIn ? (
                      <button
                        type="button"
                        onClick={() => signInAgent(agent.id)}
                        className="h-7 px-2.5 rounded-md text-[11px] font-medium flex items-center gap-1 cursor-pointer shrink-0"
                        style={{ background: "var(--accent)", color: "#090b10" }}
                      >
                        <LogIn className="w-3 h-3" strokeWidth={1.5} />
                        <span>Sign in</span>
                      </button>
                    ) : (
                      <span className="text-[11px]" style={{ color: "var(--sem-positive)" }}>
                        Ready
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-[13px] font-medium flex items-center gap-2">
                  <Radio className="w-4 h-4" strokeWidth={1.5} style={{ color: "var(--accent)" }} />
                  <span>Discord Status</span>
                </div>
                <label className="flex items-center gap-2 text-[12px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rpcConfig.enabled}
                    onChange={(e) => setRpcConfig({ ...rpcConfig, enabled: e.target.checked })}
                  />
                  <span>Enabled</span>
                </label>
              </div>
              <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>
                Choose what shows on your Discord profile:
              </p>

              <div className="grid grid-cols-2 gap-2 text-[12px]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rpcConfig.showFileName}
                    onChange={(e) => setRpcConfig({ ...rpcConfig, showFileName: e.target.checked })}
                  />
                  <span>Show active file name</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rpcConfig.showWorkspace}
                    onChange={(e) => setRpcConfig({ ...rpcConfig, showWorkspace: e.target.checked })}
                  />
                  <span>Show workspace name</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rpcConfig.showBranch}
                    onChange={(e) => setRpcConfig({ ...rpcConfig, showBranch: e.target.checked })}
                  />
                  <span>Show Git branch</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rpcConfig.showElapsedTime}
                    onChange={(e) => setRpcConfig({ ...rpcConfig, showElapsedTime: e.target.checked })}
                  />
                  <span>Show elapsed session timer</span>
                </label>
              </div>
            </div>
          )}
        </motion.div>

        {/* Footer */}
        <div
          className="px-5 py-3 border-t flex items-center justify-between"
          style={{ borderColor: "var(--line)", background: "var(--region-recessed)" }}
        >
          <button
            type="button"
            onClick={completeSetup}
            className="text-[12px] hover:underline cursor-pointer"
            style={{ color: "var(--text-muted)" }}
          >
            Skip setup
          </button>
          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep((s) => s - 1)}
                className="h-8 px-3 rounded-md text-[12px] border hover:bg-[var(--hover)] cursor-pointer"
                style={{ borderColor: "var(--line)" }}
              >
                Back
              </button>
            )}
            {step < steps.length - 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => s + 1)}
                className="h-8 px-4 rounded-md text-[12px] font-medium cursor-pointer"
                style={{ background: "var(--text-primary)", color: "var(--surface-base)" }}
              >
                Next
              </button>
            ) : (
              <button
                type="button"
                onClick={completeSetup}
                className="h-8 px-4 rounded-md text-[12px] font-medium cursor-pointer"
                style={{ background: "var(--accent)", color: "#0d0f14" }}
              >
                Finish Setup
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
