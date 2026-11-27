import { useEffect, useState } from "react";
import { ArrowLeft, GitBranch, GitCommitHorizontal, RefreshCw } from "lucide-react";
import { getGitDiff } from "../types/tauri";
import type { GitCommitDetail, GitOverview } from "../types/workspace";

interface DiffPaneProps {
  repoPath: string;
  gitOverview: GitOverview;
  selectedCommit: GitCommitDetail | null;
  onClearCommit: () => void;
  onRefreshGit: () => void;
}

export function DiffPane({
  repoPath,
  gitOverview,
  selectedCommit,
  onClearCommit,
  onRefreshGit,
}: DiffPaneProps) {
  const [selectedFile, setSelectedFile] = useState<string | undefined>(undefined);
  const [diffText, setDiffText] = useState<string>("Loading diff");

  useEffect(() => {
    if (selectedCommit) return;
    let cancelled = false;
    void getGitDiff(repoPath, selectedFile).then((text) => {
      if (!cancelled) setDiffText(text);
    });
    return () => {
      cancelled = true;
    };
  }, [repoPath, selectedFile, gitOverview, selectedCommit]);

  const activeDiff = selectedCommit ? selectedCommit.diff : diffText;

  return (
    <div className="h-full flex flex-col min-h-0">
      {selectedCommit ? (
        <div
          className="p-3 border-b space-y-2 shrink-0"
          style={{ borderColor: "var(--glass-border)" }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <GitCommitHorizontal className="w-4 h-4 shrink-0" strokeWidth={1.5} style={{ color: "var(--accent)" }} />
              <span className="text-[13px] font-medium truncate">{selectedCommit.subject}</span>
            </div>
            <button
              type="button"
              onClick={onClearCommit}
              className="h-7 px-2 rounded-md border text-[12px] flex items-center gap-1 hover:bg-white/6 transition-colors cursor-pointer shrink-0"
              style={{ borderColor: "var(--glass-border)", color: "var(--text-secondary)" }}
            >
              <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Working tree</span>
            </button>
          </div>
          <div className="flex items-center gap-3 text-[12px] mono-font tabular-nums" style={{ color: "var(--text-muted)" }}>
            <span>{selectedCommit.hash.slice(0, 7)}</span>
            <span>{selectedCommit.author}</span>
            <span>{selectedCommit.date}</span>
            <span>{selectedCommit.files.length} files</span>
          </div>
          {selectedCommit.files.length > 0 && (
            <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto">
              {selectedCommit.files.map((f) => (
                <span
                  key={`${f.status}-${f.path}`}
                  className="px-2 py-0.5 rounded border text-[11px] mono-font"
                  style={{ borderColor: "var(--glass-border)", color: "var(--text-secondary)" }}
                >
                  {f.status} {f.path}
                </span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div
          className="p-3 border-b space-y-2 shrink-0"
          style={{ borderColor: "var(--glass-border)" }}
        >
          <div className="flex items-center justify-between text-[13px]">
            <div className="flex items-center gap-2 font-medium">
              <GitBranch className="w-4 h-4" strokeWidth={1.5} style={{ color: "var(--text-muted)" }} />
              <span className="mono-font">{gitOverview.branch}</span>
              {gitOverview.worktrees.length > 1 && (
                <span className="text-[12px] tabular-nums" style={{ color: "var(--text-muted)" }}>
                  {gitOverview.worktrees.length} worktrees
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onRefreshGit}
              className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-white/8 transition-colors cursor-pointer"
              title="Refresh Git status"
              style={{ color: "var(--text-muted)" }}
            >
              <RefreshCw className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>

          <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto tabular-nums">
            <button
              type="button"
              onClick={() => setSelectedFile(undefined)}
              className="h-7 px-2 rounded-md text-[12px] border transition-colors cursor-pointer"
              style={{
                borderColor: !selectedFile ? "var(--accent-border)" : "var(--glass-border)",
                background: !selectedFile ? "var(--surface-elevated)" : "transparent",
                color: !selectedFile ? "var(--text-primary)" : "var(--text-muted)",
              }}
            >
              All ({gitOverview.changedFiles.length})
            </button>
            {gitOverview.changedFiles.map((f) => {
              const active = selectedFile === f.path;
              return (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setSelectedFile(f.path)}
                  className="h-7 flex items-center gap-2 px-2 rounded-md text-[12px] border transition-colors cursor-pointer max-w-full"
                  style={{
                    borderColor: active ? "var(--accent-border)" : "var(--glass-border)",
                    background: active ? "var(--surface-elevated)" : "transparent",
                    color: active ? "var(--text-primary)" : "var(--text-muted)",
                  }}
                >
                  <span className="mono-font text-[11px]" style={{ color: "var(--accent)" }}>
                    {f.status || "M"}
                  </span>
                  <span className="truncate">{f.path}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-auto p-3 mono-font text-[12px] leading-5 select-text">
        {activeDiff.split("\n").map((line, i) => {
          const isAdd = line.startsWith("+") && !line.startsWith("+++");
          const isDel = line.startsWith("-") && !line.startsWith("---");
          const isHunk = line.startsWith("@@");
          return (
            <div
              key={i}
              className="px-2 whitespace-pre"
              style={{
                background: isAdd
                  ? "rgba(76, 195, 138, 0.1)"
                  : isDel
                  ? "rgba(229, 72, 77, 0.1)"
                  : isHunk
                  ? "var(--surface-card)"
                  : "transparent",
                color: isAdd
                  ? "var(--sem-positive)"
                  : isDel
                  ? "var(--sem-negative)"
                  : isHunk
                  ? "var(--text-muted)"
                  : "var(--text-primary)",
              }}
            >
              {line || " "}
            </div>
          );
        })}
      </div>
    </div>
  );
}
