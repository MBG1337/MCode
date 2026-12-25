import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronRight } from "lucide-react";

export type ContextMenuEntry =
  | { kind: "sep" }
  | {
      kind: "item";
      label: string;
      shortcut?: string;
      icon?: ReactNode;
      checked?: boolean;
      disabled?: boolean;
      danger?: boolean;
      onClick?: () => void;
      submenu?: ContextMenuEntry[];
    };

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuEntry[];
  onClose: () => void;
  minWidth?: number;
}

export function ContextMenu({ x, y, items, onClose, minWidth = 220 }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 6;
    const left = Math.max(pad, Math.min(x, window.innerWidth - rect.width - pad));
    const top = Math.max(pad, Math.min(y, window.innerHeight - rect.height - pad));
    setPos({ left, top });
  }, [x, y, items.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[90]"
      onMouseDown={() => onClose()}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div
        ref={menuRef}
        role="menu"
        onMouseDown={(e) => e.stopPropagation()}
        style={{
          left: pos.left,
          top: pos.top,
          minWidth,
        }}
        className="glass-overlay vscode-menu-enter fixed rounded-[6px] py-1 z-[91] select-none"
      >
        <MenuEntryList items={items} onClose={onClose} />
      </div>
    </div>
  );
}

export function MenuEntryList({
  items,
  onClose,
}: {
  items: ContextMenuEntry[];
  onClose: () => void;
}) {
  const [hoveredSubIdx, setHoveredSubIdx] = useState<number | null>(null);

  return (
    <>
      {items.map((entry, idx) => {
        if (entry.kind === "sep") {
          return (
            <div
              key={`sep-${idx}`}
              className="my-1 mx-2 border-t"
              style={{ borderColor: "var(--border-subtle)" }}
            />
          );
        }

        const hasSub = Boolean(entry.submenu && entry.submenu.length > 0);
        const isOpen = hoveredSubIdx === idx;

        return (
          <div
            key={`${entry.label}-${idx}`}
            className="relative px-1"
            onMouseEnter={() => setHoveredSubIdx(hasSub ? idx : null)}
            onMouseLeave={() => {
              if (hasSub) setHoveredSubIdx(null);
            }}
          >
            <button
              type="button"
              role="menuitem"
              disabled={entry.disabled}
              onClick={() => {
                if (entry.disabled || hasSub) return;
                onClose();
                entry.onClick?.();
              }}
              className={[
                "w-full h-[24px] px-2 rounded-[3px] flex items-center justify-between gap-4 text-[12px] text-left cursor-pointer transition-colors",
                entry.disabled ? "opacity-40 cursor-default" : "hover:bg-[var(--accent)] hover:text-white group",
              ].join(" ")}
              style={{
                color: entry.danger && !entry.disabled ? "var(--sem-negative)" : "var(--text-primary)",
                background: isOpen ? "var(--accent)" : undefined,
              }}
            >
              <span className="flex items-center gap-2 min-w-0">
                <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0">
                  {entry.checked !== undefined ? (
                    entry.checked ? (
                      <Check className="w-3.5 h-3.5" strokeWidth={2} />
                    ) : null
                  ) : (
                    entry.icon ?? null
                  )}
                </span>
                <span className="truncate" style={isOpen ? { color: "#fff" } : undefined}>
                  {entry.label}
                </span>
              </span>

              <span className="flex items-center gap-2 shrink-0">
                {entry.shortcut && (
                  <span
                    className="text-[11px] opacity-70 group-hover:opacity-95 group-hover:text-white"
                    style={{ color: isOpen ? "#fff" : "var(--text-muted)" }}
                  >
                    {entry.shortcut}
                  </span>
                )}
                {hasSub && <ChevronRight className="w-3.5 h-3.5 opacity-75" strokeWidth={1.7} />}
              </span>
            </button>

            {hasSub && isOpen && entry.submenu && (
              <div
                style={{ minWidth: 200 }}
                className="glass-overlay vscode-menu-enter absolute left-full -top-1 ml-0.5 rounded-[6px] py-1 z-[92]"
              >
                <MenuEntryList items={entry.submenu} onClose={onClose} />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
