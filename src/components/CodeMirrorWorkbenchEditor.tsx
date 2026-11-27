import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { forEachDiagnostic, type Diagnostic } from "@codemirror/lint";
import { unifiedMergeView } from "@codemirror/merge";
import {
  Compartment,
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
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
import { buildCodeErrorPrompt, registerEditorView } from "../lib/aiContext";
import { useAiStore } from "../store/useAiStore";
import { useIdeStore } from "../store/useIdeStore";
import { gitBlameLine, gitLineMarkers } from "../types/tauri";
import type { GitBlameInfo, GitLineMarker } from "../types/workspace";
import {
  buildPluginEditorExtensions,
  type LoadedSnippet,
  type LoadedVsCodeTheme,
} from "../vscode/cmPluginBridge";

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
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return "json";
  if (lower.endsWith(".css") || lower.endsWith(".scss")) return "css";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  if (lower.endsWith(".md") || lower.endsWith(".mdx")) return "markdown";
  return "plaintext";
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
    case "json":
    case "jsonc": {
      const m = await import("@codemirror/lang-json");
      loaded = m.json();
      break;
    }
    case "css":
    case "scss": {
      const m = await import("@codemirror/lang-css");
      loaded = m.css();
      break;
    }
    case "html": {
      const m = await import("@codemirror/lang-html");
      loaded = m.html();
      break;
    }
    case "markdown": {
      const m = await import("@codemirror/lang-markdown");
      loaded = m.markdown();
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
        wrap.className = "p-2 text-[12px] max-w-md space-y-2";
        wrap.style.background = "var(--surface-card)";
        wrap.style.color = "var(--text-primary)";
        wrap.style.border = "1px solid var(--glass-border)";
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

const T3_SLATE_THEME = EditorView.theme(
  {
    "&": {
      backgroundColor: "var(--surface-base)",
      color: "var(--text-primary)",
    },
    ".cm-content": {
      caretColor: "var(--accent)",
      fontFamily: '"JetBrains Mono", "Geist Mono", "Cascadia Code", Consolas, monospace',
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--accent)",
    },
    ".cm-gutters": {
      backgroundColor: "var(--surface-base)",
      color: "var(--text-muted)",
      borderRight: "1px solid var(--glass-border)",
    },
    ".cm-git-gutter": {
      width: "4px",
      paddingLeft: "1px",
    },
    ".cm-activeLine, .cm-activeLineGutter": {
      backgroundColor: "rgba(148, 163, 184, 0.06)",
    },
  },
  { dark: true }
);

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
  const updateDraft = useIdeStore((s) => s.updateDraft);
  const saveFile = useIdeStore((s) => s.saveFile);
  const pendingAiMerge = useIdeStore((s) =>
    s.pendingAiMerge?.filePath === filePath ? s.pendingAiMerge : null
  );
  const setPendingAiMerge = useIdeStore((s) => s.setPendingAiMerge);

  const viewRef = useRef<EditorView | null>(null);
  const langCompartment = useMemo(() => new Compartment(), []);
  const mergeCompartment = useMemo(() => new Compartment(), []);
  const blameTimerRef = useRef<number | null>(null);
  const [codeAction, setCodeAction] = useState<CodeActionMenuState | null>(null);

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
      registerEditorView(filePath, null);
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
      const ext = await loadLanguageExtension(languageId);
      if (cancelled || !viewRef.current) return;
      viewRef.current.dispatch({
        effects: langCompartment.reconfigure(ext ?? []),
      });
    };
    void applyLang();
    return () => {
      cancelled = true;
    };
  }, [languageId, langCompartment]);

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

    const themeExt = activeVsCodeTheme
      ? [activeVsCodeTheme.extension]
      : isLightTheme
      ? []
      : [oneDark, T3_SLATE_THEME];

    return [
      langCompartment.of(initialLang),
      mergeCompartment.of([]),
      gitDiffGutter,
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
    langCompartment,
    mergeCompartment,
    handleAskAiForLine,
  ]);

  return (
    <div
      className="h-full overflow-hidden select-text relative flex flex-col"
      onClick={() => {
        if (codeAction) setCodeAction(null);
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
            borderColor: "var(--glass-border)",
            background: "var(--surface-elevated)",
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
              className="h-6 px-2.5 rounded flex items-center gap-1 text-[11px] border hover:bg-white/8 cursor-pointer"
              style={{ borderColor: "var(--glass-border)", color: "var(--text-muted)" }}
            >
              <X className="w-3 h-3" strokeWidth={1.5} />
              <span>Discard</span>
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 relative overflow-hidden flex">
        <div className="flex-1 min-w-0 h-full overflow-hidden">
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
              window.setTimeout(() => {
                if (viewRef.current === view) refreshGitMarkers();
              }, 120);
            }}
            onChange={(val) => {
              updateDraft(filePath, val);
            }}
            basicSetup={{
              lineNumbers: true,
              highlightActiveLineGutter: true,
              foldGutter: true,
              autocompletion: false,
            }}
          />
        </div>
        {!ecoMode && <EditorMinimap content={content} viewRef={viewRef} />}
      </div>

      {codeAction && (
        <div
          className="fixed z-40 rounded-md border p-1 min-w-56"
          style={{
            left: Math.min(codeAction.x, window.innerWidth - 260),
            top: Math.min(codeAction.y, window.innerHeight - 90),
            background: "var(--surface-card)",
            borderColor: "var(--glass-border)",
          }}
        >
          <button
            type="button"
            onClick={() => handleAskAiForLine(codeAction.line, codeAction.message)}
            className="w-full h-7 px-2 rounded flex items-center gap-2 text-[12px] hover:bg-white/6 transition-colors cursor-pointer text-left"
            style={{ color: "var(--accent)" }}
          >
            <Wand2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
            <span className="truncate">Ask AI: Fix error on line {codeAction.line}</span>
          </button>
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
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const lines = content.split("\n");
    const width = 76;
    const lineHeight = 2.4;
    const maxRenderLines = Math.min(lines.length, 600);
    const height = Math.max(200, Math.ceil(maxRenderLines * lineHeight) + 12);

    canvas.width = width;
    canvas.height = height;
    ctx.clearRect(0, 0, width, height);

    const step = lines.length > 600 ? lines.length / 600 : 1;
    for (let i = 0; i < maxRenderLines; i++) {
      const rawLine = lines[Math.floor(i * step)] ?? "";
      const trimmed = rawLine.trimStart();
      if (!trimmed) continue;
      const indent = Math.min(18, rawLine.length - trimmed.length);
      const len = Math.min(54, Math.max(4, trimmed.length * 0.65));
      if (trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("/*")) {
        ctx.fillStyle = "rgba(113, 113, 122, 0.48)";
      } else if (
        trimmed.startsWith("export ") ||
        trimmed.startsWith("import ") ||
        trimmed.startsWith("function ") ||
        trimmed.startsWith("pub fn ") ||
        trimmed.startsWith("const ")
      ) {
        ctx.fillStyle = "rgba(56, 189, 248, 0.55)";
      } else {
        ctx.fillStyle = "rgba(228, 228, 231, 0.36)";
      }
      ctx.fillRect(4 + indent * 0.8, 4 + i * lineHeight, len, 1.5);
    }
  }, [content]);

  useEffect(() => {
    let rafId = 0;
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
        setSlider({ top, height: h });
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
      return () => {
        scroller.removeEventListener("scroll", syncSlider);
        window.removeEventListener("resize", syncSlider);
      };
    };
    const cleanup = attach();
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (typeof cleanup === "function") cleanup();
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
      className="hidden sm:block w-20 shrink-0 h-full border-l relative overflow-hidden cursor-pointer select-none hover:bg-white/[0.02] transition-colors"
      style={{
        borderColor: "var(--glass-border)",
        background: "var(--surface-sidebar)",
      }}
      title="Code Minimap (click or drag to scroll)"
    >
      <canvas ref={canvasRef} className="w-full h-auto pointer-events-none opacity-90" />
      <div
        className="absolute left-0 right-0 pointer-events-none transition-[background-color] border-y"
        style={{
          top: slider.top,
          height: slider.height,
          background: "rgba(255, 255, 255, 0.08)",
          borderColor: "rgba(255, 255, 255, 0.14)",
        }}
      />
    </div>
  );
}
