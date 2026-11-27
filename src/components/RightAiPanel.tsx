import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Archive, CaretDown, ClockCounterClockwise, Plus, PushPin, Sparkle } from "@phosphor-icons/react";
import { useAiStore } from "../store/useAiStore";
import { useIdeStore } from "../store/useIdeStore";
import { AgentChatPane } from "./AgentChatPane";

export function RightAiPanel() {
  const width = useIdeStore((s) => s.rightAiWidth);
  const activeProjectId = useIdeStore((s) => s.activeProjectId);
  const branch = useIdeStore((s) => s.gitOverview.branch);

  const threads = useAiStore((s) => s.threads);
  const activeThreadId = useAiStore((s) => s.activeThreadId);
  const selectThread = useAiStore((s) => s.selectThread);
  const newThread = useAiStore((s) => s.newThread);
  const togglePinThread = useAiStore((s) => s.togglePinThread);
  const toggleSettleThread = useAiStore((s) => s.toggleSettleThread);

  const [historyOpen, setHistoryOpen] = useState(false);

  const activeThread =
    threads.find((t) => t.id === activeThreadId) ?? threads[0];

  const sortedThreads = [...threads].sort(
    (a, b) => Number(!!b.pinned) - Number(!!a.pinned)
  );

  return (
    <aside
      style={{
        width,
        background: "var(--surface-sidebar)",
        borderColor: "var(--glass-border)",
      }}
      className="shrink-0 h-full border-l flex flex-col overflow-hidden"
    >
      {/* Header (h-9 = 36px) */}
      <div
        className="h-9 px-3 border-b flex items-center justify-between gap-2 shrink-0"
        style={{ borderColor: "var(--glass-border)" }}
      >
        <button
          type="button"
          onClick={() => setHistoryOpen((v) => !v)}
          className="flex items-center gap-2 min-w-0 text-[13px] font-medium hover:text-white transition-colors cursor-pointer"
          title="Switch thread"
        >
          <Sparkle size={15} weight="duotone" className="shrink-0" style={{ color: "var(--accent)" }} />
          <span className="truncate">{activeThread?.title ?? "AI Thread"}</span>
          <CaretDown size={13} weight="bold" className="shrink-0" style={{ color: "var(--text-muted)" }} />
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            title="Thread history"
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-white/6 transition-colors cursor-pointer"
            style={{ color: historyOpen ? "var(--text-primary)" : "var(--text-muted)" }}
          >
            <ClockCounterClockwise size={15} weight="regular" />
          </button>
          {activeThread && (
            <button
              type="button"
              onClick={() => togglePinThread(activeThread.id)}
              title={activeThread.pinned ? "Unpin thread" : "Pin thread"}
              className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-white/6 transition-colors cursor-pointer"
              style={{ color: activeThread.pinned ? "var(--accent)" : "var(--text-muted)" }}
            >
              <PushPin size={15} weight={activeThread.pinned ? "duotone" : "regular"} />
            </button>
          )}
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={() => newThread(activeProjectId, branch)}
            title="New thread"
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-white/6 transition-colors cursor-pointer"
            style={{ color: "var(--text-primary)" }}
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
            className="border-b p-2 max-h-56 overflow-y-auto space-y-1 shrink-0"
            style={{
              borderColor: "var(--glass-border)",
              background: "var(--surface-base)",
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
                className="group h-10 flex items-center justify-between gap-2 px-2 rounded-md text-[13px] cursor-pointer hover:bg-white/5 transition-colors"
                style={{
                  background: active ? "var(--surface-elevated)" : "transparent",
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
                  className="opacity-0 group-hover:opacity-100 w-7 h-7 rounded-md flex items-center justify-center hover:bg-white/10 transition-opacity cursor-pointer"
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

      <div className="flex-1 min-h-0 overflow-hidden" style={{ background: "var(--surface-base)" }}>
        <AgentChatPane />
      </div>
    </aside>
  );
}
