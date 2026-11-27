import { useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { FileCode2, Search } from "lucide-react";
import { useIdeStore } from "../store/useIdeStore";

export function SearchPanel() {
  const searchQuery = useIdeStore((s) => s.searchQuery);
  const searchCaseSensitive = useIdeStore((s) => s.searchCaseSensitive);
  const searchResults = useIdeStore((s) => s.searchResults);
  const searchFilesScanned = useIdeStore((s) => s.searchFilesScanned);
  const searchingWorkspace = useIdeStore((s) => s.searchingWorkspace);
  const runWorkspaceSearch = useIdeStore((s) => s.runWorkspaceSearch);
  const openFile = useIdeStore((s) => s.openFile);

  const [input, setInput] = useState(searchQuery);
  const [matchCase, setMatchCase] = useState(searchCaseSensitive);

  const scrollParentRef = useRef<HTMLDivElement | null>(null);

  const virtualizer = useVirtualizer({
    count: searchResults.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 52,
    overscan: 8,
  });

  const submitSearch = (nextQuery: string, nextCase: boolean) => {
    void runWorkspaceSearch(nextQuery, nextCase);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitSearch(input, matchCase);
        }}
        className="p-2 border-b space-y-2 shrink-0"
        style={{ borderColor: "var(--glass-border)" }}
      >
        <div
          className="h-8 flex items-center gap-1.5 px-2 rounded-md border"
          style={{
            borderColor: "var(--glass-border)",
            background: "var(--surface-base)",
          }}
        >
          <Search className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} style={{ color: "var(--text-muted)" }} />
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Search workspace text"
            className="flex-1 min-w-0 bg-transparent text-[13px] outline-none select-text"
            style={{ color: "var(--text-primary)" }}
          />
          <button
            type="button"
            onClick={() => {
              const next = !matchCase;
              setMatchCase(next);
              if (input.trim()) submitSearch(input, next);
            }}
            title="Match case"
            className="h-6 px-1.5 rounded text-[11px] mono-font border transition-colors cursor-pointer shrink-0"
            style={{
              borderColor: matchCase ? "var(--accent-border)" : "transparent",
              background: matchCase ? "var(--accent-soft)" : "transparent",
              color: matchCase ? "var(--accent)" : "var(--text-muted)",
            }}
          >
            Aa
          </button>
        </div>

        <div className="flex items-center justify-between text-[11px] tabular-nums" style={{ color: "var(--text-muted)" }}>
          <span>
            {searchingWorkspace
              ? `Scanning files (${searchFilesScanned})`
              : `${searchResults.length} matches`}
          </span>
          {!searchingWorkspace && searchFilesScanned > 0 && (
            <span>{searchFilesScanned} files</span>
          )}
        </div>
      </form>

      <div ref={scrollParentRef} className="flex-1 min-h-0 overflow-y-auto p-1">
        {searchResults.length === 0 ? (
          <div className="py-8 px-3 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
            {searchingWorkspace
              ? "Searching workspace"
              : searchQuery.trim()
              ? "No matches found"
              : "Press Enter to search across workspace"}
          </div>
        ) : (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {virtualizer.getVirtualItems().map((vRow) => {
              const item = searchResults[vRow.index];
              return (
                <button
                  key={`${item.path}:${item.line}:${item.column}:${vRow.index}`}
                  type="button"
                  onClick={() => void openFile(item.path)}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: `${vRow.size}px`,
                    transform: `translateY(${vRow.start}px)`,
                  }}
                  className="px-2 py-1.5 rounded-md text-left hover:bg-white/5 transition-colors cursor-pointer flex flex-col justify-center"
                >
                  <div className="flex items-center justify-between gap-2 text-[12px] min-w-0">
                    <span className="flex items-center gap-1.5 truncate" style={{ color: "var(--text-primary)" }}>
                      <FileCode2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} style={{ color: "var(--text-muted)" }} />
                      <span className="truncate">{item.relPath}</span>
                    </span>
                    <span className="mono-font text-[11px] shrink-0 tabular-nums" style={{ color: "var(--accent)" }}>
                      :{item.line}
                    </span>
                  </div>
                  <div className="text-[11px] mono-font truncate pl-5" style={{ color: "var(--text-muted)" }}>
                    {item.preview}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
