import { commandRegistry } from "../core/commands";
import { useLayoutStore } from "../core/layoutStore";
import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Archive, ClockCounterClockwise, Plus, PushPin, SlidersHorizontal } from "@phosphor-icons/react";
import { Loader2 } from "lucide-react";
import { spring } from "../lib/motion";
import { useAiStore } from "../store/useAiStore";
import { useIdeStore } from "../store/useIdeStore";
import { AgentChatPane } from "./AgentChatPane";

export function RightAiPanel() {
  const activeProjectId = useIdeStore((s) => s.activeProjectId);
  const branch = useIdeStore((s) => s.gitOverview.branch);


  const threads = useAiStore((s) => s.threads);
  const activeThreadId = useAiStore((s) => s.activeThreadId);
  const authMode = useAiStore((s) => s.authMode);
  const selectedAgent = useAiStore((s) => s.selectedAgent);
  const agentStatuses = useAiStore((s) => s.agentStatuses);
  const provider = useAiStore((s) => s.provider);
  const streamingRequestId = useAiStore((s) => s.streamingRequestId);
  const aiEditPermission = useIdeStore((s) => s.generalSettings.aiEditPermission);
  const selectThread = useAiStore((s) => s.selectThread);
  const newThread = useAiStore((s) => s.newThread);
  const togglePinThread = useAiStore((s) => s.togglePinThread);
  const toggleSettleThread = useAiStore((s) => s.toggleSettleThread);

  const [historyOpen, setHistoryOpen] = useState(false);

  const activeThread =
    threads.find((t) => t.id === activeThreadId) ?? threads[0];

  const headerBrand =
    authMode === "agent"
      ? agentStatuses.find((a) => a.id === selectedAgent)?.label ?? "Assistant"
      : provider;

  const sortedThreads = [...threads].sort(
    (a, b) => Number(!!b.pinned) - Number(!!a.pinned)
  );

  return (
    <aside
      data-tour="ai"
      className="agent-panel w-full min-w-0 h-full mcode-region-sidebar flex flex-col overflow-hidden"
    >
      <div className="agent-head" style={{ borderColor: "var(--line)" }}>
        <div className="agent-identity">
          <span className="truncate text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>
            {headerBrand}
          </span>
          {streamingRequestId && (
            <span className="flex items-center gap-1 text-[10px]" style={{ color: "var(--accent)" }}>
              <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.5} />
              <span className="font-medium">Working</span>
            </span>
          )}
          <span
            className="agent-permissions flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded"
            style={{
              background: aiEditPermission === "always-allow" ? "rgba(229, 72, 77, 0.14)" : "rgba(76, 195, 138, 0.14)",
              color: aiEditPermission === "always-allow" ? "var(--sem-negative)" : "var(--sem-positive)",
            }}
          >
            {aiEditPermission === "always-allow" ? "Auto-allow" : "Ask to edit"}
          </span>
        </div>
        <div className="agent-thread flex items-center min-w-0 gap-1">
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className="text-[12px] truncate hover:text-[var(--text-primary)] cursor-pointer text-left min-w-0 flex-1"
            style={{ color: "var(--text-muted)" }}
            title="Switch thread"
          >
            {activeThread?.title ?? "New thread"}
          </button>
          <motion.button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            title="Thread history"
            whileTap={{ scale: 0.92 }}
            transition={spring.snappy}
            className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer shrink-0"
            style={{ color: historyOpen ? "var(--accent)" : "var(--text-muted)" }}
          >
            <ClockCounterClockwise size={14} weight="regular" />
          </motion.button>
        </div>

        <div className="agent-actions flex items-center gap-1 shrink-0">
          {activeThread && (
            <button
              type="button"
              onClick={() => togglePinThread(activeThread.id)}
              title={activeThread.pinned ? "Unpin thread" : "Pin thread"}
              className="pressable w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
              style={{ color: activeThread.pinned ? "var(--accent)" : "var(--text-muted)" }}
            >
              <PushPin size={14} weight={activeThread.pinned ? "duotone" : "regular"} />
            </button>
          )}
          <button
            type="button"
            onClick={() => { useLayoutStore.getState().setSettingsCategory("ai"); commandRegistry.execute("workbench.action.openSettings"); }}
            title="AI & Agents settings"
            className="pressable w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
            style={{ color: "var(--text-muted)" }}
          >
            <SlidersHorizontal size={14} weight="regular" />
          </button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            transition={spring.snappy}
            onClick={() => newThread(activeProjectId, branch)}
            title="New thread"
            aria-label="New thread"
            className="w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer hover:bg-[var(--accent-soft)]"
            style={{ color: "var(--accent)", background: "var(--accent-soft)" }}
          >
            <Plus size={15} weight="bold" />
          </motion.button>
        </div>
      </div>

      <AnimatePresence>
        {historyOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={spring.smooth}
            className="border-b p-2 max-h-56 overflow-y-auto space-y-1 shrink-0"
            style={{
              borderColor: "var(--line)",
              background: "var(--region-recessed)",
            }}
          >
          {sortedThreads.map((t) => {
            const active = t.id === activeThread?.id;
            return (
              <div
                key={t.id}
                onClick={() => {
                  selectThread(t.id);
                  setHistoryOpen(false);
                }}
                className="group h-11 flex items-center justify-between gap-2 px-2.5 rounded-lg text-[12.5px] cursor-pointer hover:bg-[var(--hover)]"
                style={{
                  background: active ? "var(--pressed)" : "transparent",
                  color: active ? "var(--text-primary)" : "var(--text-secondary)",
                }}
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">{t.title}</div>
                  <div className="text-[12px] mono-font truncate" style={{ color: "var(--text-muted)" }}>
                    {t.branch} · {t.messages.length} msgs
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSettleThread(t.id);
                  }}
                  title={t.settled ? "Restore" : "Archive"}
                  className="opacity-0 group-hover:opacity-100 w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--hover)] transition-opacity cursor-pointer"
                  style={{ color: "var(--text-muted)" }}
                >
                  <Archive size={14} weight="regular" />
                </button>
              </div>
            );
          })}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <AgentChatPane />
      </div>
    </aside>
  );
}
