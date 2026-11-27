import type { EditorView } from "@codemirror/view";
import type { AiFixTarget } from "../types/workspace";

const activeEditorViews = new Map<string, EditorView>();

export function registerEditorView(filePath: string, view: EditorView | null): void {
  if (view) {
    activeEditorViews.set(filePath, view);
  } else {
    activeEditorViews.delete(filePath);
  }
}

export function getRegisteredEditorView(filePath: string): EditorView | undefined {
  return activeEditorViews.get(filePath);
}

/**
 * Replaces the targeted line range (or current selection/line) in a single
 * CodeMirror transaction so Ctrl+Z cleanly undoes the entire fix.
 */
export function applyCodeFixToEditor(
  code: string,
  target?: AiFixTarget | null,
  fallbackPath?: string | null
): boolean {
  const path = target?.filePath ?? fallbackPath ?? null;
  if (!path) return false;
  const view = activeEditorViews.get(path);
  if (!view) return false;

  const doc = view.state.doc;
  let from: number;
  let to: number;

  if (target && target.fromLine >= 1 && target.toLine >= target.fromLine) {
    const startLine = Math.min(target.fromLine, doc.lines);
    const endLine = Math.min(target.toLine, doc.lines);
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

  view.dispatch({
    changes: { from, to, insert: code },
    selection: { anchor: from + code.length },
    scrollIntoView: true,
  });
  view.focus();
  return true;
}

export function buildCodeErrorPrompt(opts: {
  filePath: string;
  languageId: string;
  line: number;
  errorMessage: string;
  sourceText: string;
}): { prompt: string; fixTarget: AiFixTarget } {
  const lines = opts.sourceText.split("\n");
  const total = lines.length;
  const fromLine = total < 150 ? 1 : Math.max(1, opts.line - 30);
  const toLine = total < 150 ? total : Math.min(total, opts.line + 30);
  const snippet = lines.slice(fromLine - 1, toLine).join("\n");

  const prompt = [
    `Fix this ${opts.languageId} error in \`${opts.filePath}\` at line ${opts.line}:`,
    "",
    `Error: ${opts.errorMessage}`,
    "",
    `Code (lines ${fromLine}-${toLine}):`,
    `\`\`\`${opts.languageId}`,
    snippet,
    "```",
    "",
    "Return a concise explanation and a single fenced code block that can replace those lines.",
  ].join("\n");

  return {
    prompt,
    fixTarget: { filePath: opts.filePath, fromLine, toLine },
  };
}

export function buildTerminalErrorPrompt(opts: {
  errorLine: string;
  exitCode: number | null;
  recentLines: string[];
}): string {
  const tail = opts.recentLines.slice(-25).join("\n");
  const exitText = opts.exitCode !== null ? ` (exit code ${opts.exitCode})` : "";
  return [
    `Diagnose and fix this terminal error${exitText}:`,
    "",
    `Error: ${opts.errorLine}`,
    "",
    "Recent terminal output:",
    "```text",
    tail || opts.errorLine,
    "```",
  ].join("\n");
}
