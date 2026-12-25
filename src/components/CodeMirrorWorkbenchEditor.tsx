import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { startCompletion } from "@codemirror/autocomplete";
import {
  copyLineDown,
  copyLineUp,
  deleteLine,
  indentLess,
  indentMore,
  indentWithTab,
  moveLineDown,
  moveLineUp,
  toggleBlockComment,
  toggleComment,
} from "@codemirror/commands";
import {
  bracketMatching,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { forEachDiagnostic, nextDiagnostic, previousDiagnostic, type Diagnostic } from "@codemirror/lint";
import { unifiedMergeView } from "@codemirror/merge";
import {
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
  selectNextOccurrence,
  selectSelectionMatches,
} from "@codemirror/search";
import {
  Compartment,
  EditorState,
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from "@codemirror/state";
import { highlightTree, tags as t } from "@lezer/highlight";
import {
  Decoration,
  EditorView,
  gutter,
  GutterMarker,
  hoverTooltip,
  keymap,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { Check, Wand2, X } from "lucide-react";
import { buildCodeErrorPrompt, getRegisteredEditorView, registerEditorView } from "../lib/aiContext";
import { useAiStore } from "../store/useAiStore";
import { useIdeStore } from "../store/useIdeStore";
import { useLayoutStore } from "../core/layoutStore";
import { gitBlameLine, gitLineMarkers } from "../types/tauri";
import type { GitBlameInfo, GitLineMarker } from "../types/workspace";
import {
  buildPluginEditorExtensions,
  hasActiveCodeExtensions,
  type LoadedSnippet,
  type LoadedVsCodeTheme,
} from "../vscode/cmPluginBridge";
import { sendNodeExtensionHost } from "../types/tauri";
import { createTextMateHighlighterExtension } from "../vscode/textmateHighlighter";

interface CodeMirrorWorkbenchEditorProps {
  filePath: string;
  fileName: string;
  isLightTheme: boolean;
  ecoMode: boolean;
  activeVsCodeTheme: LoadedVsCodeTheme | null;
  snippets: LoadedSnippet[];
  languageByExt: Record<string, string>;
}

interface CodeActionMenuState {
  x: number;
  y: number;
  line: number;
  message: string;
}

const langCache = new Map<string, Extension>();

export function inferLanguageId(
  fileName: string,
  languageByExt: Record<string, string>
): string {
  const lower = fileName.toLowerCase();
  const dotIdx = lower.lastIndexOf(".");
  if (dotIdx !== -1) {
    const ext = lower.slice(dotIdx);
    if (languageByExt[ext]) return languageByExt[ext];
  }
  if (lower.endsWith(".tsx")) return "typescriptreact";
  if (lower.endsWith(".ts")) return "typescript";
  if (lower.endsWith(".jsx")) return "javascriptreact";
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) return "javascript";
  if (lower.endsWith(".rs")) return "rust";
  if (lower.endsWith(".py") || lower.endsWith(".pyw")) return "python";
  if (lower.endsWith(".go")) return "go";
  if (lower.endsWith(".php")) return "php";
  if (lower.endsWith(".c") || lower.endsWith(".h")) return "cpp";
  if (lower.endsWith(".cpp") || lower.endsWith(".cc") || lower.endsWith(".cxx") || lower.endsWith(".hpp")) return "cpp";
  if (lower.endsWith(".java")) return "java";
  if (lower.endsWith(".sql")) return "sql";
  if (lower.endsWith(".xml") || lower.endsWith(".svg")) return "xml";
  if (lower.endsWith(".yml") || lower.endsWith(".yaml")) return "yaml";
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return "json";
  if (lower.endsWith(".css")) return "css";
  if (lower.endsWith(".scss")) return "scss";
  if (lower.endsWith(".sass")) return "sass";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  if (lower.endsWith(".astro")) return "astro";
  if (lower.endsWith(".md") || lower.endsWith(".mdx")) return "markdown";
  return "plaintext";
}

function createAstroFrontmatterHighlight(tsParser: {
  parse: (input: string) => Parameters<typeof highlightTree>[0];
}): Extension {
  const buildDecos = (view: EditorView): DecorationSet => {
    const doc = view.state.doc;
    const text = doc.toString();
    const openMatch = text.match(/^\s*---\r?\n/);
    if (!openMatch) return Decoration.none;
    const fmStart = openMatch[0].length;
    const closeIdx = text.indexOf("\n---", fmStart);
    if (closeIdx === -1) return Decoration.none;
    const fmEnd = closeIdx + 1;
    const fmCode = text.slice(fmStart, fmEnd);
    const tree = tsParser.parse(fmCode);
    const builder = new RangeSetBuilder<Decoration>();
    highlightTree(tree, MCODE_SYNTAX_HIGHLIGHT, (from, to, cls) => {
      if (from < to && cls) {
        builder.add(fmStart + from, fmStart + to, Decoration.mark({ class: cls }));
      }
    });
    return builder.finish();
  };

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildDecos(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged) {
          this.decorations = buildDecos(update.view);
        }
      }
    },
    { decorations: (v) => v.decorations }
  );
}

async function loadLanguageExtension(languageId: string): Promise<Extension | null> {
  const cached = langCache.get(languageId);
  if (cached) return cached;

  let loaded: Extension | null = null;
  switch (languageId) {
    case "typescript": {
      const m = await import("@codemirror/lang-javascript");
      loaded = m.javascript({ typescript: true });
      break;
    }
    case "typescriptreact": {
      const m = await import("@codemirror/lang-javascript");
      loaded = m.javascript({ typescript: true, jsx: true });
      break;
    }
    case "javascript": {
      const m = await import("@codemirror/lang-javascript");
      loaded = m.javascript();
      break;
    }
    case "javascriptreact": {
      const m = await import("@codemirror/lang-javascript");
      loaded = m.javascript({ jsx: true });
      break;
    }
    case "rust": {
      const m = await import("@codemirror/lang-rust");
      loaded = m.rust();
      break;
    }
    case "python": {
      const m = await import("@codemirror/lang-python");
      loaded = m.python();
      break;
    }
    case "go": {
      const m = await import("@codemirror/lang-go");
      loaded = m.go();
      break;
    }
    case "php": {
      const m = await import("@codemirror/lang-php");
      loaded = m.php();
      break;
    }
    case "cpp": {
      const m = await import("@codemirror/lang-cpp");
      loaded = m.cpp();
      break;
    }
    case "java": {
      const m = await import("@codemirror/lang-java");
      loaded = m.java();
      break;
    }
    case "sql": {
      const m = await import("@codemirror/lang-sql");
      loaded = m.sql();
      break;
    }
    case "xml": {
      const m = await import("@codemirror/lang-xml");
      loaded = m.xml();
      break;
    }
    case "yaml": {
      const m = await import("@codemirror/lang-yaml");
      loaded = m.yaml();
      break;
    }
    case "json":
    case "jsonc": {
      const m = await import("@codemirror/lang-json");
      loaded = m.json();
      break;
    }
    case "css": {
      const m = await import("@codemirror/lang-css");
      loaded = m.css();
      break;
    }
    case "scss": {
      const m = await import("@codemirror/lang-sass");
      loaded = m.sass({ indented: false });
      break;
    }
    case "sass": {
      const m = await import("@codemirror/lang-sass");
      loaded = m.sass({ indented: true });
      break;
    }
    case "html": {
      const m = await import("@codemirror/lang-html");
      loaded = m.html();
      break;
    }
    case "astro": {
      const [mHtml, mJs] = await Promise.all([
        import("@codemirror/lang-html"),
        import("@codemirror/lang-javascript"),
      ]);
      loaded = [mHtml.html(), createAstroFrontmatterHighlight(mJs.typescriptLanguage.parser)];
      break;
    }
    case "markdown": {
      const m = await import("@codemirror/lang-markdown");
      loaded = m.markdown({ base: m.markdownLanguage });
      break;
    }
    default:
      loaded = null;
  }

  if (loaded) {
    langCache.set(languageId, loaded);
  }
  return loaded;
}

/* --- 2px Git Gutter Indicators --- */
class GitLineGutterMarker extends GutterMarker {
  constructor(private readonly kind: string) {
    super();
  }
  toDOM() {
    const el = document.createElement("div");
    el.style.width = "2px";
    el.style.height = "100%";
    el.style.borderRadius = "1px";
    el.style.background =
      this.kind === "added"
        ? "#4cc38a"
        : this.kind === "deleted"
        ? "#e5484d"
        : "#38bdf8";
    return el;
  }
}

const setGitMarkersEffect = StateEffect.define<GitLineMarker[]>();

const gitMarkersField = StateField.define<RangeSet<GutterMarker>>({
  create() {
    return RangeSet.empty;
  },
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setGitMarkersEffect)) {
        const builder = new RangeSetBuilder<GutterMarker>();
        const doc = tr.state.doc;
        const sorted = [...e.value].sort((a, b) => a.line - b.line);
        let prevLine = -1;
        for (const m of sorted) {
          if (m.line >= 1 && m.line <= doc.lines && m.line !== prevLine) {
            prevLine = m.line;
            const from = doc.line(m.line).from;
            builder.add(from, from, new GitLineGutterMarker(m.kind));
          }
        }
        return builder.finish();
      }
    }
    return value.map(tr.changes);
  },
});

const gitDiffGutter = [
  gitMarkersField,
  gutter({
    class: "cm-git-gutter",
    markers: (view) => view.state.field(gitMarkersField),
  }),
];

class BreakpointGutterMarker extends GutterMarker {
  toDOM() {
    const el = document.createElement("div");
    el.style.width = "8px";
    el.style.height = "8px";
    el.style.borderRadius = "999px";
    el.style.background = "#ef4444";
    el.style.margin = "5px 2px 0 2px";
    el.style.cursor = "pointer";
    return el;
  }
}

const setBreakpointsEffect = StateEffect.define<number[]>();

const breakpointsField = StateField.define<RangeSet<GutterMarker>>({
  create() {
    return RangeSet.empty;
  },
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setBreakpointsEffect)) {
        const builder = new RangeSetBuilder<GutterMarker>();
        const doc = tr.state.doc;
        const sorted = [...e.value].sort((a, b) => a - b);
        let prev = -1;
        for (const line of sorted) {
          if (line >= 1 && line <= doc.lines && line !== prev) {
            prev = line;
            const from = doc.line(line).from;
            builder.add(from, from, new BreakpointGutterMarker());
          }
        }
        return builder.finish();
      }
    }
    return value.map(tr.changes);
  },
});

/* --- Active-Line Git Blame Virtual Text --- */
class BlameWidget extends WidgetType {
  constructor(private readonly info: GitBlameInfo) {
    super();
  }
  eq(other: BlameWidget): boolean {
    return (
      other.info.shortHash === this.info.shortHash &&
      other.info.author === this.info.author
    );
  }
  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.textContent = `  ${this.info.author} · ${this.info.timeAgo} · ${this.info.summary}`;
    span.style.color = "rgba(148, 163, 184, 0.45)";
    span.style.fontSize = "11px";
    span.style.marginLeft = "18px";
    span.style.pointerEvents = "none";
    span.style.userSelect = "none";
    return span;
  }
}

const setBlameEffect = StateEffect.define<{ line: number; info: GitBlameInfo | null }>();

const blameField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setBlameEffect)) {
        const { line, info } = e.value;
        if (!info || line < 1 || line > tr.state.doc.lines) {
          return Decoration.none;
        }
        const pos = tr.state.doc.line(line).to;
        return Decoration.set([
          Decoration.widget({ widget: new BlameWidget(info), side: 1 }).range(pos),
        ]);
      }
    }
    if (tr.docChanged || tr.selection) {
      return Decoration.none;
    }
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/* --- Diagnostic Ask AI Hooks --- */
class AskAiInlineWidget extends WidgetType {
  constructor(
    private readonly line: number,
    private readonly message: string,
    private readonly onAsk: (line: number, message: string) => void
  ) {
    super();
  }

  eq(other: AskAiInlineWidget): boolean {
    return other.line === this.line && other.message === this.message;
  }

  toDOM(): HTMLElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "Ask AI";
    btn.title = `Fix error: ${this.message}`;
    btn.style.marginLeft = "12px";
    btn.style.padding = "1px 7px";
    btn.style.borderRadius = "4px";
    btn.style.fontSize = "11px";
    btn.style.lineHeight = "16px";
    btn.style.background = "var(--accent-soft)";
    btn.style.color = "var(--accent)";
    btn.style.border = "1px solid var(--accent-border)";
    btn.style.cursor = "pointer";
    btn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onAsk(this.line, this.message);
    };
    return btn;
  }
}

function findLineErrorDiagnostic(
  view: EditorView,
  lineNumber: number
): Diagnostic | null {
  const line = view.state.doc.line(lineNumber);
  let found: Diagnostic | null = null;
  forEachDiagnostic(view.state, (d, from, to) => {
    if (found) return;
    if (d.severity === "error" && to >= line.from && from <= line.to) {
      found = d;
    }
  });
  return found;
}

function createDiagnosticAiExtension(
  onAsk: (line: number, message: string) => void,
  onOpenCodeAction: (menu: CodeActionMenuState) => void
): Extension[] {
  const inlineWidgetPlugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.selectionSet || update.transactions.length > 0) {
          this.decorations = this.build(update.view);
        }
      }
      build(view: EditorView): DecorationSet {
        const builder = new RangeSetBuilder<Decoration>();
        const head = view.state.selection.main.head;
        const curLine = view.state.doc.lineAt(head);
        const err = findLineErrorDiagnostic(view, curLine.number);
        if (err) {
          builder.add(
            curLine.to,
            curLine.to,
            Decoration.widget({
              widget: new AskAiInlineWidget(curLine.number, err.message, onAsk),
              side: 1,
            })
          );
        }
        return builder.finish();
      }
    },
    { decorations: (v) => v.decorations }
  );

  const errorHover = hoverTooltip((view, pos) => {
    let matched: Diagnostic | null = null;
    forEachDiagnostic(view.state, (d, from, to) => {
      if (matched) return;
      if (d.severity === "error" && pos >= from && pos <= to) {
        matched = d;
      }
    });
    if (!matched) {
      const lineObj = view.state.doc.lineAt(pos);
      matched = findLineErrorDiagnostic(view, lineObj.number);
    }
    if (!matched) return null;

    const diag = matched as Diagnostic;
    const lineNum = view.state.doc.lineAt(pos).number;

    return {
      pos,
      create() {
        const wrap = document.createElement("div");
        wrap.className = "glass-overlay p-2 text-[12px] max-w-md space-y-2";
        wrap.style.color = "var(--text-primary)";
        wrap.style.borderRadius = "6px";

        const msg = document.createElement("div");
        msg.className = "mono-font whitespace-pre-wrap";
        msg.textContent = diag.message;
        wrap.appendChild(msg);

        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = "Ask AI to fix";
        btn.style.padding = "2px 8px";
        btn.style.borderRadius = "4px";
        btn.style.fontSize = "11px";
        btn.style.background = "var(--accent-soft)";
        btn.style.color = "var(--accent)";
        btn.style.border = "1px solid var(--accent-border)";
        btn.style.cursor = "pointer";
        btn.onclick = () => onAsk(lineNum, diag.message);
        wrap.appendChild(btn);

        return { dom: wrap };
      },
    };
  });

  const codeActionKeymap = keymap.of([
    {
      key: "Mod-.",
      run: (view) => {
        const head = view.state.selection.main.head;
        const lineObj = view.state.doc.lineAt(head);
        const err = findLineErrorDiagnostic(view, lineObj.number);
        if (!err) return false;
        const coords = view.coordsAtPos(head);
        if (!coords) return false;
        onOpenCodeAction({
          x: coords.left,
          y: coords.bottom + 4,
          line: lineObj.number,
          message: err.message,
        });
        return true;
      },
    },
  ]);

  return [inlineWidgetPlugin, errorHover, codeActionKeymap];
}

const MCODE_SYNTAX_HIGHLIGHT = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: "#bb9af7" },
  { tag: [t.controlKeyword, t.moduleKeyword], color: "#bb9af7" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "#7aa2f7" },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: "#7dcfff" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "#9ece6a" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "#ff9e64" },
  { tag: [t.propertyName, t.attributeName], color: "#a9b1d6" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "#565f89", fontStyle: "italic" },
  { tag: [t.operator, t.punctuation, t.bracket], color: "#89ddff" },
  { tag: [t.variableName, t.definition(t.variableName)], color: "#e6ebf5" },
  { tag: [t.heading, t.heading1, t.heading2, t.heading3], color: "#7aa2f7", fontWeight: "700" },
  { tag: [t.strong], color: "#e6ebf5", fontWeight: "700" },
  { tag: [t.emphasis], color: "#c0caf5", fontStyle: "italic" },
  { tag: [t.link, t.url], color: "#7dcfff", textDecoration: "underline" },
  { tag: [t.monospace], color: "#9ece6a" },
  { tag: [t.quote], color: "#9aa5ce", fontStyle: "italic" },
  { tag: [t.invalid], color: "#f7768e" },
]);

const MCODE_EDITOR_THEME = EditorView.theme(
  {
    "&": {
      backgroundColor: "transparent",
      color: "var(--text-primary)",
    },
    ".cm-scroller": {
      lineHeight: "var(--editor-line-height, 1.5)",
      fontFamily: "var(--editor-font-family, 'JetBrains Mono', 'Fira Code', monospace)",
    },
    ".cm-content": {
      caretColor: "var(--accent)",
      fontFamily: "var(--editor-font-family, 'JetBrains Mono', 'Fira Code', monospace)",
      fontVariantLigatures: "var(--editor-ligatures, normal)",
      paddingTop: "6px",
      paddingBottom: "36px",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--accent)",
      borderLeftWidth: "2px",
    },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
      backgroundColor: "var(--bg-selection)",
    },
    ".cm-matchingBracket": {
      backgroundColor: "color-mix(in srgb, var(--accent) 22%, transparent)",
      outline: "1px solid color-mix(in srgb, var(--accent) 55%, transparent)",
      borderRadius: "2px",
    },
    ".cm-gutters": {
      backgroundColor: "transparent",
      color: "var(--text-muted)",
      borderRight: "1px solid var(--border-subtle)",
      paddingRight: "4px",
    },
    ".cm-git-gutter": {
      width: "4px",
      paddingLeft: "1px",
    },
    ".cm-activeLine": {
      backgroundColor: "color-mix(in srgb, var(--accent) 5%, transparent)",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "transparent",
      color: "var(--text-secondary)",
    },
    ".cm-tooltip": {
      backgroundColor: "var(--bg-overlay-solid)",
      border: "1px solid var(--border-strong)",
      borderRadius: "6px",
      boxShadow: "var(--shadow-menu)",
    },
    ".cm-panels": {
      backgroundColor: "var(--bg-overlay-solid)",
      color: "var(--text-primary)",
      borderBottom: "1px solid var(--border-subtle)",
      boxShadow: "none",
    },
    ".cm-panel.cm-search": {
      padding: "5px 10px",
      display: "flex",
      flexWrap: "wrap",
      alignItems: "center",
      gap: "6px",
      fontSize: "12px",
    },
    ".cm-panel.cm-search input, .cm-panel.cm-search button": {
      fontSize: "12px",
      borderRadius: "4px",
      border: "1px solid var(--border-strong)",
      backgroundColor: "var(--bg-input)",
      color: "var(--text-primary)",
      padding: "2px 7px",
      outline: "none",
    },
    ".cm-panel.cm-search input:focus": {
      borderColor: "var(--border-focus)",
    },
    ".cm-panel.cm-search button:hover": {
      backgroundColor: "var(--bg-hover)",
    },
    ".cm-selectionMatch": {
      backgroundColor: "color-mix(in srgb, var(--accent) 18%, transparent)",
      borderRadius: "2px",
    },
    ".cm-searchMatch": {
      backgroundColor: "rgba(224, 175, 104, 0.24)",
      outline: "1px solid rgba(224, 175, 104, 0.52)",
      borderRadius: "2px",
    },
    ".cm-searchMatch.cm-searchMatch-selected": {
      backgroundColor: "var(--accent-glow)",
      outline: "1px solid var(--accent)",
    },
  },
  { dark: true }
);

/* --- VS Code Bracket Pair Colorization --- */
function createBracketColorizer(): Extension {
  const OPEN = new Set(["(", "[", "{"]);
  const CLOSE = new Set([")", "]", "}"]);
  const build = (view: EditorView): DecorationSet => {
    const builder = new RangeSetBuilder<Decoration>();
    const doc = view.state.doc;
    let depth = 0;
    for (const { from, to } of view.visibleRanges) {
      // Limit scan range to prevent jank on massive lines/files
      const sliceFrom = Math.max(0, from);
      const sliceTo = Math.min(doc.length, to);
      if (sliceTo - sliceFrom > 60_000) continue;
      const text = doc.sliceString(sliceFrom, sliceTo);
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (OPEN.has(ch)) {
          builder.add(
            sliceFrom + i,
            sliceFrom + i + 1,
            Decoration.mark({ class: `cm-bp-${depth % 3}` })
          );
          depth++;
        } else if (CLOSE.has(ch)) {
          depth = Math.max(0, depth - 1);
          builder.add(
            sliceFrom + i,
            sliceFrom + i + 1,
            Decoration.mark({ class: `cm-bp-${depth % 3}` })
          );
        }
      }
    }
    return builder.finish();
  };
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = build(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = build(update.view);
        }
      }
    },
    { decorations: (v) => v.decorations }
  );
}

/* --- Subtle Indent Guides --- */
function createIndentGuides(tabSize: number): Extension {
  const build = (view: EditorView): DecorationSet => {
    const builder = new RangeSetBuilder<Decoration>();
    const doc = view.state.doc;
    for (const { from, to } of view.visibleRanges) {
      let line = doc.lineAt(from);
      while (line.from <= to) {
        const text = line.text;
        let spaces = 0;
        for (let i = 0; i < text.length; i++) {
          if (text[i] === " ") spaces++;
          else if (text[i] === "\t") spaces += tabSize;
          else break;
        }
        const guideCount = Math.floor(spaces / tabSize);
        if (guideCount > 0 && spaces <= text.length) {
          const step = tabSize;
          for (let g = 0; g < guideCount; g++) {
            const offset = g * step;
            if (offset < text.length && text[offset] === " ") {
              builder.add(
                line.from + offset,
                line.from + offset + 1,
                Decoration.mark({
                  attributes: {
                    style: "box-shadow: inset 1px 0 0 rgba(128,128,128,0.22);",
                  },
                })
              );
            }
          }
        }
        if (line.to >= doc.length) break;
        line = doc.lineAt(line.to + 1);
      }
    }
    return builder.finish();
  };
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = build(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = build(update.view);
        }
      }
    },
    { decorations: (v) => v.decorations }
  );
}

const SCOPE_LINE_RE = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:pub(?:\([^)]*\))?\s+)?(?:fn|function|class|struct|enum|trait|interface|impl|def|func)\s+[A-Za-z_]/;

const EMPTY_BREAKPOINTS: number[] = [];

export function CodeMirrorWorkbenchEditor({
  filePath,
  fileName,
  isLightTheme,
  ecoMode,
  activeVsCodeTheme,
  snippets,
  languageByExt,
}: CodeMirrorWorkbenchEditorProps) {
  const content = useIdeStore((s) => s.drafts[filePath] ?? "");
  const wordWrap = useIdeStore((s) => s.wordWrap);
  const tabSize = useIdeStore((s) => s.tabSize);
  const grammars = useIdeStore((s) => s.pluginRegistry.grammars);
  const fileBreakpoints = useIdeStore((s) => s.breakpointsByFile[filePath] ?? EMPTY_BREAKPOINTS);
  const updateDraft = useIdeStore((s) => s.updateDraft);
  const saveFile = useIdeStore((s) => s.saveFile);
  const setCursorPos = useIdeStore((s) => s.setCursorPos);
  const pendingAiMerge = useIdeStore((s) =>
    s.pendingAiMerge?.filePath === filePath ? s.pendingAiMerge : null
  );
  const setPendingAiMerge = useIdeStore((s) => s.setPendingAiMerge);
  const wbSettings = useLayoutStore((s) => s.settings);

  const viewRef = useRef<EditorView | null>(null);
  const langCompartment = useMemo(() => new Compartment(), []);
  const mergeCompartment = useMemo(() => new Compartment(), []);
  const wrapCompartment = useMemo(() => new Compartment(), []);
  const tabCompartment = useMemo(() => new Compartment(), []);
  const blameTimerRef = useRef<number | null>(null);
  const [codeAction, setCodeAction] = useState<CodeActionMenuState | null>(null);
  const [editorCtx, setEditorCtx] = useState<{ x: number; y: number } | null>(null);
  const [stickyLines, setStickyLines] = useState<Array<{ lineNo: number; text: string }>>([]);

  const languageId = useMemo(
    () => inferLanguageId(fileName, languageByExt),
    [fileName, languageByExt]
  );

  const refreshGitMarkers = useCallback(() => {
    void gitLineMarkers(filePath)
      .then((markers) => {
        if (viewRef.current) {
          viewRef.current.dispatch({ effects: setGitMarkersEffect.of(markers) });
        }
      })
      .catch(() => {});
  }, [filePath]);

  const handleAskAiForLine = useCallback(
    (line: number, errorMessage: string) => {
      const sourceText =
        viewRef.current?.state.doc.toString() ??
        useIdeStore.getState().drafts[filePath] ??
        "";
      const { prompt, fixTarget } = buildCodeErrorPrompt({
        filePath,
        languageId,
        line,
        errorMessage,
        sourceText,
      });
      useAiStore.getState().triggerAskAi(prompt, fixTarget);
      setCodeAction(null);
    },
    [filePath, languageId]
  );

  useEffect(() => {
    return () => {
      if (blameTimerRef.current !== null) window.clearTimeout(blameTimerRef.current);
      if (getRegisteredEditorView(filePath) === viewRef.current) {
        registerEditorView(filePath, null);
      }
      viewRef.current = null;
    };
  }, [filePath]);

  // Apply @codemirror/merge unifiedMergeView when AI fix diff review is active
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (pendingAiMerge) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: pendingAiMerge.modified },
        effects: mergeCompartment.reconfigure(
          unifiedMergeView({
            original: pendingAiMerge.original,
            mergeControls: true,
            highlightChanges: true,
            gutter: true,
          })
        ),
      });
      updateDraft(filePath, pendingAiMerge.modified);
    } else {
      view.dispatch({
        effects: mergeCompartment.reconfigure([]),
      });
    }
  }, [pendingAiMerge, mergeCompartment, filePath, updateDraft]);

  useEffect(() => {
    let cancelled = false;
    const applyLang = async () => {
      const [cmExt, tmExt] = await Promise.all([
        loadLanguageExtension(languageId),
        createTextMateHighlighterExtension(languageId, grammars, activeVsCodeTheme, isLightTheme).catch(
          () => null
        ),
      ]);
      if (cancelled || !viewRef.current) return;
      const combined = tmExt ? [...(cmExt ? [cmExt] : []), tmExt] : cmExt ?? [];
      viewRef.current.dispatch({
        effects: langCompartment.reconfigure(combined),
      });
    };
    void applyLang();
    return () => {
      cancelled = true;
    };
  }, [languageId, langCompartment, grammars, activeVsCodeTheme, isLightTheme]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: setBreakpointsEffect.of(fileBreakpoints) });
  }, [fileBreakpoints]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: wrapCompartment.reconfigure(wordWrap ? EditorView.lineWrapping : []),
    });
  }, [wordWrap, wrapCompartment]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: tabCompartment.reconfigure([
        EditorState.tabSize.of(tabSize),
        indentUnit.of(" ".repeat(tabSize)),
      ]),
    });
  }, [tabSize, tabCompartment]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      refreshGitMarkers();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [refreshGitMarkers]);

  useEffect(() => {
    if (!codeAction) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCodeAction(null);
      if (e.key === "Enter") {
        e.preventDefault();
        handleAskAiForLine(codeAction.line, codeAction.message);
      }
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [codeAction, handleAskAiForLine]);

  const extensions = useMemo(() => {
    const initialLang = langCache.get(languageId) ?? [];
    const pluginExts = buildPluginEditorExtensions(filePath, languageId, snippets, ecoMode);
    const diagAiExts = createDiagnosticAiExtension(handleAskAiForLine, setCodeAction);
    const cursorListener = EditorView.updateListener.of((update) => {
      if (update.selectionSet || update.docChanged) {
        const main = update.state.selection.main;
        const lineObj = update.state.doc.lineAt(main.head);
        const selected = update.state.selection.ranges.reduce(
          (acc, r) => acc + Math.abs(r.to - r.from),
          0
        );
        setCursorPos({
          line: lineObj.number,
          col: main.head - lineObj.from + 1,
          selected,
        });
      }
      if (update.docChanged && !ecoMode && hasActiveCodeExtensions()) {
        // True minimal-byte range delta sync (zero full-file copy over IPC)
        const changes: Array<{
          from: number;
          to: number;
          insert: string;
          startLine: number;
          startChar: number;
          endLine: number;
          endChar: number;
        }> = [];
        const prevDoc = update.startState.doc;
        update.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
          const sObj = prevDoc.lineAt(Math.min(fromA, prevDoc.length));
          const eObj = prevDoc.lineAt(Math.min(toA, prevDoc.length));
          changes.push({
            from: fromA,
            to: toA,
            insert: inserted.toString(),
            startLine: sObj.number - 1,
            startChar: fromA - sObj.from,
            endLine: eObj.number - 1,
            endChar: toA - eObj.from,
          });
        });
        if (changes.length > 0) {
          void sendNodeExtensionHost({
            type: "doc-delta",
            path: filePath,
            languageId,
            changes,
          }).catch(() => {});
        }
      }
      if (ecoMode || !update.selectionSet) return;
      const lineNum = update.state.doc.lineAt(update.state.selection.main.head).number;
      if (blameTimerRef.current !== null) window.clearTimeout(blameTimerRef.current);
      blameTimerRef.current = window.setTimeout(() => {
        void gitBlameLine(filePath, lineNum)
          .then((info) => {
            if (viewRef.current) {
              viewRef.current.dispatch({ effects: setBlameEffect.of({ line: lineNum, info }) });
            }
          })
          .catch(() => {});
      }, 280);
    });

    const vscodeKeymap = keymap.of([
      { key: "Mod-d", run: selectNextOccurrence, preventDefault: true },
      { key: "Mod-Shift-l", run: selectSelectionMatches, preventDefault: true },
      { key: "F8", run: nextDiagnostic, preventDefault: true },
      { key: "Shift-F8", run: previousDiagnostic, preventDefault: true },
      { key: "Alt-ArrowUp", run: moveLineUp, preventDefault: true },
      { key: "Alt-ArrowDown", run: moveLineDown, preventDefault: true },
      { key: "Shift-Alt-ArrowUp", run: copyLineUp, preventDefault: true },
      { key: "Shift-Alt-ArrowDown", run: copyLineDown, preventDefault: true },
      { key: "Mod-/", run: toggleComment, preventDefault: true },
      { key: "Shift-Alt-a", run: toggleBlockComment, preventDefault: true },
      { key: "Mod-Shift-k", run: deleteLine, preventDefault: true },
      { key: "Mod-]", run: indentMore, preventDefault: true },
      { key: "Mod-[", run: indentLess, preventDefault: true },
      { key: "Ctrl-Space", run: startCompletion, preventDefault: true },
      {
        key: "F2",
        run: (view) => {
          const pos = view.state.selection.main.head;
          const word = view.state.wordAt(pos);
          if (!word) return false;
          const name = view.state.sliceDoc(word.from, word.to);
          if (!name) return false;
          useLayoutStore.getState().setRenameModal({ filePath, symbolName: name, from: word.from, to: word.to });
          return true;
        },
        preventDefault: true,
      },
      {
        key: "F12",
        run: (view) => {
          const pos = view.state.selection.main.head;
          const word = view.state.wordAt(pos);
          if (!word) return false;
          const name = view.state.sliceDoc(word.from, word.to);
          if (!name) return false;
          const text = view.state.doc.toString();
          const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const defRe = new RegExp(`(?:function|class|interface|type|const|let|var|fn|struct|enum|trait|def|func)\\s+${escaped}\\b`);
          const m = defRe.exec(text);
          if (m) {
            view.dispatch({ selection: { anchor: m.index }, scrollIntoView: true });
            return true;
          }
          useLayoutStore.getState().selectPrimaryView("search", true);
          void useIdeStore.getState().runWorkspaceSearch(name, true);
          return true;
        },
        preventDefault: true,
      },
      indentWithTab,
      ...searchKeymap,
      ...foldKeymap,
    ]);

    const themeExt = activeVsCodeTheme
      ? [activeVsCodeTheme.extension]
      : isLightTheme
      ? []
      : [syntaxHighlighting(MCODE_SYNTAX_HIGHLIGHT), MCODE_EDITOR_THEME];

    return [
      EditorState.allowMultipleSelections.of(true),
      langCompartment.of(initialLang),
      mergeCompartment.of([]),
      wrapCompartment.of(wordWrap ? EditorView.lineWrapping : []),
      tabCompartment.of([
        EditorState.tabSize.of(tabSize),
        indentUnit.of(" ".repeat(tabSize)),
      ]),
      bracketMatching(),
      ...(wbSettings.bracketPairColorization ? [createBracketColorizer()] : []),
      ...(wbSettings.indentGuides ? [createIndentGuides(tabSize)] : []),
      indentOnInput(),
      search({ top: true }),
      highlightSelectionMatches(),
      vscodeKeymap,
      gitDiffGutter,
      breakpointsField,
      gutter({
        class: "cm-bp-gutter",
        markers: (view) => view.state.field(breakpointsField),
        domEventHandlers: {
          mousedown(view, line) {
            const lineNo = view.state.doc.lineAt(line.from).number;
            useIdeStore.getState().toggleBreakpoint(filePath, lineNo);
            return true;
          },
        },
      }),
      blameField,
      cursorListener,
      ...pluginExts,
      ...diagAiExts,
      ...themeExt,
    ];
  }, [
    languageId,
    filePath,
    snippets,
    ecoMode,
    activeVsCodeTheme,
    isLightTheme,
    wbSettings.bracketPairColorization,
    wbSettings.indentGuides,
    langCompartment,
    mergeCompartment,
    wrapCompartment,
    tabCompartment,
    handleAskAiForLine,
    setCursorPos,
  ]);

  // Sticky Scroll scope detection on scroll
  useEffect(() => {
    if (!wbSettings.stickyScroll || ecoMode) {
      setStickyLines([]);
      return;
    }
    let rafId = 0;
    let detach: (() => void) | undefined;
    const updateSticky = () => {
      const view = viewRef.current;
      if (!view) return;
      const topPos = view.lineBlockAtHeight(view.scrollDOM.scrollTop + 4).from;
      const topLineNo = view.state.doc.lineAt(topPos).number;
      if (topLineNo <= 3) {
        setStickyLines(prev => prev.length ? [] : prev);
        return;
      }
      const scopes: Array<{ lineNo: number; text: string }> = [];
      for (let ln = topLineNo - 1; ln >= 1 && scopes.length < 2; ln--) {
        const lineText = view.state.doc.line(ln).text;
        const trimmed = lineText.trim();
        if (SCOPE_LINE_RE.test(trimmed)) {
          const indent = lineText.length - lineText.trimStart().length;
          if (indent === 0 || scopes.length === 0) {
            scopes.unshift({ lineNo: ln, text: trimmed.slice(0, 90) });
          }
          if (indent === 0) break;
        }
      }
      setStickyLines(prev => prev.length === scopes.length &&
        prev.every((line, i) => line.lineNo === scopes[i].lineNo && line.text === scopes[i].text)
        ? prev : scopes);
    };
    const attach = () => {
      const scroller = viewRef.current?.scrollDOM;
      if (!scroller) {
        rafId = window.requestAnimationFrame(attach);
        return;
      }
      scroller.addEventListener("scroll", updateSticky, { passive: true });
      detach = () => scroller.removeEventListener("scroll", updateSticky);
    };
    attach();
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      detach?.();
    };
  }, [wbSettings.stickyScroll, ecoMode, filePath]);

  return (
    <div
      className="h-full overflow-hidden select-text relative flex flex-col"
      onClick={() => {
        if (codeAction) setCodeAction(null);
        if (editorCtx) setEditorCtx(null);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        setEditorCtx({ x: e.clientX, y: e.clientY });
      }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          void saveFile(filePath).then(() => refreshGitMarkers());
        }
      }}
    >
      {pendingAiMerge && (
        <div
          className="h-8 px-3 border-b flex items-center justify-between gap-2 text-[12px] shrink-0"
          style={{
            borderColor: "var(--border-subtle)",
            background: "var(--bg-overlay-solid)",
          }}
        >
          <span style={{ color: "var(--text-secondary)" }}>
            AI inline diff review — accept or reject hunks below
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPendingAiMerge(null)}
              className="h-6 px-2.5 rounded flex items-center gap-1 text-[11px] font-medium cursor-pointer"
              style={{
                background: "rgba(76, 195, 138, 0.16)",
                color: "var(--sem-positive)",
                border: "1px solid rgba(76, 195, 138, 0.35)",
              }}
            >
              <Check className="w-3 h-3" strokeWidth={1.5} />
              <span>Keep Changes</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (viewRef.current) {
                  viewRef.current.dispatch({
                    changes: {
                      from: 0,
                      to: viewRef.current.state.doc.length,
                      insert: pendingAiMerge.original,
                    },
                  });
                  updateDraft(filePath, pendingAiMerge.original);
                }
                setPendingAiMerge(null);
              }}
              className="h-6 px-2.5 rounded-[4px] flex items-center gap-1 text-[11px] border hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{ borderColor: "var(--border-strong)", color: "var(--text-muted)" }}
            >
              <X className="w-3 h-3" strokeWidth={1.5} />
              <span>Discard</span>
            </button>
          </div>
        </div>
      )}

      <div
        className="flex-1 min-h-0 relative overflow-hidden flex"
        style={{
          fontSize: `${wbSettings.fontSize}px`,
          ["--editor-font-family" as string]: wbSettings.fontFamily,
          ["--editor-line-height" as string]: String(wbSettings.lineHeight),
          ["--editor-ligatures" as string]: wbSettings.fontLigatures ? "normal" : "none",
        }}
      >
        <div className="flex-1 min-w-0 h-full overflow-hidden relative">
          {stickyLines.length > 0 && wbSettings.stickyScroll && !ecoMode && (
            <div
              className="absolute top-0 left-0 right-0 z-10 border-b mono-font text-[12px] pointer-events-auto"
              style={{
                background: "var(--bg-editor-solid)",
                borderColor: "var(--border-subtle)",
                boxShadow: "0 4px 12px rgba(0, 0, 0, 0.28)",
              }}
            >
              {stickyLines.map((sl) => (
                <button
                  key={sl.lineNo}
                  type="button"
                  onClick={() => {
                    const v = viewRef.current;
                    if (!v) return;
                    const pos = v.state.doc.line(Math.min(sl.lineNo, v.state.doc.lines)).from;
                    v.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
                    v.focus();
                  }}
                  className="w-full h-[20px] px-3 flex items-center gap-2 text-left truncate hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <span className="w-7 text-right text-[11px] shrink-0" style={{ color: "var(--text-muted)" }}>
                    {sl.lineNo}
                  </span>
                  <span className="truncate">{sl.text}</span>
                </button>
              ))}
            </div>
          )}

          <CodeMirror
            value={content}
            height="100%"
            className="h-full"
            theme={activeVsCodeTheme ? "none" : isLightTheme ? "light" : "none"}
            extensions={extensions}
            onCreateEditor={(view) => {
              viewRef.current = view;
              registerEditorView(filePath, view);
              const cached = langCache.get(languageId);
              if (cached) {
                view.dispatch({ effects: langCompartment.reconfigure(cached) });
              }
            }}
            onChange={(val) => {
              updateDraft(filePath, val);
            }}
            basicSetup={{
              lineNumbers: wbSettings.lineNumbers !== "off",
              highlightActiveLineGutter: true,
              foldGutter: true,
              autocompletion: false,
            }}
          />
        </div>
        {!ecoMode && wbSettings.minimap && <EditorMinimap content={content} viewRef={viewRef} />}
      </div>

      {codeAction && (
        <div
          className="glass-overlay vscode-menu-enter fixed z-40 rounded-[6px] p-1 min-w-56"
          style={{
            left: Math.min(codeAction.x, window.innerWidth - 260),
            top: Math.min(codeAction.y, window.innerHeight - 90),
          }}
        >
          <button
            type="button"
            onClick={() => handleAskAiForLine(codeAction.line, codeAction.message)}
            className="w-full h-7 px-2 rounded-[4px] flex items-center gap-2 text-[12px] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
            style={{ color: "var(--accent)" }}
          >
            <Wand2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
            <span className="truncate">Ask AI: Fix error on line {codeAction.line}</span>
          </button>
        </div>
      )}

      {editorCtx && (
        <div
          className="fixed inset-0 z-50"
          onClick={() => setEditorCtx(null)}
          onContextMenu={(e) => {
            e.preventDefault();
            setEditorCtx(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              left: Math.min(editorCtx.x, window.innerWidth - 220),
              top: Math.min(editorCtx.y, window.innerHeight - 250),
            }}
            className="glass-overlay vscode-menu-enter fixed w-52 p-1 rounded-[6px] text-[12px] space-y-0.5"
          >
            {[
              {
                label: "Cut",
                shortcut: "Ctrl+X",
                run: () => {
                  const view = viewRef.current;
                  if (!view) return;
                  const { from, to } = view.state.selection.main;
                  if (from === to) return;
                  const sel = view.state.sliceDoc(from, to);
                  void navigator.clipboard?.writeText(sel);
                  view.dispatch({ changes: { from, to, insert: "" } });
                  view.focus();
                },
              },
              {
                label: "Copy",
                shortcut: "Ctrl+C",
                run: () => {
                  const view = viewRef.current;
                  if (!view) return;
                  const { from, to } = view.state.selection.main;
                  if (from === to) return;
                  void navigator.clipboard?.writeText(view.state.sliceDoc(from, to));
                  view.focus();
                },
              },
              {
                label: "Paste",
                shortcut: "Ctrl+V",
                run: () => {
                  const view = viewRef.current;
                  if (!view) return;
                  void navigator.clipboard?.readText().then((txt) => {
                    if (!txt) return;
                    const { from, to } = view.state.selection.main;
                    view.dispatch({ changes: { from, to, insert: txt } });
                    view.focus();
                  });
                },
              },
              {
                label: "Select All",
                shortcut: "Ctrl+A",
                run: () => {
                  const view = viewRef.current;
                  if (!view) return;
                  view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
                  view.focus();
                },
              },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  item.run();
                  setEditorCtx(null);
                }}
                className="w-full h-[24px] px-2.5 rounded-[4px] flex items-center justify-between hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ color: "var(--text-primary)" }}
              >
                <span>{item.label}</span>
                <span className="text-[10.5px] mono-font" style={{ color: "var(--text-muted)" }}>
                  {item.shortcut}
                </span>
              </button>
            ))}
            <div className="my-1 border-t" style={{ borderColor: "var(--border-subtle)" }} />
            <button
              type="button"
              onClick={() => {
                if (viewRef.current) {
                  openSearchPanel(viewRef.current);
                  viewRef.current.focus();
                }
                setEditorCtx(null);
              }}
              className="w-full h-[24px] px-2.5 rounded-[4px] flex items-center justify-between hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{ color: "var(--text-primary)" }}
            >
              <span>Find in File</span>
              <span className="text-[10.5px] mono-font" style={{ color: "var(--text-muted)" }}>
                Ctrl+F
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (viewRef.current) {
                  toggleComment(viewRef.current);
                  viewRef.current.focus();
                }
                setEditorCtx(null);
              }}
              className="w-full h-[24px] px-2.5 rounded-[4px] flex items-center justify-between hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{ color: "var(--text-primary)" }}
            >
              <span>Toggle Comment</span>
              <span className="text-[10.5px] mono-font" style={{ color: "var(--text-muted)" }}>
                Ctrl+/
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function EditorMinimap({
  content,
  viewRef,
}: {
  content: string;
  viewRef: React.RefObject<EditorView | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [slider, setSlider] = useState({ top: 0, height: 48 });
  const draggingRef = useRef(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const doc = viewRef.current?.state.doc;
      if (doc && canvasRef.current) drawMinimap(canvasRef.current, doc);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [content, viewRef]);

  function drawMinimap(canvas: HTMLCanvasElement, doc: EditorState["doc"]) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = 76;
    const lineHeight = 2.4;
    const maxRenderLines = Math.min(doc.lines, 600);
    const height = Math.max(200, Math.ceil(maxRenderLines * lineHeight) + 12);

    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    ctx.clearRect(0, 0, width, height);

    const step = doc.lines > 600 ? doc.lines / 600 : 1;
    for (let i = 0; i < maxRenderLines; i++) {
      const rawLine = doc.line(1 + Math.floor(i * step)).text;
      const trimmed = rawLine.trimStart();
      if (!trimmed) continue;
      const indent = Math.min(18, rawLine.length - trimmed.length);
      const len = Math.min(54, Math.max(4, trimmed.length * 0.65));
      if (trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("/*")) {
        ctx.fillStyle = "rgba(86, 95, 137, 0.48)";
      } else if (
        trimmed.startsWith("export ") ||
        trimmed.startsWith("import ") ||
        trimmed.startsWith("function ") ||
        trimmed.startsWith("pub fn ") ||
        trimmed.startsWith("const ")
      ) {
        ctx.fillStyle = "rgba(122, 162, 247, 0.52)";
      } else {
        ctx.fillStyle = "rgba(154, 165, 206, 0.34)";
      }
      ctx.fillRect(4 + indent * 0.8, 4 + i * lineHeight, len, 1.5);
    }
  }

  useEffect(() => {
    let rafId = 0;
    let detach: (() => void) | undefined;
    const syncSlider = () => {
      const scroller = viewRef.current?.scrollDOM;
      const track = trackRef.current;
      if (scroller && track) {
        const sh = Math.max(1, scroller.scrollHeight);
        const ch = scroller.clientHeight;
        const st = scroller.scrollTop;
        const th = track.clientHeight;
        const h = Math.max(24, Math.min(th, (ch / sh) * th));
        const maxTop = Math.max(0, th - h);
        const top = sh > ch ? (st / (sh - ch)) * maxTop : 0;
        setSlider(prev => prev.top === top && prev.height === h ? prev : { top, height: h });
      }
    };
    const attach = () => {
      const scroller = viewRef.current?.scrollDOM;
      if (!scroller) {
        rafId = window.requestAnimationFrame(attach);
        return;
      }
      syncSlider();
      scroller.addEventListener("scroll", syncSlider, { passive: true });
      window.addEventListener("resize", syncSlider);
      detach = () => {
        scroller.removeEventListener("scroll", syncSlider);
        window.removeEventListener("resize", syncSlider);
      };
    };
    attach();
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      detach?.();
    };
  }, [viewRef, content]);

  const scrollToClientY = (clientY: number) => {
    const scroller = viewRef.current?.scrollDOM;
    const track = trackRef.current;
    if (!scroller || !track) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    scroller.scrollTop = ratio * Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  };

  return (
    <div
      ref={trackRef}
      onMouseDown={(e) => {
        draggingRef.current = true;
        scrollToClientY(e.clientY);
        const onMove = (ev: MouseEvent) => {
          if (draggingRef.current) scrollToClientY(ev.clientY);
        };
        const onUp = () => {
          draggingRef.current = false;
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      }}
      className="hidden sm:block w-20 shrink-0 h-full border-l relative overflow-hidden cursor-pointer select-none hover:bg-[var(--bg-hover)] transition-colors"
      style={{
        borderColor: "var(--border-subtle)",
        background: "color-mix(in srgb, var(--glass-sidebar) 35%, transparent)",
      }}
      title="Code Minimap (click or drag to scroll)"
    >
      <canvas ref={canvasRef} className="w-full h-auto pointer-events-none opacity-90" />
      <div
        className="absolute left-0 right-0 pointer-events-none transition-[background-color] border-y"
        style={{
          top: slider.top,
          height: slider.height,
          background: "rgba(122, 162, 247, 0.10)",
          borderColor: "rgba(122, 162, 247, 0.22)",
        }}
      />
    </div>
  );
}
