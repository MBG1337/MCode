import { useEffect, useRef, useState } from "react";
import { useLayoutStore } from "../../core/layoutStore";
import { getRegisteredEditorView } from "../../lib/aiContext";

/**
 * Floating Rename Symbol (F2) dialog that performs scoped token replacement
 * inside the active CodeMirror document in a single undoable transaction.
 */
export function RenameModal() {
  const modal = useLayoutStore((s) => s.renameModal);
  const setRenameModal = useLayoutStore((s) => s.setRenameModal);
  const setStatusMessage = useLayoutStore((s) => s.setStatusMessage);
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (modal) {
      setValue(modal.symbolName);
      window.setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 0);
    }
  }, [modal]);

  if (!modal) return null;

  const applyRename = () => {
    const next = value.trim();
    if (!next || next === modal.symbolName) {
      setRenameModal(null);
      return;
    }
    const view = getRegisteredEditorView(modal.filePath);
    if (!view) {
      setRenameModal(null);
      return;
    }
    const text = view.state.doc.toString();
    const escaped = modal.symbolName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`\\b${escaped}\\b`, "g");
    const changes: Array<{ from: number; to: number; insert: string }> = [];
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      changes.push({ from: match.index, to: match.index + match[0].length, insert: next });
    }
    if (changes.length > 0) {
      view.dispatch({ changes });
      setStatusMessage(`Renamed "${modal.symbolName}" → "${next}" (${changes.length} occurrence${changes.length === 1 ? "" : "s"})`);
      view.focus();
    }
    setRenameModal(null);
  };

  return (
    <div
      className="fixed inset-0 z-[85] flex items-start justify-center pt-[18vh]"
      onMouseDown={() => setRenameModal(null)}
    >
      <form
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          applyRename();
        }}
        className="glass-overlay vscode-palette-enter w-[380px] max-w-[calc(100vw-32px)] rounded-[8px] p-2.5 space-y-2"
      >
        <div className="flex items-center justify-between text-[11px]" style={{ color: "var(--text-muted)" }}>
          <span>Rename Symbol</span>
          <span>Enter to rename · Esc to cancel</span>
        </div>
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setRenameModal(null);
            }
          }}
          className="w-full h-7 px-2 rounded-[3px] border text-[12.5px] mono-font outline-none focus:border-[var(--border-focus)]"
          style={{
            background: "var(--bg-input)",
            borderColor: "var(--border-strong)",
            color: "var(--text-primary)",
          }}
        />
      </form>
    </div>
  );
}
