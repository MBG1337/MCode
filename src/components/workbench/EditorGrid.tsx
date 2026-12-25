import { Fragment, useRef } from "react";
import { useLayoutStore } from "../../core/layoutStore";
import { EditorGroup } from "./EditorGroup";
import { Sash } from "./Sash";

interface EditorGridProps {
  onOpenFileInGroup: (path: string, name?: string, groupId?: string) => void;
  onCloseTab: (groupId: string, tabKey: string) => void;
}

export function EditorGrid({ onOpenFileInGroup, onCloseTab }: EditorGridProps) {
  const groups = useLayoutStore((s) => s.groups);
  const activeGroupId = useLayoutStore((s) => s.activeGroupId);
  const splitDirection = useLayoutStore((s) => s.splitDirection);
  const groupSizes = useLayoutStore((s) => s.groupSizes);
  const centeredLayout = useLayoutStore((s) => s.centeredLayout);
  const focusGroup = useLayoutStore((s) => s.focusGroup);
  const setGroupSizes = useLayoutStore((s) => s.setGroupSizes);
  const setIsResizing = useLayoutStore((s) => s.setIsResizing);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const isVertical = splitDirection === "vertical";

  const handleResizeBetween = (index: number, deltaPx: number) => {
    const el = containerRef.current;
    if (!el) return;
    const total = isVertical ? el.clientHeight : el.clientWidth;
    if (total <= 0) return;
    const deltaPct = (deltaPx / total) * 100;
    const next =
      groupSizes.length === groups.length
        ? [...groupSizes]
        : groups.map(() => 100 / groups.length);
    const minPct = 15;
    const pair = next[index] + next[index + 1];
    const a = Math.min(pair - minPct, Math.max(minPct, next[index] + deltaPct));
    const b = pair - a;
    next[index] = a;
    next[index + 1] = b;
    setGroupSizes(next);
  };

  return (
    <main
      ref={containerRef}
      className="glass-editor flex-1 min-w-0 min-h-0 flex overflow-hidden"
      style={{
        flexDirection: isVertical ? "column" : "row",
        paddingLeft: centeredLayout ? "min(12vw, 180px)" : undefined,
        paddingRight: centeredLayout ? "min(12vw, 180px)" : undefined,
      }}
    >
      {groups.map((group, idx) => {
        const sizePct =
          groupSizes.length === groups.length
            ? groupSizes[idx]
            : 100 / groups.length;

        return (
          <Fragment key={group.id}>
            {idx > 0 && (
              <Sash
                direction={isVertical ? "horizontal" : "vertical"}
                onDragStart={() => setIsResizing("group")}
                onDragEnd={() => setIsResizing(null)}
                onResize={(delta) => handleResizeBetween(idx - 1, delta)}
                onDoubleClick={() => setGroupSizes(groups.map(() => 100 / groups.length))}
              />
            )}
            <div
              style={{
                flexBasis: `${sizePct}%`,
                flexGrow: 1,
                flexShrink: 1,
                borderLeft:
                  idx > 0 && !isVertical ? "1px solid var(--border-subtle)" : undefined,
                borderTop:
                  idx > 0 && isVertical ? "1px solid var(--border-subtle)" : undefined,
              }}
              className="min-w-0 min-h-0 flex overflow-hidden"
            >
              <EditorGroup
                group={group}
                isGroupActive={group.id === activeGroupId}
                onFocusGroup={() => focusGroup(group.id)}
                onOpenFileInGroup={onOpenFileInGroup}
                onCloseTab={onCloseTab}
              />
            </div>
          </Fragment>
        );
      })}
    </main>
  );
}
