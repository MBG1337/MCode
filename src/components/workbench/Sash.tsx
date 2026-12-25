import { useCallback, useEffect, useRef, useState } from "react";

interface SashProps {
  direction: "vertical" | "horizontal";
  onResize: (delta: number) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onDoubleClick?: () => void;
  className?: string;
}

// Call the original callback with total travel from the initial layout.
export function Sash({ direction, onResize, onDragStart, onDragEnd, onDoubleClick, className = "" }: SashProps) {
  const vertical = direction === "vertical";
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{
    id: number;
    start: number;
    resize: SashProps["onResize"];
    end: SashProps["onDragEnd"];
  } | null>(null);

  const finish = useCallback(() => {
    const session = drag.current;
    if (!session) return;
    drag.current = null;
    delete document.body.dataset.resizing;
    setDragging(false);
    session.end?.();
  }, []);

  useEffect(() => {
    window.addEventListener("blur", finish);
    return () => {
      window.removeEventListener("blur", finish);
      finish();
    };
  }, [finish]);

  return (
    <div
      role="separator"
      aria-orientation={direction}
      aria-label={vertical ? "Resize columns" : "Resize rows"}
      tabIndex={0}
      onPointerDown={e => {
        if (e.button !== 0 || !e.isPrimary || drag.current) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, start: vertical ? e.clientX : e.clientY, resize: onResize, end: onDragEnd };
        document.body.dataset.resizing = direction;
        setDragging(true);
        onDragStart?.();
      }}
      onPointerMove={e => {
        const session = drag.current;
        if (session && e.pointerId === session.id) {
          session.resize((vertical ? e.clientX : e.clientY) - session.start);
        }
      }}
      onLostPointerCapture={e => { if (e.pointerId === drag.current?.id) finish(); }}
      onPointerUp={e => { if (e.pointerId === drag.current?.id) finish(); }}
      onPointerCancel={finish}
      onKeyDown={e => {
        const back = vertical ? "ArrowLeft" : "ArrowUp";
        const forward = vertical ? "ArrowRight" : "ArrowDown";
        if (e.key !== back && e.key !== forward) return;
        e.preventDefault();
        onResize((e.key === forward ? 1 : -1) * (e.shiftKey ? 32 : 8));
      }}
      onDoubleClick={onDoubleClick}
      className={["wb-sash", vertical ? "wb-sash-v" : "wb-sash-h", dragging ? "dragging" : "", className].join(" ")}
    />
  );
}
