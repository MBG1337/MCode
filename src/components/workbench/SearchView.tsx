import { useMemo, useState } from "react";
import { ChevronRight, MoreHorizontal, ReplaceAll } from "lucide-react";
import { useLayoutStore } from "../../core/layoutStore";
import { getRegisteredEditorView } from "../../lib/aiContext";
import { useIdeStore } from "../../store/useIdeStore";
import { readTextFile, writeTextFile } from "../../types/tauri";
import type { SearchMatchItem } from "../../types/workspace";
import { FileIcon } from "./FileIcon";

interface SearchViewProps {
  onOpenFile: (path: string, name?: string) => void;
}

function matchesGlobFilter(relPath: string, filter: string): boolean {
  const tokens = filter
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const norm = relPath.replace(/\\/g, "/").toLowerCase();
  return tokens.some((tok) => {
    const clean = tok.replace(/^\*\*\//, "").replace(/\*/g, "");
    return clean ? norm.includes(clean) : true;
  });
}

function buildHighlighterRegex(query: string, matchCase: boolean, wholeWord: boolean, useRegex: boolean): RegExp | null {
  if (!query) return null;
  try {
    const src = useRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wrapped = wholeWord ? `\\b(?:${src})\\b` : src;
    return new RegExp(wrapped, matchCase ? "g" : "gi");
  } catch {
    return null;
  }
}

export function SearchView({ onOpenFile }: SearchViewProps) {
  const searchQuery = useIdeStore((s) => s.searchQuery);
  const searchResults = useIdeStore((s) => s.searchResults);
  const searchFilesScanned = useIdeStore((s) => s.searchFilesScanned);
  const searchingWorkspace = useIdeStore((s) => s.searchingWorkspace);
  const runWorkspaceSearch = useIdeStore((s) => s.runWorkspaceSearch);
  const pushToast = useIdeStore((s) => s.pushToast);

  const opts = useLayoutStore((s) => s.searchOptions);
  const patchOpts = useLayoutStore((s) => s.patchSearchOptions);

  const [input, setInput] = useState(searchQuery);
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>({});
  const [replacing, setReplacing] = useState(false);

  const activeRegex = useMemo(
    () => buildHighlighterRegex(input, opts.matchCase, opts.wholeWord, opts.useRegex),
    [input, opts.matchCase, opts.wholeWord, opts.useRegex]
  );

  const triggerSearch = (queryVal = input, matchCaseVal = opts.matchCase) => {
    const clean = queryVal.trim();
    if (!clean) {
      void runWorkspaceSearch("", matchCaseVal);
      return;
    }
    void runWorkspaceSearch(opts.useRegex ? clean : clean, matchCaseVal);
  };

  // Post-filter streamed results by wholeWord, include, and exclude patterns
  const filteredResults = useMemo(() => {
    return searchResults.filter((m) => {
      if (opts.filesInclude.trim() && !matchesGlobFilter(m.relPath, opts.filesInclude)) {
        return false;
      }
      if (opts.filesExclude.trim() && matchesGlobFilter(m.relPath, opts.filesExclude)) {
        return false;
      }
      if (opts.wholeWord && activeRegex) {
        activeRegex.lastIndex = 0;
        return activeRegex.test(m.preview);
      }
      return true;
    });
  }, [searchResults, opts.filesInclude, opts.filesExclude, opts.wholeWord, activeRegex]);

  const grouped = useMemo(() => {
    const map = new Map<string, { path: string; relPath: string; items: SearchMatchItem[] }>();
    for (const item of filteredResults) {
      const existing = map.get(item.path);
      if (existing) existing.items.push(item);
      else map.set(item.path, { path: item.path, relPath: item.relPath, items: [item] });
    }
    return Array.from(map.values());
  }, [filteredResults]);

  const handleReplaceAll = async () => {
    if (!input || grouped.length === 0 || replacing) return;
    const regex = buildHighlighterRegex(input, opts.matchCase, opts.wholeWord, opts.useRegex);
    if (!regex) return;
    setReplacing(true);
    let totalCount = 0;
    try {
      for (const fileGroup of grouped) {
        const fileData = await readTextFile(fileGroup.path);
        const replaced = fileData.content.replace(regex, () => {
          totalCount++;
          return opts.replaceText;
        });
        if (replaced !== fileData.content) {
          await writeTextFile(fileGroup.path, replaced);
          const openView = getRegisteredEditorView(fileGroup.path);
          if (openView) {
            openView.dispatch({
              changes: { from: 0, to: openView.state.doc.length, insert: replaced },
            });
          }
        }
      }
      pushToast("Replace in Files", `Replaced ${totalCount} occurrence(s) across ${grouped.length} file(s).`, "success");
      triggerSearch();
    } catch (err) {
      pushToast("Replace failed", err instanceof Error ? err.message : String(err), "warning");
    } finally {
      setReplacing(false);
    }
  };

  const renderHighlighted = (text: string) => {
    if (!activeRegex) return text;
    activeRegex.lastIndex = 0;
    const parts: React.ReactNode[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let guard = 0;
    while ((match = activeRegex.exec(text)) !== null && guard++ < 20) {
      if (match.index > lastIndex) {
        parts.push(text.slice(lastIndex, match.index));
      }
      parts.push(
        <mark
          key={match.index}
          style={{
            background: "rgba(234, 179, 8, 0.34)",
            color: "var(--text-primary)",
            borderRadius: "2px",
          }}
        >
          {match[0]}
        </mark>
      );
      lastIndex = match.index + Math.max(1, match[0].length);
      if (match[0].length === 0) break;
    }
    if (lastIndex < text.length) parts.push(text.slice(lastIndex));
    return parts.length > 0 ? parts : text;
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-none">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          triggerSearch();
        }}
        className="p-2 space-y-1.5 border-b shrink-0"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <div className="flex items-start gap-1">
          <button
            type="button"
            onClick={() => patchOpts({ replaceOpen: !opts.replaceOpen })}
            title="Toggle Replace"
            className="w-[18px] h-[26px] rounded-[2px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
            style={{ color: "var(--text-secondary)" }}
          >
            <ChevronRight
              className="w-3.5 h-3.5 transition-transform duration-100"
              style={{ transform: opts.replaceOpen ? "rotate(90deg)" : "rotate(0deg)" }}
              strokeWidth={1.7}
            />
          </button>

          <div className="flex-1 min-w-0 space-y-1.5">
            {/* Search Input + Aa / ab / .* */}
            <div
              className="h-[26px] flex items-center rounded-[2px] border px-1.5 gap-0.5 focus-within:border-[var(--border-focus)]"
              style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)" }}
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Search"
                className="flex-1 min-w-0 bg-transparent text-[12px] outline-none select-text"
                style={{ color: "var(--text-primary)" }}
              />
              <ToggleChip
                active={opts.matchCase}
                title="Match Case (Alt+C)"
                label="Aa"
                onClick={() => {
                  const next = !opts.matchCase;
                  patchOpts({ matchCase: next });
                  if (input.trim()) triggerSearch(input, next);
                }}
              />
              <ToggleChip
                active={opts.wholeWord}
                title="Match Whole Word (Alt+W)"
                label="ab"
                onClick={() => patchOpts({ wholeWord: !opts.wholeWord })}
              />
              <ToggleChip
                active={opts.useRegex}
                title="Use Regular Expression (Alt+R)"
                label=".*"
                onClick={() => patchOpts({ useRegex: !opts.useRegex })}
              />
            </div>

            {/* Replace Input */}
            {opts.replaceOpen && (
              <div className="flex items-center gap-1">
                <div
                  className="flex-1 h-[26px] flex items-center rounded-[2px] border px-1.5 focus-within:border-[var(--border-focus)]"
                  style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)" }}
                >
                  <input
                    value={opts.replaceText}
                    onChange={(e) => patchOpts({ replaceText: e.target.value })}
                    placeholder="Replace"
                    className="flex-1 min-w-0 bg-transparent text-[12px] outline-none select-text"
                    style={{ color: "var(--text-primary)" }}
                  />
                </div>
                <button
                  type="button"
                  disabled={grouped.length === 0 || replacing}
                  onClick={() => void handleReplaceAll()}
                  title="Replace All"
                  className="w-[26px] h-[26px] rounded-[2px] flex items-center justify-center hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer shrink-0"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <ReplaceAll className="w-3.5 h-3.5" strokeWidth={1.6} />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Toggle files to include / exclude */}
        <div className="flex items-center justify-between pl-[22px] text-[11px]" style={{ color: "var(--text-muted)" }}>
          <span className="tabular-nums">
            {searchingWorkspace
              ? `Scanning (${searchFilesScanned})…`
              : filteredResults.length > 0
              ? `${filteredResults.length} results in ${grouped.length} files`
              : searchQuery.trim()
              ? "No results found"
              : "Press Enter to search"}
          </span>
          <button
            type="button"
            onClick={() => patchOpts({ showFilters: !opts.showFilters })}
            title="Toggle Search Details"
            className="w-5 h-5 rounded-[2px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ color: opts.showFilters ? "var(--text-primary)" : "var(--text-muted)" }}
          >
            <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.7} />
          </button>
        </div>

        {opts.showFilters && (
          <div className="pl-[22px] space-y-1 pt-0.5">
            <label className="block space-y-0.5">
              <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                files to include
              </span>
              <input
                value={opts.filesInclude}
                onChange={(e) => patchOpts({ filesInclude: e.target.value })}
                placeholder="e.g. *.ts, src/"
                className="w-full h-[24px] px-1.5 rounded-[2px] border text-[11.5px] outline-none"
                style={{
                  background: "var(--bg-input)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text-primary)",
                }}
              />
            </label>
            <label className="block space-y-0.5">
              <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                files to exclude
              </span>
              <input
                value={opts.filesExclude}
                onChange={(e) => patchOpts({ filesExclude: e.target.value })}
                placeholder="e.g. dist, *.lock"
                className="w-full h-[24px] px-1.5 rounded-[2px] border text-[11.5px] outline-none"
                style={{
                  background: "var(--bg-input)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text-primary)",
                }}
              />
            </label>
          </div>
        )}
      </form>

      {/* Collapsible grouped results tree */}
      <div className="flex-1 min-h-0 overflow-y-auto py-1">
        {grouped.map((fileGroup) => {
          const isCollapsed = !!collapsedFiles[fileGroup.path];
          const fileName = fileGroup.relPath.split("/").pop() ?? fileGroup.relPath;
          const dirPart = fileGroup.relPath.includes("/")
            ? fileGroup.relPath.slice(0, fileGroup.relPath.lastIndexOf("/"))
            : "";

          return (
            <div key={fileGroup.path}>
              <button
                type="button"
                onClick={() =>
                  setCollapsedFiles((prev) => ({
                    ...prev,
                    [fileGroup.path]: !prev[fileGroup.path],
                  }))
                }
                className="w-full h-[22px] px-1.5 flex items-center gap-1 text-[12px] hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                style={{ color: "var(--text-primary)" }}
              >
                <ChevronRight
                  className="w-3.5 h-3.5 shrink-0 transition-transform duration-100"
                  style={{
                    transform: isCollapsed ? "rotate(0deg)" : "rotate(90deg)",
                    color: "var(--text-muted)",
                  }}
                  strokeWidth={1.7}
                />
                <FileIcon name={fileName} size={14} />
                <span className="truncate font-medium">{fileName}</span>
                {dirPart && (
                  <span className="truncate text-[11px] flex-1" style={{ color: "var(--text-muted)" }}>
                    {dirPart}
                  </span>
                )}
                <span
                  className="ml-auto px-1.5 min-w-[18px] h-[16px] rounded-full text-[10px] leading-[16px] text-center tabular-nums shrink-0"
                  style={{ background: "var(--bg-active)", color: "var(--text-primary)" }}
                >
                  {fileGroup.items.length}
                </span>
              </button>

              {!isCollapsed &&
                fileGroup.items.map((item, idx) => (
                  <button
                    key={`${item.path}:${item.line}:${item.column}:${idx}`}
                    type="button"
                    onClick={() => {
                      onOpenFile(item.path, fileName);
                      window.setTimeout(() => {
                        const view = getRegisteredEditorView(item.path);
                        if (!view) return;
                        const clamped = Math.max(1, Math.min(item.line, view.state.doc.lines));
                        const lineObj = view.state.doc.line(clamped);
                        const pos = Math.min(lineObj.to, lineObj.from + Math.max(0, item.column - 1));
                        view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
                        view.focus();
                      }, 80);
                    }}
                    className="w-full h-[22px] pl-7 pr-2 flex items-center gap-2 text-[11.5px] mono-font hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    <span className="truncate flex-1">{renderHighlighted(item.preview)}</span>
                    <span className="text-[10.5px] shrink-0" style={{ color: "var(--text-muted)" }}>
                      {item.line}
                    </span>
                  </button>
                ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ToggleChip({
  active,
  title,
  label,
  onClick,
}: {
  active: boolean;
  title: string;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="h-[20px] px-1 rounded-[2px] text-[11px] mono-font border cursor-pointer shrink-0 transition-colors"
      style={{
        background: active ? "var(--accent-soft)" : "transparent",
        borderColor: active ? "var(--accent)" : "transparent",
        color: active ? "var(--accent)" : "var(--text-muted)",
      }}
    >
      {label}
    </button>
  );
}
