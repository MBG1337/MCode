import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import {
  Bot,
  Check,
  Clock,
  Copy,
  Cpu,
  FolderGit2,
  Github,
  Info,
  Keyboard,
  KeyRound,
  Maximize2,
  Minimize2,
  Palette,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { spring } from "../lib/motion";
import { KeybindingEditor } from "./KeybindingEditor";
import { APPEARANCE_PRESETS, DEFAULT_APPEARANCE } from "../store/appearancePresets";
import { AI_PROVIDERS, useAiStore } from "../store/useAiStore";
import { useIdeStore } from "../store/useIdeStore";
import {
  wakatimeGetStatus,
  wakatimeRemoveKey,
  wakatimeSaveKey,
  type WakaTimeStatus,
} from "../types/tauri";
import type {
  AiEditPermissionMode,
  AiProviderId,
  AnimationLevel,
  AppearanceConfig,
  DensityMode,
  ProjectOrderMode,
  QuitShortcutMode,
  ThreadNotificationMode,
} from "../types/workspace";

interface AppearanceStudioProps {
  onTestMinimize: () => void;
  onToggleFullscreen: () => void;
}

type SettingsTabId =
  | "general"
  | "appearance"
  | "keybindings"
  | "providers"
  | "code"
  | "discord"
  | "wakatime"
  | "github"
  | "maintenance"
  | "about";

interface NavItem {
  id: SettingsTabId;
  label: string;
  icon: typeof SlidersHorizontal;
  group?: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "keybindings", label: "Keybindings", icon: Keyboard },
  { id: "providers", label: "Providers & Auth", icon: Bot, group: "Agents" },
  { id: "code", label: "Projects & Editor", icon: FolderGit2, group: "Code" },
  { id: "discord", label: "Discord RPC", icon: Radio, group: "Connections" },
  { id: "wakatime", label: "WakaTime", icon: Clock, group: "Connections" },
  { id: "github", label: "GitHub", icon: Github, group: "Connections" },
  { id: "maintenance", label: "Maintenance", icon: Wrench, group: "System" },
  { id: "about", label: "About", icon: Info, group: "System" },
];

const ACCENT_SWATCHES = [
  "#0277eb",
  "#38bdf8",
  "#a855f7",
  "#f472b6",
  "#fb7185",
  "#e5954b",
  "#34d399",
  "#f4f4f5",
];

export function AppearanceStudio({
  onTestMinimize,
  onToggleFullscreen,
}: AppearanceStudioProps) {
  const open = useIdeStore((s) => s.appearanceOpen);
  const config = useIdeStore((s) => s.appearance);
  const ecoMode = useIdeStore((s) => s.ecoMode);
  const lspStatus = useIdeStore((s) => s.lspStatus);
  const rpcConfig = useIdeStore((s) => s.rpcConfig);
  const rpcStatus = useIdeStore((s) => s.rpcStatus);
  const general = useIdeStore((s) => s.generalSettings);
  const githubProfile = useIdeStore((s) => s.githubProfile);
  const updateInfo = useIdeStore((s) => s.updateInfo);
  const checkingUpdate = useIdeStore((s) => s.checkingUpdate);
  const installingUpdate = useIdeStore((s) => s.installingUpdate);
  const updateError = useIdeStore((s) => s.updateError);
  const checkUpdates = useIdeStore((s) => s.checkUpdates);
  const installUpdate = useIdeStore((s) => s.installUpdate);

  const onChange = useIdeStore((s) => s.setAppearance);
  const onChangeRpc = useIdeStore((s) => s.setRpcConfig);
  const setGeneral = useIdeStore((s) => s.setGeneralSettings);
  const restoreGeneralDefaults = useIdeStore((s) => s.restoreGeneralDefaults);
  const setLowEndMode = useIdeStore((s) => s.setLowEndMode);
  const setSetupOpen = useIdeStore((s) => s.setSetupOpen);
  const setOpen = useIdeStore((s) => s.setAppearanceOpen);
  const signOutGithub = useIdeStore((s) => s.signOutGithub);

  const agentStatuses = useAiStore((s) => s.agentStatuses);
  const aiProvider = useAiStore((s) => s.provider);
  const aiTemperature = useAiStore((s) => s.temperature);
  const customSettings = useAiStore((s) => s.customSettings);
  const ollamaModels = useAiStore((s) => s.ollamaModels);
  const ollamaLoading = useAiStore((s) => s.ollamaLoading);
  const ollamaError = useAiStore((s) => s.ollamaError);
  const keyConfigured = useAiStore((s) => s.keyConfigured);

  const setAiProvider = useAiStore((s) => s.setProvider);
  const setAiTemperature = useAiStore((s) => s.setTemperature);
  const saveCustomSettings = useAiStore((s) => s.saveCustomSettings);
  const fetchOllamaModels = useAiStore((s) => s.fetchOllamaModels);
  const saveApiKey = useAiStore((s) => s.saveApiKey);
  const removeApiKey = useAiStore((s) => s.removeApiKey);
  const installAgent = useAiStore((s) => s.installAgent);
  const signInAgent = useAiStore((s) => s.signInAgent);

  const [activeTab, setActiveTab] = useState<SettingsTabId>("general");
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement | null>(null);

  const [jsonText, setJsonText] = useState(() => JSON.stringify(config, null, 2));
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [keyInput, setKeyInput] = useState("");
  const [keySavedMsg, setKeySavedMsg] = useState<string | null>(null);
  const [wakaKeyInput, setWakaKeyInput] = useState("");
  const [wakaStatus, setWakaStatus] = useState<WakaTimeStatus>({
    configured: false,
    source: "none",
    todayText: null,
  });
  const [wakaMsg, setWakaMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    void wakatimeGetStatus().then(setWakaStatus).catch(() => {});
  }, [open]);
  const [customBaseInput, setCustomBaseInput] = useState(customSettings.customBaseUrl);
  const [customModelsInput, setCustomModelsInput] = useState(
    customSettings.customModels.join(", ")
  );
  const [ollamaUrlInput, setOllamaUrlInput] = useState(
    customSettings.ollamaBaseUrl || "http://localhost:11434"
  );

  useEffect(() => {
    setCustomBaseInput(customSettings.customBaseUrl);
    setCustomModelsInput(customSettings.customModels.join(", "));
    setOllamaUrlInput(customSettings.ollamaBaseUrl || "http://localhost:11434");
  }, [customSettings]);

  useEffect(() => {
    setJsonText(JSON.stringify(config, null, 2));
  }, [config]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  const filteredNav = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return NAV_ITEMS;
    return NAV_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.group && item.group.toLowerCase().includes(q))
    );
  }, [search]);

  if (!open) return null;

  const patch = (partial: Partial<AppearanceConfig>) => {
    onChange({ ...config, presetId: "custom", ...partial });
  };

  const applyJson = () => {
    try {
      const parsed = JSON.parse(jsonText) as Partial<AppearanceConfig>;
      onChange({ ...DEFAULT_APPEARANCE, ...parsed, presetId: "custom" });
      setJsonError(null);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "Invalid JSON");
    }
  };

  const copyJson = async () => {
    await navigator.clipboard.writeText(JSON.stringify(config, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleRestoreDefaults = () => {
    restoreGeneralDefaults();
    onChange(DEFAULT_APPEARANCE);
  };

  const activeLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? "General";

  let lastGroup: string | undefined;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px]"
      onClick={() => setOpen(false)}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.975, y: 10, filter: "blur(8px)" }}
        animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }}
        transition={spring.gentle}
        className="w-full max-w-5xl h-[84vh] mcode-glass-palette flex overflow-hidden"
        style={{ color: "var(--text-primary)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <aside
          className="w-56 shrink-0 border-r flex flex-col"
          style={{ borderColor: "var(--line)", background: "var(--region-recessed)" }}
        >
          <div className="p-3">
            <div
              className="h-8 px-2.5 rounded-lg border flex items-center gap-2"
              style={{
                borderColor: "var(--line)",
                background: "var(--surface-base)",
              }}
            >
              <Search className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} style={{ color: "var(--text-muted)" }} />
              <input
                ref={searchRef}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search"
                className="w-full bg-transparent outline-none text-[12px]"
                style={{ color: "var(--text-primary)" }}
              />
              <kbd className="keycap shrink-0">/</kbd>
            </div>
          </div>

          <nav className="flex-1 overflow-y-auto px-2 pb-3 space-y-0.5">
            {filteredNav.map((item) => {
              const Icon = item.icon;
              const showGroup = item.group && item.group !== lastGroup;
              lastGroup = item.group;
              const active = activeTab === item.id;
              return (
                <div key={item.id}>
                  {showGroup && (
                    <div
                      className="px-2.5 pt-3 pb-1 text-[11px] font-medium"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className="pressable w-full h-8 px-2.5 rounded-lg flex items-center gap-2.5 text-[12px] cursor-pointer text-left hover:bg-[var(--hover)]"
                    style={{
                      background: active ? "var(--accent-soft)" : "transparent",
                      color: active ? "var(--accent)" : "var(--text-secondary)",
                      boxShadow: active
                        ? "inset 0 0 0 1px color-mix(in srgb, var(--accent) 24%, transparent)"
                        : "none",
                    }}
                  >
                    <Icon
                      className="w-3.5 h-3.5 shrink-0"
                      strokeWidth={1.5}
                      style={{ color: active ? "var(--accent)" : "var(--text-muted)" }}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                </div>
              );
            })}
          </nav>
        </aside>

        {/* Right Content Area */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Top Breadcrumb Header */}
          <header
            className="h-12 px-6 border-b flex items-center justify-between gap-3 shrink-0"
            style={{ borderColor: "var(--line)" }}
          >
            <div className="flex items-center gap-2 text-[13px]">
              <span style={{ color: "var(--text-muted)" }}>Settings</span>
              <span style={{ color: "var(--text-muted)" }}>/</span>
              <span className="font-medium" style={{ color: "var(--text-primary)" }}>
                {activeLabel}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRestoreDefaults}
                className="h-7 px-2.5 rounded-md flex items-center gap-1.5 text-[12px] hover:bg-[var(--hover)] transition-colors cursor-pointer"
                style={{ color: "var(--text-muted)" }}
              >
                <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Restore defaults</span>
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--hover)] transition-colors cursor-pointer"
                style={{ color: "var(--text-muted)" }}
                title="Close Settings (Esc)"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
          </header>

          {/* Scrollable Settings Body */}
          <div className="flex-1 overflow-y-auto px-8 py-6 select-text">
            <div className="max-w-2xl mx-auto space-y-7">
              {activeTab === "general" && (
                <>
                  <SettingsGroup title="Notifications">
                    <SettingsRow
                      title="Thread notifications"
                      description="System alerts when an AI thread finishes or fails while MCode is in the background."
                    >
                      <SettingsSelect
                        value={general.threadNotifications}
                        onChange={(val) => {
                          const next = val as ThreadNotificationMode;
                          if (
                            next !== "off" &&
                            typeof Notification !== "undefined" &&
                            Notification.permission === "default"
                          ) {
                            void Notification.requestPermission();
                          }
                          setGeneral({ threadNotifications: next });
                        }}
                        options={[
                          { value: "off", label: "Off" },
                          { value: "failures_and_completions", label: "Completions & errors" },
                          { value: "all", label: "All events" },
                        ]}
                      />
                    </SettingsRow>
                    <SettingsRow
                      title="In-app notifications"
                      description="Show a toast when a thread finishes or fails while MCode has focus."
                    >
                      <ToggleSwitch
                        checked={general.inAppNotifications}
                        onChange={(v) => setGeneral({ inAppNotifications: v })}
                      />
                    </SettingsRow>
                  </SettingsGroup>

                  <SettingsGroup title="Sidebar">
                    <SettingsRow
                      title="Project grouping"
                      description="Combine matching repositories and worktrees in the sidebar."
                    >
                      <ToggleSwitch
                        checked={general.projectGrouping}
                        onChange={(v) => setGeneral({ projectGrouping: v })}
                      />
                    </SettingsRow>
                    <SettingsRow
                      title="Project order"
                      description="Order of projects in the sidebar picker and command palette."
                    >
                      <SettingsSelect
                        value={general.projectOrder}
                        onChange={(val) => setGeneral({ projectOrder: val as ProjectOrderMode })}
                        options={[
                          { value: "last_message", label: "Last user message" },
                          { value: "name", label: "Alphabetical" },
                        ]}
                      />
                    </SettingsRow>
                    <SettingsRow
                      title="Working section"
                      description="Keep active and running AI threads pinned near the top of your workspace."
                    >
                      <ToggleSwitch
                        checked={general.workingSection}
                        onChange={(v) => setGeneral({ workingSection: v })}
                      />
                    </SettingsRow>
                  </SettingsGroup>

                  <SettingsGroup title="Confirmations">
                    <SettingsRow
                      title="Unpin confirmation"
                      description="Ask before unpinning a thread from the pinned section."
                    >
                      <ToggleSwitch
                        checked={general.unpinConfirmation}
                        onChange={(v) => setGeneral({ unpinConfirmation: v })}
                      />
                    </SettingsRow>
                    <SettingsRow
                      title="Archive confirmation"
                      description="Require a second click on the inline archive action before archiving."
                    >
                      <ToggleSwitch
                        checked={general.archiveConfirmation}
                        onChange={(v) => setGeneral({ archiveConfirmation: v })}
                      />
                    </SettingsRow>
                    <SettingsRow
                      title="Delete confirmation"
                      description="Ask before deleting a thread and its chat history."
                    >
                      <ToggleSwitch
                        checked={general.deleteConfirmation}
                        onChange={(v) => setGeneral({ deleteConfirmation: v })}
                      />
                    </SettingsRow>
                    <SettingsRow
                      title="Terminal close confirmation"
                      description="Ask before closing terminals and stopping running processes."
                    >
                      <ToggleSwitch
                        checked={general.terminalCloseConfirmation}
                        onChange={(v) => setGeneral({ terminalCloseConfirmation: v })}
                      />
                    </SettingsRow>
                    <SettingsRow
                      title="Quit shortcut"
                      description="Hold mode avoids accidental exits on quick presses."
                    >
                      <SettingsSelect
                        value={general.quitShortcut}
                        onChange={(val) => setGeneral({ quitShortcut: val as QuitShortcutMode })}
                        options={[
                          { value: "hold", label: "Hold" },
                          { value: "double_press", label: "Double press" },
                          { value: "instant", label: "Instant" },
                        ]}
                      />
                    </SettingsRow>
                  </SettingsGroup>

                  <SettingsGroup title="AI Permissions">
                    <SettingsRow
                      title="AI file edits"
                      description="Whether to ask before letting AI modify files in the editor."
                    >
                      <SettingsSelect
                        value={general.aiEditPermission}
                        onChange={(val) => setGeneral({ aiEditPermission: val as AiEditPermissionMode })}
                        options={[
                          { value: "always-ask", label: "Always ask" },
                          { value: "always-allow", label: "Always allow" },
                        ]}
                      />
                    </SettingsRow>
                    <p className="text-[11px] leading-4" style={{ color: "var(--text-muted)" }}>
                      "Always allow" lets AI apply code changes without a confirmation dialog.
                    </p>
                  </SettingsGroup>
                </>
              )}

              {activeTab === "appearance" && (
                <>
                  <div className="space-y-2.5">
                    <h3 className="text-[13px] font-medium" style={{ color: "var(--text-primary)" }}>
                      Presets
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {APPEARANCE_PRESETS.map((preset) => {
                        const active = config.presetId === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => onChange(preset.config)}
                            className="t3-card rounded-xl p-3 text-left cursor-pointer hover:bg-[var(--hover)]"
                            style={{
                              borderColor: active ? "var(--accent-border)" : "var(--line)",
                              background: active ? "var(--accent-soft)" : "rgba(255, 255, 255, 0.03)",
                              boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.06)",
                            }}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="text-[12px] font-medium">{preset.name}</span>
                              <span
                                className="w-3 h-3 rounded-full border border-[var(--line-strong)] shrink-0"
                                style={{ background: preset.config.accentColor }}
                              />
                            </div>
                            <p className="text-[11px] leading-4" style={{ color: "var(--text-muted)" }}>
                              {preset.tagline}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <SettingsGroup title="Surface & Motion">
                    <SettingsRow
                      title="Glassmorphism"
                      description="Enable frosted glass blur across panels, navbar, and floating menus."
                    >
                      <ToggleSwitch
                        checked={config.liquidGlass}
                        onChange={(v) => patch({ liquidGlass: v })}
                      />
                    </SettingsRow>
                    <div className="px-4 py-3">
                      <SliderRow
                        label="Glassmorphism blur"
                        value={config.glassBlur ?? 18}
                        unit="px"
                        min={0}
                        max={36}
                        onChange={(v) => patch({ glassBlur: v })}
                      />
                    </div>
                    <SettingsRow
                      title="Power Saving Mode"
                      description="Disables blur, animations, and background language servers to save battery and RAM."
                    >
                      <ToggleSwitch
                        checked={ecoMode}
                        onChange={(v) => void setLowEndMode(v)}
                      />
                    </SettingsRow>
                    <SettingsRow
                      title="Animations"
                      description="Control UI micro-interaction speed."
                    >
                      <SettingsSelect
                        value={config.animationLevel}
                        onChange={(v) => patch({ animationLevel: v as AnimationLevel })}
                        options={[
                          { value: "full", label: "Full" },
                          { value: "reduced", label: "Reduced" },
                          { value: "off", label: "Off" },
                        ]}
                      />
                    </SettingsRow>
                    <SettingsRow
                      title="Density"
                      description="Adjust spacing across panels and lists."
                    >
                      <SettingsSelect
                        value={config.density}
                        onChange={(v) => patch({ density: v as DensityMode })}
                        options={[
                          { value: "compact", label: "Compact" },
                          { value: "comfortable", label: "Comfortable" },
                          { value: "spacious", label: "Spacious" },
                        ]}
                      />
                    </SettingsRow>
                  </SettingsGroup>

                  <SettingsGroup title="Colors & Typography">
                    <div className="p-4 space-y-4">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <div className="text-[13px] font-medium">Accent color</div>
                          <div className="text-[12px]" style={{ color: "var(--text-muted)" }}>
                            Used for active tabs, switches, and focus borders.
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {ACCENT_SWATCHES.map((hex) => (
                            <button
                              key={hex}
                              type="button"
                              onClick={() => patch({ accentColor: hex })}
                              className="w-5 h-5 rounded-full border-2 cursor-pointer"
                              style={{
                                background: hex,
                                borderColor: config.accentColor === hex ? "var(--text-primary)" : "transparent",
                              }}
                            />
                          ))}
                          <input
                            type="color"
                            value={config.accentColor}
                            onChange={(e) => patch({ accentColor: e.target.value })}
                            className="w-6 h-6 rounded cursor-pointer bg-transparent border-0"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t" style={{ borderColor: "var(--line)" }}>
                        <ColorField label="Canvas" value={config.surfaceBase} onChange={(v) => patch({ surfaceBase: v })} />
                        <ColorField label="Elevated" value={config.surfaceElevated} onChange={(v) => patch({ surfaceElevated: v })} />
                        <ColorField label="Text" value={config.textPrimary} onChange={(v) => patch({ textPrimary: v })} />
                        <ColorField label="Muted" value={config.textMuted} onChange={(v) => patch({ textMuted: v })} />
                      </div>

                      <div className="grid grid-cols-2 gap-4 pt-2 border-t" style={{ borderColor: "var(--line)" }}>
                        <SliderRow label="Interface font" value={config.uiFontSize} unit="px" min={12} max={16} onChange={(v) => patch({ uiFontSize: v })} />
                        <SliderRow label="Editor font" value={config.editorFontSize} unit="px" min={11} max={18} onChange={(v) => patch({ editorFontSize: v })} />
                      </div>
                    </div>
                  </SettingsGroup>

                  <SettingsGroup title="Theme JSON">
                    <div className="p-4 space-y-2">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => void copyJson()}
                          className="h-7 flex items-center gap-1 px-2.5 rounded-md text-[12px] border hover:bg-[var(--hover)] cursor-pointer"
                          style={{ borderColor: "var(--line)" }}
                        >
                          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copied ? "Copied" : "Copy"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={applyJson}
                          className="h-7 px-3 rounded-md text-[12px] font-medium cursor-pointer"
                          style={{ background: "var(--text-primary)", color: "var(--surface-base)" }}
                        >
                          Apply JSON
                        </button>
                      </div>
                      {jsonError && (
                        <div className="text-[12px]" style={{ color: "var(--sem-negative)" }}>
                          {jsonError}
                        </div>
                      )}
                      <textarea
                        value={jsonText}
                        onChange={(e) => setJsonText(e.target.value)}
                        rows={6}
                        spellCheck={false}
                        className="w-full rounded-md p-3 mono-font text-[12px] border outline-none"
                        style={{
                          borderColor: "var(--line)",
                          background: "var(--surface-base)",
                          color: "var(--text-primary)",
                        }}
                      />
                    </div>
                  </SettingsGroup>
                </>
              )}

              {activeTab === "keybindings" && (
                <SettingsGroup title="Keyboard Shortcuts">
                  <div className="p-2">
                    <KeybindingEditor />
                  </div>
                </SettingsGroup>
              )}

              {activeTab === "providers" && (
                <>
                  <SettingsGroup title="Built-in Signed-In Agents">
                    {agentStatuses.map((a) => (
                      <SettingsRow
                        key={a.id}
                        title={a.label}
                        description={
                          a.signedIn
                            ? "Signed in and ready"
                            : a.installed
                            ? "Installed · sign in required"
                            : a.installCmd
                        }
                      >
                        {a.signedIn ? (
                          <span className="text-[11px] font-medium" style={{ color: "var(--sem-positive)" }}>
                            Ready
                          </span>
                        ) : a.installed ? (
                          <button
                            type="button"
                            onClick={() => signInAgent(a.id)}
                            className="h-7 px-2.5 rounded-md text-[12px] border hover:bg-[var(--hover)] cursor-pointer"
                            style={{ borderColor: "var(--accent-border)", color: "var(--accent)" }}
                          >
                            Sign in
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => installAgent(a.id)}
                            className="h-7 px-2.5 rounded-md text-[12px] border hover:bg-[var(--hover)] cursor-pointer"
                            style={{ borderColor: "var(--line)", color: "var(--text-secondary)" }}
                          >
                            Install
                          </button>
                        )}
                      </SettingsRow>
                    ))}
                  </SettingsGroup>

                  <SettingsGroup title="API Keys & Local Models (OS Keyring)">
                    <div className="p-4 space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="block space-y-1">
                          <span className="text-[12px]" style={{ color: "var(--text-muted)" }}>
                            Provider
                          </span>
                          <select
                            value={aiProvider}
                            onChange={(e) => {
                              setAiProvider(e.target.value as AiProviderId);
                              setKeyInput("");
                              setKeySavedMsg(null);
                            }}
                            className="w-full h-8 px-2 rounded-md text-[12px] border outline-none cursor-pointer"
                            style={{
                              borderColor: "var(--line)",
                              background: "var(--surface-base)",
                              color: "var(--text-primary)",
                            }}
                          >
                            {AI_PROVIDERS.map((p) => (
                              <option key={p.id} value={p.id} style={{ background: "var(--surface-elevated)", color: "var(--text-primary)" }}>
                                {p.label} {keyConfigured[p.id] ? "· Key saved" : ""}
                              </option>
                            ))}
                          </select>
                        </label>
                        <SliderRow
                          label="Temperature"
                          value={Math.round(aiTemperature * 10)}
                          unit="/10"
                          min={0}
                          max={10}
                          onChange={(v) => setAiTemperature(v / 10)}
                        />
                      </div>

                      <div className="flex items-end gap-2">
                        <label className="flex-1 block space-y-1">
                          <span className="text-[12px] flex items-center gap-1.5" style={{ color: "var(--text-muted)" }}>
                            <KeyRound className="w-3.5 h-3.5" strokeWidth={1.5} />
                            <span>
                              {AI_PROVIDERS.find((p) => p.id === aiProvider)?.label} API key{" "}
                              {keyConfigured[aiProvider] ? "(saved in OS keyring)" : "(not set)"}
                            </span>
                          </span>
                          <input
                            type="password"
                            value={keyInput}
                            onChange={(e) => setKeyInput(e.target.value)}
                            placeholder={keyConfigured[aiProvider] ? "Enter new key to replace" : "Paste API key"}
                            className="w-full h-8 px-2.5 rounded-md text-[12px] mono-font border outline-none"
                            style={{
                              borderColor: "var(--line)",
                              background: "var(--surface-base)",
                              color: "var(--text-primary)",
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!keyInput.trim()) return;
                            await saveApiKey(aiProvider, keyInput);
                            setKeyInput("");
                            setKeySavedMsg("Saved to OS keyring");
                          }}
                          className="h-8 px-3 rounded-md text-[12px] font-medium cursor-pointer"
                          style={{ background: "var(--text-primary)", color: "var(--surface-base)" }}
                        >
                          Save key
                        </button>
                        {keyConfigured[aiProvider] && (
                          <button
                            type="button"
                            onClick={async () => {
                              await removeApiKey(aiProvider);
                              setKeySavedMsg("Key removed");
                            }}
                            title="Delete key from OS keyring"
                            className="w-8 h-8 rounded-md border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
                            style={{ borderColor: "var(--line)", color: "var(--text-muted)" }}
                          >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                          </button>
                        )}
                      </div>

                      {keySavedMsg && (
                        <div className="text-[12px]" style={{ color: "var(--sem-positive)" }}>
                          {keySavedMsg}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t" style={{ borderColor: "var(--line)" }}>
                        <div className="space-y-2">
                          <span className="text-[12px] font-medium block">Ollama local discovery</span>
                          <div className="flex gap-2">
                            <input
                              value={ollamaUrlInput}
                              onChange={(e) => setOllamaUrlInput(e.target.value)}
                              placeholder="http://localhost:11434"
                              className="flex-1 h-8 px-2 rounded-md text-[12px] mono-font border outline-none"
                              style={{
                                borderColor: "var(--line)",
                                background: "var(--surface-base)",
                                color: "var(--text-primary)",
                              }}
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                await saveCustomSettings({
                                  customBaseUrl: customBaseInput.trim(),
                                  customModels: customModelsInput.split(",").map((s) => s.trim()).filter(Boolean),
                                  ollamaBaseUrl: ollamaUrlInput.trim() || "http://localhost:11434",
                                });
                                await fetchOllamaModels();
                              }}
                              className="h-8 px-2.5 rounded-md text-[12px] border flex items-center gap-1.5 hover:bg-[var(--hover)] cursor-pointer"
                              style={{ borderColor: "var(--line)" }}
                            >
                              <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                              <span>{ollamaLoading ? "Checking" : "Discover"}</span>
                            </button>
                          </div>
                          <div className="text-[11px]" style={{ color: ollamaError ? "var(--sem-warning)" : "var(--text-muted)" }}>
                            {ollamaError
                              ? ollamaError
                              : ollamaModels.length > 0
                              ? `Found ${ollamaModels.length} local model(s): ${ollamaModels.slice(0, 3).join(", ")}`
                              : "Click Discover to fetch tags from /api/tags"}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <span className="text-[12px] font-medium block">Custom OpenAI-compatible</span>
                          <input
                            value={customBaseInput}
                            onChange={(e) => setCustomBaseInput(e.target.value)}
                            placeholder="https://your-endpoint.example/v1"
                            className="w-full h-8 px-2 rounded-md text-[12px] mono-font border outline-none"
                            style={{
                              borderColor: "var(--line)",
                              background: "var(--surface-base)",
                              color: "var(--text-primary)",
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </SettingsGroup>
                </>
              )}

              {activeTab === "code" && (
                <SettingsGroup title="Editor & Language Servers">
                  <SettingsRow
                    title="Language servers"
                    description={`${lspStatus.activeServers.length}/2 active (${lspStatus.message})`}
                  >
                    <span className="flex items-center gap-1.5 text-[12px] mono-font" style={{ color: "var(--text-muted)" }}>
                      <Cpu className="w-3.5 h-3.5" />
                      <span>{ecoMode ? "Paused" : "Lazy"}</span>
                    </span>
                  </SettingsRow>
                  <SettingsRow
                    title="Editor font size"
                    description="Monospace code size in CodeMirror."
                  >
                    <SettingsSelect
                      value={String(config.editorFontSize)}
                      onChange={(v) => patch({ editorFontSize: Number(v) })}
                      options={[11, 12, 13, 14, 15, 16, 18].map((n) => ({
                        value: String(n),
                        label: `${n}px`,
                      }))}
                    />
                  </SettingsRow>
                </SettingsGroup>
              )}

              {activeTab === "discord" && (
                <SettingsGroup title="Discord Rich Presence">
                  <SettingsRow
                    title="Enable Discord status"
                    description="Broadcast active project, file, and Git branch to Discord desktop."
                  >
                    <ToggleSwitch
                      checked={rpcConfig.enabled}
                      onChange={(v) => onChangeRpc({ ...rpcConfig, enabled: v })}
                    />
                  </SettingsRow>
                  <SettingsRow
                    title="Show file name"
                    description="Display the active file name in your Discord status."
                  >
                    <ToggleSwitch
                      checked={rpcConfig.showFileName}
                      onChange={(v) => onChangeRpc({ ...rpcConfig, showFileName: v })}
                    />
                  </SettingsRow>
                  <SettingsRow
                    title="Show workspace"
                    description="Display the current project folder name."
                  >
                    <ToggleSwitch
                      checked={rpcConfig.showWorkspace}
                      onChange={(v) => onChangeRpc({ ...rpcConfig, showWorkspace: v })}
                    />
                  </SettingsRow>
                  <SettingsRow
                    title="Show branch"
                    description="Include the active Git branch."
                  >
                    <ToggleSwitch
                      checked={rpcConfig.showBranch}
                      onChange={(v) => onChangeRpc({ ...rpcConfig, showBranch: v })}
                    />
                  </SettingsRow>
                  <SettingsRow
                    title="Show elapsed time"
                    description="Show session timer on your Discord Rich Presence card."
                  >
                    <ToggleSwitch
                      checked={rpcConfig.showElapsedTime}
                      onChange={(v) => onChangeRpc({ ...rpcConfig, showElapsedTime: v })}
                    />
                  </SettingsRow>
                  <SettingsRow title="Connection status">
                    <span
                      className="text-[11px] mono-font"
                      style={{ color: rpcStatus.connected ? "var(--sem-positive)" : "var(--text-muted)" }}
                    >
                      {rpcStatus.message}
                    </span>
                  </SettingsRow>
                </SettingsGroup>
              )}

              {activeTab === "wakatime" && (
                <SettingsGroup title="WakaTime">
                  <SettingsRow
                    title="Status"
                    description={
                      wakaStatus.configured
                        ? `Connected (${wakaStatus.source})${wakaStatus.todayText ? ` — ${wakaStatus.todayText} today` : ""}`
                        : "Automatically reads ~/.wakatime.cfg or use an API key stored in OS keyring."
                    }
                  >
                    <span
                      className="text-[11px] mono-font"
                      style={{ color: wakaStatus.configured ? "var(--sem-positive)" : "var(--text-muted)" }}
                    >
                      {wakaStatus.configured ? "Connected" : "Not configured"}
                    </span>
                  </SettingsRow>
                  <SettingsRow
                    title="WakaTime API Key"
                    description="Saved securely in Windows Credential Manager."
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="password"
                        value={wakaKeyInput}
                        onChange={(e) => setWakaKeyInput(e.target.value)}
                        placeholder="waka_..."
                        className="h-7 w-48 px-2 rounded-md border text-[12px] mono-font outline-none select-text"
                        style={{
                          borderColor: "var(--line)",
                          background: "var(--surface-base)",
                          color: "var(--text-primary)",
                        }}
                      />
                      <button
                        type="button"
                        disabled={!wakaKeyInput.trim()}
                        onClick={() => {
                          setWakaMsg(null);
                          void wakatimeSaveKey(wakaKeyInput)
                            .then((res) => {
                              setWakaStatus(res);
                              setWakaKeyInput("");
                              setWakaMsg("Saved");
                            })
                            .catch((err) => setWakaMsg(String(err)));
                        }}
                        className="h-7 px-3 rounded-md text-[12px] font-medium cursor-pointer disabled:opacity-45"
                        style={{ background: "var(--accent)", color: "#090b10" }}
                      >
                        Save
                      </button>
                      {wakaStatus.configured && wakaStatus.source === "keyring" && (
                        <button
                          type="button"
                          onClick={() => {
                            void wakatimeRemoveKey().then(() => {
                              setWakaStatus({ configured: false, source: "none", todayText: null });
                              setWakaMsg("Removed");
                            });
                          }}
                          className="h-7 px-2.5 rounded-md text-[12px] border hover:bg-[var(--hover)] cursor-pointer"
                          style={{ borderColor: "var(--line)" }}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </SettingsRow>
                  {wakaMsg && (
                    <div className="px-4 py-2 text-[11px]" style={{ color: "var(--text-secondary)" }}>
                      {wakaMsg}
                    </div>
                  )}
                </SettingsGroup>
              )}

              {activeTab === "github" && (
                <SettingsGroup title="GitHub">
                  <SettingsRow
                    title="Account"
                    description={githubProfile ? `Signed in as @${githubProfile.login}` : "Sign in from the Welcome screen or `gh auth login`."}
                  >
                    {githubProfile ? (
                      <button
                        type="button"
                        onClick={() => void signOutGithub()}
                        className="h-7 px-3 rounded-md text-[12px] border hover:bg-[var(--hover)] cursor-pointer"
                        style={{ borderColor: "var(--line)" }}
                      >
                        Sign out
                      </button>
                    ) : (
                      <span className="text-[12px]" style={{ color: "var(--text-muted)" }}>
                        Not connected
                      </span>
                    )}
                  </SettingsRow>
                </SettingsGroup>
              )}

              {activeTab === "maintenance" && (
                <SettingsGroup title="Setup & Window">
                  <SettingsRow
                    title="VS Code Settings Importer"
                    description="Import themes and editor settings from VS Code."
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        setSetupOpen(true);
                      }}
                      className="h-7 px-3 rounded-md text-[12px] border hover:bg-[var(--hover)] cursor-pointer"
                      style={{ borderColor: "var(--line)" }}
                    >
                      Open Setup
                    </button>
                  </SettingsRow>
                  <SettingsRow title="Window actions" description="Test minimize or toggle fullscreen.">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={onTestMinimize}
                        className="h-7 px-2.5 rounded-md text-[12px] border flex items-center gap-1 hover:bg-[var(--hover)] cursor-pointer"
                        style={{ borderColor: "var(--line)" }}
                      >
                        <Minimize2 className="w-3.5 h-3.5" />
                        <span>Minimize</span>
                      </button>
                      <button
                        type="button"
                        onClick={onToggleFullscreen}
                        className="h-7 px-2.5 rounded-md text-[12px] border flex items-center gap-1 hover:bg-[var(--hover)] cursor-pointer"
                        style={{ borderColor: "var(--line)" }}
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        <span>Fullscreen</span>
                      </button>
                    </div>
                  </SettingsRow>
                </SettingsGroup>
              )}

              {activeTab === "about" && (
                <SettingsGroup title="About MCode">
                  <SettingsRow title="Version" description="Lightweight Tauri v2 + CodeMirror 6 IDE">
                    <span className="mono-font text-[12px]" style={{ color: "var(--text-muted)" }}>
                      v1.1.0
                    </span>
                  </SettingsRow>
                  <SettingsRow title="Author" description="Built with Rust, React, and TypeScript">
                    <span className="text-[12px]" style={{ color: "var(--text-secondary)" }}>
                      Made by MBG
                    </span>
                  </SettingsRow>
                  <SettingsRow
                    title="Updates"
                    description={
                      updateInfo?.updateAvailable
                        ? `v${updateInfo.latestVersion} is available (current: v${updateInfo.currentVersion})`
                        : updateInfo
                        ? `Up to date (v${updateInfo.currentVersion})`
                        : "Checks GitHub Releases automatically on startup."
                    }
                  >
                    <div className="flex items-center gap-2">
                      {updateInfo?.updateAvailable && updateInfo.installerUrl && (
                        <button
                          type="button"
                          onClick={() => void installUpdate()}
                          disabled={installingUpdate}
                          className="h-7 px-3 rounded-lg text-[12px] font-medium cursor-pointer disabled:opacity-50"
                          style={{ background: "var(--accent)", color: "#ffffff" }}
                        >
                          {installingUpdate ? "Downloading…" : `Install v${updateInfo.latestVersion}`}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void checkUpdates(false)}
                        disabled={checkingUpdate}
                        className="h-7 px-3 rounded-lg text-[12px] border hover:bg-[var(--hover)] cursor-pointer disabled:opacity-50"
                        style={{ borderColor: "var(--line)", color: "var(--text-primary)" }}
                      >
                        {checkingUpdate ? "Checking…" : "Check for Updates"}
                      </button>
                    </div>
                  </SettingsRow>
                  {updateError && (
                    <div className="px-4 py-2 text-[11.5px]" style={{ color: "#f87171" }}>
                      {updateError}
                    </div>
                  )}
                </SettingsGroup>
              )}
            </div>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h3 className="text-[13px] font-medium" style={{ color: "var(--text-primary)" }}>
        {title}
      </h3>
      <div
        className="divide-y overflow-hidden rounded-xl border"
        style={{
          background: "color-mix(in srgb, var(--surface-elevated) 22%, transparent)",
          borderColor: "var(--line)",
        }}
      >
        {children}
      </div>
    </section>
  );
}

function SettingsRow({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div
      className="px-4 py-3.5 flex items-center justify-between gap-4"
      style={{ borderColor: "var(--line)" }}
    >
      <div className="min-w-0 space-y-0.5">
        <div className="text-[13px] font-medium" style={{ color: "var(--text-primary)" }}>
          {title}
        </div>
        {description && (
          <div className="text-[12px] leading-4" style={{ color: "var(--text-muted)" }}>
            {description}
          </div>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function ToggleSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="w-9 h-5 rounded-full p-0.5 transition-colors cursor-pointer flex items-center"
      style={{
        background: checked ? "#2563eb" : "rgba(148, 163, 184, 0.28)",
      }}
    >
      <span
        className="w-4 h-4 rounded-full bg-white transition-transform"
        style={{
          transform: checked ? "translateX(16px)" : "translateX(0px)",
        }}
      />
    </button>
  );
}

function SettingsSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (val: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-8 min-w-36 px-2.5 rounded-lg border text-[12px] outline-none cursor-pointer"
      style={{
        borderColor: "var(--line)",
        background: "var(--surface-base)",
        color: "var(--text-primary)",
      }}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value} style={{ background: "var(--surface-elevated)", color: "var(--text-primary)" }}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function SliderRow({
  label,
  value,
  unit,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  onChange: (val: number) => void;
}) {
  return (
    <label className="block space-y-1">
      <div className="flex items-center justify-between text-[12px]">
        <span style={{ color: "var(--text-muted)" }}>{label}</span>
        <span className="mono-font tabular-nums">
          {value}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[var(--accent)] cursor-pointer"
      />
    </label>
  );
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-[12px]" style={{ color: "var(--text-muted)" }}>
        {label}
      </span>
      <div
        className="h-8 flex items-center gap-2 px-2 rounded-md border"
        style={{ borderColor: "var(--line)", background: "var(--surface-base)" }}
      >
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-4 h-4 rounded border-0 bg-transparent cursor-pointer shrink-0"
        />
        <span className="mono-font text-[11px] truncate">{value}</span>
      </div>
    </label>
  );
}
