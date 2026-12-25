import { commandRegistry } from "../core/commands";
import { useLayoutStore } from "../core/layoutStore";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowUp,
  AtSign,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Eye,
  FileDiff,
  FileText,
  FolderCode,
  FolderPlus,
  Image as ImageIcon,
  KeyRound,
  Link2,
  Loader2,
  LogIn,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { getRegisteredEditorView } from "../lib/aiContext";
import { AI_PROVIDERS, useAiStore } from "../store/useAiStore";
import { useIdeStore } from "../store/useIdeStore";
import {
  pickFileDialog,
  pickFolderDialog,
  pickImageDialog,
  savePastedImage,
} from "../types/tauri";
import type { AiChatMessage, CliAgentId } from "../types/workspace";
import { MarkdownMessage } from "./MarkdownMessage";

const AiMessageBubble = memo(function AiMessageBubble({
  msg,
  isStreaming,
}: {
  msg: AiChatMessage;
  isStreaming?: boolean;
}) {
  if (msg.role === "user") {
    return (
      <div
        className="ml-auto max-w-[88%] px-3.5 py-2.5 rounded-2xl rounded-br-md border text-[13px] leading-5 select-text whitespace-pre-wrap"
        style={{
          background: "var(--accent-soft)",
          borderColor: "var(--accent-border)",
          color: "var(--text-primary)",
        }}
      >
        {msg.content}
      </div>
    );
  }

  const providerLabel = msg.provider
    ? AI_PROVIDERS.find((p) => p.id === msg.provider)?.label ?? msg.provider
    : msg.model ?? "Agent";

  return (
    <div className="space-y-1.5 select-text">
      <div
        className="flex items-center gap-2 text-[11px] tabular-nums"
        style={{ color: "var(--text-muted)" }}
      >
        <span className="font-medium" style={{ color: "var(--text-secondary)" }}>
          {providerLabel}
        </span>
        {msg.provider && msg.model && (
          <span className="mono-font text-[11px]">{msg.model}</span>
        )}
        <span>{msg.timestamp}</span>
      </div>
      {msg.activity && (
        <RunActivity steps={msg.activity} running={!!isStreaming} answering={!!msg.content} />
      )}
      {(msg.content || (!msg.activity && isStreaming)) && (
        <MarkdownMessage content={msg.content} fixTarget={msg.fixTarget} isStreaming={isStreaming} />
      )}
    </div>
  );
});

function RunActivity({ steps, running, answering }: { steps: string[]; running: boolean; answering: boolean }) {
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const open = expanded ?? running;
  const history = running ? steps.slice(0, -1) : steps;
  const last = steps.at(-1);
  const status = running
    ? last ?? (answering ? "Responding" : "Waiting for agent")
    : steps.length ? "Activity" : "No activity reported";

  return (
    <div className="run-activity">
      <button type="button" aria-expanded={open && !!history.length} disabled={!history.length}
        onClick={() => setExpanded(!open)}>
        {running ? <Loader2 size={14} className="animate-spin" /> : <Clock size={14} />}
        <span className="truncate" role="status">{status}</span>
        {history.length > 0 && <>
          <span className="ml-auto tabular-nums">{steps.length}</span>
          <ChevronDown size={14} style={{ transform: open ? "rotate(180deg)" : undefined }} />
        </>}
      </button>
      {open && history.length > 0 && (
        <ol>
          {history.slice().reverse().map((step, index) => (
            <li key={steps.length - index}>{step}</li>
          ))}
        </ol>
      )}
    </div>
  );
}

function GlassMenu({
  value,
  options,
  onChange,
  title,
  mono = false,
  maxWidth = "max-w-36",
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  title: string;
  mono?: boolean;
  maxWidth?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const activeLabel = options.find((o) => o.value === value)?.label ?? (value === "agy" ? "Antigravity" : value);

  return (
    <div ref={rootRef} className="agent-menu">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={title}
        aria-expanded={open}
        aria-label={title + ": " + activeLabel}
        className={`h-6 px-2 rounded-lg flex items-center gap-1 text-[11px] hover:bg-[var(--hover)] transition-colors cursor-pointer ${
          mono ? "mono-font" : "font-medium"
        }`}
        style={{ color: open ? "var(--text-primary)" : "var(--text-secondary)" }}
      >
        <span className={`truncate ${maxWidth}`}>{activeLabel}</span>
        <ChevronDown className="w-3 h-3 shrink-0" strokeWidth={1.5} style={{ color: "var(--text-muted)" }} />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className="absolute left-0 right-0 bottom-full mb-1 max-h-[min(35vh,220px)] overflow-y-auto mcode-glass-palette p-1 z-50"
          >
            {options.map((opt) => {
              const selected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full h-7 px-2.5 rounded-lg flex items-center justify-between gap-2 text-[11px] text-left cursor-pointer transition-colors hover:bg-[var(--hover)] ${
                    mono ? "mono-font" : ""
                  }`}
                  style={{
                    background: selected ? "var(--accent-soft)" : "transparent",
                    color: selected ? "#7db9ff" : "var(--text-primary)",
                  }}
                >
                  <span className="truncate">{opt.label}</span>
                  {selected && <Check className="w-3 h-3 shrink-0" strokeWidth={2} />}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function AgentChatPane() {
  const authMode = useAiStore((s) => s.authMode);
  const selectedAgent = useAiStore((s) => s.selectedAgent);
  const agyModel = useAiStore((s) => s.agyModel);
  const agyModels = useAiStore((s) => s.agyModels);
  const agentStatuses = useAiStore((s) => s.agentStatuses);
  const sessionUsage = useAiStore((s) => s.sessionUsage);
  const installingAgentId = useAiStore((s) => s.installingAgentId);
  const installStatusText = useAiStore((s) => s.installStatusText);
  const signingInAgentId = useAiStore((s) => s.signingInAgentId);
  const agentKeyError = useAiStore((s) => s.agentKeyError);

  const provider = useAiStore((s) => s.provider);
  const modelId = useAiStore((s) => s.modelId);
  const fetchedModels = useAiStore((s) => s.fetchedModels);
  const modelsLoading = useAiStore((s) => s.modelsLoading);
  const ollamaModels = useAiStore((s) => s.ollamaModels);
  const customModels = useAiStore((s) => s.customSettings.customModels);
  const keyConfigured = useAiStore((s) => s.keyConfigured);
  const streamingRequestId = useAiStore((s) => s.streamingRequestId);
  const composerDraft = useAiStore((s) => s.composerDraft);
  const workspaceContextEnabled = useAiStore((s) => s.workspaceContextEnabled);

  const activeThread = useAiStore(
    (s) => s.threads.find((t) => t.id === s.activeThreadId) ?? s.threads[0]
  );

  const setAuthMode = useAiStore((s) => s.setAuthMode);
  const setSelectedAgent = useAiStore((s) => s.setSelectedAgent);
  const setAgyModel = useAiStore((s) => s.setAgyModel);
  const refreshAgentStatuses = useAiStore((s) => s.refreshAgentStatuses);
  const signInAgent = useAiStore((s) => s.signInAgent);
  const installAgent = useAiStore((s) => s.installAgent);
  const submitAgentGoogleKey = useAiStore((s) => s.submitAgentGoogleKey);

  const [googleKeyInput, setGoogleKeyInput] = useState("");
  const [changesOpen, setChangesOpen] = useState(false);

  const agyHistory = useAiStore((s) => s.agyHistory);
  const agySyncing = useAiStore((s) => s.agySyncing);
  const skills = useAiStore((s) => s.skills);
  const syncAgyHistory = useAiStore((s) => s.syncAgyHistory);
  const loadAgyConversation = useAiStore((s) => s.loadAgyConversation);
  const refreshSkills = useAiStore((s) => s.refreshSkills);
  const installSkillFromPath = useAiStore((s) => s.installSkillFromPath);

  interface AttachmentChip {
    id: string;
    kind: "image" | "folder" | "file" | "link";
    label: string;
    value: string;
  }
  const [attachments, setAttachments] = useState<AttachmentChip[]>([]);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [linkInputOpen, setLinkInputOpen] = useState(false);
  const [linkDraft, setLinkDraft] = useState("");
  const [skillMsg, setSkillMsg] = useState<string | null>(null);

  const indexedFiles = useIdeStore((s) => s.indexedFiles);
  const openDiffInCenter = useIdeStore((s) => s.openDiffInCenter);

  const setModelId = useAiStore((s) => s.setModelId);
  const setComposerDraft = useAiStore((s) => s.setComposerDraft);
  const toggleWorkspaceContext = useAiStore((s) => s.toggleWorkspaceContext);
  const sendMessage = useAiStore((s) => s.sendMessage);
  const stopStreaming = useAiStore((s) => s.stopStreaming);

  const activeProjectId = useIdeStore((s) => s.activeProjectId);
  const projectPath = useIdeStore(
    (s) => s.projects.find((p) => p.id === s.activeProjectId)?.path ?? ""
  );
  const projectName = useIdeStore(
    (s) => s.projects.find((p) => p.id === s.activeProjectId)?.name ?? "Workspace"
  );
  const branch = useIdeStore((s) => s.gitOverview.branch);
  const changedFiles = useIdeStore((s) => s.gitOverview.changedFiles);
  const pendingAiMerge = useIdeStore((s) => s.pendingAiMerge);
  const setPendingAiMerge = useIdeStore((s) => s.setPendingAiMerge);
  const openFile = useIdeStore((s) => s.openFile);
  const updateDraft = useIdeStore((s) => s.updateDraft);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const followOutput = useRef(true);

  useEffect(() => {
    if (composerDraft && inputRef.current) {
      inputRef.current.focus();
    }
  }, [composerDraft]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [activeThread?.id, activeThread?.messages.length]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && followOutput.current) el.scrollTop = el.scrollHeight;
  }, [activeThread?.messages]);

  useEffect(() => {
    void syncAgyHistory();
  }, [syncAgyHistory]);

  useEffect(() => {
    void refreshSkills(projectPath || null);
  }, [projectPath, refreshSkills]);

  // Detect @mention or /skill trigger at end of composerDraft
  const mentionQuery = useMemo(() => {
    const m = composerDraft.match(/(?:^|\s)@([^\s@]*)$/);
    return m ? m[1].toLowerCase() : null;
  }, [composerDraft]);

  const slashQuery = useMemo(() => {
    const m = composerDraft.match(/^\/([^\s]*)$/);
    return m ? m[1].toLowerCase() : null;
  }, [composerDraft]);

  const mentionResults = useMemo(() => {
    if (mentionQuery === null) return [];
    return indexedFiles
      .filter((f) => f.relPath.toLowerCase().includes(mentionQuery))
      .slice(0, 8);
  }, [indexedFiles, mentionQuery]);

  const skillResults = useMemo(() => {
    if (slashQuery === null) return [];
    return skills
      .filter((s) => s.name.toLowerCase().includes(slashQuery))
      .slice(0, 8);
  }, [skills, slashQuery]);

  const addAttachment = (kind: AttachmentChip["kind"], label: string, value: string) => {
    setAttachments((prev) => [
      ...prev,
      { id: `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, kind, label, value },
    ]);
  };

  const handleInstallSkill = async () => {
    setPlusMenuOpen(false);
    const folder = await pickFolderDialog();
    if (!folder) return;
    try {
      const installed = await installSkillFromPath(folder, projectPath || null);
      setSkillMsg(`Installed /${installed.name}`);
      setTimeout(() => setSkillMsg(null), 3000);
    } catch (err) {
      setSkillMsg(err instanceof Error ? err.message : String(err));
      setTimeout(() => setSkillMsg(null), 4000);
    }
  };

  const currentAgentInfo =
    agentStatuses.find((a) => a.id === selectedAgent);

  const providerMeta = AI_PROVIDERS.find((p) => p.id === provider) ?? AI_PROVIDERS[0];
  const liveModels = fetchedModels[provider];
  const modelsForProvider =
    liveModels && liveModels.length > 0
      ? liveModels
      : provider === "ollama"
      ? ollamaModels
      : provider === "custom"
      ? customModels
      : providerMeta.defaultModels;

  const hasKey = !providerMeta.requiresKey || keyConfigured[provider];
  const isStreaming = streamingRequestId !== null;

  const submit = () => {
    if ((!composerDraft.trim() && attachments.length === 0) || isStreaming) return;
    let fullPrompt = composerDraft.trim();
    if (attachments.length > 0) {
      const lines = attachments.map((a) => `[Attached ${a.kind}: ${a.value}]`).join("\n");
      fullPrompt = fullPrompt ? `${fullPrompt}\n\n${lines}` : lines;
    }
    setAttachments([]);
    void sendMessage(fullPrompt, activeProjectId, branch);
  };

  return (
    <div className="h-full flex flex-col min-w-0">
      {/* Messages */}
      <div ref={scrollRef} onScroll={({ currentTarget: el }) => {
        followOutput.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      }} className="agent-messages flex-1 min-h-0 overflow-y-auto space-y-4">
        {!activeThread || activeThread.messages.length === 0 ? (
          <div className="agent-welcome space-y-4">
            <div className="space-y-1">
              <div className="text-[16px] font-semibold tracking-tight">Start a conversation</div>
              <div className="text-[12px] mono-font" style={{ color: "var(--text-muted)" }}>
                {projectName} · {branch}{" "}

              </div>
            </div>

            {authMode === "agent" && currentAgentInfo && !currentAgentInfo.signedIn && (
              <div
                className="t3-card p-3 space-y-2.5 text-[12px]"
                style={{ borderColor: "var(--accent-border)" }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium" style={{ color: "var(--text-primary)" }}>
                    {currentAgentInfo.label} Setup
                  </span>
                  <span
                    className="text-[11px] flex items-center gap-1"
                    style={{
                      color: currentAgentInfo.installed
                        ? "var(--sem-warning)"
                        : "var(--text-muted)",
                    }}
                  >
                    {installingAgentId === currentAgentInfo.id ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.5} />
                        <span>Installing…</span>
                      </>
                    ) : currentAgentInfo.installed ? (
                      <>
                        <CheckCircle2 className="w-3 h-3" style={{ color: "var(--sem-positive)" }} />
                        <span>Installed · Needs sign-in</span>
                      </>
                    ) : (
                      <span>Not installed</span>
                    )}
                  </span>
                </div>

                {/* Step 1: Download / Install */}
                <div className="space-y-1.5 pt-1 border-t" style={{ borderColor: "var(--line)" }}>
                  <div className="flex items-center justify-between gap-2">
                    <span style={{ color: "var(--text-secondary)" }}>
                      1. {currentAgentInfo.id === "agy" ? "Install Antigravity" : `Install ${currentAgentInfo.label}`}
                    </span>
                    {currentAgentInfo.installed ? (
                      <span className="text-[11px] flex items-center gap-1" style={{ color: "var(--sem-positive)" }}>
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Installed</span>
                      </span>
                    ) : installingAgentId === currentAgentInfo.id ? (
                      <button
                        type="button"
                        onClick={() => void refreshAgentStatuses()}
                        className="h-6 px-2.5 rounded text-[11px] border flex items-center gap-1 cursor-pointer"
                        style={{ borderColor: "var(--accent-border)", color: "var(--accent)" }}
                      >
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>Installing…</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => installAgent(currentAgentInfo.id)}
                        className="h-7 px-3 rounded-lg text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                        style={{ background: "var(--accent)", color: "#ffffff" }}
                      >
                        <Download className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                        <span>Install CLI</span>
                      </button>
                    )}
                  </div>
                  {installingAgentId === currentAgentInfo.id && installStatusText && (
                    <div className="text-[11px] mono-font truncate" style={{ color: "var(--text-muted)" }}>
                      {installStatusText}
                    </div>
                  )}
                </div>

                <div className="space-y-2 pt-2 border-t" style={{ borderColor: "var(--line)" }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span style={{ color: "var(--text-secondary)" }}>
                      2. {currentAgentInfo.id === "agy"
                        ? "Sign in with Google & paste auth code"
                        : currentAgentInfo.id === "gemini"
                        ? "Sign in with Google & paste key"
                        : `Sign in (${currentAgentInfo.loginCmd})`}
                    </span>
                    <button
                      type="button"
                      onClick={() => signInAgent(currentAgentInfo.id)}
                      className="h-7 px-3 rounded-lg text-[11px] font-medium border flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:bg-[var(--hover)] cursor-pointer"
                      style={{ borderColor: "var(--accent-border)", color: "#7db9ff" }}
                    >
                      {signingInAgentId === currentAgentInfo.id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <LogIn className="w-3 h-3" strokeWidth={1.5} />
                      )}
                      <span>
                        {currentAgentInfo.id === "agy" || currentAgentInfo.id === "gemini"
                          ? "Sign in with Google"
                          : "Sign in"}
                      </span>
                    </button>
                  </div>

                  {(currentAgentInfo.id === "agy" || currentAgentInfo.id === "gemini") && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void submitAgentGoogleKey(googleKeyInput).then(() => {
                          if (!useAiStore.getState().agentKeyError) setGoogleKeyInput("");
                        });
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <div
                        className="flex-1 h-7 flex items-center gap-1.5 px-2 rounded border"
                        style={{
                          borderColor: "var(--line)",
                          background: "var(--surface-base)",
                        }}
                      >
                        <KeyRound className="w-3 h-3 shrink-0" style={{ color: "var(--text-muted)" }} />
                        <input
                          type="password"
                          value={googleKeyInput}
                          onChange={(e) => setGoogleKeyInput(e.target.value)}
                          placeholder={
                            currentAgentInfo.id === "agy"
                              ? "Paste Google auth code…"
                              : "Paste Google key here…"
                          }
                          className="w-full bg-transparent outline-none text-[11px] mono-font select-text"
                          style={{ color: "var(--text-primary)" }}
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={!googleKeyInput.trim()}
                        className="h-7 px-2.5 rounded text-[11px] font-medium cursor-pointer disabled:opacity-45"
                        style={{ background: "var(--accent)", color: "#090b10" }}
                      >
                        Connect
                      </button>
                    </form>
                  )}

                  {agentKeyError && (
                    <div className="text-[11px]" style={{ color: "var(--sem-warning)" }}>
                      {agentKeyError}
                    </div>
                  )}
                </div>
              </div>
            )}

            {authMode === "api" && !hasKey && (
              <button
                type="button"
                onClick={() => { useLayoutStore.getState().setSettingsCategory("ai"); commandRegistry.execute("workbench.action.openSettings"); }}
                className="w-full t3-card p-3 text-left text-[12px] cursor-pointer hover:bg-[var(--hover)]"
                style={{ borderColor: "var(--accent-border)", color: "var(--accent)" }}
              >
                Add your {providerMeta.label} API key in Settings to start chatting
              </button>
            )}

            <div className="agent-prompts" style={{ borderColor: "var(--line)" }}>
              {[
                "Explain current file",
                "Check workspace errors",
                "Review git diff",
              ].map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void sendMessage(prompt, activeProjectId, branch)}
                  className="w-full h-8 px-3 text-left text-[12px] hover:bg-[var(--hover)] cursor-pointer flex items-center justify-between transition-colors"
                  style={{ color: "var(--text-secondary)", borderColor: "var(--line)" }}
                >
                  <span>{prompt}</span>
                  <span className="mono-font text-[10px]" style={{ color: "var(--text-muted)" }}>
                    ↵
                  </span>
                </button>
              ))}
            </div>

            {authMode === "agent" && selectedAgent === "agy" && (
            <div className="pt-2 border-t space-y-2" style={{ borderColor: "var(--line)" }}>
              <div className="flex items-center justify-between text-[11px]" style={{ color: "var(--text-muted)" }}>
                <span className="flex items-center gap-1.5 font-medium">
                  <Clock className="w-3 h-3" />
                  <span>Recent chats</span>
                </span>
                <button
                  type="button"
                  onClick={() => void syncAgyHistory()}
                  disabled={agySyncing}
                  className="flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${agySyncing ? "animate-spin" : ""}`} />
                  <span>Sync</span>
                </button>
              </div>
              {agyHistory.length > 0 && (
                <div className="space-y-1 max-h-40 overflow-y-auto">
                  {agyHistory.slice(0, 8).map((conv) => (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => void loadAgyConversation(conv)}
                      className="w-full t3-card h-8 px-2.5 flex items-center justify-between gap-2 text-left text-[12px] hover:bg-[var(--hover)] cursor-pointer"
                    >
                      <span className="truncate" style={{ color: "var(--text-secondary)" }}>
                        {conv.title}
                      </span>
                      <span className="mono-font text-[10px] shrink-0" style={{ color: "var(--text-muted)" }}>
                        {conv.messageCount}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>)}
          </div>
        ) : (
          activeThread.messages.map((msg, idx) => (
            <AiMessageBubble
              key={msg.id}
              msg={msg}
              isStreaming={
                isStreaming && msg.requestId === streamingRequestId &&
                msg.role === "assistant" &&
                idx === activeThread.messages.length - 1
              }
            />
          ))
        )}
      </div>

      {(pendingAiMerge || changedFiles.length > 0) && (
        <div
          className="mx-3 mb-2 rounded-lg border overflow-hidden shrink-0"
          style={{
            borderColor: pendingAiMerge ? "var(--accent-border)" : "var(--line)",
            background: "var(--surface-base)",
          }}
        >
          <div className="h-8 px-2.5 flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => setChangesOpen((v) => !v)}
              className="flex items-center gap-1.5 min-w-0 hover:text-[var(--text-primary)] cursor-pointer"
              style={{ color: "var(--text-secondary)" }}
            >
              {changesOpen ? (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
              )}
              <FileDiff className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
              <span className="truncate font-medium">
                {pendingAiMerge
                  ? `Review edit: ${pendingAiMerge.filePath.split(/[\\/]/).pop()}`
                  : `${changedFiles.length} ${changedFiles.length === 1 ? "file" : "files"} changed`}
              </span>
            </button>

            <div className="flex items-center gap-1 shrink-0">
              {changedFiles.length > 0 && (
                <button
                  type="button"
                  onClick={openDiffInCenter}
                  className="h-5 px-2 rounded flex items-center gap-1 text-[11px] border hover:bg-[var(--hover)] cursor-pointer"
                  style={{ borderColor: "var(--line)", color: "var(--text-primary)" }}
                  title="Review all changed files in diff viewer"
                >
                  <Eye className="w-3 h-3" />
                  <span>Review</span>
                </button>
              )}
              {pendingAiMerge && (
                <>
                  <button
                    type="button"
                    onClick={() => setPendingAiMerge(null)}
                    className="h-5 px-2 rounded flex items-center gap-1 text-[11px] font-medium cursor-pointer"
                    style={{
                      background: "rgba(76, 195, 138, 0.16)",
                      color: "var(--sem-positive)",
                      border: "1px solid rgba(76, 195, 138, 0.35)",
                    }}
                  >
                    <Check className="w-3 h-3" />
                    <span>Accept</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const view = getRegisteredEditorView(pendingAiMerge.filePath);
                      if (view) {
                        view.dispatch({
                          changes: {
                            from: 0,
                            to: view.state.doc.length,
                            insert: pendingAiMerge.original,
                          },
                        });
                      }
                      updateDraft(pendingAiMerge.filePath, pendingAiMerge.original);
                      setPendingAiMerge(null);
                    }}
                    className="h-5 px-2 rounded flex items-center gap-1 text-[11px] border hover:bg-[var(--hover)] cursor-pointer"
                    style={{
                      borderColor: "rgba(229, 72, 77, 0.35)",
                      color: "var(--sem-negative)",
                    }}
                  >
                    <X className="w-3 h-3" />
                    <span>Reject</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {changesOpen && changedFiles.length > 0 && (
            <div
              className="border-t max-h-28 overflow-y-auto divide-y"
              style={{ borderColor: "var(--line)" }}
            >
              {changedFiles.slice(0, 12).map((cf) => {
                const fullPath =
                  projectPath && !cf.path.includes(":") && !cf.path.startsWith("/")
                    ? `${projectPath.replace(/[\\/]+$/, "")}/${cf.path}`
                    : cf.path;
                return (
                  <button
                    key={cf.path}
                    type="button"
                    onClick={() => void openFile(fullPath)}
                    className="w-full h-7 px-2.5 flex items-center justify-between gap-2 text-[11px] hover:bg-[var(--hover)] cursor-pointer text-left"
                    style={{ borderColor: "var(--line)" }}
                  >
                    <span className="truncate mono-font" style={{ color: "var(--text-secondary)" }}>
                      {cf.path}
                    </span>
                    <span
                      className="mono-font text-[10px] shrink-0"
                      style={{
                        color:
                          cf.status === "A" || cf.status === "??"
                            ? "var(--sem-positive)"
                            : cf.status === "D"
                            ? "var(--sem-negative)"
                            : "var(--sem-warning)",
                      }}
                    >
                      {cf.status}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Bottom Composer */}
      <div className="px-3 pb-3 pt-1 shrink-0 relative">
        {/* @ Mentions Popup */}
        <AnimatePresence>
          {mentionQuery !== null && mentionResults.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              className="absolute left-3 right-3 bottom-full mb-1.5 rounded-lg border p-1 shadow-2xl z-30 max-h-44 overflow-y-auto"
              style={{ background: "var(--surface-card)", borderColor: "var(--line)" }}
            >
              <div className="px-2 py-1 text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>
                Mention file
              </div>
              {mentionResults.map((item) => (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => {
                    setComposerDraft(
                      composerDraft.replace(/@[^\s@]*$/, `@${item.relPath} `)
                    );
                    inputRef.current?.focus();
                  }}
                  className="w-full h-7 px-2 rounded flex items-center gap-2 text-[11px] hover:bg-[var(--hover)] cursor-pointer text-left"
                  style={{ color: "var(--text-primary)" }}
                >
                  <AtSign className="w-3 h-3 shrink-0" style={{ color: "var(--accent)" }} />
                  <span className="truncate mono-font">{item.relPath}</span>
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>

        {/* / Skills Popup */}
        <AnimatePresence>
          {slashQuery !== null && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              className="absolute left-3 right-3 bottom-full mb-1.5 rounded-lg border p-1 shadow-2xl z-30 max-h-52 overflow-y-auto"
              style={{ background: "var(--surface-card)", borderColor: "var(--line)" }}
            >
              <div className="px-2 py-1 flex items-center justify-between text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>
                <span>Skills ({skillResults.length})</span>
                <button
                  type="button"
                  onClick={() => void handleInstallSkill()}
                  className="hover:text-[var(--text-primary)] cursor-pointer"
                  style={{ color: "var(--accent)" }}
                >
                  + Install Skill…
                </button>
              </div>
              {skillResults.map((sk) => (
                <button
                  key={sk.name}
                  type="button"
                  onClick={() => {
                    setComposerDraft(`/${sk.name} `);
                    inputRef.current?.focus();
                  }}
                  className="w-full px-2 py-1.5 rounded flex items-start gap-2 text-left hover:bg-[var(--hover)] cursor-pointer"
                >
                  <Sparkles className="w-3 h-3 mt-0.5 shrink-0" style={{ color: "var(--accent)" }} />
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium mono-font" style={{ color: "var(--text-primary)" }}>
                      /{sk.name}
                    </div>
                    {sk.description && (
                      <div className="text-[10px] truncate" style={{ color: "var(--text-muted)" }}>
                        {sk.description}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>

        <div className="agent-models">
          {authMode === "agent" ? (
            <div className="flex items-center gap-0.5 min-w-0">
              <GlassMenu
                value={selectedAgent}
                onChange={(v) => setSelectedAgent(v as CliAgentId)}
                title="Switch CLI Agent"
                maxWidth="max-w-28"
                options={(agentStatuses.some((a) => a.installed)
                  ? agentStatuses.filter((a) => a.installed || a.id === selectedAgent)
                  : agentStatuses
                ).map((a) => ({ value: a.id, label: a.label }))}
              />

              {selectedAgent === "agy" && (
                <GlassMenu
                  value={agyModel}
                  onChange={setAgyModel}
                  title="Select Antigravity model"
                  mono
                  maxWidth="max-w-36"
                  options={agyModels.map((m) => ({ value: m, label: m }))}
                />
              )}
            </div>
          ) : (
            <GlassMenu
              value={modelId}
              onChange={setModelId}
              title="Switch API Model"
              mono
              maxWidth="max-w-36"
              options={
                modelsForProvider.length === 0
                  ? [{ value: modelId || "", label: modelsLoading ? "Fetching…" : providerMeta.label }]
                  : modelsForProvider.map((m) => ({ value: m, label: m }))
              }
            />
          )}
        </div>
        <div
          className="composer-shell rounded-2xl border relative"
          style={{
            background: "var(--surface-card)",
            borderColor: "var(--line)",
          }}
        >
          {/* Attachment Chips */}
          {attachments.length > 0 && (
            <div className="px-2.5 pt-2 flex flex-wrap gap-1.5">
              {attachments.map((att) => (
                <span
                  key={att.id}
                  className="inline-flex items-center gap-1 px-2 h-6 rounded-md border text-[11px]"
                  style={{
                    borderColor: "var(--line)",
                    background: "var(--surface-base)",
                    color: "var(--text-secondary)",
                  }}
                >
                  {att.kind === "image" ? (
                    <ImageIcon className="w-3 h-3" style={{ color: "var(--accent)" }} />
                  ) : att.kind === "folder" ? (
                    <FolderPlus className="w-3 h-3" style={{ color: "var(--accent)" }} />
                  ) : att.kind === "link" ? (
                    <Link2 className="w-3 h-3" style={{ color: "var(--accent)" }} />
                  ) : (
                    <FileText className="w-3 h-3" style={{ color: "var(--accent)" }} />
                  )}
                  <span className="truncate max-w-28 mono-font">{att.label}</span>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                    className="hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {linkInputOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const u = linkDraft.trim();
                if (u.startsWith("http://") || u.startsWith("https://")) {
                  addAttachment("link", u.replace(/^https?:\/\//, "").slice(0, 26), u);
                  setLinkDraft("");
                  setLinkInputOpen(false);
                }
              }}
              className="px-2.5 pt-2 flex items-center gap-1.5"
            >
              <input
                autoFocus
                value={linkDraft}
                onChange={(e) => setLinkDraft(e.target.value)}
                placeholder="https://..."
                className="flex-1 h-7 px-2 rounded border text-[11px] mono-font outline-none"
                style={{
                  borderColor: "var(--accent-border)",
                  background: "var(--surface-base)",
                  color: "var(--text-primary)",
                }}
              />
              <button
                type="submit"
                className="h-7 px-2 rounded text-[11px] font-medium cursor-pointer"
                style={{ background: "var(--text-primary)", color: "var(--surface-base)" }}
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => setLinkInputOpen(false)}
                className="h-7 px-1.5 rounded text-[11px] cursor-pointer"
                style={{ color: "var(--text-muted)" }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          )}

          {skillMsg && (
            <div className="px-3 pt-2 text-[11px]" style={{ color: "var(--sem-positive)" }}>
              {skillMsg}
            </div>
          )}

          <textarea
            ref={inputRef}
            value={composerDraft}
            onChange={(e) => setComposerDraft(e.target.value)}
            onPaste={(e) => {
              const items = e.clipboardData?.items;
              if (!items) return;
              for (const item of Array.from(items)) {
                if (item.type.startsWith("image/")) {
                  const file = item.getAsFile();
                  if (!file) continue;
                  const reader = new FileReader();
                  reader.onload = () => {
                    if (typeof reader.result === "string") {
                      void savePastedImage(reader.result)
                        .then((savedPath) => addAttachment("image", "Pasted image", savedPath))
                        .catch(() => {});
                    }
                  };
                  reader.readAsDataURL(file);
                }
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={3}
            placeholder={
              authMode === "agent"
                ? `Message ${currentAgentInfo?.label ?? "agent"} (@ files, / skills)`
                : `Message ${providerMeta.label} (${modelId || "select model"})`
            }
            className="w-full px-3 pt-3 pb-1 bg-transparent outline-none resize-none text-[13px] leading-5 select-text"
            style={{ color: "var(--text-primary)" }}
          />

          <div className="agent-tools px-2 pb-2 pt-1 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 min-w-0 relative">
              <button
                type="button"
                onClick={() => setPlusMenuOpen((v) => !v)}
                title="Attach image, folder, file, link, or install skill"
                className="w-6 h-6 rounded-md border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer shrink-0"
                style={{ borderColor: "var(--line)", color: "var(--text-secondary)" }}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>

              <AnimatePresence>
                {plusMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6 }}
                    className="absolute left-0 bottom-8 w-48 rounded-lg border p-1 shadow-2xl z-40"
                    style={{ background: "var(--surface-card)", borderColor: "var(--line)" }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        void pickImageDialog().then((p) => {
                          if (p) addAttachment("image", p.split(/[\\/]/).pop() ?? "image", p);
                        });
                      }}
                      className="w-full h-7 px-2 rounded flex items-center gap-2 text-[11px] hover:bg-[var(--hover)] cursor-pointer text-left"
                    >
                      <ImageIcon className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                      <span>Upload Image…</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        void pickFolderDialog().then((p) => {
                          if (p) addAttachment("folder", p.split(/[\\/]/).pop() ?? "folder", p);
                        });
                      }}
                      className="w-full h-7 px-2 rounded flex items-center gap-2 text-[11px] hover:bg-[var(--hover)] cursor-pointer text-left"
                    >
                      <FolderPlus className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                      <span>Attach Folder…</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        void pickFileDialog().then((p) => {
                          if (p) addAttachment("file", p.split(/[\\/]/).pop() ?? "file", p);
                        });
                      }}
                      className="w-full h-7 px-2 rounded flex items-center gap-2 text-[11px] hover:bg-[var(--hover)] cursor-pointer text-left"
                    >
                      <FileText className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                      <span>Attach File…</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        setLinkInputOpen(true);
                      }}
                      className="w-full h-7 px-2 rounded flex items-center gap-2 text-[11px] hover:bg-[var(--hover)] cursor-pointer text-left"
                    >
                      <Link2 className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                      <span>Add Link…</span>
                    </button>
                    <div className="my-1 border-t" style={{ borderColor: "var(--line)" }} />
                    <button
                      type="button"
                      onClick={() => void handleInstallSkill()}
                      className="w-full h-7 px-2 rounded flex items-center gap-2 text-[11px] hover:bg-[var(--hover)] cursor-pointer text-left"
                    >
                      <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--sem-positive)" }} />
                      <span>Install Skill…</span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>

              <button
                type="button"
                onClick={() => {
                  setComposerDraft(`${composerDraft}@`);
                  inputRef.current?.focus();
                }}
                title="Mention file (@)"
                className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer shrink-0"
                style={{ color: "var(--text-muted)" }}
              >
                <AtSign className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setComposerDraft("/");
                  inputRef.current?.focus();
                }}
                title="Use or install skill (/)"
                className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer shrink-0 mono-font text-[12px]"
                style={{ color: "var(--text-muted)" }}
              >
                /
              </button>

              {authMode === "api" && (
                <button
                  type="button"
                  onClick={toggleWorkspaceContext}
                  title="Include open workspace files and mentioned files in AI prompts"
                  className="h-6 px-1.5 rounded flex items-center gap-1 text-[11px] cursor-pointer shrink-0 transition-colors"
                  style={{
                    color: workspaceContextEnabled ? "var(--accent)" : "var(--text-muted)",
                  }}
                >
                  <FolderCode className="w-3 h-3" strokeWidth={1.5} />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {sessionUsage.requests > 0 && (
                <span
                  className="agent-usage text-[10px] mono-font px-1.5"
                  style={{ color: "var(--text-muted)" }}
                  title={`Session usage: ${sessionUsage.requests} requests · ~${sessionUsage.inputTokensEst} in / ~${sessionUsage.outputTokensEst} out tokens`}
                >
                  {sessionUsage.requests}r · ~
                  {sessionUsage.inputTokensEst + sessionUsage.outputTokensEst >= 1000
                    ? `${((sessionUsage.inputTokensEst + sessionUsage.outputTokensEst) / 1000).toFixed(1)}k`
                    : sessionUsage.inputTokensEst + sessionUsage.outputTokensEst}
                </span>
              )}
              <button
                type="button"
                onClick={() => setAuthMode(authMode === "agent" ? "api" : "agent")}
                title={authMode === "agent" ? "Switch to API / Ollama" : "Switch to Signed-in Agents"}
                className="h-6 px-1.5 rounded text-[11px] hover:bg-[var(--hover)] cursor-pointer"
                style={{ color: "var(--text-muted)" }}
              >
                {authMode === "agent" ? "Agents" : "API"}
              </button>

              {isStreaming ? (
                <button
                  type="button"
                  onClick={() => void stopStreaming()}
                  className="pressable w-8 h-8 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
                  style={{
                    background: "var(--sem-negative)",
                    color: "#ffffff",
                  }}
                  title="Stop generation"
                >
                  <Square className="w-3 h-3" strokeWidth={1.5} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={submit}
                  disabled={!composerDraft.trim() && attachments.length === 0}
                  className="pressable w-8 h-8 rounded-full flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-35"
                  style={{
                    background: "var(--accent)",
                    color: "#ffffff",
                  }}
                  title="Send"
                >
                  <ArrowUp className="w-4 h-4" strokeWidth={1.75} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
