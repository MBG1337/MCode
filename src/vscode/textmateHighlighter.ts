import { RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { INITIAL, parseRawGrammar, Registry, type IGrammar, type StateStack } from "vscode-textmate";
import { loadWASM, OnigScanner, OnigString } from "vscode-oniguruma";
import onigWasmUrl from "vscode-oniguruma/release/onig.wasm?url";
import { readExtensionFile } from "../types/tauri";
import type { LoadedTextMateGrammar, LoadedVsCodeTheme } from "./cmPluginBridge";

let onigInitPromise: Promise<void> | null = null;

async function ensureOnigWasm(): Promise<void> {
  if (!onigInitPromise) {
    onigInitPromise = (async () => {
      const resp = await fetch(onigWasmUrl);
      const buf = await resp.arrayBuffer();
      await loadWASM(buf);
    })();
  }
  return onigInitPromise;
}

let activeGrammarCatalog: LoadedTextMateGrammar[] = [];
let catalogSignature = "";
const grammarCache = new Map<string, IGrammar | null>();
let sharedRegistry: Registry | null = null;

function getRegistry(): Registry {
  if (sharedRegistry) return sharedRegistry;
  sharedRegistry = new Registry({
    onigLib: ensureOnigWasm().then(() => ({
      createOnigScanner(patterns: string[]) {
        return new OnigScanner(patterns);
      },
      createOnigString(s: string) {
        return new OnigString(s);
      },
    })),
    loadGrammar: async (scopeName: string) => {
      const match = activeGrammarCatalog.find((g) => g.scopeName === scopeName);
      if (!match) return null;
      try {
        const raw = await readExtensionFile(match.extensionDir, match.path);
        return parseRawGrammar(raw, match.path);
      } catch {
        return null;
      }
    },
    getInjections: (scopeName: string) => {
      const hits = activeGrammarCatalog
        .filter((g) => g.injectTo?.some((target) => target === scopeName || scopeName.startsWith(`${target}.`)))
        .map((g) => g.scopeName);
      return hits.length > 0 ? hits : undefined;
    },
  });
  return sharedRegistry;
}

export function setTextMateGrammarCatalog(grammars: LoadedTextMateGrammar[]): void {
  const sig = grammars.map((g) => `${g.language}|${g.scopeName}|${g.path}`).sort().join(";");
  if (sig === catalogSignature) return;
  catalogSignature = sig;
  activeGrammarCatalog = grammars;
  grammarCache.clear();
  sharedRegistry = null;
}

const DEFAULT_DARK_SCOPES: Array<[string, string]> = [
  ["comment", "#7c7c86"],
  ["string.regexp", "#56b6c2"],
  ["string", "#98c379"],
  ["constant.character.escape", "#56b6c2"],
  ["constant.numeric", "#d19a66"],
  ["constant.language", "#d19a66"],
  ["constant", "#d19a66"],
  ["keyword.operator", "#56b6c2"],
  ["keyword", "#c678dd"],
  ["storage", "#c678dd"],
  ["entity.name.function", "#61afef"],
  ["support.function", "#61afef"],
  ["entity.name.type", "#e5c07b"],
  ["entity.name.class", "#e5c07b"],
  ["support.type", "#e5c07b"],
  ["support.class", "#e5c07b"],
  ["entity.name.tag", "#e06c75"],
  ["entity.other.attribute-name", "#d19a66"],
  ["variable.other.property", "#e06c75"],
  ["support.type.property-name", "#e06c75"],
  ["variable.parameter", "#e5c07b"],
  ["markup.heading", "#e06c75"],
  ["markup.bold", "#d19a66"],
  ["markup.italic", "#c678dd"],
];

const DEFAULT_LIGHT_SCOPES: Array<[string, string]> = [
  ["comment", "#6b7280"],
  ["string.regexp", "#0e7490"],
  ["string", "#15803d"],
  ["constant.character.escape", "#0e7490"],
  ["constant.numeric", "#c2410c"],
  ["constant.language", "#c2410c"],
  ["constant", "#c2410c"],
  ["keyword.operator", "#475569"],
  ["keyword", "#7e22ce"],
  ["storage", "#7e22ce"],
  ["entity.name.function", "#1d4ed8"],
  ["support.function", "#1d4ed8"],
  ["entity.name.type", "#b45309"],
  ["entity.name.class", "#b45309"],
  ["support.type", "#b45309"],
  ["support.class", "#b45309"],
  ["entity.name.tag", "#be123c"],
  ["entity.other.attribute-name", "#b45309"],
  ["variable.other.property", "#be123c"],
  ["support.type.property-name", "#be123c"],
  ["variable.parameter", "#b45309"],
  ["markup.heading", "#be123c"],
];

interface CompiledRule {
  scope: string;
  style: string;
}

const themeScopeCache = new Map<string, { rules: CompiledRule[]; memo: Map<string, string | null> }>();

function getCompiledTheme(activeTheme: LoadedVsCodeTheme | null, isLightTheme: boolean) {
  const key = activeTheme ? `theme:${activeTheme.id}` : isLightTheme ? "default:light" : "default:dark";
  const cached = themeScopeCache.get(key);
  if (cached) return cached;

  const rules: CompiledRule[] = [];
  if (activeTheme?.tokenColors && activeTheme.tokenColors.length > 0) {
    for (const rule of activeTheme.tokenColors) {
      const fg = rule.settings?.foreground;
      const fs = rule.settings?.fontStyle;
      if (!fg && !fs) continue;
      const parts: string[] = [];
      if (fg) parts.push(`color:${fg}`);
      if (fs?.includes("italic")) parts.push("font-style:italic");
      if (fs?.includes("bold")) parts.push("font-weight:600");
      if (fs?.includes("underline")) parts.push("text-decoration:underline");
      const style = parts.join(";");
      if (!style) continue;
      const rawScopes = Array.isArray(rule.scope)
        ? rule.scope
        : typeof rule.scope === "string"
        ? rule.scope.split(",").map((s) => s.trim())
        : [];
      for (const s of rawScopes) {
        if (s) rules.push({ scope: s, style });
      }
    }
    // Sort longest/most-specific scope first so first match wins fast
    rules.sort((a, b) => b.scope.length - a.scope.length);
  } else {
    const table = isLightTheme ? DEFAULT_LIGHT_SCOPES : DEFAULT_DARK_SCOPES;
    for (const [scope, color] of table) {
      rules.push({ scope, style: `color:${color}` });
    }
  }

  const compiled = { rules, memo: new Map<string, string | null>() };
  // Keep recent themes without retaining every preview's token styles.
  if (themeScopeCache.size >= 4) {
    const oldest = themeScopeCache.keys().next();
    if (!oldest.done) themeScopeCache.delete(oldest.value);
  }
  themeScopeCache.set(key, compiled);
  return compiled;
}

function resolveTokenStyleFast(
  scopes: string[],
  compiled: { rules: CompiledRule[]; memo: Map<string, string | null> }
): string | null {
  const cacheKey = scopes.join(" ");
  if (compiled.memo.has(cacheKey)) {
    return compiled.memo.get(cacheKey) ?? null;
  }
  let bestStyle: string | null = null;
  let bestScore = -1;
  for (let i = scopes.length - 1; i >= 0; i--) {
    const tok = scopes[i];
    for (let r = 0; r < compiled.rules.length; r++) {
      const rule = compiled.rules[r];
      let score = -1;
      if (tok === rule.scope) score = 2000 + i * 20 + rule.scope.length;
      else if (tok.startsWith(`${rule.scope}.`)) score = 1000 + i * 15 + rule.scope.length;
      if (score > bestScore) {
        bestScore = score;
        bestStyle = rule.style;
      }
    }
  }
  if (compiled.memo.size < 1500) {
    compiled.memo.set(cacheKey, bestStyle);
  }
  return bestStyle;
}

const MAX_TOKENIZE_LINES = 6000;
const CHECKPOINT_LINES = 16;
const MAX_LINE_LEN = 1200;
const FRAME_BUDGET_MS = 8;

export async function createTextMateHighlighterExtension(
  languageId: string,
  grammars: LoadedTextMateGrammar[],
  activeTheme: LoadedVsCodeTheme | null,
  isLightTheme: boolean
): Promise<Extension | null> {
  if (!languageId || grammars.length === 0) return null;
  setTextMateGrammarCatalog(grammars);

  const grammarDef = grammars.find((g) => g.language === languageId);
  if (!grammarDef) return null;

  await ensureOnigWasm();
  let grammar = grammarCache.get(grammarDef.scopeName);
  if (grammar === undefined) {
    try {
      const registry = getRegistry();
      grammar = await registry.loadGrammar(grammarDef.scopeName);
    } catch {
      grammar = null;
    }
    grammarCache.set(grammarDef.scopeName, grammar);
  }
  if (!grammar) return null;

  const loadedGrammar = grammar;
  const compiledTheme = getCompiledTheme(activeTheme, isLightTheme);
  // Pre-build reusable Decoration.mark flyweights keyed by CSS style string
  const decoCache = new Map<string, Decoration>();
  const getMark = (style: string): Decoration => {
    let d = decoCache.get(style);
    if (!d) {
      d = Decoration.mark({ attributes: { style } });
      decoCache.set(style, d);
    }
    return d;
  };

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      // Store a parser checkpoint every 16 lines instead of retaining every stack.
      private ruleStacks: (StateStack | null)[] = [INITIAL];

      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }

      update(update: ViewUpdate) {
        if (update.docChanged) {
          let earliestLine = update.state.doc.lines;
          update.changes.iterChangedRanges((fromA) => {
            const safePos = Math.min(fromA, update.state.doc.length);
            const ln = update.state.doc.lineAt(safePos).number;
            if (ln < earliestLine) earliestLine = ln;
          });
          const valid = Math.floor((earliestLine - 1) / CHECKPOINT_LINES) + 1;
          this.ruleStacks.length = Math.min(this.ruleStacks.length, valid);
          this.decorations = this.build(update.view);
        } else if (update.viewportChanged) {
          this.decorations = this.build(update.view);
        }
      }

      private build(view: EditorView): DecorationSet {
        const builder = new RangeSetBuilder<Decoration>();
        const doc = view.state.doc;
        const visStartLine = doc.lineAt(view.viewport.from).number;
        const visEndLine = Math.min(doc.lines, MAX_TOKENIZE_LINES, doc.lineAt(view.viewport.to).number + 20);

        // Resume directly from the furthest cached line stack before `visStartLine`
        const checkpoint = Math.min(this.ruleStacks.length - 1, Math.floor((visStartLine - 1) / CHECKPOINT_LINES));
        const startLine = checkpoint * CHECKPOINT_LINES + 1;
        let ruleStack: StateStack | null = this.ruleStacks[checkpoint] ?? INITIAL;
        const startedAt = performance.now();

        for (let lineNo = startLine; lineNo <= visEndLine; lineNo++) {
          // Strict 8ms per-frame time budget keeps scrolling/typing smooth even in huge files
          if (lineNo > visStartLine + 40 && performance.now() - startedAt > FRAME_BUDGET_MS) {
            break;
          }
          const line = doc.line(lineNo);
          // Skip long minified lines so bundles never freeze the frame
          if (line.text.length > MAX_LINE_LEN) {
            if (lineNo % CHECKPOINT_LINES === 0) this.ruleStacks[lineNo / CHECKPOINT_LINES] = ruleStack;
            continue;
          }
          const res = loadedGrammar.tokenizeLine(line.text, ruleStack);
          ruleStack = res.ruleStack;
          if (lineNo % CHECKPOINT_LINES === 0) this.ruleStacks[lineNo / CHECKPOINT_LINES] = ruleStack;
          if (lineNo < visStartLine) continue;
          for (let i = 0; i < res.tokens.length; i++) {
            const token = res.tokens[i];
            const from = line.from + token.startIndex;
            const to = line.from + token.endIndex;
            if (to <= from) continue;
            const style = resolveTokenStyleFast(token.scopes, compiledTheme);
            if (style) {
              builder.add(from, to, getMark(style));
            }
          }
        }
        return builder.finish();
      }
    },
    { decorations: (v) => v.decorations }
  );
}
