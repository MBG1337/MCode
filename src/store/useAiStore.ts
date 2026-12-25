import { create } from "zustand";
import {
  agentCancelRun,
  agentCheckStatuses,
  agentInstallAntigravity,
  agentRunPrompt,
  agentSaveGoogleKey,
  agentStartAgyOauth,
  agyListHistory,
  agyListModels,
  agyReadHistory,
  aiCancelStream,
  aiDeleteApiKey,
  aiHasApiKey,
  aiListModels,
  aiListOllamaModels,
  aiLoadSettings,
  aiSaveSettings,
  aiSetApiKey,
  aiStreamChat,
  installSkill,
  listInstalledSkills,
  openExternalUrl,
  readTextFile,
  sendWindowsNotification,
  type AgyConversationSummary,
  type InstalledSkill,
} from "../types/tauri";
import type {
  AiCustomSettings,
  AiFixTarget,
  AiProviderId,
  AiThread,
  CliAgentId,
  CliAgentStatus,
} from "../types/workspace";
import { useIdeStore } from "./useIdeStore";

export interface AiProviderMeta {
  id: AiProviderId;
  label: string;
  requiresKey: boolean;
  defaultModels: string[];
}

export const AI_PROVIDERS: AiProviderMeta[] = [
  {
    id: "gemini",
    label: "Gemini",
    requiresKey: true,
    defaultModels: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
  },
  {
    id: "anthropic",
    label: "Anthropic",
    requiresKey: true,
    defaultModels: ["claude-sonnet-4-20250514", "claude-3-7-sonnet-latest", "claude-3-5-haiku-latest"],
  },
  {
    id: "openai",
    label: "OpenAI",
    requiresKey: true,
    defaultModels: ["gpt-4o-mini", "gpt-4o", "o3-mini"],
  },
  {
    id: "groq",
    label: "Groq",
    requiresKey: true,
    defaultModels: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    requiresKey: true,
    defaultModels: ["anthropic/claude-sonnet-4", "google/gemini-2.5-flash", "deepseek/deepseek-r1"],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    requiresKey: true,
    defaultModels: ["deepseek-chat", "deepseek-reasoner"],
  },
  {
    id: "ollama",
    label: "Ollama (Local)",
    requiresKey: false,
    defaultModels: [],
  },
  {
    id: "custom",
    label: "Custom OpenAI",
    requiresKey: true,
    defaultModels: [],
  },
];

const PROVIDER_STORAGE_KEY = "mcode.ai.prefs.v1";

interface SavedAiPrefs {
  provider: AiProviderId;
  modelId: string;
  temperature: number;
}

function loadPrefs(): SavedAiPrefs {
  try {
    const raw = localStorage.getItem(PROVIDER_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as SavedAiPrefs;
  } catch {
    // Ignore invalid prefs
  }
  return {
    provider: "gemini",
    modelId: "gemini-2.5-flash",
    temperature: 0.2,
  };
}

function savePrefs(prefs: SavedAiPrefs): void {
  try {
    localStorage.setItem(PROVIDER_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage error
  }
}

interface AiStoreState {
  authMode: "agent" | "api";
  selectedAgent: CliAgentId;
  agyModel: string;
  agyModels: string[];
  agentStatuses: CliAgentStatus[];
  sessionUsage: { requests: number; inputTokensEst: number; outputTokensEst: number };
  installingAgentId: CliAgentId | null;
  installStatusText: string | null;
  signingInAgentId: CliAgentId | null;
  agentKeyError: string | null;

  provider: AiProviderId;
  modelId: string;
  temperature: number;
  customSettings: AiCustomSettings;
  fetchedModels: Partial<Record<AiProviderId, string[]>>;
  modelsLoading: boolean;
  modelsError: string | null;
  ollamaModels: string[];
  ollamaLoading: boolean;
  ollamaError: string | null;
  keyConfigured: Record<AiProviderId, boolean>;

  threads: AiThread[];
  activeThreadId: string;
  streamingRequestId: string | null;
  composerDraft: string;
  pendingFixTarget: AiFixTarget | null;
  workspaceContextEnabled: boolean;
  agyHistory: AgyConversationSummary[];
  agySyncing: boolean;
  skills: InstalledSkill[];

  syncAgyHistory: () => Promise<void>;
  loadAgyConversation: (conv: AgyConversationSummary) => Promise<void>;
  refreshSkills: (workspacePath: string | null) => Promise<void>;
  installSkillFromPath: (sourcePath: string, workspacePath: string | null) => Promise<InstalledSkill>;

  initAiStore: () => Promise<void>;
  setAuthMode: (mode: "agent" | "api") => void;
  setSelectedAgent: (agent: CliAgentId) => void;
  setAgyModel: (model: string) => void;
  refreshAgyModels: () => Promise<void>;
  refreshAgentStatuses: () => Promise<void>;
  signInAgent: (agent: CliAgentId) => void;
  installAgent: (agent: CliAgentId) => void;
  submitAgentGoogleKey: (key: string) => Promise<void>;
  cancelAgentWait: () => void;
  toggleWorkspaceContext: () => void;
  setProvider: (provider: AiProviderId) => void;
  setModelId: (modelId: string) => void;
  setTemperature: (temp: number) => void;
  saveCustomSettings: (next: AiCustomSettings) => Promise<void>;
  fetchProviderModels: (targetProvider?: AiProviderId) => Promise<void>;
  fetchOllamaModels: () => Promise<void>;
  saveApiKey: (provider: AiProviderId, key: string) => Promise<void>;
  removeApiKey: (provider: AiProviderId) => Promise<void>;

  setComposerDraft: (draft: string) => void;
  triggerAskAi: (prompt: string, fixTarget?: AiFixTarget) => void;

  newThread: (projectId?: string, branch?: string) => void;
  selectThread: (id: string) => void;
  togglePinThread: (id: string) => void;
  toggleSettleThread: (id: string) => void;

  sendMessage: (content: string, projectId?: string, branch?: string) => Promise<void>;
  stopStreaming: () => Promise<void>;
}

const initialPrefs = loadPrefs();

let statusPoll: Promise<void> | undefined;

export const useAiStore = create<AiStoreState>((set, get) => ({
  authMode: "agent",
  selectedAgent: "agy",
  agyModel: "default",
  agyModels: [
    "default",
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.8-pro",
    "claude-sonnet-4-6",
    "claude-opus-4-6",
  ],
  sessionUsage: { requests: 0, inputTokensEst: 0, outputTokensEst: 0 },
  agentStatuses: [
    { id: "agy", label: "Antigravity", binary: "agy", installed: false, signedIn: false, installCmd: "Download from antigravity.google", loginCmd: "agy" },
    { id: "claude", label: "Claude Code", binary: "claude", installed: false, signedIn: false, installCmd: "npm install -g @anthropic-ai/claude-code", loginCmd: "claude login" },
    { id: "codex", label: "Codex", binary: "codex", installed: false, signedIn: false, installCmd: "npm install -g @openai/codex", loginCmd: "codex login" },
    { id: "gemini", label: "Gemini CLI", binary: "gemini", installed: false, signedIn: false, installCmd: "npm install -g @google/gemini-cli", loginCmd: "gemini" },
    { id: "opencode", label: "OpenCode", binary: "opencode", installed: false, signedIn: false, installCmd: "npm install -g opencode-ai", loginCmd: "opencode auth login" },
  ],
  installingAgentId: null,
  installStatusText: null,
  signingInAgentId: null,
  agentKeyError: null,

  provider: initialPrefs.provider,
  modelId: initialPrefs.modelId,
  temperature: initialPrefs.temperature,
  customSettings: {
    customBaseUrl: "",
    customModels: [],
    ollamaBaseUrl: "http://localhost:11434",
  },
  fetchedModels: {},
  modelsLoading: false,
  modelsError: null,
  ollamaModels: [],
  ollamaLoading: false,
  ollamaError: null,
  keyConfigured: {
    gemini: false,
    anthropic: false,
    openai: false,
    groq: false,
    openrouter: false,
    deepseek: false,
    ollama: false,
    custom: false,
  },

  threads: [
    {
      id: "ai-thread-1",
      projectId: "default",
      title: "New AI Thread",
      branch: "main",
      messages: [],
    },
  ],
  activeThreadId: "ai-thread-1",
  streamingRequestId: null,
  composerDraft: "",
  pendingFixTarget: null,
  workspaceContextEnabled: true,
  agyHistory: [],
  agySyncing: false,
  skills: [],

  syncAgyHistory: async () => {
    set({ agySyncing: true });
    try {
      const agyHistory = await agyListHistory().catch(() => []);
      set({ agyHistory });
    } finally {
      set({ agySyncing: false });
    }
  },

  loadAgyConversation: async (conv) => {
    const existing = get().threads.find((t) => t.id === `agy-${conv.id}`);
    if (existing) {
      set({ activeThreadId: existing.id });
      return;
    }
    const msgs = await agyReadHistory(conv.id).catch(() => []);
    const thread: AiThread = {
      id: `agy-${conv.id}`,
      projectId: useIdeStore.getState().activeProjectId || "default",
      title: conv.title,
      branch: useIdeStore.getState().gitOverview.branch || "main",
      messages: msgs.map((m, idx) => ({
        id: `agy-m-${conv.id}-${idx}`,
        role: m.role,
        content: m.content,
        timestamp: m.timestamp ? m.timestamp.slice(11, 16) : "",
        model: "agy",
      })),
    };
    set((state) => ({
      threads: [thread, ...state.threads],
      activeThreadId: thread.id,
    }));
  },

  refreshSkills: async (workspacePath) => {
    const skills = await listInstalledSkills(workspacePath).catch(() => []);
    set({ skills });
  },

  installSkillFromPath: async (sourcePath, workspacePath) => {
    const installed = await installSkill(sourcePath, workspacePath);
    await get().refreshSkills(workspacePath);
    return installed;
  },

  initAiStore: async () => {
    const [agentStatuses, settings, ...statuses] = await Promise.all([
      agentCheckStatuses().catch(() => get().agentStatuses),
      aiLoadSettings().catch(() => ({
        customBaseUrl: "",
        customModels: [],
        ollamaBaseUrl: "http://localhost:11434",
      })),
      ...AI_PROVIDERS.map(async (p) => [p.id, await aiHasApiKey(p.id).catch(() => false)] as const),
    ]);

    const keyConfigured = { ...get().keyConfigured };
    for (const [id, ok] of statuses) {
      keyConfigured[id] = ok;
    }
    const firstSignedIn = agentStatuses.find((a) => a.signedIn)?.id ?? agentStatuses.find((a) => a.installed)?.id;
    set((s) => ({
      agentStatuses,
      selectedAgent: firstSignedIn ?? s.selectedAgent,
      customSettings: settings,
      keyConfigured,
    }));

    const currentProvider = get().provider;
    if (get().authMode === "api" && (currentProvider === "ollama" || keyConfigured[currentProvider])) {
      void get().fetchProviderModels(currentProvider);
    }
    void get().refreshAgyModels();
  },

  setAuthMode: (authMode) => set({ authMode }),
  setSelectedAgent: (selectedAgent) => set({ selectedAgent }),
  setAgyModel: (agyModel) => set({ agyModel }),
  refreshAgyModels: async () => {
    const models = await agyListModels().catch(() => get().agyModels);
    const agyModels = models.includes("default") ? models : ["default", ...models];
    set((s) => ({
      agyModels,
      agyModel: agyModels.includes(s.agyModel) ? s.agyModel : "default",
    }));
  },
  refreshAgentStatuses: () => statusPoll ??= (async () => {
    const agentStatuses = await agentCheckStatuses().catch(() => get().agentStatuses);
    const { installingAgentId, signingInAgentId } = get();
    const installedDone =
      installingAgentId && agentStatuses.find((a) => a.id === installingAgentId)?.installed;
    const signInDone =
      signingInAgentId && agentStatuses.find((a) => a.id === signingInAgentId)?.signedIn;
    set({
      agentStatuses,
      ...(installedDone ? { installingAgentId: null } : {}),
      ...(signInDone ? { signingInAgentId: null } : {}),
    });
  })().finally(() => { statusPoll = undefined; }),
  signInAgent: (agent) => {
    const info = get().agentStatuses.find((a) => a.id === agent);
    if (!info) return;
    set({ signingInAgentId: agent, agentKeyError: null });
    if (agent === "agy") {
      void agentStartAgyOauth()
        .catch((err) => {
          set({ agentKeyError: err instanceof Error ? err.message : String(err) });
        });
    } else if (agent === "gemini") {
      void openExternalUrl("https://aistudio.google.com/apikey").catch(() => {});
    } else {
      useIdeStore.getState().runInTerminal(`${info.loginCmd}\r`);
    }
    let checks = 0;
    const timer = window.setInterval(() => {
      if (document.hidden && get().signingInAgentId === agent) return;
      checks++;
      if (get().signingInAgentId !== agent || checks > 45) {
        window.clearInterval(timer);
        if (get().signingInAgentId === agent && checks > 45) {
          set({ signingInAgentId: null });
        }
        return;
      }
      void get().refreshAgentStatuses();
    }, 2500);
  },
  installAgent: (agent) => {
    const info = get().agentStatuses.find((a) => a.id === agent);
    if (!info) return;
    set({
      installingAgentId: agent,
      installStatusText:
        agent === "agy" ? "Starting automatic Antigravity install…" : `Running ${info.installCmd}…`,
      agentKeyError: null,
    });
    if (agent === "agy") {
      void agentInstallAntigravity((p) => {
        set({ installStatusText: p.status });
        if (p.installed) {
          void get().refreshAgentStatuses();
        }
      }).catch((err) => {
        set({ agentKeyError: err instanceof Error ? err.message : String(err) });
      });
    } else if (info.installCmd.startsWith("npm ")) {
      useIdeStore.getState().runInTerminal(`${info.installCmd}\r`);
    }
    let checks = 0;
    const timer = window.setInterval(() => {
      if (document.hidden && get().installingAgentId === agent) return;
      checks++;
      if (get().installingAgentId !== agent || checks > 60) {
        window.clearInterval(timer);
        if (get().installingAgentId === agent && checks > 60) {
          set({ installingAgentId: null, installStatusText: null });
        }
        return;
      }
      void get().refreshAgentStatuses();
    }, 2500);
  },
  submitAgentGoogleKey: async (key) => {
    const trimmed = key.trim();
    if (!trimmed) {
      set({ agentKeyError: "Paste the code from Google Antigravity first." });
      return;
    }
    set({ agentKeyError: null });
    try {
      await agentSaveGoogleKey(trimmed);
      if (trimmed.startsWith("AIza")) {
        await aiSetApiKey("gemini", trimmed).catch(() => {});
      }
      await get().refreshAgentStatuses();
      set({ signingInAgentId: null, agentKeyError: null });
    } catch (err) {
      set({ agentKeyError: err instanceof Error ? err.message : String(err) });
    }
  },
  cancelAgentWait: () =>
    set({ installingAgentId: null, installStatusText: null, signingInAgentId: null, agentKeyError: null }),

  setProvider: (provider) => {
    const meta = AI_PROVIDERS.find((p) => p.id === provider);
    const { fetchedModels, ollamaModels, customSettings, temperature, keyConfigured } = get();
    const live = fetchedModels[provider];
    const candidates =
      live && live.length > 0
        ? live
        : provider === "ollama"
        ? ollamaModels
        : provider === "custom"
        ? customSettings.customModels
        : meta?.defaultModels ?? [];
    const nextModel = candidates[0] ?? "";
    savePrefs({ provider, modelId: nextModel, temperature });
    set({ provider, modelId: nextModel, modelsError: null });
    if (provider === "ollama" || keyConfigured[provider]) {
      void get().fetchProviderModels(provider);
    }
  },

  setModelId: (modelId) => {
    const { provider, temperature } = get();
    savePrefs({ provider, modelId, temperature });
    set({ modelId });
  },

  setTemperature: (temperature) => {
    const { provider, modelId } = get();
    savePrefs({ provider, modelId, temperature });
    set({ temperature });
  },

  saveCustomSettings: async (next) => {
    await aiSaveSettings(next);
    set({ customSettings: next });
    if (get().provider === "custom" && !get().modelId && next.customModels[0]) {
      get().setModelId(next.customModels[0]);
    }
  },

  fetchProviderModels: async (targetProvider) => {
    const p = targetProvider ?? get().provider;
    const { customSettings } = get();
    const baseUrl =
      p === "ollama"
        ? customSettings.ollamaBaseUrl
        : p === "custom"
        ? customSettings.customBaseUrl
        : undefined;

    set({ modelsLoading: true, modelsError: null });
    if (p === "ollama") {
      set({ ollamaLoading: true, ollamaError: null });
    }

    try {
      const models = await aiListModels(p, baseUrl);
      set((state) => ({
        modelsLoading: false,
        modelsError: null,
        fetchedModels: { ...state.fetchedModels, [p]: models },
        ...(p === "ollama" ? { ollamaModels: models, ollamaLoading: false } : {}),
      }));
      if (get().provider === p && models.length > 0 && !models.includes(get().modelId)) {
        get().setModelId(models[0]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({
        modelsLoading: false,
        modelsError: msg,
        ...(p === "ollama" ? { ollamaLoading: false, ollamaError: msg } : {}),
      });
    }
  },

  fetchOllamaModels: async () => {
    set({ ollamaLoading: true, ollamaError: null });
    try {
      const models = await aiListOllamaModels(get().customSettings.ollamaBaseUrl);
      set((state) => ({
        ollamaModels: models,
        ollamaLoading: false,
        fetchedModels: { ...state.fetchedModels, ollama: models },
      }));
      if (get().provider === "ollama" && (!get().modelId || !models.includes(get().modelId))) {
        if (models[0]) get().setModelId(models[0]);
      }
    } catch (err) {
      set({
        ollamaLoading: false,
        ollamaError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  saveApiKey: async (provider, key) => {
    await aiSetApiKey(provider, key);
    const has = await aiHasApiKey(provider).catch(() => false);
    set((s) => ({
      keyConfigured: { ...s.keyConfigured, [provider]: has },
    }));
    if (has) {
      void get().fetchProviderModels(provider);
    }
  },

  removeApiKey: async (provider) => {
    await aiDeleteApiKey(provider);
    set((s) => ({
      keyConfigured: { ...s.keyConfigured, [provider]: false },
    }));
  },

  setComposerDraft: (composerDraft) => set({ composerDraft }),
  toggleWorkspaceContext: () =>
    set((s) => ({ workspaceContextEnabled: !s.workspaceContextEnabled })),

  triggerAskAi: (prompt, fixTarget) => {
    useIdeStore.getState().setRightAiOpen(true);
    set({
      composerDraft: prompt,
      pendingFixTarget: fixTarget ?? null,
    });
  },

  newThread: (projectId = "default", branch = "main") =>
    set((state) => {
      const id = `ai-thread-${Date.now()}`;
      return {
        threads: [
          {
            id,
            projectId,
            title: `Thread #${state.threads.length + 1}`,
            branch,
            messages: [],
          },
          ...state.threads,
        ],
        activeThreadId: id,
      };
    }),

  selectThread: (activeThreadId) => set({ activeThreadId }),

  togglePinThread: (id) =>
    set((state) => ({
      threads: state.threads.map((t) => (t.id === id ? { ...t, pinned: !t.pinned } : t)),
    })),

  toggleSettleThread: (id) =>
    set((state) => ({
      threads: state.threads.map((t) => (t.id === id ? { ...t, settled: !t.settled } : t)),
    })),

  sendMessage: async (rawContent, projectId = "default", branch = "main") => {
    const content = rawContent.trim();
    if (!content) return;

    if (get().streamingRequestId) {
      await get().stopStreaming();
    }

    const { authMode, selectedAgent, provider, modelId, temperature, customSettings, activeThreadId, pendingFixTarget } = get();
    const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const userMsgId = `u-${Date.now()}`;
    const assistantMsgId = `a-${Date.now() + 1}`;
    const firstLine = content.split("\n")[0].slice(0, 38);
    const activeModelLabel = authMode === "agent" ? selectedAgent : modelId;

    set((state) => {
      const exists = state.threads.some((t) => t.id === activeThreadId);
      const baseThreads = exists
        ? state.threads
        : [
            {
              id: activeThreadId,
              projectId,
              title: "New AI Thread",
              branch,
              messages: [],
            },
            ...state.threads,
          ];
      return {
        composerDraft: "",
        pendingFixTarget: null,
        streamingRequestId: requestId,
        threads: baseThreads.map((t) =>
          t.id === activeThreadId
            ? {
                ...t,
                title: t.messages.length === 0 ? firstLine : t.title,
                messages: [
                  ...t.messages,
                  {
                    id: userMsgId,
                    role: "user",
                    content,
                    timestamp: now,
                    fixTarget: pendingFixTarget ?? undefined,
                  },
                  {
                    id: assistantMsgId,
                    requestId,
                    activity: authMode === "agent" ? [] : undefined,
                    role: "assistant",
                    content: "",
                    timestamp: now,
                    provider: authMode === "api" ? provider : undefined,
                    model: activeModelLabel,
                    fixTarget: pendingFixTarget ?? undefined,
                  },
                ],
              }
            : t
        ),
      };
    });

    const handleChunk = (chunk: import("../types/workspace").AiStreamChunk) => {
      if (chunk.requestId !== requestId || get().streamingRequestId !== requestId) return;
      const step = chunk.activity?.trim();
      if (step) {
        set(state => ({
          threads: state.threads.map(t => t.id !== activeThreadId ? t : {
            ...t,
            messages: t.messages.map(m => {
              if (m.id !== assistantMsgId || m.activity?.at(-1) === step) return m;
              return { ...m, activity: [...(m.activity ?? []).slice(-59), step] };
            }),
          }),
        }));
      }
      if (chunk.error) {
        set((state) => ({
          streamingRequestId:
            state.streamingRequestId === requestId ? null : state.streamingRequestId,
          threads: state.threads.map((t) =>
            t.id === activeThreadId
              ? {
                  ...t,
                  messages: t.messages.map((m) =>
                    m.id === assistantMsgId
                      ? {
                          ...m,
                          content: m.content
                            ? `${m.content}\n\n[Error: ${chunk.error}]`
                            : `Error: ${chunk.error}`,
                        }
                      : m
                  ),
                }
              : t
          ),
        }));
        return;
      }
      if (chunk.delta) {
        set((state) => ({
          sessionUsage: {
            ...state.sessionUsage,
            outputTokensEst:
              state.sessionUsage.outputTokensEst + Math.max(1, Math.ceil(chunk.delta.length / 4)),
          },
          threads: state.threads.map((t) =>
            t.id === activeThreadId
              ? {
                  ...t,
                  messages: t.messages.map((m) =>
                    m.id === assistantMsgId ? {
                      ...m,
                      content: m.content + chunk.delta,
                      activity: m.activity && m.activity.at(-1) !== "Responding"
                        ? [...m.activity.slice(-59), "Responding"]
                        : m.activity,
                    } : m
                  ),
                }
              : t
          ),
        }));
      }
      if (chunk.done) {
        set((state) => ({
          streamingRequestId:
            state.streamingRequestId === requestId ? null : state.streamingRequestId,
        }));
        void useIdeStore.getState().syncOpenTabsFromDisk();
        const { generalSettings, pushToast } = useIdeStore.getState();
        if (generalSettings.inAppNotifications) {
          pushToast(
            chunk.error ? "Agent error" : "Thread finished",
            chunk.error ? chunk.error.slice(0, 120) : "Response ready in AI panel.",
            chunk.error ? "warning" : "success"
          );
        }
        if (generalSettings.threadNotifications !== "off") {
          const nTitle = chunk.error ? "MCode — Agent error" : "MCode — Generation complete";
          const nBody = chunk.error ? chunk.error.slice(0, 120) : "Your AI response is ready.";
          void sendWindowsNotification(nTitle, nBody);
          if (
            typeof Notification !== "undefined" &&
            Notification.permission === "granted" &&
            document.hidden
          ) {
            new Notification(nTitle, { body: nBody });
          }
        }
      }
    };

    if (authMode === "agent") {
      const ide = useIdeStore.getState();
      const projPath = ide.projects.find((p) => p.id === ide.activeProjectId)?.path ?? null;
      // Inject matching /skill instructions if user invoked a /skill-name
      let promptToSend = content;
      const slashMatch = content.match(/^\/([a-zA-Z0-9_-]+)/);
      if (slashMatch) {
        const skillName = slashMatch[1].toLowerCase();
        const skill = get().skills.find((s) => s.name.toLowerCase() === skillName);
        if (skill) {
          promptToSend = `[Active Skill: ${skill.name}]\n${skill.instructions}\n\n[User Request]\n${content}`;
        }
      }
      set((state) => ({
        sessionUsage: {
          ...state.sessionUsage,
          requests: state.sessionUsage.requests + 1,
          inputTokensEst:
            state.sessionUsage.inputTokensEst + Math.max(1, Math.ceil(promptToSend.length / 4)),
        },
      }));
      try {
        await agentRunPrompt(
          requestId,
          selectedAgent,
          promptToSend,
          projPath,
          handleChunk,
          selectedAgent === "agy" ? get().agyModel : undefined
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        handleChunk({ requestId, delta: "", done: true, error: msg });
      }
      return;
    }

    const thread = get().threads.find((t) => t.id === activeThreadId);
    const history = (thread?.messages ?? [])
      .filter((m) => m.id !== assistantMsgId && m.content.trim().length > 0)
      .slice(-16)
      .map((m) => ({ role: m.role, content: m.content }));

    const baseUrl =
      provider === "ollama"
        ? customSettings.ollamaBaseUrl
        : provider === "custom"
        ? customSettings.customBaseUrl
        : undefined;

    let systemPrompt =
      "You are MCode AI, a concise, accurate coding assistant. When fixing code, return a single fenced code block containing only the replacement code for the target range.";

    if (get().workspaceContextEnabled) {
      const ide = useIdeStore.getState();
      const proj = ide.projects.find((p) => p.id === ide.activeProjectId);
      if (proj) {
        const parts: string[] = [
          systemPrompt,
          `\nActive workspace: ${proj.name} (${proj.path}), branch: ${ide.gitOverview.branch}`,
        ];
        if (ide.indexedFiles.length > 0) {
          const sample = ide.indexedFiles
            .slice(0, 60)
            .map((f) => f.relPath)
            .join(", ");
          parts.push(`Workspace files (${ide.indexedFiles.length} total): ${sample}`);
        }

        const activePath =
          ide.activeCenterTarget && !ide.activeCenterTarget.startsWith("special:")
            ? ide.activeCenterTarget
            : null;
        if (activePath && ide.drafts[activePath] !== undefined) {
          const lines = ide.drafts[activePath].split("\n").slice(0, 200).join("\n").slice(0, 10000);
          parts.push(`\nActive open file (${activePath}):\n\`\`\`\n${lines}\n\`\`\``);
        }

        // Read up to 3 workspace files explicitly mentioned in the prompt
        const lowerPrompt = content.toLowerCase();
        const mentioned = ide.indexedFiles
          .filter(
            (f) =>
              f.path !== activePath &&
              (lowerPrompt.includes(f.relPath.toLowerCase()) ||
                (f.name.length >= 4 && lowerPrompt.includes(f.name.toLowerCase())))
          )
          .slice(0, 3);

        for (const item of mentioned) {
          const fileRes = await readTextFile(item.path).catch(() => null);
          if (fileRes) {
            const snippet = fileRes.content.split("\n").slice(0, 220).join("\n").slice(0, 12000);
            parts.push(`\nReferenced file (${item.relPath}):\n\`\`\`\n${snippet}\n\`\`\``);
          }
        }
        systemPrompt = parts.join("\n");
      }
    }

    try {
      await aiStreamChat(
        {
          requestId,
          provider,
          model: modelId || "gemini-2.5-flash",
          baseUrl,
          temperature,
          systemPrompt,
          messages: history,
        },
        (chunk) => {
          if (chunk.requestId !== requestId) return;
          if (chunk.error) {
            set((state) => ({
              streamingRequestId:
                state.streamingRequestId === requestId ? null : state.streamingRequestId,
              threads: state.threads.map((t) =>
                t.id === activeThreadId
                  ? {
                      ...t,
                      messages: t.messages.map((m) =>
                        m.id === assistantMsgId
                          ? {
                              ...m,
                              content: m.content
                                ? `${m.content}\n\n[Error: ${chunk.error}]`
                                : `Error: ${chunk.error}`,
                            }
                          : m
                      ),
                    }
                  : t
              ),
            }));
            return;
          }
          if (chunk.delta) {
            set((state) => ({
              threads: state.threads.map((t) =>
                t.id === activeThreadId
                  ? {
                      ...t,
                      messages: t.messages.map((m) =>
                        m.id === assistantMsgId ? { ...m, content: m.content + chunk.delta } : m
                      ),
                    }
                  : t
              ),
            }));
          }
          if (chunk.done) {
            set((state) => ({
              streamingRequestId:
                state.streamingRequestId === requestId ? null : state.streamingRequestId,
            }));
          }
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set((state) => ({
        streamingRequestId:
          state.streamingRequestId === requestId ? null : state.streamingRequestId,
        threads: state.threads.map((t) =>
          t.id === activeThreadId
            ? {
                ...t,
                messages: t.messages.map((m) =>
                  m.id === assistantMsgId && !m.content
                    ? { ...m, content: `Error: ${msg}` }
                    : m
                ),
              }
            : t
        ),
      }));
    }
  },

  stopStreaming: async () => {
    const reqId = get().streamingRequestId;
    if (!reqId) return;
    if (get().authMode === "agent") {
      await agentCancelRun(reqId);
    } else {
      await aiCancelStream(reqId);
    }
    set({ streamingRequestId: null });
  },
}));
