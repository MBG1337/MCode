import { memo, useMemo, useState, type ReactNode } from "react";
import {
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  FileCode2,
  FileEdit,
  Search,
  ShieldCheck,
  Terminal,
  Wand2,
  X,
} from "lucide-react";
import { getRegisteredEditorView } from "../lib/aiContext";
import { useIdeStore } from "../store/useIdeStore";
import type { AiEditPermissionMode, AiFixTarget } from "../types/workspace";

interface MarkdownBlock {
  kind: "code" | "text" | "thought" | "table";
  lang?: string;
  filePath?: string;
  content: string;
  rows?: string[][];
}

interface ActivityStep {
  kind: "analyze" | "edit" | "search" | "run" | "thought";
  label: string;
}

function extractThoughtsAndBlocks(raw: string): {
  thoughts: ActivityStep[];
  blocks: MarkdownBlock[];
} {
  const thoughts: ActivityStep[] = [];
  let cleaned = raw;

  // Extract <think>...</think> or <thought>...</thought> blocks
  const thinkRe = /<(?:think|thought)>([\s\S]*?)<\/(?:think|thought)>/gi;
  cleaned = cleaned.replace(thinkRe, (_m, inner: string) => {
    const lines = inner
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    for (const l of lines) {
      thoughts.push(classifyStep(l));
    }
    return "";
  });

  // Handle unclosed <think> while streaming
  const openThinkIdx = cleaned.search(/<(?:think|thought)>/i);
  if (openThinkIdx !== -1) {
    const partial = cleaned.slice(openThinkIdx).replace(/<\/?(?:think|thought)>/gi, "");
    for (const l of partial.split("\n").map((s) => s.trim()).filter(Boolean)) {
      thoughts.push(classifyStep(l));
    }
    cleaned = cleaned.slice(0, openThinkIdx);
  }

  // Extract CLI / Antigravity action trace lines at start of lines (Analyzed ..., Read ..., Edited ..., Ran ...)
  const keptLines: string[] = [];
  let inFence = false;
  for (const line of cleaned.split("\n")) {
    if (line.trim().startsWith("```")) {
      inFence = !inFence;
      keptLines.push(line);
      continue;
    }
    if (!inFence) {
      const t = line.trim();
      if (
        /^(?:Analyzed|Analyzing|Read|Reading|Inspected|Inspecting|Searched|Searching|Edited|Editing|Created|Creating|Updated|Updating|Ran|Running|Task)\s+.{2,140}$/.test(
          t
        )
      ) {
        thoughts.push(classifyStep(t));
        continue;
      }
    }
    keptLines.push(line);
  }
  cleaned = keptLines.join("\n").trim();

  // Parse fenced code blocks + tables + prose
  const blocks: MarkdownBlock[] = [];
  const fenceRe = /```([^\r\n]*)\r?\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRe.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      const textPart = cleaned.slice(lastIndex, match.index).trim();
      if (textPart) pushTextAndTables(textPart, blocks);
    }
    const header = (match[1] || "text").trim();
    const [langPart, filePart] = header.includes(":")
      ? [header.split(":")[0], header.slice(header.indexOf(":") + 1)]
      : [header || "text", undefined];

    blocks.push({
      kind: "code",
      lang: langPart || "text",
      filePath: filePart?.trim(),
      content: match[2].replace(/\r?\n$/, ""),
    });
    lastIndex = fenceRe.lastIndex;
  }

  if (lastIndex < cleaned.length) {
    const tail = cleaned.slice(lastIndex).trim();
    if (tail) pushTextAndTables(tail, blocks);
  }

  return { thoughts, blocks };
}

function classifyStep(line: string): ActivityStep {
  const lower = line.toLowerCase();
  if (lower.startsWith("edit") || lower.startsWith("creat") || lower.startsWith("updat")) {
    return { kind: "edit", label: line };
  }
  if (lower.startsWith("search") || lower.startsWith("find") || lower.startsWith("grep")) {
    return { kind: "search", label: line };
  }
  if (lower.startsWith("ran ") || lower.startsWith("running ") || lower.startsWith("$ ")) {
    return { kind: "run", label: line };
  }
  if (lower.startsWith("analy") || lower.startsWith("read") || lower.startsWith("inspect")) {
    return { kind: "analyze", label: line };
  }
  return { kind: "thought", label: line };
}

function pushTextAndTables(text: string, blocks: MarkdownBlock[]): void {
  const lines = text.split("\n");
  let buf: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const next = lines[i + 1];
    if (
      line.trim().startsWith("|") &&
      next &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(next.trim())
    ) {
      if (buf.length > 0) {
        const joined = buf.join("\n").trim();
        if (joined) blocks.push({ kind: "text", content: joined });
        buf = [];
      }
      const tableLines: string[] = [line];
      i += 2; // skip separator
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        tableLines.push(lines[i]);
        i++;
      }
      const rows = tableLines.map((tl) =>
        tl
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim())
      );
      blocks.push({ kind: "table", content: "", rows });
      continue;
    }
    buf.push(line);
    i++;
  }

  if (buf.length > 0) {
    const joined = buf.join("\n").trim();
    if (joined) blocks.push({ kind: "text", content: joined });
  }
}

function renderInline(text: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const inlineRe = /(\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|~~[^~]+~~)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;

  while ((m = inlineRe.exec(text)) !== null) {
    if (m.index > last) {
      tokens.push(text.slice(last, m.index));
    }
    const seg = m[0];
    if (seg.startsWith("[") && seg.includes("](")) {
      const splitIdx = seg.indexOf("](");
      const label = seg.slice(1, splitIdx);
      const href = seg.slice(splitIdx + 2, -1);
      if (href.startsWith("file:///")) {
        const fsPath = decodeURIComponent(href.replace("file:///", "")).split("#")[0];
        tokens.push(
          <button
            key={key++}
            type="button"
            onClick={() => void useIdeStore.getState().openFile(fsPath)}
            className="inline-flex items-center gap-1 px-1 py-0.2 rounded text-[12px] mono-font underline decoration-dotted hover:bg-[var(--hover)] cursor-pointer"
            style={{ color: "var(--accent)" }}
            title={fsPath}
          >
            {label}
          </button>
        );
      } else if (href.startsWith("https://") || href.startsWith("http://")) {
        tokens.push(
          <a
            key={key++}
            href={href}
            target="_blank"
            rel="noreferrer"
            className="underline decoration-dotted hover:opacity-80"
            style={{ color: "var(--accent)" }}
          >
            {label}
          </a>
        );
      } else {
        tokens.push(<span key={key++}>{label}</span>);
      }
    } else if (seg.startsWith("`") && seg.endsWith("`")) {
      tokens.push(
        <code
          key={key++}
          className="px-1.5 py-0.5 rounded text-[12px] mono-font"
          style={{
            background: "var(--surface-elevated)",
            color: "var(--text-primary)",
            border: "1px solid var(--line)",
          }}
        >
          {seg.slice(1, -1)}
        </code>
      );
    } else if (seg.startsWith("**") && seg.endsWith("**")) {
      tokens.push(
        <strong key={key++} className="font-semibold" style={{ color: "var(--text-primary)" }}>
          {seg.slice(2, -2)}
        </strong>
      );
    } else if (seg.startsWith("~~") && seg.endsWith("~~")) {
      tokens.push(
        <del key={key++} style={{ color: "var(--text-muted)" }}>
          {seg.slice(2, -2)}
        </del>
      );
    } else if (seg.startsWith("*") && seg.endsWith("*")) {
      tokens.push(
        <em key={key++} className="italic">
          {seg.slice(1, -1)}
        </em>
      );
    }
    last = inlineRe.lastIndex;
  }
  if (last < text.length) {
    tokens.push(text.slice(last));
  }
  return tokens;
}

const ThoughtProcessCard = memo(function ThoughtProcessCard({
  steps,
  isStreaming,
}: {
  steps: ActivityStep[];
  isStreaming?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  if (steps.length === 0) return null;

  const analyzeCount = steps.filter((s) => s.kind === "analyze").length;
  const searchCount = steps.filter((s) => s.kind === "search").length;
  const editCount = steps.filter((s) => s.kind === "edit").length;
  const runCount = steps.filter((s) => s.kind === "run").length;
  const thoughtCount = steps.filter((s) => s.kind === "thought").length;

  const summaryParts: string[] = [];
  if (analyzeCount > 0) summaryParts.push(`${analyzeCount} analyzed`);
  if (searchCount > 0) summaryParts.push(`${searchCount} searched`);
  if (editCount > 0) summaryParts.push(`${editCount} edited`);
  if (runCount > 0) summaryParts.push(`${runCount} ran`);
  if (thoughtCount > 0) summaryParts.push(`${thoughtCount} thought`);
  const summaryText =
    summaryParts.length > 0
      ? summaryParts.join(" · ")
      : isStreaming
      ? "Thinking…"
      : `${steps.length} step${steps.length === 1 ? "" : "s"}`;

  return (
    <div
      className="rounded-xl border overflow-hidden my-1.5"
      style={{
        borderColor: "var(--line)",
        background: "var(--surface-card)",
      }}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full h-8 px-3 flex items-center justify-between gap-2 text-[11px] hover:bg-[var(--hover)] transition-colors cursor-pointer"
        style={{ color: "var(--text-muted)" }}
      >
        <span className="flex items-center gap-2 min-w-0">
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
          )}
          <Brain
            className={`w-3.5 h-3.5 shrink-0 ${isStreaming ? "animate-pulse" : ""}`}
            strokeWidth={1.5}
            style={{ color: "var(--accent)" }}
          />
          <div className="flex flex-col min-w-0">
            <span className="truncate font-medium" style={{ color: "var(--text-primary)" }}>
              Agent is {isStreaming ? "thinking" : "done thinking"}
            </span>
            <span className="truncate text-[10px]" style={{ color: "var(--text-muted)" }}>
              {summaryText}
            </span>
          </div>
        </span>
        <span className="mono-font text-[10px] shrink-0">
          {steps.length} {steps.length === 1 ? "step" : "steps"}
        </span>
      </button>

      {expanded && (
        <div
          className="px-3 py-2 border-t space-y-1.5 max-h-48 overflow-y-auto"
          style={{ borderColor: "var(--line)" }}
        >
          {steps.map((step, i) => {
            const Icon =
              step.kind === "edit"
                ? FileEdit
                : step.kind === "search"
                ? Search
                : step.kind === "run"
                ? Terminal
                : step.kind === "analyze"
                ? Eye
                : Brain;
            const iconColor =
              step.kind === "edit"
                ? "var(--sem-positive)"
                : step.kind === "run"
                ? "var(--sem-warning)"
                : "var(--text-muted)";
            return (
              <div
                key={i}
                className="flex items-start gap-2 text-[11px] leading-4"
                style={{ color: "var(--text-muted)" }}
              >
                <Icon className="w-3 h-3 mt-0.5 shrink-0" strokeWidth={1.5} style={{ color: iconColor }} />
                <span className="break-words">{step.label}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});

const PermissionDialog = memo(function PermissionDialog({
  filePath,
  onAllow,
  onCancel,
}: {
  filePath: string;
  onAllow: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 pointer-events-none"
      role="dialog"
      aria-modal="true"
      aria-label="Allow AI to edit file?"
    >
      <div
        className="pointer-events-auto absolute inset-0 bg-black/40 backdrop-blur-sm"
        aria-hidden
      />
      <div
        className="relative z-10 mcode-glass-palette rounded-xl border overflow-hidden shadow-2xl"
        style={{
          borderColor: "var(--accent-border)",
          background: "var(--surface-card)",
          width: "min(420px, 92vw)",
          maxHeight: "90vh",
          overflow: "hidden",
        }}
      >
        <div className="px-4 py-3 border-b flex items-center gap-2 shrink-0" style={{ borderColor: "var(--line)" }}>
          <ShieldCheck className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} strokeWidth={1.8} />
          <span className="text-[12.5px] font-semibold truncate" style={{ color: "var(--text-primary)" }}>
            Allow AI to edit file?
          </span>
        </div>
        <div className="px-4 py-3 space-y-3">
          <div>
            <span className="block text-[10.5px] font-medium truncate" style={{ color: "var(--text-muted)" }}>
              File
            </span>
            <span className="block mono-font text-[12px] truncate select-text" style={{ color: "var(--text-primary)" }}>
              {filePath}
            </span>
          </div>
          <div className="rounded-lg border p-2.5 text-[11px] leading-5 overflow-hidden" style={{ borderColor: "var(--line)", background: "var(--surface-base)" }}>
            <span className="block text-[10px] font-medium mb-1" style={{ color: "var(--text-muted)" }}>
              What will happen
            </span>
            <span style={{ color: "var(--text-secondary)" }}>
              MCode AI will modify this file. Review the diff in the editor, then choose to accept or reject.
            </span>
          </div>
          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="h-8 px-3 rounded-lg text-[12px] hover:bg-[var(--hover)] cursor-pointer"
              style={{ color: "var(--text-secondary)", borderColor: "var(--line)" }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onAllow}
              className="h-8 px-3 rounded-lg text-[12px] font-medium hover:bg-[var(--hover)] cursor-pointer"
              style={{ background: "var(--accent)", color: "#090b10" }}
            >
              Allow edit
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});

const CodeBlockCard = memo(function CodeBlockCard({
  code,
  lang,
  filePath,
  fixTarget,
}: {
  code: string;
  lang: string;
  filePath?: string;
  fixTarget?: AiFixTarget;
}) {
  const [copied, setCopied] = useState(false);
  const [applied, setApplied] = useState<"none" | "accepted" | "rejected">("none");
  const [permissionOpen, setPermissionOpen] = useState(false);

  const resolvedFile = filePath ?? fixTarget?.filePath;
  const isDiff = lang === "diff" || lang === "patch";

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const applyEdit = () => {
    const activeTarget = useIdeStore.getState().activeCenterTarget;
    const targetPath =
      resolvedFile ??
      (activeTarget && !activeTarget.startsWith("special:") ? activeTarget : null);
    if (!targetPath) return;

    const view = getRegisteredEditorView(targetPath);
    if (!view) return;
    const doc = view.state.doc;
    const original = doc.toString();

    let from: number;
    let to: number;
    if (fixTarget && fixTarget.fromLine >= 1 && fixTarget.toLine >= fixTarget.fromLine) {
      const startLine = Math.min(fixTarget.fromLine, doc.lines);
      const endLine = Math.min(fixTarget.toLine, doc.lines);
      from = doc.line(startLine).from;
      to = doc.line(endLine).to;
    } else {
      const sel = view.state.selection.main;
      if (!sel.empty) {
        from = sel.from;
        to = sel.to;
      } else {
        const curLine = doc.lineAt(sel.head);
        from = curLine.from;
        to = curLine.to;
      }
    }

    const modified = `${original.slice(0, from)}${code}${original.slice(to)}`;
    useIdeStore.getState().setPendingAiMerge({
      filePath: targetPath,
      original,
      modified,
    });
    setApplied("accepted");
    setPermissionOpen(false);
  };

  const aiEditPermission: AiEditPermissionMode = useIdeStore((s) => s.generalSettings.aiEditPermission);

  const handleAccept = () => {
    if (aiEditPermission === "always-allow" && resolvedFile) {
      applyEdit();
      return;
    }
    setPermissionOpen(true);
  };

  const handleReject = () => {
    useIdeStore.getState().setPendingAiMerge(null);
    setApplied("rejected");
  };

  return (
    <div
      className="rounded-lg border overflow-hidden my-2"
      style={{
        borderColor: "var(--line)",
        background: "var(--surface-base)",
      }}
    >
      <div
        className="h-7 px-2.5 border-b flex items-center justify-between gap-2 text-[11px]"
        style={{
          borderColor: "var(--line)",
          background: "var(--surface-sidebar)",
          color: "var(--text-muted)",
        }}
      >
        <span className="flex items-center gap-1.5 min-w-0 mono-font truncate">
          <FileCode2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
          <span className="truncate">{resolvedFile ? resolvedFile.split(/[\\/]/).pop() : lang}</span>
        </span>
        <div className="flex items-center gap-1 shrink-0">
          {!isDiff && (
            <>
              <button
                type="button"
                onClick={handleAccept}
                className="h-5 px-2 rounded flex items-center gap-1 transition-colors cursor-pointer"
                style={{
                  background: "rgba(76, 195, 138, 0.14)",
                  color: "var(--sem-positive)",
                  border: "1px solid rgba(76, 195, 138, 0.35)",
                }}
                title="Preview & apply inline diff in editor"
              >
                {applied === "accepted" ? (
                  <Check className="w-3 h-3" strokeWidth={1.5} />
                ) : (
                  <Wand2 className="w-3 h-3" strokeWidth={1.5} />
                )}
                <span>{applied === "accepted" ? "Reviewing" : "Accept"}</span>
              </button>
              {applied === "accepted" && (
                <button
                  type="button"
                  onClick={handleReject}
                  className="h-5 px-1.5 rounded flex items-center gap-1 border hover:bg-[var(--hover)] cursor-pointer"
                  style={{
                    borderColor: "rgba(229, 72, 77, 0.35)",
                    color: "var(--sem-negative)",
                  }}
                  title="Reject diff"
                >
                  <X className="w-3 h-3" strokeWidth={1.5} />
                  <span>Reject</span>
                </button>
              )}
            </>
          )}
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="h-5 px-2 rounded flex items-center gap-1 hover:bg-[var(--hover)] transition-colors cursor-pointer"
            style={{ color: "var(--text-secondary)" }}
            title="Copy code"
          >
            {copied ? (
              <Check className="w-3 h-3" strokeWidth={1.5} />
            ) : (
              <Copy className="w-3 h-3" strokeWidth={1.5} />
            )}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
      </div>
      <pre className="p-2.5 overflow-x-auto text-[12px] leading-5 mono-font select-text">
        {isDiff ? (
          <code>
            {code.split("\n").map((line, i) => {
              const isAdd = line.startsWith("+") && !line.startsWith("+++");
              const isDel = line.startsWith("-") && !line.startsWith("---");
              return (
                <div
                  key={i}
                  className="px-1 -mx-1"
                  style={{
                    background: isAdd
                      ? "rgba(76, 195, 138, 0.14)"
                      : isDel
                      ? "rgba(229, 72, 77, 0.14)"
                      : "transparent",
                    color: isAdd
                      ? "var(--sem-positive)"
                      : isDel
                      ? "var(--sem-negative)"
                      : "var(--text-primary)",
                  }}
                >
                  {line || " "}
                </div>
              );
            })}
          </code>
        ) : (
          <code>{code}</code>
        )}
      </pre>
      {permissionOpen && resolvedFile && (
        <PermissionDialog
          filePath={resolvedFile}
          onAllow={applyEdit}
          onCancel={() => setPermissionOpen(false)}
        />
      )}
    </div>
  );
});

export const MarkdownMessage = memo(function MarkdownMessage({
  content,
  fixTarget,
  isStreaming,
}: {
  content: string;
  fixTarget?: AiFixTarget;
  isStreaming?: boolean;
}) {
  const { thoughts, blocks } = useMemo(() => extractThoughtsAndBlocks(content), [content]);

  if (!content) {
    return (
      <div className="flex items-center gap-2 text-[12px] py-1" style={{ color: "var(--text-muted)" }}>
        <Brain className="w-3.5 h-3.5 animate-pulse" style={{ color: "var(--accent)" }} />
        <span>Thinking…</span>
      </div>
    );
  }

  return (
    <div className="space-y-2 text-[13px] leading-5 select-text">
      {thoughts.length > 0 && (
        <ThoughtProcessCard steps={thoughts} isStreaming={isStreaming} />
      )}

      {blocks.map((block, idx) => {
        if (block.kind === "code") {
          return (
            <CodeBlockCard
              key={idx}
              code={block.content}
              lang={block.lang || "text"}
              filePath={block.filePath}
              fixTarget={fixTarget}
            />
          );
        }

        if (block.kind === "table" && block.rows && block.rows.length > 0) {
          const [header, ...body] = block.rows;
          return (
            <div
              key={idx}
              className="overflow-x-auto rounded-lg border my-2"
              style={{ borderColor: "var(--line)" }}
            >
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr style={{ background: "var(--surface-base)" }}>
                    {header.map((cell, ci) => (
                      <th
                        key={ci}
                        className="px-2.5 py-1.5 font-medium border-b"
                        style={{ borderColor: "var(--line)", color: "var(--text-primary)" }}
                      >
                        {renderInline(cell)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {body.map((row, ri) => (
                    <tr
                      key={ri}
                      className="border-t"
                      style={{ borderColor: "var(--line)" }}
                    >
                      {row.map((cell, ci) => (
                        <td
                          key={ci}
                          className="px-2.5 py-1.5"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          {renderInline(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        return (
          <div key={idx} className="space-y-1.5">
            {block.content.split("\n").map((line, lineIdx) => {
              const trimmed = line.trimStart();
              if (/^#{1,4}\s+/.test(trimmed)) {
                const level = trimmed.match(/^(#{1,4})/)?.[1].length ?? 2;
                const text = trimmed.replace(/^#{1,4}\s+/, "");
                return (
                  <div
                    key={lineIdx}
                    className={
                      level === 1
                        ? "text-[15px] font-semibold pt-1"
                        : level === 2
                        ? "text-[14px] font-semibold pt-1"
                        : "text-[13px] font-semibold pt-0.5"
                    }
                    style={{ color: "var(--text-primary)" }}
                  >
                    {renderInline(text)}
                  </div>
                );
              }
              if (/^---+$/.test(trimmed)) {
                return (
                  <hr
                    key={lineIdx}
                    className="my-2 border-0 border-t"
                    style={{ borderColor: "var(--line)" }}
                  />
                );
              }
              if (trimmed.startsWith("> ")) {
                return (
                  <div
                    key={lineIdx}
                    className="pl-3 border-l-2 text-[12px]"
                    style={{
                      borderColor: "var(--accent)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    {renderInline(trimmed.slice(2))}
                  </div>
                );
              }
              if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
                return (
                  <div key={lineIdx} className="flex items-start gap-2 pl-1.5">
                    <span className="mt-0.5" style={{ color: "var(--accent)" }}>
                      •
                    </span>
                    <span className="min-w-0">{renderInline(trimmed.slice(2))}</span>
                  </div>
                );
              }
              const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
              if (numMatch) {
                return (
                  <div key={lineIdx} className="flex items-start gap-2 pl-1">
                    <span className="mono-font text-[12px] shrink-0" style={{ color: "var(--text-muted)" }}>
                      {numMatch[1]}
                    </span>
                    <span className="min-w-0">{renderInline(numMatch[2])}</span>
                  </div>
                );
              }
              if (!trimmed) {
                return <div key={lineIdx} className="h-1" />;
              }
              return <div key={lineIdx}>{renderInline(line)}</div>;
            })}
          </div>
        );
      })}
    </div>
  );
});
