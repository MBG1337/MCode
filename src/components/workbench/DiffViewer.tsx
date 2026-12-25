import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Columns2, GitBranch, GitCommitHorizontal, RefreshCw, Rows2 } from "lucide-react";
import { useLayoutStore } from "../../core/layoutStore";
import { getGitDiff } from "../../types/tauri";
import type { GitCommitDetail, GitOverview } from "../../types/workspace";

interface DiffViewerProps {
  repoPath: string;
  gitOverview: GitOverview;
  selectedCommit: GitCommitDetail | null;
  onClearCommit: () => void;
  onRefreshGit: () => void;
}

interface ParsedDiffPair {
  leftLine: string;
  rightLine: string;
  leftType: "context" | "del" | "empty" | "meta";
  rightType: "context" | "add" | "empty" | "meta";
}

function parseSideBySide(diffText: string): ParsedDiffPair[] {
  const lines = diffText.split("\n");
  const rows: ParsedDiffPair[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("@@") || line.startsWith("diff ") || line.startsWith("index ") || line.startsWith("---") || line.startsWith("+++")) {
      rows.push({ leftLine: line, rightLine: "", leftType: "meta", rightType: "meta" });
      i++;
      continue;
    }
    if (line.startsWith("-")) {
      const dels: string[] = [];
      while (i < lines.length && lines[i].startsWith("-") && !lines[i].startsWith("---")) {
        dels.push(lines[i].slice(1));
        i++;
      }
      const adds: string[] = [];
      while (i < lines.length && lines[i].startsWith("+") && !lines[i].startsWith("+++")) {
        adds.push(lines[i].slice(1));
        i++;
      }
      const maxLen = Math.max(dels.length, adds.length);
      for (let k = 0; k < maxLen; k++) {
        rows.push({
          leftLine: k < dels.length ? dels[k] : "",
          rightLine: k < adds.length ? adds[k] : "",
          leftType: k < dels.length ? "del" : "empty",
          rightType: k < adds.length ? "add" : "empty",
        });
      }
      continue;
    }
    if (line.startsWith("+") && !line.startsWith("+++")) {
      rows.push({ leftLine: "", rightLine: line.slice(1), leftType: "empty", rightType: "add" });
      i++;
      continue;
    }
    const clean = line.startsWith(" ") ? line.slice(1) : line;
    rows.push({ leftLine: clean, rightLine: clean, leftType: "context", rightType: "context" });
    i++;
  }
  return rows;
}

export function DiffViewer({
  repoPath,
  gitOverview,
  selectedCommit,
  onClearCommit,
  onRefreshGit,
}: DiffViewerProps) {
  const mode = useLayoutStore((s) => s.diffViewMode);
  const setMode = useLayoutStore((s) => s.setDiffViewMode);
  const [selectedFile, setSelectedFile] = useState<string | undefined>(undefined);
  const [diffText, setDiffText] = useState<string>("Loading diff…");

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
  const sidePairs = useMemo(() => parseSideBySide(activeDiff), [activeDiff]);

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Header */}
      <div
        className="px-3 py-2 border-b space-y-2 shrink-0"
        style={{
          borderColor: "var(--border-subtle)",
          background: "color-mix(in srgb, var(--glass-sidebar) 65%, transparent)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 text-[12.5px]">
            {selectedCommit ? (
              <>
                <GitCommitHorizontal className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
                <span className="font-medium truncate">{selectedCommit.subject}</span>
                <span className="mono-font text-[11px]" style={{ color: "var(--text-muted)" }}>
                  {selectedCommit.hash.slice(0, 7)}
                </span>
              </>
            ) : (
              <>
                <GitBranch className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
                <span className="mono-font font-medium">{gitOverview.branch}</span>
                <span className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>
                  ({gitOverview.changedFiles.length} changed)
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setMode(mode === "side-by-side" ? "inline" : "side-by-side")}
              title={mode === "side-by-side" ? "Switch to Inline Diff" : "Switch to Side-by-Side Diff"}
              className="h-[24px] px-2 rounded-[3px] border text-[11.5px] flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
            >
              {mode === "side-by-side" ? (
                <>
                  <Rows2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                  <span>Inline</span>
                </>
              ) : (
                <>
                  <Columns2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                  <span>Split</span>
                </>
              )}
            </button>

            {selectedCommit ? (
              <button
                type="button"
                onClick={onClearCommit}
                className="h-[24px] px-2 rounded-[3px] border text-[11.5px] flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Working tree</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onRefreshGit}
                title="Refresh diff"
                className="w-[24px] h-[24px] rounded-[3px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ color: "var(--text-muted)" }}
              >
                <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.6} />
              </button>
            )}
          </div>
        </div>

        {!selectedCommit && gitOverview.changedFiles.length > 0 && (
          <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto">
            <button
              type="button"
              onClick={() => setSelectedFile(undefined)}
              className="h-[22px] px-2 rounded-[3px] text-[11.5px] border cursor-pointer"
              style={{
                borderColor: !selectedFile ? "var(--accent)" : "var(--border-strong)",
                background: !selectedFile ? "var(--accent-soft)" : "transparent",
                color: !selectedFile ? "var(--text-primary)" : "var(--text-muted)",
              }}
            >
              All
            </button>
            {gitOverview.changedFiles.map((f) => {
              const active = selectedFile === f.path;
              return (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setSelectedFile(f.path)}
                  className="h-[22px] px-2 rounded-[3px] text-[11.5px] border cursor-pointer flex items-center gap-1.5 max-w-full"
                  style={{
                    borderColor: active ? "var(--accent)" : "var(--border-strong)",
                    background: active ? "var(--accent-soft)" : "transparent",
                    color: active ? "var(--text-primary)" : "var(--text-muted)",
                  }}
                >
                  <span className="mono-font text-[10.5px]" style={{ color: "var(--accent)" }}>
                    {f.status || "M"}
                  </span>
                  <span className="truncate">{f.path}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Diff surface */}
      <div className="flex-1 min-h-0 overflow-auto mono-font text-[12px] leading-[1.5] select-text">
        {mode === "inline" ? (
          activeDiff.split("\n").map((line, i) => {
            const isAdd = line.startsWith("+") && !line.startsWith("+++");
            const isDel = line.startsWith("-") && !line.startsWith("---");
            const isHunk = line.startsWith("@@") || line.startsWith("diff ");
            return (
              <div
                key={i}
                className="px-3 whitespace-pre"
                style={{
                  background: isAdd
                    ? "color-mix(in srgb, var(--sem-positive) 14%, transparent)"
                    : isDel
                    ? "color-mix(in srgb, var(--sem-negative) 14%, transparent)"
                    : isHunk
                    ? "color-mix(in srgb, var(--glass-sidebar) 60%, transparent)"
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
          })
        ) : (
          <div className="min-w-[680px]">
            {sidePairs.map((pair, i) => {
              if (pair.leftType === "meta") {
                return (
                  <div
                    key={i}
                    className="px-3 py-0.5 text-[11px] whitespace-pre border-y"
                    style={{
                      background: "color-mix(in srgb, var(--glass-sidebar) 60%, transparent)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-muted)",
                    }}
                  >
                    {pair.leftLine}
                  </div>
                );
              }
              return (
                <div key={i} className="grid grid-cols-2 border-b border-transparent">
                  <div
                    className="px-2.5 whitespace-pre overflow-hidden border-r"
                    style={{
                      borderColor: "var(--border-subtle)",
                      background:
                        pair.leftType === "del"
                          ? "color-mix(in srgb, var(--sem-negative) 14%, transparent)"
                          : pair.leftType === "empty"
                          ? "color-mix(in srgb, var(--glass-sidebar) 40%, transparent)"
                          : "transparent",
                      color: pair.leftType === "del" ? "var(--sem-negative)" : "var(--text-primary)",
                    }}
                  >
                    {pair.leftLine || " "}
                  </div>
                  <div
                    className="px-2.5 whitespace-pre overflow-hidden"
                    style={{
                      background:
                        pair.rightType === "add"
                          ? "color-mix(in srgb, var(--sem-positive) 14%, transparent)"
                          : pair.rightType === "empty"
                          ? "color-mix(in srgb, var(--glass-sidebar) 40%, transparent)"
                          : "transparent",
                      color: pair.rightType === "add" ? "var(--sem-positive)" : "var(--text-primary)",
                    }}
                  >
                    {pair.rightLine || " "}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
