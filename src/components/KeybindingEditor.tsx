import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import {
  bindingToKeys,
  captureBinding,
  conflictingCommands,
  DEFAULT_KEYBINDINGS,
  KEY_COMMANDS,
  type KeyCommandId,
} from "../lib/keybindings";
import { useIdeStore } from "../store/useIdeStore";

interface KeybindingEditorProps {
  /** Hide group labels and tighten rows for narrow surfaces like the tour. */
  compact?: boolean;
}

export function KeybindingEditor({ compact = false }: KeybindingEditorProps) {
  const keybindings = useIdeStore((s) => s.keybindings);
  const setKeybinding = useIdeStore((s) => s.setKeybinding);
  const resetKeybindings = useIdeStore((s) => s.resetKeybindings);
  const [capturing, setCapturing] = useState<KeyCommandId | null>(null);

  const customised = useMemo(
    () => KEY_COMMANDS.some((cmd) => keybindings[cmd.id] !== cmd.defaultBinding),
    [keybindings]
  );

  useEffect(() => {
    if (!capturing) return;
    const handler = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setCapturing(null);
        return;
      }
      if (event.key === "Backspace" || event.key === "Delete") {
        setKeybinding(capturing, DEFAULT_KEYBINDINGS[capturing]);
        setCapturing(null);
        return;
      }
      const next = captureBinding(event);
      if (next) {
        setKeybinding(capturing, next);
        setCapturing(null);
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [capturing, setKeybinding]);

  return (
    <div className="space-y-1">
      {customised && (
        <div className="flex justify-end pb-1">
          <button
            type="button"
            onClick={() => {
              setCapturing(null);
              resetKeybindings();
            }}
            className="h-6 px-2 rounded-md flex items-center gap-1.5 text-[11px] hover:bg-[var(--hover)] cursor-pointer"
            style={{ color: "var(--text-muted)" }}
          >
            <RotateCcw className="w-3 h-3" strokeWidth={1.7} />
            Reset all
          </button>
        </div>
      )}

      {KEY_COMMANDS.map((cmd) => {
        const binding = keybindings[cmd.id];
        const isCapturing = capturing === cmd.id;
        const conflicts = conflictingCommands(keybindings, cmd.id, binding);
        const isDefault = binding === cmd.defaultBinding;
        const keys = isCapturing ? ["…"] : bindingToKeys(binding);

        return (
          <div
            key={cmd.id}
            className={[
              "flex items-center justify-between gap-3 rounded-lg px-2.5 transition-colors",
              compact ? "h-9" : "h-10",
            ].join(" ")}
            style={{
              background: isCapturing ? "var(--accent-soft)" : "transparent",
              boxShadow: isCapturing
                ? "inset 0 0 0 1px var(--accent-border)"
                : "inset 0 0 0 1px transparent",
            }}
          >
            <div className="min-w-0">
              <div
                className="truncate text-[12.5px]"
                style={{ color: isCapturing ? "var(--accent)" : "var(--text-primary)" }}
              >
                {cmd.label}
              </div>
              {!compact && (
                <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                  {cmd.group}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {conflicts.length > 0 && !isCapturing && (
                <span
                  title={`Also bound to ${conflicts
                    .map((id) => KEY_COMMANDS.find((c) => c.id === id)?.label ?? id)
                    .join(", ")}`}
                  style={{ color: "var(--sem-warning)" }}
                >
                  <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.8} />
                </span>
              )}
              <button
                type="button"
                aria-label={`Change shortcut for ${cmd.label}`}
                onClick={() => setCapturing(isCapturing ? null : cmd.id)}
                className="flex items-center gap-1 rounded-md cursor-pointer group"
                title={isCapturing ? "Press a key combination · Esc to cancel" : "Click to rebind"}
              >
                {isCapturing ? (
                  <kbd
                    className="keycap px-2 text-[11px]"
                    style={{ color: "var(--accent)", borderColor: "var(--accent-border)" }}
                  >
                    Press keys…
                  </kbd>
                ) : (
                  keys.map((key, index) => (
                    <kbd
                      key={`${key}-${index}`}
                      className={[
                        "keycap transition-colors",
                        compact ? "px-1.5 text-[10.5px]" : "text-[11px]",
                      ].join(" ")}
                      style={!isDefault ? { color: "var(--accent)" } : undefined}
                    >
                      {key}
                    </kbd>
                  ))
                )}
              </button>
            </div>
          </div>
        );
      })}

      <p className="pt-1 text-[11px] leading-4" style={{ color: "var(--text-muted)" }}>
        Click a shortcut and press the new combination. Backspace resets it, Esc cancels.
      </p>
    </div>
  );
}
