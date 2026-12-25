import { useEffect, useRef, useState } from "react";
import { ChevronRight, Code2 } from "lucide-react";
import { getRegisteredEditorView } from "../../lib/aiContext";
import { useIdeStore } from "../../store/useIdeStore";
import { extractFileSymbols, listDirChildren } from "../../types/tauri";
import type { FileNode, FileSymbolItem } from "../../types/workspace";
import { FileIcon } from "./FileIcon";

interface BreadcrumbsProps {
  filePath: string;
  fileName: string;
  onOpenFile: (path: string, name?: string) => void;
}

export function Breadcrumbs({ filePath, fileName, onOpenFile }: BreadcrumbsProps) {
  const activeProject = useIdeStore(
    (s) => s.projects.find((p) => p.id === s.activeProjectId) ?? null
  );
  const iconThemes = useIdeStore((s) => s.pluginRegistry.iconThemes);
  const activeIconThemeId = useIdeStore((s) => s.activeIconThemeId);
  const activeIconTheme = iconThemes.find((i) => i.id === activeIconThemeId) ?? null;

  const [openIdx, setOpenIdx] = useState<number | "symbol" | null>(null);
  const [siblings, setSiblings] = useState<FileNode[]>([]);
  const [symbols, setSymbols] = useState<FileSymbolItem[]>([]);
  const barRef = useRef<HTMLDivElement | null>(null);

  const root = activeProject?.path ?? "";
  const sep = filePath.includes("\\") ? "\\" : "/";
  const cleanRoot = root.replace(/[\\/]+$/, "");
  const rel =
    cleanRoot && filePath.toLowerCase().startsWith(cleanRoot.toLowerCase())
      ? filePath.slice(cleanRoot.length).replace(/^[\\/]+/, "")
      : fileName;
  const segments = rel.split(/[\\/]/).filter(Boolean);

  useEffect(() => {
    setOpenIdx(null);
    let cancelled = false;
    void extractFileSymbols(filePath).then((res) => {
      if (!cancelled) setSymbols(res);
    });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  useEffect(() => {
    if (openIdx === null) return;
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenIdx(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenIdx(null);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [openIdx]);

  const handleOpenSegment = async (idx: number) => {
    if (openIdx === idx) {
      setOpenIdx(null);
      return;
    }
    setOpenIdx(idx);
    const parentDir =
      idx === 0
        ? cleanRoot
        : `${cleanRoot}${sep}${segments.slice(0, idx).join(sep)}`;
    if (!parentDir) {
      setSiblings([]);
      return;
    }
    const items = await listDirChildren(parentDir).catch(() => []);
    setSiblings(items);
  };

  const firstSymbol = symbols[0] ?? null;

  return (
    <div
      ref={barRef}
      className="h-[22px] shrink-0 px-3 border-b flex items-center gap-0.5 text-[12px] select-none relative z-10 overflow-x-auto no-scrollbar"
      style={{
        background: "color-mix(in srgb, var(--glass-editor) 50%, transparent)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-muted)",
      }}
    >
      {segments.map((seg, idx) => {
        const isLast = idx === segments.length - 1;
        const isOpen = openIdx === idx;
        return (
          <div key={`${seg}-${idx}`} className="relative flex items-center shrink-0">
            {idx > 0 && (
              <ChevronRight className="w-3 h-3 mx-0.5 opacity-60 shrink-0" strokeWidth={1.7} />
            )}
            <button
              type="button"
              onClick={() => void handleOpenSegment(idx)}
              className="h-[18px] px-1 rounded-[3px] flex items-center gap-1 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
              style={{
                color: isOpen || isLast ? "var(--text-primary)" : "var(--text-secondary)",
                background: isOpen ? "var(--bg-active)" : undefined,
              }}
            >
              {isLast && (
                <FileIcon name={fileName} iconTheme={activeIconTheme} size={13} />
              )}
              <span>{seg}</span>
            </button>

            {isOpen && siblings.length > 0 && (
              <div
                className="glass-overlay vscode-menu-enter fixed mt-1 min-w-[200px] max-h-[260px] overflow-y-auto rounded-[6px] py-1 z-[90]"
                style={{
                  top: barRef.current ? barRef.current.getBoundingClientRect().bottom : 80,
                  left: Math.min(
                    Math.max(8, (barRef.current?.getBoundingClientRect().left ?? 0) + idx * 52),
                    window.innerWidth - 220
                  ),
                }}
              >
                {siblings.map((sib) => (
                  <button
                    key={sib.path}
                    type="button"
                    onClick={() => {
                      setOpenIdx(null);
                      if (!sib.isDir) {
                        onOpenFile(sib.path, sib.name);
                      }
                    }}
                    className="w-full h-[22px] px-2.5 flex items-center gap-1.5 text-[12px] hover:bg-[var(--accent)] hover:text-white cursor-pointer text-left"
                    style={{
                      color: sib.path === filePath ? "var(--accent)" : "var(--text-primary)",
                    }}
                  >
                    <FileIcon name={sib.name} isDir={sib.isDir} iconTheme={activeIconTheme} size={13} />
                    <span className="truncate">{sib.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}

      {firstSymbol && (
        <div className="relative flex items-center shrink-0">
          <ChevronRight className="w-3 h-3 mx-0.5 opacity-60 shrink-0" strokeWidth={1.7} />
          <button
            type="button"
            onClick={() => setOpenIdx(openIdx === "symbol" ? null : "symbol")}
            className="h-[18px] px-1 rounded-[3px] flex items-center gap-1 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
            style={{ color: openIdx === "symbol" ? "var(--text-primary)" : "var(--text-secondary)" }}
          >
            <Code2 className="w-3 h-3 opacity-80" strokeWidth={1.7} />
            <span className="max-w-36 truncate">{firstSymbol.name}</span>
          </button>

          {openIdx === "symbol" && (
            <div
              className="glass-overlay vscode-menu-enter fixed mt-1 min-w-[230px] max-h-[280px] overflow-y-auto rounded-[6px] py-1 z-[90]"
              style={{
                top: barRef.current ? barRef.current.getBoundingClientRect().bottom : 80,
                left: Math.min(
                  Math.max(8, (barRef.current?.getBoundingClientRect().left ?? 0) + segments.length * 58),
                  window.innerWidth - 250
                ),
              }}
            >
              {symbols.map((sym, idx) => (
                <button
                  key={`${sym.name}-${sym.line}-${idx}`}
                  type="button"
                  onClick={() => {
                    setOpenIdx(null);
                    const view = getRegisteredEditorView(filePath);
                    if (!view) return;
                    const clamped = Math.max(1, Math.min(sym.line, view.state.doc.lines));
                    const pos = view.state.doc.line(clamped).from;
                    view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
                    view.focus();
                  }}
                  className="w-full h-[22px] px-2.5 flex items-center justify-between gap-2 text-[12px] hover:bg-[var(--accent)] hover:text-white cursor-pointer text-left"
                  style={{ color: "var(--text-primary)" }}
                >
                  <span className="truncate">{sym.name}</span>
                  <span className="text-[10.5px] opacity-65 shrink-0">{sym.kind} :{sym.line}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
