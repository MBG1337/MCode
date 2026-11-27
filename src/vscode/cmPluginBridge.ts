import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { linter, type Diagnostic } from "@codemirror/lint";
import type { Extension } from "@codemirror/state";
import { EditorView, hoverTooltip } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import {
  listenExtHostMessages,
  readExtensionFile,
  sendNodeExtensionHost,
} from "../types/tauri";
import type { InstalledExtension } from "../types/workspace";

export interface VsCodeUiColors {
  isLightTheme: boolean;
  surfaceShell?: string;
  surfaceBase?: string;
  surfaceSidebar?: string;
  surfaceCard?: string;
  surfaceElevated?: string;
  textPrimary?: string;
  textMuted?: string;
  accentColor?: string;
  glassBorder?: string;
}

export interface LoadedVsCodeTheme {
  id: string;
  extensionId: string;
  label: string;
  uiTheme: string;
  uiColors: VsCodeUiColors;
  extension: Extension;
}

export interface LoadedSnippet {
  language: string;
  completion: Completion;
}

export interface ExtensionCommandItem {
  id: string;
  title: string;
  extensionId: string;
}

export interface PluginRegistrySnapshot {
  themes: LoadedVsCodeTheme[];
  snippets: LoadedSnippet[];
  commands: ExtensionCommandItem[];
  languageByExt: Record<string, string>;
}

interface HostDiagnosticItem {
  message: string;
  severity: number;
  range?: {
    start?: { line?: number; character?: number };
    end?: { line?: number; character?: number };
  };
}

interface PendingReq<T> {
  resolve: (value: T) => void;
}

const pendingCompletions = new Map<string, PendingReq<{ label: string; detail?: string; insertText?: string }[]>>();
const pendingHovers = new Map<string, PendingReq<string[]>>();
const diagnosticsByPath = new Map<string, HostDiagnosticItem[]>();
const registeredHostCommands = new Set<string>();

let listenerInitialized = false;
let onHostUpdateCallback: (() => void) | null = null;

export function setOnExtHostUpdate(cb: () => void): void {
  onHostUpdateCallback = cb;
}

export function ensureExtHostListener(): void {
  if (listenerInitialized) return;
  listenerInitialized = true;
  void listenExtHostMessages(({ line }) => {
    try {
      const msg = JSON.parse(line) as { type: string; payload: Record<string, unknown> };
      if (msg.type === "completions-result") {
        const reqId = String(msg.payload.reqId ?? "");
        const resolver = pendingCompletions.get(reqId);
        if (resolver) {
          pendingCompletions.delete(reqId);
          resolver.resolve(
            (msg.payload.items as { label: string; detail?: string; insertText?: string }[]) ?? []
          );
        }
      } else if (msg.type === "hover-result") {
        const reqId = String(msg.payload.reqId ?? "");
        const resolver = pendingHovers.get(reqId);
        if (resolver) {
          pendingHovers.delete(reqId);
          resolver.resolve((msg.payload.contents as string[]) ?? []);
        }
      } else if (msg.type === "diagnostics") {
        const uri = String(msg.payload.uri ?? "");
        if (msg.payload.clear) {
          diagnosticsByPath.delete(uri);
        } else if (uri) {
          diagnosticsByPath.set(uri, (msg.payload.diagnostics as HostDiagnosticItem[]) ?? []);
        }
        onHostUpdateCallback?.();
      } else if (msg.type === "command-registered") {
        registeredHostCommands.add(String(msg.payload.id ?? ""));
        onHostUpdateCallback?.();
      }
    } catch {
      // Ignore malformed host lines
    }
  });
}

function stripJsonComments(raw: string): string {
  const input = raw.replace(/^\uFEFF/, "");
  let out = "";
  let inString = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];

    if (inLineComment) {
      if (ch === "\n" || ch === "\r") {
        inLineComment = false;
        out += ch;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    out += ch;
  }

  return out.replace(/,\s*([}\]])/g, "$1");
}

function parseJsonSafe(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    try {
      return JSON.parse(stripJsonComments(raw)) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
}

interface TokenColorEntry {
  scope?: string | string[];
  settings?: { foreground?: string; background?: string; fontStyle?: string };
}

function resolveRelativeThemePath(fromFile: string, targetRel: string): string {
  const cleanFrom = fromFile.replace(/\\/g, "/").replace(/^\.\//, "");
  const cleanTarget = targetRel.replace(/\\/g, "/");
  if (cleanTarget.startsWith("/")) return cleanTarget.slice(1);
  const parts = cleanFrom.split("/");
  parts.pop(); // remove filename
  for (const seg of cleanTarget.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join("/");
}

function parseTmThemePlist(xmlText: string): {
  colors: Record<string, string>;
  tokenColors: TokenColorEntry[];
} {
  const colors: Record<string, string> = {};
  const tokenColors: TokenColorEntry[] = [];
  try {
    const doc = new DOMParser().parseFromString(xmlText, "text/xml");
    const dicts = Array.from(doc.querySelectorAll("array > dict"));
    for (const dict of dicts) {
      const children = Array.from(dict.children);
      let scope: string | undefined;
      let settingsDict: Element | null = null;
      for (let i = 0; i < children.length - 1; i++) {
        if (children[i].tagName === "key") {
          const k = children[i].textContent?.trim();
          const v = children[i + 1];
          if (k === "scope") scope = v.textContent?.trim();
          if (k === "settings" && v.tagName === "dict") settingsDict = v;
        }
      }
      if (!settingsDict) continue;
      const sChildren = Array.from(settingsDict.children);
      const settingsMap: Record<string, string> = {};
      for (let i = 0; i < sChildren.length - 1; i++) {
        if (sChildren[i].tagName === "key") {
          const k = sChildren[i].textContent?.trim() ?? "";
          const v = sChildren[i + 1].textContent?.trim() ?? "";
          if (k && v) settingsMap[k] = v;
        }
      }
      if (!scope) {
        if (settingsMap.background) colors["editor.background"] = settingsMap.background;
        if (settingsMap.foreground) colors["editor.foreground"] = settingsMap.foreground;
        if (settingsMap.caret) colors["editorCursor.foreground"] = settingsMap.caret;
        if (settingsMap.selection) colors["editor.selectionBackground"] = settingsMap.selection;
        if (settingsMap.lineHighlight) colors["editor.lineHighlightBackground"] = settingsMap.lineHighlight;
      } else {
        tokenColors.push({
          scope,
          settings: {
            foreground: settingsMap.foreground,
            fontStyle: settingsMap.fontStyle,
          },
        });
      }
    }
  } catch {
    // Ignore malformed plist
  }
  return { colors, tokenColors };
}

async function loadThemeJsonWithIncludes(
  extDir: string,
  relPath: string,
  visited = new Set<string>(),
  depth = 0
): Promise<{
  colors: Record<string, string>;
  tokenColors: TokenColorEntry[];
  semanticTokenColors: Record<string, unknown>;
} | null> {
  if (depth > 5) return null;
  const normalized = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (visited.has(normalized)) return null;
  visited.add(normalized);

  const raw = await readExtensionFile(extDir, normalized);
  if (normalized.toLowerCase().endsWith(".tmtheme")) {
    const parsed = parseTmThemePlist(raw);
    return { ...parsed, semanticTokenColors: {} };
  }

  const json = parseJsonSafe(raw);
  if (!json) return null;

  let baseColors: Record<string, string> = {};
  let baseTokens: TokenColorEntry[] = [];
  let baseSemantic: Record<string, unknown> = {};

  if (typeof json.include === "string" && json.include.trim()) {
    const parentPath = resolveRelativeThemePath(normalized, json.include.trim());
    try {
      const parent = await loadThemeJsonWithIncludes(extDir, parentPath, visited, depth + 1);
      if (parent) {
        baseColors = parent.colors;
        baseTokens = parent.tokenColors;
        baseSemantic = parent.semanticTokenColors;
      }
    } catch {
      // Ignore missing include
    }
  }

  let ownTokens: TokenColorEntry[] = [];
  if (Array.isArray(json.tokenColors)) {
    ownTokens = json.tokenColors as TokenColorEntry[];
  } else if (typeof json.tokenColors === "string" && json.tokenColors.trim()) {
    const tokenPath = resolveRelativeThemePath(normalized, json.tokenColors.trim());
    try {
      const tokenRaw = await readExtensionFile(extDir, tokenPath);
      if (tokenPath.toLowerCase().endsWith(".tmtheme")) {
        ownTokens = parseTmThemePlist(tokenRaw).tokenColors;
      } else {
        const parsedTokens = parseJsonSafe(tokenRaw);
        if (parsedTokens && Array.isArray(parsedTokens.tokenColors)) {
          ownTokens = parsedTokens.tokenColors as TokenColorEntry[];
        }
      }
    } catch {
      // Ignore missing external tokenColors
    }
  }

  const ownColors = (json.colors as Record<string, string> | undefined) ?? {};
  const ownSemantic = (json.semanticTokenColors as Record<string, unknown> | undefined) ?? {};

  return {
    colors: { ...baseColors, ...ownColors },
    tokenColors: [...baseTokens, ...ownTokens],
    semanticTokenColors: { ...baseSemantic, ...ownSemantic },
  };
}

function normalizeColor(val?: string): string | undefined {
  if (!val || typeof val !== "string") return undefined;
  const trimmed = val.trim();
  if (!trimmed.startsWith("#")) return undefined;
  if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) return trimmed;
  return undefined;
}

function matchScope(
  tokenColors: TokenColorEntry[],
  candidates: string[],
  semanticTokenColors?: Record<string, unknown>,
  semanticKeys?: string[]
): { color?: string; fontStyle?: string } {
  let bestScore = 0;
  let best: { color?: string; fontStyle?: string } = {};

  for (const entry of tokenColors) {
    const fg = normalizeColor(entry.settings?.foreground);
    const fs = entry.settings?.fontStyle;
    if (!fg && !fs) continue;
    if (!entry.scope) continue;
    const scopes = Array.isArray(entry.scope)
      ? entry.scope
      : entry.scope.split(",").map((s) => s.trim());

    for (const s of scopes) {
      for (let idx = 0; idx < candidates.length; idx++) {
        const c = candidates[idx];
        const priority = candidates.length - idx;
        let score = 0;
        if (s === c) score = 1000 + priority;
        else if (s.startsWith(`${c}.`)) score = 500 + priority;
        else if (c.startsWith(`${s}.`)) score = 200 + priority;
        if (score > bestScore && fg) {
          bestScore = score;
          best = { color: fg, fontStyle: fs };
        }
      }
    }
  }

  if (!best.color && semanticTokenColors && semanticKeys) {
    for (const k of semanticKeys) {
      const val = semanticTokenColors[k];
      if (typeof val === "string") {
        const fg = normalizeColor(val);
        if (fg) return { color: fg };
      } else if (val && typeof val === "object") {
        const obj = val as { foreground?: string; fontStyle?: string };
        const fg = normalizeColor(obj.foreground);
        if (fg) return { color: fg, fontStyle: obj.fontStyle };
      }
    }
  }

  return best;
}

function compileVsCodeTheme(
  extId: string,
  themeEntry: { id?: string; label?: string; uiTheme?: string; path: string },
  resolved: {
    colors: Record<string, string>;
    tokenColors: TokenColorEntry[];
    semanticTokenColors: Record<string, unknown>;
  }
): LoadedVsCodeTheme {
  const { colors, tokenColors, semanticTokenColors } = resolved;

  const isDark = themeEntry.uiTheme !== "vs" && themeEntry.uiTheme !== "hc-light";
  const fg = normalizeColor(colors["editor.foreground"]) ?? normalizeColor(colors["foreground"]) ?? (isDark ? "#ededed" : "#171717");
  const bg = normalizeColor(colors["editor.background"]) ?? (isDark ? "#11151e" : "#fafafa");
  const cursor = normalizeColor(colors["editorCursor.foreground"]) ?? normalizeColor(colors["focusBorder"]) ?? "#38bdf8";
  const selection = colors["editor.selectionBackground"] ?? (isDark ? "rgba(56, 189, 248, 0.22)" : "rgba(56, 189, 248, 0.25)");
  const lineHighlight = colors["editor.lineHighlightBackground"] ?? (isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(15, 23, 42, 0.04)");
  const lineNumber = normalizeColor(colors["editorLineNumber.foreground"]) ?? (isDark ? "#64748b" : "#94a3b8");
  const activeLineNumber = normalizeColor(colors["editorLineNumber.activeForeground"]) ?? fg;

  const editorTheme = EditorView.theme(
    {
      "&": {
        color: fg,
        backgroundColor: bg,
      },
      ".cm-content": {
        caretColor: cursor,
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: cursor,
      },
      "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
        {
          backgroundColor: selection,
        },
      ".cm-activeLine": {
        backgroundColor: lineHighlight,
      },
      ".cm-gutters": {
        backgroundColor: normalizeColor(colors["editorGutter.background"]) ?? "transparent",
        color: lineNumber,
        borderRight: "1px solid var(--glass-border)",
      },
      ".cm-activeLineGutter": {
        backgroundColor: lineHighlight,
        color: activeLineNumber,
      },
    },
    { dark: isDark }
  );

  const sComment = matchScope(tokenColors, ["comment", "punctuation.definition.comment"], semanticTokenColors, ["comment"]);
  const sString = matchScope(tokenColors, ["string", "string.quoted"], semanticTokenColors, ["string"]);
  const sRegex = matchScope(tokenColors, ["string.regexp", "constant.regexp"], semanticTokenColors, ["regexp"]);
  const sEscape = matchScope(tokenColors, ["constant.character.escape"]);
  const sKeyword = matchScope(tokenColors, ["keyword.control", "keyword", "storage.type", "storage.modifier", "storage"], semanticTokenColors, ["keyword"]);
  const sFunction = matchScope(tokenColors, ["entity.name.function", "support.function", "meta.function-call"], semanticTokenColors, ["function", "method"]);
  const sType = matchScope(tokenColors, ["entity.name.type", "entity.name.class", "support.type", "support.class"], semanticTokenColors, ["type", "class", "interface", "enum"]);
  const sNumber = matchScope(tokenColors, ["constant.numeric", "constant.language", "constant"], semanticTokenColors, ["number"]);
  const sVar = matchScope(tokenColors, ["variable.parameter", "variable.other", "variable"], semanticTokenColors, ["variable", "parameter"]);
  const sProp = matchScope(tokenColors, ["variable.other.property", "support.type.property-name", "entity.name.tag.json"], semanticTokenColors, ["property"]);
  const sOp = matchScope(tokenColors, ["keyword.operator", "punctuation"], semanticTokenColors, ["operator"]);
  const sTag = matchScope(tokenColors, ["entity.name.tag"]);
  const sAttr = matchScope(tokenColors, ["entity.other.attribute-name"]);
  const sHeading = matchScope(tokenColors, ["markup.heading", "entity.name.section"]);

  const styleEntry = (
    tag: Parameters<typeof HighlightStyle.define>[0][number]["tag"],
    m: { color?: string; fontStyle?: string },
    fallback: string
  ) => ({
    tag,
    color: m.color ?? fallback,
    ...(m.fontStyle?.includes("italic") ? { fontStyle: "italic" } : {}),
    ...(m.fontStyle?.includes("bold") ? { fontWeight: "600" } : {}),
    ...(m.fontStyle?.includes("underline") ? { textDecoration: "underline" } : {}),
  });

  const highlight = HighlightStyle.define([
    styleEntry([tags.comment, tags.lineComment, tags.blockComment, tags.docComment], sComment, isDark ? "#7c7c86" : "#6b7280"),
    styleEntry([tags.string, tags.special(tags.string)], sString, isDark ? "#98c379" : "#15803d"),
    styleEntry(tags.regexp, sRegex, sString.color ?? (isDark ? "#56b6c2" : "#0e7490")),
    styleEntry(tags.escape, sEscape, isDark ? "#56b6c2" : "#0e7490"),
    styleEntry([tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.operatorKeyword], sKeyword, isDark ? "#c678dd" : "#7e22ce"),
    styleEntry([tags.function(tags.variableName), tags.function(tags.propertyName)], sFunction, isDark ? "#61afef" : "#1d4ed8"),
    styleEntry([tags.typeName, tags.className, tags.namespace], sType, isDark ? "#e5c07b" : "#b45309"),
    styleEntry([tags.number, tags.bool, tags.null, tags.atom], sNumber, isDark ? "#d19a66" : "#c2410c"),
    styleEntry([tags.variableName, tags.definition(tags.variableName)], sVar, fg),
    styleEntry(tags.propertyName, sProp, sVar.color ?? fg),
    styleEntry([tags.operator, tags.punctuation, tags.bracket], sOp, isDark ? "#56b6c2" : "#475569"),
    styleEntry(tags.tagName, sTag, isDark ? "#e06c75" : "#be123c"),
    styleEntry(tags.attributeName, sAttr, isDark ? "#d19a66" : "#b45309"),
    styleEntry(tags.heading, sHeading, sKeyword.color ?? fg),
    { tag: tags.emphasis, fontStyle: "italic" },
    { tag: tags.strong, fontWeight: "600" },
    { tag: tags.link, textDecoration: "underline", color: normalizeColor(colors["textLink.foreground"]) ?? "#38bdf8" },
    { tag: tags.invalid, color: normalizeColor(colors["editorError.foreground"]) ?? "#e5484d" },
  ]);

  const uiColors: VsCodeUiColors = {
    isLightTheme: !isDark,
    surfaceBase: bg,
    surfaceSidebar:
      normalizeColor(colors["sideBar.background"]) ??
      normalizeColor(colors["editorGroupHeader.tabsBackground"]),
    surfaceShell:
      normalizeColor(colors["activityBar.background"]) ??
      normalizeColor(colors["titleBar.activeBackground"]) ??
      normalizeColor(colors["sideBar.background"]),
    surfaceCard:
      normalizeColor(colors["editorWidget.background"]) ??
      normalizeColor(colors["tab.inactiveBackground"]) ??
      normalizeColor(colors["sideBar.background"]),
    surfaceElevated:
      normalizeColor(colors["list.activeSelectionBackground"]) ??
      normalizeColor(colors["tab.activeBackground"]) ??
      normalizeColor(colors["editor.lineHighlightBackground"]),
    textPrimary: fg,
    textMuted:
      normalizeColor(colors["descriptionForeground"]) ??
      normalizeColor(colors["tab.inactiveForeground"]) ??
      lineNumber,
    accentColor:
      normalizeColor(colors["focusBorder"]) ??
      normalizeColor(colors["button.background"]) ??
      normalizeColor(colors["textLink.foreground"]) ??
      normalizeColor(colors["activityBarBadge.background"]),
    glassBorder:
      normalizeColor(colors["panel.border"]) ??
      normalizeColor(colors["sideBar.border"]) ??
      normalizeColor(colors["editorGroup.border"]),
  };

  const label = themeEntry.label || themeEntry.id || extId;
  return {
    id: `${extId}::${label}`,
    extensionId: extId,
    label,
    uiTheme: themeEntry.uiTheme || "vs-dark",
    uiColors,
    extension: [editorTheme, syntaxHighlighting(highlight)],
  };
}

export async function loadInstalledPluginsIntoRegistry(
  extensions: InstalledExtension[]
): Promise<PluginRegistrySnapshot> {
  ensureExtHostListener();
  const themes: LoadedVsCodeTheme[] = [];

  for (const ext of extensions) {
    const contributes = (ext.manifest.contributes as Record<string, unknown> | undefined) ?? {};
    const themeDefs =
      (contributes.themes as Array<{ id?: string; label?: string; uiTheme?: string; path?: string }>) ??
      [];
    for (const t of themeDefs) {
      if (!t.path) continue;
      try {
        const resolved = await loadThemeJsonWithIncludes(ext.dir, t.path);
        if (resolved) {
          themes.push(compileVsCodeTheme(ext.id, { ...t, path: t.path }, resolved));
        }
      } catch {
        // Ignore missing/unreadable theme file
      }
    }
  }

  return { themes, snippets: [], commands: [], languageByExt: {} };
}

export function buildPluginEditorExtensions(
  filePath: string,
  languageId: string,
  snippets: LoadedSnippet[],
  ecoMode = false
): Extension[] {
  const matchingSnippets = snippets
    .filter((s) => s.language === "*" || s.language === languageId)
    .map((s) => s.completion);

  const completionSource = async (context: CompletionContext): Promise<CompletionResult | null> => {
    const word = context.matchBefore(/[\w.$]+/);
    if (!word && !context.explicit) return null;

    let hostCompletions: Completion[] = [];
    if (!ecoMode) {
      const reqId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const hostPromise = new Promise<{ label: string; detail?: string; insertText?: string }[]>((resolve) => {
        pendingCompletions.set(reqId, { resolve });
        setTimeout(() => {
          if (pendingCompletions.delete(reqId)) resolve([]);
        }, 300);
      });

      const lineObj = context.state.doc.lineAt(context.pos);
      void sendNodeExtensionHost({
        type: "provide-completions",
        reqId,
        path: filePath,
        position: { line: lineObj.number - 1, character: context.pos - lineObj.from },
      }).catch(() => {
        pendingCompletions.delete(reqId);
      });

      const hostItems = await hostPromise;
      hostCompletions = hostItems.map((item) => ({
        label: item.label,
        detail: item.detail,
        apply: item.insertText || item.label,
        type: "function",
      }));
    }

    const options = [...matchingSnippets, ...hostCompletions];
    if (options.length === 0) return null;
    return {
      from: word ? word.from : context.pos,
      options,
    };
  };

  const extHostHover = hoverTooltip(async (view, pos) => {
    if (ecoMode) return null;
    const reqId = `hov-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const lineObj = view.state.doc.lineAt(pos);
    const contentsPromise = new Promise<string[]>((resolve) => {
      pendingHovers.set(reqId, { resolve });
      setTimeout(() => {
        if (pendingHovers.delete(reqId)) resolve([]);
      }, 300);
    });

    void sendNodeExtensionHost({
      type: "provide-hover",
      reqId,
      path: filePath,
      position: { line: lineObj.number - 1, character: pos - lineObj.from },
    }).catch(() => {
      pendingHovers.delete(reqId);
    });

    const contents = await contentsPromise;
    if (contents.length === 0) return null;
    return {
      pos,
      create() {
        const dom = document.createElement("div");
        dom.className = "p-2 text-[12px] mono-font max-w-md whitespace-pre-wrap";
        dom.style.background = "var(--surface-card)";
        dom.style.color = "var(--text-primary)";
        dom.style.border = "1px solid var(--glass-border)";
        dom.style.borderRadius = "6px";
        dom.textContent = contents.join("\n\n");
        return { dom };
      },
    };
  });

  const extHostLinter = linter((view) => {
    const raw = diagnosticsByPath.get(filePath) ?? [];
    const out: Diagnostic[] = [];
    for (const d of raw) {
      const startLine = Math.min(Math.max(1, (d.range?.start?.line ?? 0) + 1), view.state.doc.lines);
      const endLine = Math.min(Math.max(1, (d.range?.end?.line ?? 0) + 1), view.state.doc.lines);
      const sLineObj = view.state.doc.line(startLine);
      const eLineObj = view.state.doc.line(endLine);
      const from = Math.min(sLineObj.to, sLineObj.from + (d.range?.start?.character ?? 0));
      const to = Math.max(from + 1, Math.min(eLineObj.to, eLineObj.from + (d.range?.end?.character ?? 1)));
      out.push({
        from,
        to: Math.min(to, view.state.doc.length),
        severity: d.severity === 1 ? "warning" : d.severity >= 2 ? "info" : "error",
        message: d.message,
      });
    }
    return out;
  });

  return [
    autocompletion({ override: [completionSource] }),
    extHostHover,
    extHostLinter,
  ];
}
