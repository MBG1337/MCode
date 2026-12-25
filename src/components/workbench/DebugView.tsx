import { useState } from "react";
import { Play, Square, StepForward, Trash2, Plus } from "lucide-react";
import { useLayoutStore } from "../../core/layoutStore";
import { useIdeStore } from "../../store/useIdeStore";
import { sendDapAction, startDebugSession, stopDebugSession } from "../../vscode/cmPluginBridge";
import { AccordionSection, MiniIconBtn } from "./ExplorerView";

export function DebugView({ onOpenFile }: { onOpenFile: (path: string, name?: string) => void }) {
  const projectPath = useIdeStore(
    (s) => s.projects.find((p) => p.id === s.activeProjectId)?.path ?? ""
  );
  const activeTabKey = useLayoutStore((s) => {
    const g = s.groups.find((gr) => gr.id === s.activeGroupId) ?? s.groups[0];
    return g?.activeTabKey ?? null;
  });
  const debugSession = useIdeStore((s) => s.debugSession);
  const debugFrames = useIdeStore((s) => s.debugFrames);
  const breakpointsByFile = useIdeStore((s) => s.breakpointsByFile);
  const toggleBreakpoint = useIdeStore((s) => s.toggleBreakpoint);
  const workspaceTasks = useIdeStore((s) => s.workspaceTasks);
  const customTasks = useIdeStore((s) => s.customTasks);
  const runDetectedTask = useIdeStore((s) => s.runDetectedTask);
  const addCustomTask = useIdeStore((s) => s.addCustomTask);
  const removeCustomTask = useIdeStore((s) => s.removeCustomTask);

  const [debugType, setDebugType] = useState("node");
  const [varsOpen, setVarsOpen] = useState(true);
  const [watchOpen, setWatchOpen] = useState(false);
  const [stackOpen, setStackOpen] = useState(true);
  const [bpOpen, setBpOpen] = useState(true);
  const [tasksOpen, setTasksOpen] = useState(true);
  const [newTaskLabel, setNewTaskLabel] = useState("");
  const [newTaskCmd, setNewTaskCmd] = useState("");

  const allBreakpoints = Object.entries(breakpointsByFile).flatMap(([filePath, lines]) =>
    lines.map((line) => ({ filePath, line }))
  );

  const handleStartDebug = () => {
    startDebugSession({
      type: debugType || "node",
      name: `Launch (${debugType || "node"})`,
      request: "launch",
      program:
        activeTabKey && !activeTabKey.startsWith("special:") && !activeTabKey.startsWith("untitled:")
          ? activeTabKey
          : undefined,
      cwd: projectPath,
    });
    useLayoutStore.getState().setPanelTab("debug");
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-y-auto select-none">
      {/* Launch controls */}
      <div className="p-2 space-y-2 border-b shrink-0" style={{ borderColor: "var(--border-subtle)" }}>
        <div className="flex items-center gap-1.5">
          <select
            value={debugType}
            onChange={(e) => setDebugType(e.target.value)}
            className="flex-1 h-[26px] px-2 rounded-[2px] border text-[12px] outline-none cursor-pointer"
            style={{
              background: "var(--bg-input)",
              borderColor: "var(--border-strong)",
              color: "var(--text-primary)",
            }}
          >
            <option value="node" style={{ background: "var(--bg-elevated)" }}>Node.js</option>
            <option value="python" style={{ background: "var(--bg-elevated)" }}>Python</option>
            <option value="lldb" style={{ background: "var(--bg-elevated)" }}>Rust / LLDB</option>
            <option value="go" style={{ background: "var(--bg-elevated)" }}>Go</option>
          </select>

          {!debugSession ? (
            <button
              type="button"
              onClick={handleStartDebug}
              className="h-[26px] px-2.5 rounded-[2px] text-[12px] font-medium flex items-center gap-1 cursor-pointer"
              style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
            >
              <Play className="w-3 h-3 fill-current" />
              <span>Run</span>
            </button>
          ) : (
            <div className="flex items-center gap-1">
              <MiniIconBtn
                title="Continue"
                onClick={() => sendDapAction("continue", { threadId: debugSession.pausedThreadId ?? 1 })}
              >
                <Play className="w-3.5 h-3.5" style={{ color: "var(--sem-positive)" }} />
              </MiniIconBtn>
              <MiniIconBtn
                title="Step Over"
                onClick={() => sendDapAction("next", { threadId: debugSession.pausedThreadId ?? 1 })}
              >
                <StepForward className="w-3.5 h-3.5" />
              </MiniIconBtn>
              <MiniIconBtn title="Stop" onClick={() => stopDebugSession()}>
                <Square className="w-3 h-3" style={{ color: "var(--sem-negative)" }} />
              </MiniIconBtn>
            </div>
          )}
        </div>

        <p className="text-[11px] leading-4" style={{ color: "var(--text-muted)" }}>
          Click any editor line gutter to set breakpoints, or run workspace tasks below.
        </p>
      </div>

      <AccordionSection title="VARIABLES" open={varsOpen} onToggle={() => setVarsOpen((v) => !v)}>
        <div className="px-4 py-2 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
          {debugSession ? "Pause at a breakpoint to inspect locals." : "No active debug session."}
        </div>
      </AccordionSection>

      <AccordionSection title="WATCH" open={watchOpen} onToggle={() => setWatchOpen((v) => !v)}>
        <div className="px-4 py-2 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
          No watch expressions added.
        </div>
      </AccordionSection>

      <AccordionSection title={`CALL STACK (${debugFrames.length})`} open={stackOpen} onToggle={() => setStackOpen((v) => !v)}>
        {debugFrames.length === 0 ? (
          <div className="px-4 py-2 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
            Not paused
          </div>
        ) : (
          debugFrames.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                if (f.source?.path) onOpenFile(f.source.path);
              }}
              className="w-full h-[22px] px-4 flex items-center justify-between text-[12px] hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{ color: "var(--text-secondary)" }}
            >
              <span className="truncate">{f.name}</span>
              <span className="text-[10.5px] mono-font" style={{ color: "var(--text-muted)" }}>
                :{f.line}
              </span>
            </button>
          ))
        )}
      </AccordionSection>

      <AccordionSection
        title={`BREAKPOINTS (${allBreakpoints.length})`}
        open={bpOpen}
        onToggle={() => setBpOpen((v) => !v)}
      >
        {allBreakpoints.length === 0 ? (
          <div className="px-4 py-2 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
            No breakpoints set
          </div>
        ) : (
          allBreakpoints.map((bp) => {
            const name = bp.filePath.split(/[\\/]/).pop() ?? bp.filePath;
            return (
              <div
                key={`${bp.filePath}:${bp.line}`}
                onClick={() => onOpenFile(bp.filePath, name)}
                className="group h-[22px] px-4 flex items-center justify-between gap-2 text-[12px] hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ color: "var(--text-secondary)" }}
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-[#ef4444] shrink-0" />
                  <span className="truncate">{name}</span>
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  <span className="text-[10.5px] mono-font" style={{ color: "var(--text-muted)" }}>
                    {bp.line}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleBreakpoint(bp.filePath, bp.line);
                    }}
                    className="opacity-0 group-hover:opacity-100 cursor-pointer"
                    title="Remove breakpoint"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </span>
              </div>
            );
          })
        )}
      </AccordionSection>

      <AccordionSection
        title={`WORKSPACE TASKS (${workspaceTasks.length + customTasks.length})`}
        open={tasksOpen}
        onToggle={() => setTasksOpen((v) => !v)}
      >
        <div className="py-1 space-y-0.5">
          {[...workspaceTasks, ...customTasks].map((task) => (
            <div
              key={task.id}
              className="group h-[24px] px-3 flex items-center justify-between gap-1 text-[12px] hover:bg-[var(--bg-hover)]"
            >
              <button
                type="button"
                onClick={() => {
                  runDetectedTask(task);
                  useLayoutStore.getState().setPanelTab("terminal");
                }}
                className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
                style={{ color: "var(--text-primary)" }}
              >
                <Play className="w-3 h-3 shrink-0" style={{ color: "var(--sem-positive)" }} />
                <span className="truncate">{task.label}</span>
              </button>
              {task.source === "custom" && (
                <button
                  type="button"
                  onClick={() => removeCustomTask(task.id)}
                  className="opacity-0 group-hover:opacity-100 cursor-pointer"
                  style={{ color: "var(--text-muted)" }}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newTaskCmd.trim()) return;
              addCustomTask(newTaskLabel, newTaskCmd);
              setNewTaskLabel("");
              setNewTaskCmd("");
            }}
            className="px-2 pt-1.5 space-y-1"
          >
            <input
              value={newTaskLabel}
              onChange={(e) => setNewTaskLabel(e.target.value)}
              placeholder="Task label"
              className="w-full h-[22px] px-1.5 rounded-[2px] border text-[11.5px] outline-none"
              style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
            />
            <div className="flex gap-1">
              <input
                value={newTaskCmd}
                onChange={(e) => setNewTaskCmd(e.target.value)}
                placeholder="Command (e.g. pnpm test)"
                className="flex-1 min-w-0 h-[22px] px-1.5 rounded-[2px] border text-[11.5px] mono-font outline-none"
                style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
              />
              <button
                type="submit"
                title="Add task"
                className="w-[22px] h-[22px] rounded-[2px] flex items-center justify-center cursor-pointer"
                style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>
        </div>
      </AccordionSection>
    </div>
  );
}
