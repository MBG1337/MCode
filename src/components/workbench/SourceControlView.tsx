import { lazy, Suspense, useEffect, useState } from "react";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Check,
  GitBranch,
  GitFork,
  Minus,
  Plus,
  RefreshCw,
  Undo2,
  GitCompare,
} from "lucide-react";
import { useLayoutStore } from "../../core/layoutStore";
import { useIdeStore } from "../../store/useIdeStore";
import {
  gitCheckoutBranch,
  gitCommit,
  gitDiscardFile,
  gitFetch,
  gitListBranches,
  gitPull,
  gitPush,
  gitRebase,
  gitStageFile,
  gitStash,
  gitUnstageFile,
} from "../../types/tauri";
import type { GitChangedFile } from "../../types/workspace";
import { AccordionSection, MiniIconBtn } from "./ExplorerView";
import { FileIcon } from "./FileIcon";

const GitHistoryGraph = lazy(() =>
  import("../GitHistoryGraph").then((m) => ({ default: m.GitHistoryGraph }))
);

export function SourceControlView({ onOpenFile }: { onOpenFile: (path: string, name?: string) => void }) {
  const activeProject = useIdeStore(
    (s) => s.projects.find((p) => p.id === s.activeProjectId) ?? null
  );
  const gitOverview = useIdeStore((s) => s.gitOverview);
  const gitHistory = useIdeStore((s) => s.gitHistory);
  const selectedCommitHash = useIdeStore((s) => s.selectedCommit?.hash ?? null);
  const refreshWorkspace = useIdeStore((s) => s.refreshWorkspace);
  const createWorktree = useIdeStore((s) => s.createWorktree);
  const selectCommit = useIdeStore((s) => s.selectCommit);
  const openDiffInCenter = useIdeStore((s) => s.openDiffInCenter);

  const stagedFiles = useLayoutStore((s) => s.stagedFiles);
  const setFileStaged = useLayoutStore((s) => s.setFileStaged);
  const setAllStaged = useLayoutStore((s) => s.setAllStaged);
  const clearStagedFiles = useLayoutStore((s) => s.clearStagedFiles);
  const openTabInGroup = useLayoutStore((s) => s.openTabInGroup);

  const [commitMsg, setCommitMsg] = useState("");
  const [commitAmend, setCommitAmend] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [branches, setBranches] = useState<string[]>([]);
  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const [rebaseTarget, setRebaseTarget] = useState("");
  const [stagedOpen, setStagedOpen] = useState(true);
  const [changesOpen, setChangesOpen] = useState(true);
  const [syncOpen, setSyncOpen] = useState(false);
  const [graphOpen, setGraphOpen] = useState(true);

  useEffect(() => {
    if (!activeProject?.path || !gitOverview.isRepo) return;
    void gitListBranches(activeProject.path).then(setBranches).catch(() => {});
  }, [activeProject?.path, gitOverview.isRepo, gitOverview.branch]);

  const runAction = async (label: string, fn: () => Promise<string>) => {
    if (!activeProject?.path || busy) return;
    setBusy(label);
    setFeedback(null);
    try {
      const msg = await fn();
      setFeedback({ ok: true, text: msg || `${label} done.` });
      await refreshWorkspace(activeProject.path);
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const stagedList = gitOverview.changedFiles.filter((f) => stagedFiles[f.path]);
  const unstagedList = gitOverview.changedFiles.filter((f) => !stagedFiles[f.path]);

  const openDiffView = () => {
    openDiffInCenter();
    openTabInGroup({ key: "special:diff", label: "Source Control Diff" });
  };

  const statusColor = (code: string) => {
    if (code === "A" || code === "U") return "#73c991";
    if (code === "D") return "#c74e39";
    return "#e2c08d";
  };

  const renderRow = (file: GitChangedFile, isStaged: boolean) => {
    const fileName = file.path.split(/[\\/]/).pop() ?? file.path;
    const dirPart = file.path.includes("/") || file.path.includes("\\")
      ? file.path.slice(0, Math.max(file.path.lastIndexOf("/"), file.path.lastIndexOf("\\")))
      : "";
    const fullPath = activeProject?.path
      ? `${activeProject.path.replace(/[\\/]+$/, "")}${activeProject.path.includes("\\") ? "\\" : "/"}${file.path.replace(/\//g, activeProject.path.includes("\\") ? "\\" : "/")}`
      : file.path;

    return (
      <div
        key={`${isStaged ? "s" : "u"}-${file.path}`}
        className="group h-[28px] mx-1.5 rounded-md pl-2 pr-1 flex items-center gap-1.5 text-[12px] hover:bg-[var(--bg-hover)] cursor-pointer"
        onClick={openDiffView}
      >
        <FileIcon name={fileName} size={14} />
        <span className="truncate" style={{ color: statusColor(file.status || "M") }}>
          {fileName}
        </span>
        {dirPart && (
          <span className="truncate text-[11px] flex-1" style={{ color: "var(--text-muted)" }}>
            {dirPart}
          </span>
        )}
        <div
          className="hidden group-hover:flex items-center gap-0.5 ml-auto shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <MiniIconBtn title="Open File" onClick={() => onOpenFile(fullPath, fileName)}>
            <GitCompare className="w-3 h-3" strokeWidth={1.6} />
          </MiniIconBtn>
          {!isStaged && activeProject?.path && (
            <MiniIconBtn
              title="Discard Changes"
              onClick={() => void runAction(`Discard ${fileName}`, () => gitDiscardFile(activeProject.path, file.path))}
            >
              <Undo2 className="w-3 h-3" strokeWidth={1.6} />
            </MiniIconBtn>
          )}
          {activeProject?.path && (
            <MiniIconBtn
              title={isStaged ? "Unstage Changes" : "Stage Changes"}
              onClick={() =>
                void runAction(`${isStaged ? "Unstage" : "Stage"} ${fileName}`, async () => {
                  const res = isStaged
                    ? await gitUnstageFile(activeProject.path, file.path)
                    : await gitStageFile(activeProject.path, file.path);
                  setFileStaged(file.path, !isStaged);
                  return res;
                })
              }
            >
              {isStaged ? (
                <Minus className="w-3 h-3" strokeWidth={1.8} />
              ) : (
                <Plus className="w-3 h-3" strokeWidth={1.8} />
              )}
            </MiniIconBtn>
          )}
        </div>
        <span
          className="text-[10.5px] font-semibold w-4 text-center shrink-0 group-hover:hidden ml-auto"
          style={{ color: statusColor(file.status || "M") }}
        >
          {file.status || "M"}
        </span>
      </div>
    );
  };

  if (!activeProject || !gitOverview.isRepo) {
    return (
      <div className="repo-empty">
        <GitBranch size={28} strokeWidth={1.6} />
        <h3>{activeProject ? "No Git repository" : "Open a repository"}</h3>
        <p>{activeProject ? "This folder isn’t tracked by Git. Open a repository to review changes." : "Choose a Git project to review changes, switch branches and commit."}</p>
        <button onClick={() => void useIdeStore.getState().addProject()}>Open Folder</button>
      </div>
    );
  }

  return (
    <div className="repo-view flex-1 min-h-0 flex flex-col overflow-y-auto select-none">
      {/* Commit composer */}
      <div className="px-3 pb-3 space-y-2.5 border-b shrink-0" style={{ borderColor: "var(--border-subtle)" }}>
        <div className="flex items-center gap-1">
          <GitBranch className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
          <select
            value={gitOverview.branch}
            disabled={!!busy}
            onChange={(e) => {
              const target = e.target.value;
              if (target && target !== gitOverview.branch) {
                void runAction(`Checkout ${target}`, () =>
                  gitCheckoutBranch(activeProject.path, target, false)
                );
              }
            }}
            className="flex-1 min-w-0 h-[30px] px-1.5 rounded-lg border text-[11.5px] mono-font outline-none cursor-pointer"
            style={{
              background: "var(--bg-input)",
              borderColor: "var(--border-strong)",
              color: "var(--text-primary)",
            }}
          >
            {!branches.includes(gitOverview.branch) && (
              <option value={gitOverview.branch}>{gitOverview.branch}</option>
            )}
            {branches.map((b) => (
              <option key={b} value={b} style={{ background: "var(--bg-elevated)", color: "var(--text-primary)" }}>
                {b}
              </option>
            ))}
          </select>
          <MiniIconBtn title="New Branch" onClick={() => setNewBranchOpen((v) => !v)}>
            <Plus className="w-3.5 h-3.5" strokeWidth={1.7} />
          </MiniIconBtn>
          <MiniIconBtn title="New Git Worktree" onClick={() => void createWorktree()}>
            <GitFork className="w-3.5 h-3.5" strokeWidth={1.6} />
          </MiniIconBtn>
        </div>

        {newBranchOpen && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const b = newBranchName.trim();
              if (!b) return;
              void runAction(`Create ${b}`, () => gitCheckoutBranch(activeProject.path, b, true)).then(() => {
                setNewBranchName("");
                setNewBranchOpen(false);
              });
            }}
            className="flex items-center gap-1"
          >
            <input
              autoFocus
              value={newBranchName}
              onChange={(e) => setNewBranchName(e.target.value)}
              placeholder="branch-name"
              className="flex-1 h-[30px] px-1.5 rounded-lg border text-[11.5px] mono-font outline-none"
              style={{ background: "var(--bg-input)", borderColor: "var(--border-focus)", color: "var(--text-primary)" }}
            />
            <button
              type="submit"
              className="h-[30px] px-2 rounded-lg text-[11px] font-medium cursor-pointer"
              style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
            >
              Create
            </button>
          </form>
        )}

        <textarea
          value={commitMsg}
          onChange={(e) => setCommitMsg(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && commitMsg.trim()) {
              e.preventDefault();
              const stageAll = stagedList.length === 0;
              void runAction("Commit", () => gitCommit(activeProject.path, commitMsg, commitAmend, stageAll)).then(() => {
                setCommitMsg("");
                clearStagedFiles();
              });
            }
          }}
          rows={2}
          placeholder={`Message (Ctrl+Enter to commit on "${gitOverview.branch}")`}
          className="w-full p-2.5 rounded-[10px] border text-[12px] outline-none resize-none select-text focus:border-[var(--border-focus)]"
          style={{
            background: "var(--bg-input)",
            borderColor: "var(--border-strong)",
            color: "var(--text-primary)",
          }}
        />

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!commitMsg.trim() || !!busy}
            onClick={() => {
              const stageAll = stagedList.length === 0;
              void runAction("Commit", () => gitCommit(activeProject.path, commitMsg, commitAmend, stageAll)).then(() => {
                setCommitMsg("");
                clearStagedFiles();
              });
            }}
            className="flex-1 h-[32px] rounded-lg text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
            style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
          >
            <Check className="w-3.5 h-3.5" strokeWidth={2} />
            <span>{busy === "Commit" ? "Committing…" : stagedList.length > 0 ? "Commit Staged" : "Commit"}</span>
          </button>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void runAction("Push", () => gitPush(activeProject.path, false))}
            title="Push"
            className="h-[32px] px-2 rounded-lg border text-[11.5px] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-45"
            style={{ borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
          >
            Push
          </button>
        </div>

        <div className="flex items-center justify-between text-[11px]" style={{ color: "var(--text-muted)" }}>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={commitAmend}
              onChange={(e) => setCommitAmend(e.target.checked)}
            />
            <span>Amend</span>
          </label>
          <button
            type="button"
            onClick={openDiffView}
            className="hover:underline cursor-pointer"
            style={{ color: "var(--accent)" }}
          >
            View Diff
          </button>
        </div>

        {feedback && (
          <div
            className="px-2 py-1 rounded-lg border text-[11px] break-words"
            style={{
              borderColor: feedback.ok ? "var(--sem-positive)" : "var(--sem-negative)",
              color: feedback.ok ? "var(--sem-positive)" : "var(--sem-negative)",
              background: "var(--bg-input)",
            }}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* Staged Changes */}
      {stagedList.length > 0 && (
        <AccordionSection
          title={`Staged (${stagedList.length})`}
          open={stagedOpen}
          onToggle={() => setStagedOpen((v) => !v)}
          actions={
            <MiniIconBtn
              title="Unstage All Changes"
              onClick={() =>
                void runAction("Unstage all", async () => {
                  const res = await gitUnstageFile(activeProject.path, "*");
                  setAllStaged(stagedList.map((f) => f.path), false);
                  return res;
                })
              }
            >
              <Minus className="w-3.5 h-3.5" strokeWidth={1.8} />
            </MiniIconBtn>
          }
        >
          {stagedList.map((f) => renderRow(f, true))}
        </AccordionSection>
      )}

      {/* Unstaged Changes */}
      <AccordionSection
        title={`Changes (${unstagedList.length})`}
        open={changesOpen}
        onToggle={() => setChangesOpen((v) => !v)}
        actions={
          <MiniIconBtn
            title="Stage All Changes"
            onClick={() =>
              void runAction("Stage all", async () => {
                const res = await gitStageFile(activeProject.path, "*");
                setAllStaged(unstagedList.map((f) => f.path), true);
                return res;
              })
            }
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.8} />
          </MiniIconBtn>
        }
      >
        {unstagedList.length === 0 ? (
          <div className="px-4 py-2 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
            Working tree clean
          </div>
        ) : (
          unstagedList.map((f) => renderRow(f, false))
        )}
      </AccordionSection>

      {/* Sync / Stash / Rebase tools */}
      <AccordionSection
        title="Sync & Stash"
        open={syncOpen}
        onToggle={() => setSyncOpen((v) => !v)}
      >
        <div className="p-2 space-y-1.5">
          <div className="grid grid-cols-3 gap-1">
            <button
              type="button"
              disabled={!!busy}
              onClick={() => void runAction("Pull", () => gitPull(activeProject.path, false))}
              className="h-[30px] rounded-lg border text-[11px] flex items-center justify-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-45"
              style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
            >
              <ArrowDown className="w-3 h-3" /> Pull
            </button>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => void runAction("Push", () => gitPush(activeProject.path, false))}
              className="h-[30px] rounded-lg border text-[11px] flex items-center justify-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-45"
              style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
            >
              <ArrowUp className="w-3 h-3" /> Push
            </button>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => void runAction("Fetch", () => gitFetch(activeProject.path))}
              className="h-[30px] rounded-lg border text-[11px] flex items-center justify-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-45"
              style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
            >
              <RefreshCw className="w-3 h-3" /> Fetch
            </button>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => void runAction("Pull --rebase", () => gitPull(activeProject.path, true))}
              className="h-[30px] rounded-lg border text-[11px] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-45"
              style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
            >
              Rebase
            </button>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => void runAction("Stash", () => gitStash(activeProject.path, false))}
              className="h-[30px] rounded-lg border text-[11px] flex items-center justify-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-45"
              style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
            >
              <Archive className="w-3 h-3" /> Stash
            </button>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => void runAction("Stash Pop", () => gitStash(activeProject.path, true))}
              className="h-[30px] rounded-lg border text-[11px] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-45"
              style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
            >
              Pop
            </button>
          </div>
          <div className="flex items-center gap-1">
            <input
              value={rebaseTarget}
              onChange={(e) => setRebaseTarget(e.target.value)}
              placeholder="Rebase onto (e.g. main)"
              className="flex-1 h-[30px] px-1.5 rounded-lg border text-[11px] mono-font outline-none"
              style={{ background: "var(--bg-input)", borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
            />
            <button
              type="button"
              disabled={!rebaseTarget.trim() || !!busy}
              onClick={() => void runAction("Rebase", () => gitRebase(activeProject.path, rebaseTarget))}
              className="h-[30px] px-2 rounded-lg border text-[11px] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-45"
              style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
            >
              Go
            </button>
          </div>
        </div>
      </AccordionSection>

      {/* GRAPH section */}
      <AccordionSection
        title={`History (${gitHistory.length})`}
        open={graphOpen}
        onToggle={() => setGraphOpen((v) => !v)}
      >
        <div className="p-2">
          <Suspense fallback={<div className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>Loading graph…</div>}>
            <GitHistoryGraph
              commits={gitHistory}
              selectedHash={selectedCommitHash}
              onSelectCommit={(hash) => {
                void selectCommit(hash);
                openTabInGroup({ key: "special:diff", label: `Commit ${hash.slice(0, 7)}` });
              }}
            />
          </Suspense>
        </div>
      </AccordionSection>
    </div>
  );
}
