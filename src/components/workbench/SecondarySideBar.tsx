import { lazy, Suspense, useEffect, useState } from "react";
import { Clock, ListTree, Sparkles, X } from "lucide-react";
import { useLayoutStore, type SecondarySideBarView } from "../../core/layoutStore";
import { getRegisteredEditorView } from "../../lib/aiContext";
import { useIdeStore } from "../../store/useIdeStore";
import { extractFileSymbols, listFileHistory, readHistorySnapshot } from "../../types/tauri";
import type { FileSymbolItem, HistorySnapshotMeta } from "../../types/workspace";

const RightAiPanel = lazy(() =>
  import("../RightAiPanel").then((m) => ({ default: m.RightAiPanel }))
);

export function SecondarySideBar() {
  const view = useLayoutStore((s) => s.secondarySideBarView);
  const setView = useLayoutStore((s) => s.setSecondarySideBarView);
  const setOpen = useLayoutStore((s) => s.setSecondarySideBarOpen);
  const activeTabKey = useLayoutStore((s) => {
    const g = s.groups.find((gr) => gr.id === s.activeGroupId) ?? s.groups[0];
    return g?.activeTabKey ?? null;
  });

  const activeFilePath =
    activeTabKey && !activeTabKey.startsWith("special:") && !activeTabKey.startsWith("untitled:")
      ? activeTabKey
      : null;

  const [symbols, setSymbols] = useState<FileSymbolItem[]>([]);
  const [snapshots, setSnapshots] = useState<HistorySnapshotMeta[]>([]);

  useEffect(() => {
    if (view !== "outline" || !activeFilePath) {
      setSymbols([]);
      return;
    }
    let cancelled = false;
    void extractFileSymbols(activeFilePath).then((res) => {
      if (!cancelled) setSymbols(res);
    });
    return () => {
      cancelled = true;
    };
  }, [view, activeFilePath]);

  useEffect(() => {
    if (view !== "timeline" || !activeFilePath) {
      setSnapshots([]);
      return;
    }
    let cancelled = false;
    void listFileHistory(activeFilePath).then((res) => {
      if (!cancelled) setSnapshots(res);
    });
    return () => {
      cancelled = true;
    };
  }, [view, activeFilePath]);

  const tabs: Array<{ id: SecondarySideBarView; label: string; icon: typeof Sparkles }> = [
    { id: "ai", label: "AI Chat", icon: Sparkles },
    { id: "outline", label: "Outline", icon: ListTree },
    { id: "timeline", label: "Timeline", icon: Clock },
  ];

  return (
    <aside
      data-tour="ai"
      style={{ width: "100%" }}
      className="assistant-sidebar glass-sidebar h-full shrink-0 border-l flex flex-col overflow-hidden select-none"
    >
      <div
        className="h-[42px] px-2 border-b flex items-center justify-between gap-1 shrink-0"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <div className="assistant-tabs flex items-center gap-0.5 min-w-0">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = view === t.id;
            return (
              <button
                key={t.id}
                type="button"
                title={t.label}
                aria-label={t.label}
                aria-pressed={active}
                onClick={() => setView(t.id)}
                className="h-[28px] px-2 rounded-lg flex items-center gap-1.5 text-[12px] font-medium cursor-pointer transition-colors hover:text-[var(--text-primary)]"
                style={{
                  color: active ? "var(--text-primary)" : "var(--text-secondary)",
                  background: active ? "var(--bg-hover)" : "transparent",
                }}
              >
                <Icon className="w-3.5 h-3.5" strokeWidth={1.6} />
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setOpen(false)}
          title="Close Secondary Side Bar (Ctrl+Alt+B)"
          className="w-[22px] h-[22px] rounded-[3px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          style={{ color: "var(--text-muted)" }}
        >
          <X className="w-3.5 h-3.5" strokeWidth={1.6} />
        </button>
      </div>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {view === "ai" ? (
          <Suspense
            fallback={
              <div className="p-4 text-[12px]" style={{ color: "var(--text-muted)" }}>
                Loading AI Assistant…
              </div>
            }
          >
            <div className="flex-1 min-w-0 min-h-0 flex">
              <RightAiPanel />
            </div>
          </Suspense>
        ) : view === "outline" ? (
          <div className="flex-1 overflow-y-auto py-1">
            {!activeFilePath ? (
              <div className="px-4 py-3 text-[12px]" style={{ color: "var(--text-muted)" }}>
                Open a file to view symbols.
              </div>
            ) : symbols.length === 0 ? (
              <div className="px-4 py-3 text-[12px]" style={{ color: "var(--text-muted)" }}>
                No symbols detected.
              </div>
            ) : (
              symbols.map((sym, idx) => (
                <button
                  key={`${sym.name}-${sym.line}-${idx}`}
                  type="button"
                  onClick={() => {
                    const ed = getRegisteredEditorView(activeFilePath);
                    if (!ed) return;
                    const lineNo = Math.max(1, Math.min(sym.line, ed.state.doc.lines));
                    const pos = ed.state.doc.line(lineNo).from;
                    ed.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
                    ed.focus();
                  }}
                  className="w-full h-[24px] px-3 flex items-center justify-between gap-2 text-[12px] hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <span className="truncate">{sym.name}</span>
                  <span className="text-[10.5px] mono-font shrink-0" style={{ color: "var(--text-muted)" }}>
                    {sym.kind} :{sym.line}
                  </span>
                </button>
              ))
            )}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto py-1">
            {!activeFilePath ? (
              <div className="px-4 py-3 text-[12px]" style={{ color: "var(--text-muted)" }}>
                Open a file to view local snapshots.
              </div>
            ) : snapshots.length === 0 ? (
              <div className="px-4 py-3 text-[12px]" style={{ color: "var(--text-muted)" }}>
                Save a file (Ctrl+S) to record local history snapshots.
              </div>
            ) : (
              snapshots.map((snap) => (
                <button
                  key={snap.id}
                  type="button"
                  onClick={async () => {
                    const prevText = await readHistorySnapshot(activeFilePath, snap.id);
                    const cur = useIdeStore.getState().drafts[activeFilePath] ?? "";
                    useIdeStore.getState().setPendingAiMerge({
                      filePath: activeFilePath,
                      original: prevText,
                      modified: cur,
                    });
                  }}
                  className="w-full h-[26px] px-3 flex items-center justify-between text-[12px] hover:bg-[var(--bg-hover)] cursor-pointer tabular-nums"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <span>{new Date(snap.timestampMs).toLocaleTimeString()}</span>
                  <span className="mono-font text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                    {snap.sizeBytes} B
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
