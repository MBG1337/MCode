import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Pencil, RotateCcw, Search, Trash2 } from "lucide-react";
import { commandRegistry } from "../../core/commands";
import { captureStroke, formatBindingForDisplay, keybindingService } from "../../core/keybindings";

export function KeybindingsView() {
  const [query, setQuery] = useState("");
  const [tick, setTick] = useState(0);
  const [editingCmdId, setEditingCmdId] = useState<string | null>(null);
  const [capturedStrokes, setCapturedStrokes] = useState<string[]>([]);

  useEffect(() => {
    const u1 = commandRegistry.subscribe(() => setTick((t) => t + 1));
    const u2 = keybindingService.subscribe(() => setTick((t) => t + 1));
    return () => {
      u1();
      u2();
    };
  }, []);

  // Inline rebinding modal key capture (supports 1-stroke AND 2-stroke chords!)
  useEffect(() => {
    if (!editingCmdId) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setEditingCmdId(null);
        setCapturedStrokes([]);
        return;
      }
      if (e.key === "Enter") {
        if (capturedStrokes.length > 0) {
          keybindingService.setBinding(editingCmdId, capturedStrokes.join(" "));
        }
        setEditingCmdId(null);
        setCapturedStrokes([]);
        return;
      }
      if (e.key === "Backspace") {
        setCapturedStrokes((prev) => prev.slice(0, -1));
        return;
      }
      const stroke = captureStroke(e);
      if (stroke) {
        setCapturedStrokes((prev) => [...prev.slice(0, 1), stroke]);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editingCmdId, capturedStrokes]);

  const rows = useMemo(() => {
    void tick;
    const entries = keybindingService.getAllEntries();
    const q = query.trim().toLowerCase();
    return entries
      .map((entry) => {
        const cmd = commandRegistry.get(entry.commandId);
        return {
          commandId: entry.commandId,
          title: cmd ? `${cmd.category}: ${cmd.title}` : entry.commandId,
          key: entry.key,
          displayKey: formatBindingForDisplay(entry.key),
          when: cmd?.when ?? "—",
          source: entry.source,
          conflicts: entry.key ? keybindingService.getConflicts(entry.commandId, entry.key) : [],
        };
      })
      .filter((r) => {
        if (!q) return true;
        if (q === "@source:user") return r.source === "User";
        if (q === "@source:default") return r.source === "Default";
        return (
          r.title.toLowerCase().includes(q) ||
          r.commandId.toLowerCase().includes(q) ||
          r.displayKey.toLowerCase().includes(q)
        );
      });
  }, [query, tick]);

  const editingTitle = editingCmdId
    ? (() => {
        const c = commandRegistry.get(editingCmdId);
        return c ? `${c.category}: ${c.title}` : editingCmdId;
      })()
    : "";

  return (
    <div className="h-full flex flex-col overflow-hidden" style={{ color: "var(--text-primary)" }}>
      {/* Search bar */}
      <div className="px-4 py-2.5 border-b flex items-center gap-2 shrink-0" style={{ borderColor: "var(--border-subtle)" }}>
        <div
          className="flex-1 h-[26px] px-2 rounded-[2px] border flex items-center gap-2 focus-within:border-[var(--border-focus)]"
          style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)" }}
        >
          <Search className="w-3.5 h-3.5 opacity-70" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder='Type to search in keybindings (e.g. "split", "ctrl+k", "@source:user")'
            className="flex-1 bg-transparent outline-none text-[12px] select-text"
          />
        </div>
        <button
          type="button"
          onClick={() => keybindingService.resetAll()}
          title="Reset All Keybindings to Defaults"
          className="h-[26px] px-2.5 rounded-[2px] border text-[11.5px] flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset All</span>
        </button>
      </div>

      {/* Table Header */}
      <div
        className="grid grid-cols-[1fr_190px_130px_90px_68px] gap-2 px-4 h-[26px] items-center border-b text-[11.5px] font-semibold shrink-0 select-none"
        style={{
          background: "color-mix(in srgb, var(--glass-sidebar) 65%, transparent)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-secondary)",
        }}
      >
        <span>Command</span>
        <span>Keybinding</span>
        <span>When</span>
        <span>Source</span>
        <span className="text-right">Actions</span>
      </div>

      {/* Table Body */}
      <div className="flex-1 overflow-y-auto divide-y select-none" style={{ borderColor: "var(--border-subtle)" }}>
        {rows.map((r) => (
          <div
            key={r.commandId}
            onDoubleClick={() => {
              setEditingCmdId(r.commandId);
              setCapturedStrokes([]);
            }}
            className="group grid grid-cols-[1fr_190px_130px_90px_68px] gap-2 px-4 h-[28px] items-center text-[12px] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <div className="min-w-0 truncate">
              <span style={{ color: "var(--text-primary)" }}>{r.title}</span>
              <span className="ml-2 text-[10.5px] mono-font opacity-45">{r.commandId}</span>
            </div>

            <div className="flex items-center gap-1 min-w-0">
              {r.displayKey ? (
                r.displayKey.split(/\s+/).map((part, i) => (
                  <kbd key={i} className="keycap">{part}</kbd>
                ))
              ) : (
                <span className="text-[11px] opacity-40">—</span>
              )}
              {r.conflicts.length > 0 && (
                <span
                  title={`Conflicts with: ${r.conflicts.join(", ")}`}
                  style={{ color: "var(--sem-warning)" }}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 ml-1" />
                </span>
              )}
            </div>

            <span className="text-[11px] mono-font truncate" style={{ color: "var(--text-muted)" }}>
              {r.when}
            </span>

            <span
              className="text-[11px]"
              style={{ color: r.source === "User" ? "var(--accent)" : "var(--text-muted)" }}
            >
              {r.source}
            </span>

            <div className="flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
              <button
                type="button"
                title="Change Keybinding"
                onClick={() => {
                  setEditingCmdId(r.commandId);
                  setCapturedStrokes([]);
                }}
                className="w-5 h-5 rounded-[2px] flex items-center justify-center hover:bg-[var(--bg-active)] cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
              </button>
              {r.key && (
                <button
                  type="button"
                  title="Remove Keybinding"
                  onClick={() => keybindingService.setBinding(r.commandId, "")}
                  className="w-5 h-5 rounded-[2px] flex items-center justify-center hover:bg-[var(--bg-active)] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
              {r.source === "User" && (
                <button
                  type="button"
                  title="Reset Keybinding"
                  onClick={() => keybindingService.resetBinding(r.commandId)}
                  className="w-5 h-5 rounded-[2px] flex items-center justify-center hover:bg-[var(--bg-active)] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Inline Rebinding Modal */}
      {editingCmdId && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/45"
          onClick={() => {
            setEditingCmdId(null);
            setCapturedStrokes([]);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="glass-overlay vscode-palette-enter w-[420px] max-w-[calc(100vw-32px)] rounded-[8px] p-4 space-y-3 text-center"
          >
            <div className="text-[12.5px] font-medium truncate">{editingTitle}</div>
            <div className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>
              Press desired key combination (up to 2-step chord) and press ENTER. ESC cancels.
            </div>
            <div
              className="h-[36px] rounded-[2px] border flex items-center justify-center gap-1.5"
              style={{ background: "var(--bg-input)", borderColor: "var(--border-focus)" }}
            >
              {capturedStrokes.length === 0 ? (
                <span className="text-[12px]" style={{ color: "var(--text-muted)" }}>Waiting for keys…</span>
              ) : (
                capturedStrokes.map((st, idx) => (
                  <kbd key={idx} className="keycap text-[12px] px-2 py-0.5">
                    {formatBindingForDisplay(st)}
                  </kbd>
                ))
              )}
            </div>
            <div className="flex justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingCmdId(null);
                  setCapturedStrokes([]);
                }}
                className="h-[26px] px-3 rounded-[2px] border text-[12px] cursor-pointer"
                style={{ borderColor: "var(--border-strong)" }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={capturedStrokes.length === 0}
                onClick={() => {
                  keybindingService.setBinding(editingCmdId, capturedStrokes.join(" "));
                  setEditingCmdId(null);
                  setCapturedStrokes([]);
                }}
                className="h-[26px] px-3 rounded-[2px] text-[12px] font-medium cursor-pointer disabled:opacity-40"
                style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
              >
                Save Binding
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
