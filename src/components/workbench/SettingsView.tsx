import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { PanelsTopLeft, Palette, Sparkles, MessagesSquare, Clock, Github, Monitor, Check, Code2, RotateCcw, Search, SlidersHorizontal } from "lucide-react";
import { commandRegistry } from "../../core/commands";
import { useLayoutStore, type ShellProfileId } from "../../core/layoutStore";
import { BUILTIN_THEMES } from "../../core/themes";
import { AI_PROVIDERS, useAiStore } from "../../store/useAiStore";
import { useIdeStore } from "../../store/useIdeStore";
import { isGpuiAvailable, switchToGpuiMode, wakatimeGetStatus, wakatimeRemoveKey, wakatimeSaveKey, type WakaTimeStatus } from "../../types/tauri";
import type { AiProviderId } from "../../types/workspace";

const CATEGORIES = [
  { id: "common", icon: SlidersHorizontal, label: "Commonly Used" },
  { id: "editor", icon: Code2, label: "Text Editor" },
  { id: "workbench", icon: PanelsTopLeft, label: "Workbench" },
  { id: "themes", icon: Palette, label: "Appearance & Themes" },
  { id: "ai", icon: Sparkles, label: "AI & Agents" },
  { id: "discord", icon: MessagesSquare, label: "Discord RPC" },
  { id: "wakatime", icon: Clock, label: "WakaTime" },
  { id: "github", icon: Github, label: "GitHub" },
  { id: "system", icon: Monitor, label: "System & Updates" },
];

export function SettingsView() {
  const settings = useLayoutStore((s) => s.settings);
  const updateSettings = useLayoutStore((s) => s.updateSettings);
  const resetSettings = useLayoutStore((s) => s.resetSettings);
  const mode = useLayoutStore((s) => s.settingsMode);
  const setMode = useLayoutStore((s) => s.setSettingsMode);
  const category = useLayoutStore((s) => s.settingsCategory);
  const setCategory = useLayoutStore((s) => s.setSettingsCategory);

  const appearance = useIdeStore((s) => s.appearance);
  const setAppearance = useIdeStore((s) => s.setAppearance);
  const setActivePluginThemeId = useIdeStore((s) => s.setActivePluginThemeId);
  const ecoMode = useIdeStore((s) => s.ecoMode);
  const setLowEndMode = useIdeStore((s) => s.setLowEndMode);
  const rpcConfig = useIdeStore((s) => s.rpcConfig);
  const setRpcConfig = useIdeStore((s) => s.setRpcConfig);
  const rpcStatus = useIdeStore((s) => s.rpcStatus);
  const githubProfile = useIdeStore((s) => s.githubProfile);
  const signOutGithub = useIdeStore((s) => s.signOutGithub);
  const updateInfo = useIdeStore((s) => s.updateInfo);
  const checkingUpdate = useIdeStore((s) => s.checkingUpdate);
  const installingUpdate = useIdeStore((s) => s.installingUpdate);
  const checkUpdates = useIdeStore((s) => s.checkUpdates);
  const [gpuiReady, setGpuiReady] = useState(false);
  const [gpuiError, setGpuiError] = useState<string | null>(null);

  useEffect(() => {
    void isGpuiAvailable().then(setGpuiReady).catch(() => setGpuiReady(false));
  }, []);
  const installUpdate = useIdeStore((s) => s.installUpdate);
  const setSetupOpen = useIdeStore((s) => s.setSetupOpen);

  const agentStatuses = useAiStore((s) => s.agentStatuses);
  const aiProvider = useAiStore((s) => s.provider);
  const setAiProvider = useAiStore((s) => s.setProvider);
  const keyConfigured = useAiStore((s) => s.keyConfigured);
  const saveApiKey = useAiStore((s) => s.saveApiKey);
  const removeApiKey = useAiStore((s) => s.removeApiKey);
  const installAgent = useAiStore((s) => s.installAgent);
  const signInAgent = useAiStore((s) => s.signInAgent);

  const [query, setQuery] = useState("");
  const [jsonText, setJsonText] = useState(() => JSON.stringify(settings, null, 2));
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [jsonSaved, setJsonSaved] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const [wakaKey, setWakaKey] = useState("");
  const [wakaStatus, setWakaStatus] = useState<WakaTimeStatus>({ configured: false, source: "none", todayText: null });

  useEffect(() => {
    setJsonText(JSON.stringify(settings, null, 2));
  }, [settings]);

  useEffect(() => {
    void wakatimeGetStatus().then(setWakaStatus).catch(() => {});
  }, []);

  const syncEditorSetting = (partial: Partial<typeof settings>) => {
    updateSettings(partial);
    const ide = useIdeStore.getState();
    if (partial.wordWrap !== undefined && ide.wordWrap !== partial.wordWrap) ide.toggleWordWrap();
    if (partial.tabSize !== undefined && ide.tabSize !== partial.tabSize) ide.toggleTabSize();
    if (partial.autoSave !== undefined && ide.autoSave !== partial.autoSave) ide.toggleAutoSave();
    if (partial.fontSize !== undefined) {
      ide.setAppearance({ ...ide.appearance, editorFontSize: partial.fontSize });
    }
  };

  const applyTheme = (themeId: string) => {
    const t = BUILTIN_THEMES.find((b) => b.id === themeId);
    if (!t) return;
    setActivePluginThemeId(null);
    updateSettings({ themeId });
    setAppearance({
      ...appearance,
      presetId: themeId,
      isLightTheme: t.isLight,
      surfaceBase: t.bgEditor,
      surfaceElevated: t.bgElevated,
      textPrimary: t.textPrimary,
      textMuted: t.textMuted,
      accentColor: t.accent,
    });
  };

  const applyJson = () => {
    try {
      const parsed = JSON.parse(jsonText) as Partial<typeof settings>;
      syncEditorSetting(parsed);
      setJsonError(null);
      setJsonSaved(true);
      window.setTimeout(() => setJsonSaved(false), 1600);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "Invalid JSON");
    }
  };

  const q = query.trim().toLowerCase();
  const showItem = (text: string) => !q || text.toLowerCase().includes(q);

  const visibleCategory = useMemo(() => (q ? "all" : category), [q, category]);

  return (
    <div className="preferences h-full flex flex-col overflow-hidden" style={{ color: "var(--text-primary)" }}>
      {/* Top Search & JSON Toggle Bar */}
      <div className="px-4 py-3 border-b shrink-0 flex flex-wrap items-center gap-2" style={{ borderColor: "var(--border-subtle)" }}>
        <div
          className="flex-1 min-w-[135px] h-[32px] px-2.5 rounded-lg border flex items-center gap-2 focus-within:border-[var(--border-focus)]"
          style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)" }}
        >
          <Search className="w-3.5 h-3.5 opacity-70" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search settings"
            className="flex-1 min-w-0 bg-transparent outline-none text-[13px] select-text"
          />
        </div>

        <button
          type="button"
          onClick={() => setMode(mode === "ui" ? "json" : "ui")}
          title={mode === "ui" ? "Open Settings (JSON)" : "Open Settings (UI)"}
          className="h-[28px] px-2.5 rounded-lg border flex items-center gap-1.5 text-[12px] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
        >
          {mode === "ui" ? (
            <>
              <Code2 className="w-3.5 h-3.5" />
              <span>settings.json</span>
            </>
          ) : (
            <>
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>UI View</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => commandRegistry.execute("workbench.action.openGlobalKeybindings")}
          className="h-[28px] px-2.5 rounded-lg border text-[12px] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
        >
          Keybindings
        </button>

        <button
          type="button"
          onClick={resetSettings}
          title="Reset workbench settings"
          className="w-[28px] h-[28px] rounded-lg border flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          style={{ borderColor: "var(--border-strong)", color: "var(--text-muted)" }}
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>

      {mode === "json" ? (
        <div className="flex-1 min-h-0 flex flex-col p-5 gap-3">
          <div className="flex items-center justify-between text-[12px]">
            <span style={{ color: "var(--text-muted)" }}>User Settings (JSON)</span>
            <div className="flex items-center gap-2">
              {jsonError && <span style={{ color: "var(--sem-negative)" }}>{jsonError}</span>}
              {jsonSaved && (
                <span className="flex items-center gap-1" style={{ color: "var(--sem-positive)" }}>
                  <Check className="w-3.5 h-3.5" /> Saved
                </span>
              )}
              <button
                type="button"
                onClick={applyJson}
                className="h-[30px] px-3 rounded-lg text-[12px] font-medium cursor-pointer"
                style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
              >
                Apply JSON
              </button>
            </div>
          </div>
          <textarea
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            spellCheck={false}
            className="flex-1 w-full p-3 rounded-lg border mono-font text-[12.5px] leading-[1.5] outline-none resize-none select-text focus:border-[var(--border-focus)]"
            style={{
              background: "color-mix(in srgb, var(--glass-sidebar) 65%, transparent)",
              borderColor: "var(--border-strong)",
              color: "var(--text-primary)",
            }}
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Category TOC */}
          <nav className="pref-nav shrink-0 border-r overflow-y-auto" style={{ borderColor: "var(--border-subtle)" }}>
            {CATEGORIES.map((c) => {
              const active = visibleCategory === c.id;
              return (
                <button
                  key={c.id}
                  title={c.label}
                  aria-label={c.label}
                  aria-pressed={active}
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setCategory(c.id);
                  }}
                  className="flex items-center gap-2.5 w-full h-9 px-2.5 rounded-lg text-[13px] text-left cursor-pointer hover:bg-[var(--bg-hover)]"
                  style={{
                    color: active ? "var(--text-primary)" : "var(--text-secondary)",
                    background: active ? "var(--bg-active)" : undefined,
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  <c.icon size={16} strokeWidth={1.7} className="shrink-0" />
                  <span className="truncate">{c.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Settings body */}
          <div className="pref-body flex-1 min-w-0 overflow-y-auto select-text" key={visibleCategory}>
            <h2>{CATEGORIES.find(c => c.id === visibleCategory)?.label ?? "Search results"}</h2>
            {(visibleCategory === "all" || visibleCategory === "common" || visibleCategory === "editor") && (
              <div className="space-y-4">
                {showItem("auto save files automatically") && (
                  <SettingItem scope="Files" title="Auto Save" desc="Save changes automatically after a short pause.">
                    <Toggle value={settings.autoSave} onChange={(v) => syncEditorSetting({ autoSave: v })} />
                  </SettingItem>
                )}
                {showItem("font size editor") && (
                  <SettingItem scope="Editor" title="Font Size" desc="Controls the font size in pixels.">
                    <input
                      type="number"
                      min={10}
                      max={28}
                      value={settings.fontSize}
                      onChange={(e) => syncEditorSetting({ fontSize: Math.max(10, Math.min(28, Number(e.target.value) || 13)) })}
                      className="h-[30px] w-20 px-2 rounded-lg border text-[12px] outline-none"
                      style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)" }}
                    />
                  </SettingItem>
                )}
                {showItem("font family monospace") && (
                  <SettingItem scope="Editor" title="Font Family" desc="Controls the monospace font family stack.">
                    <input
                      value={settings.fontFamily}
                      onChange={(e) => syncEditorSetting({ fontFamily: e.target.value })}
                      className="h-[30px] w-72 px-2 rounded-lg border text-[12px] mono-font outline-none"
                      style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)" }}
                    />
                  </SettingItem>
                )}
                {showItem("font ligatures") && (
                  <SettingItem scope="Editor" title="Font Ligatures" desc="Enables/Disables font ligatures in CodeMirror 6.">
                    <Toggle value={settings.fontLigatures} onChange={(v) => syncEditorSetting({ fontLigatures: v })} />
                  </SettingItem>
                )}
                {showItem("tab size indentation spaces") && (
                  <SettingItem scope="Editor" title="Tab Size" desc="The number of spaces a tab is equal to.">
                    <select
                      value={settings.tabSize}
                      onChange={(e) => syncEditorSetting({ tabSize: Number(e.target.value) as 2 | 4 })}
                      className="h-[30px] px-2 rounded-lg border text-[12px] outline-none"
                      style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)" }}
                    >
                      <option value={2}>2</option>
                      <option value={4}>4</option>
                    </select>
                  </SettingItem>
                )}
                {showItem("word wrap lines") && (
                  <SettingItem scope="Editor" title="Word Wrap" desc="Controls how lines should wrap in the editor.">
                    <Toggle value={settings.wordWrap} onChange={(v) => syncEditorSetting({ wordWrap: v })} />
                  </SettingItem>
                )}
                {showItem("minimap preview") && (
                  <SettingItem scope="Editor" title="Minimap: Enabled" desc="Controls whether the minimap is shown on the right.">
                    <Toggle value={settings.minimap} onChange={(v) => syncEditorSetting({ minimap: v })} />
                  </SettingItem>
                )}
                {showItem("sticky scroll header") && (
                  <SettingItem scope="Editor" title="Sticky Scroll: Enabled" desc="Shows nested enclosing scopes pinned at the top of the editor.">
                    <Toggle value={settings.stickyScroll} onChange={(v) => syncEditorSetting({ stickyScroll: v })} />
                  </SettingItem>
                )}
                {showItem("bracket pair colorization") && (
                  <SettingItem scope="Editor" title="Bracket Pair Colorization" desc="Colorizes nested (), [], and {} pairs.">
                    <Toggle value={settings.bracketPairColorization} onChange={(v) => syncEditorSetting({ bracketPairColorization: v })} />
                  </SettingItem>
                )}
                {showItem("indent guides") && (
                  <SettingItem scope="Editor" title="Guides: Indentation" desc="Controls whether the editor renders vertical indentation guides.">
                    <Toggle value={settings.indentGuides} onChange={(v) => syncEditorSetting({ indentGuides: v })} />
                  </SettingItem>
                )}
                {showItem("line numbers gutter") && (
                  <SettingItem scope="Editor" title="Line Numbers" desc="Controls the display of line numbers.">
                    <select
                      value={settings.lineNumbers}
                      onChange={(e) => syncEditorSetting({ lineNumbers: e.target.value as "on" | "relative" | "off" })}
                      className="h-[30px] px-2 rounded-lg border text-[12px] outline-none"
                      style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)" }}
                    >
                      <option value="on">on</option>
                      <option value="off">off</option>
                    </select>
                  </SettingItem>
                )}
              </div>
            )}

            {(visibleCategory === "all" || visibleCategory === "common" || visibleCategory === "workbench") && (
              <div className="space-y-4">
                {showItem("breadcrumbs path navigation") && (
                  <SettingItem scope="Workbench" title="Breadcrumbs: Enabled" desc="Show interactive file path and symbol breadcrumbs above the editor.">
                    <Toggle value={settings.breadcrumbs} onChange={(v) => syncEditorSetting({ breadcrumbs: v })} />
                  </SettingItem>
                )}
                {showItem("terminal default shell profile") && (
                  <SettingItem scope="Terminal" title="Default Profile" desc="Default shell used when creating a new integrated terminal.">
                    <select
                      value={settings.defaultShell}
                      onChange={(e) => syncEditorSetting({ defaultShell: e.target.value as ShellProfileId })}
                      className="h-[30px] px-2 rounded-lg border text-[12px] outline-none"
                      style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)" }}
                    >
                      <option value="powershell.exe">Windows PowerShell</option>
                      <option value="pwsh.exe">PowerShell 7 (pwsh)</option>
                      <option value="cmd.exe">Command Prompt</option>
                      <option value="bash">Bash</option>
                      <option value="zsh">Zsh</option>
                      <option value="sh">POSIX sh</option>
                    </select>
                  </SettingItem>
                )}
                {showItem("confirm delete explorer") && (
                  <SettingItem scope="Explorer" title="Confirm Delete" desc="Ask for confirmation before deleting files from disk.">
                    <Toggle value={settings.confirmDelete} onChange={(v) => syncEditorSetting({ confirmDelete: v })} />
                  </SettingItem>
                )}
              </div>
            )}

            {(visibleCategory === "all" || visibleCategory === "themes") && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-[13px] font-semibold">Color Theme</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {BUILTIN_THEMES.map((theme) => {
                      const active = settings.themeId === theme.id;
                      return (
                        <button
                          key={theme.id}
                          type="button"
                          onClick={() => applyTheme(theme.id)}
                          className="p-2.5 rounded-[4px] border text-left cursor-pointer hover:bg-[var(--bg-hover)] flex items-center justify-between gap-2"
                          style={{
                            borderColor: active ? "var(--accent)" : "var(--border-strong)",
                            background: active
                              ? "var(--accent-soft)"
                              : "color-mix(in srgb, var(--glass-sidebar) 60%, transparent)",
                          }}
                        >
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-medium truncate">{theme.name}</div>
                            <div className="text-[11px] truncate" style={{ color: "var(--text-muted)" }}>{theme.description}</div>
                          </div>
                          <span className="flex gap-1 shrink-0">
                            <span className="w-3.5 h-3.5 rounded-lg border" style={{ background: theme.bgEditor, borderColor: "var(--border-strong)" }} />
                            <span className="w-3.5 h-3.5 rounded-lg" style={{ background: theme.accent }} />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <SettingItem scope="Performance" title="Power Saving Mode" desc="Disables animations and background language servers.">
                  <Toggle value={ecoMode} onChange={(v) => void setLowEndMode(v)} />
                </SettingItem>
                <SettingItem
                  scope="Performance"
                  title="Low Usage Mode (GPUI Renderer)"
                  desc={
                    gpuiError ??
                    (gpuiReady
                      ? "Restarts MCode into the native DirectX 11 GPUI renderer (~17 MB RAM, no WebView2). Your current folder and extensions carry over."
                      : "mcode-gpui.exe was not found next to MCode.")
                  }
                >
                  <button
                    type="button"
                    disabled={!gpuiReady}
                    onClick={() => {
                      setGpuiError(null);
                      const st = useIdeStore.getState();
                      const activeProj = st.projects.find((p) => p.id === st.activeProjectId) ?? st.projects[0] ?? null;
                      void switchToGpuiMode(activeProj?.path ?? null).catch((err) => {
                        setGpuiError(err instanceof Error ? err.message : String(err));
                      });
                    }}
                    className="h-[30px] px-3 rounded-lg border text-[12px] cursor-pointer hover:bg-[var(--bg-hover)] disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                    style={{
                      borderColor: gpuiReady ? "var(--accent)" : "var(--border-strong)",
                      color: gpuiReady ? "var(--accent)" : "var(--text-muted)",
                    }}
                  >
                    Switch to GPUI
                  </button>
                </SettingItem>
              </div>
            )}

            {(visibleCategory === "all" || visibleCategory === "ai") && (
              <div className="space-y-4">
                <div className="text-[13px] font-semibold">Built-in CLI Agents</div>
                {agentStatuses.map((a) => (
                  <SettingItem key={a.id} scope="Agent" title={a.label} desc={a.signedIn ? "Signed in and ready" : a.installed ? "Installed · sign in required" : a.installCmd}>
                    {a.signedIn ? (
                      <span className="text-[11.5px]" style={{ color: "var(--sem-positive)" }}>Ready</span>
                    ) : a.installed ? (
                      <button type="button" onClick={() => signInAgent(a.id)} className="h-[24px] px-2.5 rounded-lg border text-[11.5px] cursor-pointer" style={{ borderColor: "var(--accent)", color: "var(--accent)" }}>
                        Sign in
                      </button>
                    ) : (
                      <button type="button" onClick={() => installAgent(a.id)} className="h-[24px] px-2.5 rounded-lg border text-[11.5px] cursor-pointer" style={{ borderColor: "var(--border-strong)" }}>
                        Install
                      </button>
                    )}
                  </SettingItem>
                ))}
                <div className="pt-2 space-y-2 border-t" style={{ borderColor: "var(--border-subtle)" }}>
                  <div className="text-[13px] font-semibold">API Keys (OS Keyring)</div>
                  <div className="flex items-center gap-2">
                    <select
                      value={aiProvider}
                      onChange={(e) => setAiProvider(e.target.value as AiProviderId)}
                      className="h-[30px] px-2 rounded-lg border text-[12px] outline-none"
                      style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)" }}
                    >
                      {AI_PROVIDERS.map((p) => (
                        <option key={p.id} value={p.id}>{p.label}</option>
                      ))}
                    </select>
                    <input
                      type="password"
                      value={keyInput}
                      onChange={(e) => setKeyInput(e.target.value)}
                      placeholder={keyConfigured[aiProvider] ? "Saved (paste to replace)" : "Paste API key"}
                      className="flex-1 h-[30px] px-2 rounded-lg border text-[12px] mono-font outline-none"
                      style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)" }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!keyInput.trim()) return;
                        void saveApiKey(aiProvider, keyInput).then(() => setKeyInput(""));
                      }}
                      className="h-[30px] px-3 rounded-lg text-[12px] cursor-pointer"
                      style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                    >
                      Save
                    </button>
                    {keyConfigured[aiProvider] && (
                      <button
                        type="button"
                        onClick={() => void removeApiKey(aiProvider)}
                        className="h-[30px] px-2.5 rounded-lg border text-[12px] cursor-pointer"
                        style={{ borderColor: "var(--border-strong)" }}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {(visibleCategory === "all" || visibleCategory === "discord") && (
              <div className="space-y-4">
                <SettingItem scope="Discord" title="Enable Discord Rich Presence" desc={rpcStatus.message}>
                  <Toggle value={rpcConfig.enabled} onChange={(v) => setRpcConfig({ ...rpcConfig, enabled: v })} />
                </SettingItem>
                <SettingItem scope="Discord" title="Show File Name">
                  <Toggle value={rpcConfig.showFileName} onChange={(v) => setRpcConfig({ ...rpcConfig, showFileName: v })} />
                </SettingItem>
                <SettingItem scope="Discord" title="Show Workspace">
                  <Toggle value={rpcConfig.showWorkspace} onChange={(v) => setRpcConfig({ ...rpcConfig, showWorkspace: v })} />
                </SettingItem>
                <SettingItem scope="Discord" title="Show Git Branch">
                  <Toggle value={rpcConfig.showBranch} onChange={(v) => setRpcConfig({ ...rpcConfig, showBranch: v })} />
                </SettingItem>
              </div>
            )}

            {(visibleCategory === "all" || visibleCategory === "wakatime") && (
              <div className="space-y-4">
                <SettingItem scope="WakaTime" title="Status" desc={wakaStatus.configured ? `Connected (${wakaStatus.source})` : "Not configured"}>
                  <span className="text-[11.5px]" style={{ color: wakaStatus.configured ? "var(--sem-positive)" : "var(--text-muted)" }}>
                    {wakaStatus.todayText ?? (wakaStatus.configured ? "Active" : "Off")}
                  </span>
                </SettingItem>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={wakaKey}
                    onChange={(e) => setWakaKey(e.target.value)}
                    placeholder="waka_..."
                    className="flex-1 h-[30px] px-2 rounded-lg border text-[12px] mono-font outline-none"
                    style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)" }}
                  />
                  <button
                    type="button"
                    onClick={() => void wakatimeSaveKey(wakaKey).then((res) => { setWakaStatus(res); setWakaKey(""); })}
                    className="h-[30px] px-3 rounded-lg text-[12px] cursor-pointer"
                    style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                  >
                    Save
                  </button>
                  {wakaStatus.configured && wakaStatus.source === "keyring" && (
                    <button
                      type="button"
                      onClick={() => void wakatimeRemoveKey().then(() => setWakaStatus({ configured: false, source: "none", todayText: null }))}
                      className="h-[30px] px-2.5 rounded-lg border text-[12px] cursor-pointer"
                      style={{ borderColor: "var(--border-strong)" }}
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            )}

            {(visibleCategory === "all" || visibleCategory === "github") && (
              <SettingItem scope="GitHub" title="Account" desc={githubProfile ? `Signed in as @${githubProfile.login}` : "Not connected"}>
                {githubProfile ? (
                  <button
                    type="button"
                    onClick={() => void signOutGithub()}
                    className="h-[30px] px-3 rounded-lg border text-[12px] cursor-pointer"
                    style={{ borderColor: "var(--border-strong)" }}
                  >
                    Sign Out
                  </button>
                ) : (
                  <span className="text-[12px]" style={{ color: "var(--text-muted)" }}>Use `gh auth login`</span>
                )}
              </SettingItem>
            )}

            {(visibleCategory === "all" || visibleCategory === "system") && (
              <div className="space-y-4">
                <SettingItem scope="Setup" title="VS Code Settings Importer" desc="Open the guided setup and VS Code importer.">
                  <button
                    type="button"
                    onClick={() => setSetupOpen(true)}
                    className="h-[30px] px-3 rounded-lg border text-[12px] cursor-pointer hover:bg-[var(--bg-hover)]"
                    style={{ borderColor: "var(--border-strong)" }}
                  >
                    Open Setup
                  </button>
                </SettingItem>
                <SettingItem
                  scope="Updates"
                  title="MCode v1.3.0"
                  desc={updateInfo?.updateAvailable ? `Update v${updateInfo.latestVersion} available` : "Check GitHub Releases for updates."}
                >
                  <div className="flex gap-2">
                    {updateInfo?.updateAvailable && updateInfo.installerUrl && (
                      <button
                        type="button"
                        disabled={installingUpdate}
                        onClick={() => void installUpdate()}
                        className="h-[30px] px-3 rounded-lg text-[12px] cursor-pointer"
                        style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                      >
                        {installingUpdate ? "Downloading…" : "Install Update"}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={checkingUpdate}
                      onClick={() => void checkUpdates(false)}
                      className="h-[30px] px-3 rounded-lg border text-[12px] cursor-pointer hover:bg-[var(--bg-hover)]"
                      style={{ borderColor: "var(--border-strong)" }}
                    >
                      {checkingUpdate ? "Checking…" : "Check for Updates"}
                    </button>
                  </div>
                </SettingItem>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const SettingTitle = createContext("Setting");

function SettingItem({
  scope,
  title,
  desc,
  children,
}: {
  scope: string;
  title: string;
  desc?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="pref-row" role="group" aria-label={title}>
      <div className="text-[13px]" title={scope}>
        <span className="font-semibold" style={{ color: "var(--text-primary)" }}>{title}</span>
      </div>
      {desc && (
        <div className="text-[12px]" style={{ color: "var(--text-secondary)" }}>
          {desc}
        </div>
      )}
      <div className="pref-value"><SettingTitle.Provider value={title}>{children}</SettingTitle.Provider></div>
    </div>
  );
}

function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={useContext(SettingTitle)}
      aria-checked={value}
      onClick={() => onChange(!value)}
      className="pref-switch"
      style={{
        background: value ? "var(--accent)" : "var(--bg-input)",
        borderColor: value ? "var(--accent)" : "var(--border-strong)",
        color: "var(--accent-fg)",
      }}
    >
      <span />
    </button>
  );
}
