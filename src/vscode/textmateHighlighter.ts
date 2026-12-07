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
  });
  return sharedRegistry;
}

export function setTextMateGrammarCatalog(grammars: LoadedTextMateGrammar[]): void {
  activeGrammarCatalog = grammars;
  grammarCache.clear();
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

function resolveTokenStyle(
  scopes: string[],
  activeTheme: LoadedVsCodeTheme | null,
  isLightTheme: boolean
): string | null {
  if (activeTheme?.tokenColors && activeTheme.tokenColors.length > 0) {
    let bestScore = -1;
    let bestColor: string | undefined;
    let bestFontStyle: string | undefined;
    for (const rule of activeTheme.tokenColors) {
      const fg = rule.settings?.foreground;
      const fs = rule.settings?.fontStyle;
      if (!fg && !fs) continue;
      const ruleScopes = Array.isArray(rule.scope)
        ? rule.scope
        : typeof rule.scope === "string"
        ? rule.scope.split(",").map((s) => s.trim())
        : [];
      for (const rs of ruleScopes) {
        for (let i = scopes.length - 1; i >= 0; i--) {
          const tok = scopes[i];
          let score = -1;
          if (tok === rs) score = 1000 + i * 10;
          else if (tok.startsWith(`${rs}.`)) score = 500 + rs.length + i * 5;
          if (score > bestScore && fg) {
            bestScore = score;
            bestColor = fg;
            bestFontStyle = fs;
          }
        }
      }
    }
    if (bestColor) {
      const parts = [`color:${bestColor}`];
      if (bestFontStyle?.includes("italic")) parts.push("font-style:italic");
      if (bestFontStyle?.includes("bold")) parts.push("font-weight:600");
      if (bestFontStyle?.includes("underline")) parts.push("text-decoration:underline");
      return parts.join(";");
    }
  }

  const fallbackTable = isLightTheme ? DEFAULT_LIGHT_SCOPES : DEFAULT_DARK_SCOPES;
  for (let i = scopes.length - 1; i >= 0; i--) {
    const s = scopes[i];
    for (const [prefix, color] of fallbackTable) {
      if (s === prefix || s.startsWith(`${prefix}.`)) {
        return `color:${color}`;
      }
    }
  }
  return null;
}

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

  const buildDecorations = (view: EditorView): DecorationSet => {
    const builder = new RangeSetBuilder<Decoration>();
    const doc = view.state.doc;
    const maxLine = Math.min(doc.lines, 4000, view.state.doc.lineAt(view.viewport.to).number + 20);
    const visStartLine = view.state.doc.lineAt(view.viewport.from).number;

    let ruleStack: StateStack | null = INITIAL;
    for (let lineNo = 1; lineNo <= maxLine; lineNo++) {
      const line = doc.line(lineNo);
      const res = loadedGrammar.tokenizeLine(line.text, ruleStack);
      ruleStack = res.ruleStack;
      if (lineNo < visStartLine) continue;

      for (const token of res.tokens) {
        const from = line.from + token.startIndex;
        const to = line.from + token.endIndex;
        if (to <= from) continue;
        const style = resolveTokenStyle(token.scopes, activeTheme, isLightTheme);
        if (style) {
          builder.add(from, to, Decoration.mark({ attributes: { style } }));
        }
      }
    }
    return builder.finish();
  };

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildDecorations(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = buildDecorations(update.view);
        }
      }
    },
    { decorations: (v) => v.decorations }
  );
}
