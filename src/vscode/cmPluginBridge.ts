import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { linter, type Diagnostic } from "@codemirror/lint";
import { RangeSetBuilder, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, hoverTooltip, keymap, WidgetType, type DecorationSet } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import {
  listenExtHostMessages,
  listenExtHostRpc,
  readExtensionFile,
  readExtensionFileBase64,
  replyExtHostRpc,
  sendNodeExtensionHost,
} from "../types/tauri";
import { getRegisteredEditorView } from "../lib/aiContext";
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
  tokenColors?: TokenColorEntry[];
}

export interface LoadedTextMateGrammar {
  language: string;
  scopeName: string;
  extensionDir: string;
  path: string;
  embeddedLanguages?: Record<string, string>;
  injectTo?: string[];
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

export interface LoadedIconTheme {
  id: string;
  extensionId: string;
  label: string;
  extensionDir: string;
  baseRelDir: string;
  iconDefinitions: Record<string, { iconPath?: string }>;
  fileExtensions: Record<string, string>;
  fileNames: Record<string, string>;
  folderNames: Record<string, string>;
  folderNamesExpanded: Record<string, string>;
  defaultFile?: string;
  defaultFolder?: string;
  defaultFolderExpanded?: string;
}

export interface PluginRegistrySnapshot {
  themes: LoadedVsCodeTheme[];
  iconThemes: LoadedIconTheme[];
  grammars: LoadedTextMateGrammar[];
  snippets: LoadedSnippet[];
  commands: ExtensionCommandItem[];
  languageByExt: Record<string, string>;
}

export interface ExtPromptRequest {
  reqId: string;
  kind: "quickpick" | "inputbox";
  placeHolder?: string;
  prompt?: string;
  value?: string;
  password?: boolean;
  items?: Array<{ index: number; label: string; description?: string; detail?: string }>;
}

export interface ExtTreeItemNode {
  nodeId?: string;
  label: string;
  description?: string;
  tooltip?: string;
  collapsibleState?: number;
  command?: string | null;
  commandArgs?: unknown[];
  children?: ExtTreeItemNode[];
}

export interface ExtTreeViewData {
  viewId: string;
  items: ExtTreeItemNode[];
}

export interface ExtWebviewPanelData {
  panelId: string;
  viewType: string;
  title: string;
  html: string;
}

export interface ExtStatusBarItem {
  id: string;
  alignment?: number;
  priority?: number;
  visible: boolean;
  text?: string;
  tooltip?: string;
  command?: string | null;
}

export interface ExtMessageRequest {
  reqId: string;
  level: string;
  msg: string;
  actions: string[];
}

export interface ExtOutputEvent {
  channel: string;
  text: string;
  clear?: boolean;
}

export interface ExtProgressEvent {
  id: string;
  title?: string;
  message?: string;
  done?: boolean;
}

export interface ExtDecorationBatch {
  uri: string;
  key: string;
  options?: {
    backgroundColor?: string;
    color?: string;
    border?: string;
    after?: { contentText?: string; color?: string; margin?: string };
    before?: { contentText?: string; color?: string; margin?: string };
  };
  items: Array<{
    range?: { start?: { line?: number; character?: number }; end?: { line?: number; character?: number } };
    hoverMessage?: string;
    renderOptions?: { after?: { contentText?: string; color?: string }; before?: { contentText?: string; color?: string } };
  }>;
}

export interface ExtInlayHintItem {
  position?: { line?: number; character?: number };
  label: string;
  kind?: number;
}

export interface DebugEventPayload {
  kind: "session-started" | "session-ended" | "output" | "dap-event" | "dap-response";
  sessionId?: string;
  name?: string;
  type?: string;
  output?: string;
  category?: string;
  event?: string;
  command?: string;
  body?: Record<string, unknown>;
}

export interface RemoteStatusPayload {
  connected: boolean;
  mode: "local" | "wsl" | "ssh";
  target: string;
  info?: string;
  error?: string;
}

export interface RemoteDirPayload {
  dir: string;
  entries: Array<{ name: string; isDir: boolean }>;
  error?: string;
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

interface HostEditItem {
  range?: {
    start?: { line?: number; character?: number };
    end?: { line?: number; character?: number };
  };
  newText?: string;
}

const pendingCompletions = new Map<string, PendingReq<{ label: string; detail?: string; insertText?: string; documentation?: string }[]>>();
const pendingHovers = new Map<string, PendingReq<string[]>>();
const pendingDefinitions = new Map<string, PendingReq<Array<{ path: string; range?: { start?: { line?: number; character?: number } } }>>>();
const pendingInlayHints = new Map<string, PendingReq<ExtInlayHintItem[]>>();
const diagnosticsByPath = new Map<string, HostDiagnosticItem[]>();
const decorationsByPath = new Map<string, Map<string, ExtDecorationBatch>>();
const registeredHostCommands = new Set<string>();

const setExtDecorationsEffect = StateEffect.define<DecorationSet>();
const setExtInlayHintsEffect = StateEffect.define<DecorationSet>();

const extDecorationsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(val, tr) {
    for (const e of tr.effects) {
      if (e.is(setExtDecorationsEffect)) return e.value;
    }
    return val.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

const extInlayHintsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(val, tr) {
    for (const e of tr.effects) {
      if (e.is(setExtInlayHintsEffect)) return e.value;
    }
    return val.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

class InlineGhostWidget extends WidgetType {
  constructor(private readonly text: string, private readonly color?: string, private readonly isHint = false) {
    super();
  }
  eq(other: InlineGhostWidget): boolean {
    return other.text === this.text && other.color === this.color && other.isHint === this.isHint;
  }
  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.textContent = this.text;
    span.style.color = this.color || "rgba(148, 163, 184, 0.58)";
    span.style.fontSize = this.isHint ? "11px" : "11.5px";
    span.style.marginLeft = this.isHint ? "2px" : "12px";
    span.style.marginRight = this.isHint ? "2px" : "0";
    span.style.pointerEvents = "none";
    span.style.userSelect = "none";
    if (this.isHint) {
      span.style.background = "rgba(148, 163, 184, 0.12)";
      span.style.padding = "0 4px";
      span.style.borderRadius = "3px";
    }
    return span;
  }
}

let listenerInitialized = false;
let hostHasActiveExtensions = false;

export function setHostHasActiveExtensions(active: boolean): void {
  hostHasActiveExtensions = active;
}

export function hasActiveCodeExtensions(): boolean {
  return hostHasActiveExtensions;
}

const pendingRafDecorations = new Map<string, number>();
let onHostUpdateCallback: (() => void) | null = null;
let onExtNotificationCallback: ((level: string, msg: string) => void) | null = null;
let onExtApplyEditsCallback: ((filePath: string, edits: HostEditItem[]) => void) | null = null;
let onExtPromptCallback: ((req: ExtPromptRequest) => void) | null = null;
let onExtMessageCallback: ((req: ExtMessageRequest) => void) | null = null;
let onExtTreeViewCallback: ((data: ExtTreeViewData) => void) | null = null;
let onExtTreeChildrenCallback: ((data: { viewId: string; parentNodeId: string; items: ExtTreeItemNode[] }) => void) | null = null;
let onExtWebviewCallback: ((panel: ExtWebviewPanelData) => void) | null = null;
let onExtWebviewPostMsgCallback: ((panelId: string, msg: unknown) => void) | null = null;
let onExtWebviewDisposeCallback: ((panelId: string) => void) | null = null;
let onExtStatusBarCallback: ((item: ExtStatusBarItem) => void) | null = null;
let onExtOutputCallback: ((ev: ExtOutputEvent) => void) | null = null;
let onExtProgressCallback: ((ev: ExtProgressEvent) => void) | null = null;
let onExtOpenFileCallback: ((filePath: string, line?: number) => void) | null = null;
let onExtTerminalSendCallback: ((name: string, text: string) => void) | null = null;
let onDebugEventCallback: ((ev: DebugEventPayload) => void) | null = null;
let onRemoteStatusCallback: ((st: RemoteStatusPayload) => void) | null = null;
let onRemoteDirCallback: ((dir: RemoteDirPayload) => void) | null = null;
let onRemoteFileCallback: ((res: { path: string; content: string; error?: string }) => void) | null = null;

export function setOnExtHostUpdate(cb: () => void): void {
  onHostUpdateCallback = cb;
}

export function setOnExtNotification(cb: (level: string, msg: string) => void): void {
  onExtNotificationCallback = cb;
}

export function setOnExtApplyEdits(cb: (filePath: string, edits: HostEditItem[]) => void): void {
  onExtApplyEditsCallback = cb;
}

export function setOnExtPrompt(cb: (req: ExtPromptRequest) => void): void {
  onExtPromptCallback = cb;
}

export function setOnExtTreeView(cb: (data: ExtTreeViewData) => void): void {
  onExtTreeViewCallback = cb;
}

export function setOnExtWebview(cb: (panel: ExtWebviewPanelData) => void): void {
  onExtWebviewCallback = cb;
}

export function setOnExtMessage(cb: (req: ExtMessageRequest) => void): void {
  onExtMessageCallback = cb;
}

export function setOnExtTreeChildren(cb: (data: { viewId: string; parentNodeId: string; items: ExtTreeItemNode[] }) => void): void {
  onExtTreeChildrenCallback = cb;
}

export function setOnExtWebviewPostMsg(cb: (panelId: string, msg: unknown) => void): void {
  onExtWebviewPostMsgCallback = cb;
}

export function setOnExtWebviewDispose(cb: (panelId: string) => void): void {
  onExtWebviewDisposeCallback = cb;
}

export function setOnExtStatusBar(cb: (item: ExtStatusBarItem) => void): void {
  onExtStatusBarCallback = cb;
}

export function setOnExtOutput(cb: (ev: ExtOutputEvent) => void): void {
  onExtOutputCallback = cb;
}

export function setOnExtProgress(cb: (ev: ExtProgressEvent) => void): void {
  onExtProgressCallback = cb;
}

export function setOnExtOpenFile(cb: (filePath: string, line?: number) => void): void {
  onExtOpenFileCallback = cb;
}

export function setOnExtTerminalSend(cb: (name: string, text: string) => void): void {
  onExtTerminalSendCallback = cb;
}

export function respondExtMessage(reqId: string, index: number | undefined): void {
  void sendNodeExtensionHost({ type: "message-response", reqId, index }).catch(() => {});
}

export function expandExtTreeNode(viewId: string, nodeId: string): void {
  void sendNodeExtensionHost({ type: "tree-expand", viewId, nodeId }).catch(() => {});
}

export function postMessageToExtWebview(panelId: string, data: unknown): void {
  void sendNodeExtensionHost({ type: "webview-message", panelId, data }).catch(() => {});
}

/**
 * Injects VS Code's `acquireVsCodeApi()` bridge into extension webview HTML so
 * interactive panels (Thunder Client, GitLens, previews) talk bidirectionally over postMessage.
 */
export function wrapWebviewHtml(panelId: string, html: string): string {
  const shim = `<script>(function(){
    if (window.acquireVsCodeApi) return;
    let _state = undefined;
    window.acquireVsCodeApi = function() {
      return {
        postMessage: function(msg) { window.parent.postMessage({ __mcodeWebview: true, panelId: ${JSON.stringify(panelId)}, data: msg }, "*"); },
        getState: function() { return _state; },
        setState: function(s) { _state = s; return s; }
      };
    };
    window.addEventListener("message", function(ev) {
      if (ev.data && ev.data.__mcodeToWebview && ev.data.panelId === ${JSON.stringify(panelId)}) {
        window.dispatchEvent(new MessageEvent("message", { data: ev.data.msg }));
      }
    });
  })();</script>`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}${shim}`);
  }
  return `${shim}${html}`;
}

export function setOnDebugEvent(cb: (ev: DebugEventPayload) => void): void {
  onDebugEventCallback = cb;
}

export function setOnRemoteStatus(cb: (st: RemoteStatusPayload) => void): void {
  onRemoteStatusCallback = cb;
}

export function setOnRemoteDir(cb: (dir: RemoteDirPayload) => void): void {
  onRemoteDirCallback = cb;
}

export function setOnRemoteFile(cb: (res: { path: string; content: string; error?: string }) => void): void {
  onRemoteFileCallback = cb;
}

export function startDebugSession(config: Record<string, unknown>): void {
  void sendNodeExtensionHost({ type: "debug-start", config }).catch(() => {});
}

export function stopDebugSession(): void {
  void sendNodeExtensionHost({ type: "debug-stop" }).catch(() => {});
}

export function sendDapAction(command: string, args: Record<string, unknown> = {}): void {
  const reqId = `dap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  void sendNodeExtensionHost({ type: "debug-dap", reqId, command, args }).catch(() => {});
}

export function syncFileBreakpoints(filePath: string, lines: number[]): void {
  void sendNodeExtensionHost({ type: "debug-set-breakpoints", filePath, lines }).catch(() => {});
}

export function connectRemoteHost(mode: "local" | "wsl" | "ssh", target: string): void {
  void sendNodeExtensionHost({ type: "remote-connect", mode, target }).catch(() => {});
}

export function listRemoteDir(dir: string): void {
  void sendNodeExtensionHost({ type: "remote-list-dir", dir }).catch(() => {});
}

export function readRemoteFile(path: string): void {
  void sendNodeExtensionHost({ type: "remote-read-file", path }).catch(() => {});
}

export function respondExtPrompt(reqId: string, value: unknown): void {
  void sendNodeExtensionHost({ type: "prompt-response", reqId, value }).catch(() => {});
}

function applyHostEditsToEditor(filePath: string, edits: HostEditItem[]): void {
  if (!filePath || edits.length === 0) return;
  if (onExtApplyEditsCallback) {
    onExtApplyEditsCallback(filePath, edits);
    return;
  }
  const view = getRegisteredEditorView(filePath);
  if (!view) return;
  const doc = view.state.doc;
  const changes = edits
    .map((e) => {
      const sl = Math.max(1, Math.min((e.range?.start?.line ?? 0) + 1, doc.lines));
      const el = Math.max(1, Math.min((e.range?.end?.line ?? 0) + 1, doc.lines));
      const sLine = doc.line(sl);
      const eLine = doc.line(el);
      const from = Math.min(sLine.from + (e.range?.start?.character ?? 0), sLine.to);
      const to = Math.min(eLine.from + (e.range?.end?.character ?? 0), eLine.to);
      return { from, to, insert: e.newText ?? "" };
    })
    .sort((a, b) => b.from - a.from);
  view.dispatch({ changes });
}

export function requestExtFormat(filePath: string, tabSize = 2): void {
  const reqId = `fmt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  void sendNodeExtensionHost({
    type: "provide-formatting",
    reqId,
    path: filePath,
    tabSize,
  }).catch(() => {});
}

function rebuildDecorationsForFile(filePath: string): void {
  if (pendingRafDecorations.has(filePath)) return;
  const rafId = window.requestAnimationFrame(() => {
    pendingRafDecorations.delete(filePath);
    const view = getRegisteredEditorView(filePath);
    if (!view) return;
    const batches = decorationsByPath.get(filePath);
    if (!batches || batches.size === 0) {
      view.dispatch({ effects: setExtDecorationsEffect.of(Decoration.none) });
      return;
    }
    const doc = view.state.doc;
    const ops: Array<{ from: number; to: number; deco: Decoration }> = [];
    for (const batch of batches.values()) {
      const baseStyleParts: string[] = [];
      if (batch.options?.backgroundColor) baseStyleParts.push(`background:${batch.options.backgroundColor}`);
      if (batch.options?.color) baseStyleParts.push(`color:${batch.options.color}`);
      if (batch.options?.border) baseStyleParts.push(`border:${batch.options.border}`);
      const baseStyle = baseStyleParts.join(";");

      for (const item of batch.items) {
        const sLine = Math.max(1, Math.min((item.range?.start?.line ?? 0) + 1, doc.lines));
        const eLine = Math.max(1, Math.min((item.range?.end?.line ?? sLine - 1) + 1, doc.lines));
        const sObj = doc.line(sLine);
        const eObj = doc.line(eLine);
        const from = Math.min(sObj.to, sObj.from + (item.range?.start?.character ?? 0));
        const to = Math.max(from, Math.min(eObj.to, eObj.from + (item.range?.end?.character ?? 0)));
        if (baseStyle && to > from) {
          ops.push({ from, to, deco: Decoration.mark({ attributes: { style: baseStyle, title: item.hoverMessage || "" } }) });
        }
        const afterText = item.renderOptions?.after?.contentText || batch.options?.after?.contentText;
        if (afterText) {
          ops.push({
            from: eObj.to,
            to: eObj.to,
            deco: Decoration.widget({
              widget: new InlineGhostWidget(afterText, item.renderOptions?.after?.color || batch.options?.after?.color),
              side: 1,
            }),
          });
        }
      }
    }
    ops.sort((a, b) => a.from - b.from || a.to - b.to);
    const builder = new RangeSetBuilder<Decoration>();
    for (const op of ops) {
      try { builder.add(op.from, op.to, op.deco); } catch {}
    }
    view.dispatch({ effects: setExtDecorationsEffect.of(builder.finish()) });
  });
  pendingRafDecorations.set(filePath, rafId);
}

export function ensureExtHostListener(): void {
  if (listenerInitialized) return;
  listenerInitialized = true;

  // Handle RSCode `Blocking` MainThread RPC calls from Rust (`MainThreadClipboard`, etc.)
  void listenExtHostRpc(async ({ req, rpcId, method, args }) => {
    try {
      if (rpcId === "MainThreadClipboard" && method === "$readText") {
        const text = await navigator.clipboard.readText().catch(() => "");
        await replyExtHostRpc(req, text);
      } else if (rpcId === "MainThreadClipboard" && method === "$writeText") {
        await navigator.clipboard.writeText(String(args?.[0] ?? "")).catch(() => {});
        await replyExtHostRpc(req, null);
      } else if (rpcId === "MainThreadDocuments" && method === "$tryOpenDocument") {
        const p = String(args?.[0] ?? "");
        if (p) onExtOpenFileCallback?.(p);
        await replyExtHostRpc(req, true);
      } else {
        await replyExtHostRpc(req, null);
      }
    } catch (err) {
      await replyExtHostRpc(req, null, err instanceof Error ? err.message : String(err));
    }
  });

  // Listen to postMessage emitted by sandboxed extension webview iframes
  window.addEventListener("message", (ev) => {
    if (ev.data && ev.data.__mcodeWebview && typeof ev.data.panelId === "string") {
      postMessageToExtWebview(ev.data.panelId, ev.data.data);
    }
  });

  void listenExtHostMessages(({ line }) => {
    try {
      const msg = JSON.parse(line) as { type: string; payload: Record<string, unknown> };
      if (msg.type === "completions-result") {
        const reqId = String(msg.payload.reqId ?? "");
        const resolver = pendingCompletions.get(reqId);
        if (resolver) {
          pendingCompletions.delete(reqId);
          resolver.resolve(
            (msg.payload.items as { label: string; detail?: string; insertText?: string; documentation?: string }[]) ?? []
          );
        }
      } else if (msg.type === "hover-result") {
        const reqId = String(msg.payload.reqId ?? "");
        const resolver = pendingHovers.get(reqId);
        if (resolver) {
          pendingHovers.delete(reqId);
          resolver.resolve((msg.payload.contents as string[]) ?? []);
        }
      } else if (msg.type === "definition-result") {
        const reqId = String(msg.payload.reqId ?? "");
        const resolver = pendingDefinitions.get(reqId);
        if (resolver) {
          pendingDefinitions.delete(reqId);
          resolver.resolve(
            (msg.payload.locations as Array<{ path: string; range?: { start?: { line?: number; character?: number } } }>) ?? []
          );
        }
      } else if (msg.type === "inlay-hints-result") {
        const reqId = String(msg.payload.reqId ?? "");
        const resolver = pendingInlayHints.get(reqId);
        if (resolver) {
          pendingInlayHints.delete(reqId);
          resolver.resolve((msg.payload.hints as ExtInlayHintItem[]) ?? []);
        }
      } else if (msg.type === "diagnostics") {
        const uri = String(msg.payload.uri ?? "");
        if (msg.payload.clear) {
          diagnosticsByPath.delete(uri);
        } else if (uri) {
          diagnosticsByPath.set(uri, (msg.payload.diagnostics as HostDiagnosticItem[]) ?? []);
        }
        onHostUpdateCallback?.();
      } else if (msg.type === "editor-decorations") {
        const batch = msg.payload as unknown as ExtDecorationBatch;
        if (batch.uri && batch.key) {
          if (!decorationsByPath.has(batch.uri)) decorationsByPath.set(batch.uri, new Map());
          decorationsByPath.get(batch.uri)!.set(batch.key, batch);
          rebuildDecorationsForFile(batch.uri);
        }
      } else if (msg.type === "editor-decorations-dispose") {
        const key = String(msg.payload.key ?? "");
        for (const [fp, map] of decorationsByPath.entries()) {
          if (map.delete(key)) rebuildDecorationsForFile(fp);
        }
      } else if (msg.type === "command-registered") {
        registeredHostCommands.add(String(msg.payload.id ?? ""));
        onHostUpdateCallback?.();
      } else if (msg.type === "apply-edits" || msg.type === "formatting-result") {
        const uri = String(msg.payload.uri ?? msg.payload.path ?? "");
        const edits = (msg.payload.edits as HostEditItem[]) ?? [];
        applyHostEditsToEditor(uri, edits);
      } else if (msg.type === "notification") {
        const level = String(msg.payload.level ?? "info");
        const text = String(msg.payload.msg ?? "");
        if (text) onExtNotificationCallback?.(level, text);
      } else if (msg.type === "message-request") {
        onExtMessageCallback?.(msg.payload as unknown as ExtMessageRequest);
      } else if (msg.type === "prompt-request") {
        onExtPromptCallback?.(msg.payload as unknown as ExtPromptRequest);
      } else if (msg.type === "tree-view-data") {
        onExtTreeViewCallback?.(msg.payload as unknown as ExtTreeViewData);
      } else if (msg.type === "tree-view-children") {
        onExtTreeChildrenCallback?.(msg.payload as unknown as { viewId: string; parentNodeId: string; items: ExtTreeItemNode[] });
      } else if (msg.type === "webview-html") {
        onExtWebviewCallback?.(msg.payload as unknown as ExtWebviewPanelData);
      } else if (msg.type === "webview-post-message") {
        onExtWebviewPostMsgCallback?.(String(msg.payload.panelId ?? ""), msg.payload.msg);
      } else if (msg.type === "webview-dispose") {
        onExtWebviewDisposeCallback?.(String(msg.payload.panelId ?? ""));
      } else if (msg.type === "status-bar-item") {
        onExtStatusBarCallback?.(msg.payload as unknown as ExtStatusBarItem);
      } else if (msg.type === "output") {
        onExtOutputCallback?.(msg.payload as unknown as ExtOutputEvent);
      } else if (msg.type === "progress-start") {
        onExtProgressCallback?.({ id: String(msg.payload.id ?? ""), title: String(msg.payload.title ?? "Working…") });
      } else if (msg.type === "progress-update") {
        onExtProgressCallback?.({ id: String(msg.payload.id ?? ""), title: String(msg.payload.title ?? ""), message: String(msg.payload.message ?? "") });
      } else if (msg.type === "progress-end") {
        onExtProgressCallback?.({ id: String(msg.payload.id ?? ""), done: true });
      } else if (msg.type === "open-file") {
        const fp = String(msg.payload.path ?? "");
        if (fp) onExtOpenFileCallback?.(fp);
      } else if (msg.type === "clipboard-write") {
        void navigator.clipboard.writeText(String(msg.payload.text ?? "")).catch(() => {});
      } else if (msg.type === "terminal-send") {
        onExtTerminalSendCallback?.(String(msg.payload.name ?? "Extension"), String(msg.payload.text ?? ""));
      } else if (msg.type === "debug-session-started") {
        onDebugEventCallback?.({
          kind: "session-started",
          sessionId: String(msg.payload.sessionId ?? ""),
          name: String(msg.payload.name ?? "Debug"),
          type: String(msg.payload.type ?? ""),
        });
      } else if (msg.type === "debug-session-ended") {
        onDebugEventCallback?.({
          kind: "session-ended",
          sessionId: String(msg.payload.sessionId ?? ""),
        });
      } else if (msg.type === "debug-output") {
        onDebugEventCallback?.({
          kind: "output",
          sessionId: String(msg.payload.sessionId ?? ""),
          category: String(msg.payload.category ?? "console"),
          output: String(msg.payload.output ?? ""),
        });
      } else if (msg.type === "debug-event") {
        onDebugEventCallback?.({
          kind: "dap-event",
          sessionId: String(msg.payload.sessionId ?? ""),
          event: String(msg.payload.event ?? ""),
          body: (msg.payload.body as Record<string, unknown>) ?? {},
        });
      } else if (msg.type === "debug-dap-response") {
        onDebugEventCallback?.({
          kind: "dap-response",
          sessionId: String(msg.payload.sessionId ?? ""),
          command: String(msg.payload.command ?? ""),
          body: (msg.payload.body as Record<string, unknown>) ?? {},
        });
      } else if (msg.type === "remote-status") {
        onRemoteStatusCallback?.(msg.payload as unknown as RemoteStatusPayload);
      } else if (msg.type === "remote-dir-result") {
        onRemoteDirCallback?.(msg.payload as unknown as RemoteDirPayload);
      } else if (msg.type === "remote-file-result") {
        onRemoteFileCallback?.(msg.payload as { path: string; content: string; error?: string });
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
        borderRight: "1px solid var(--line)",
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
      normalizeColor(colors["menu.background"]) ??
      normalizeColor(colors["editorWidget.background"]) ??
      normalizeColor(colors["sideBar.background"]) ??
      normalizeColor(colors["tab.inactiveBackground"]) ??
      bg,
    surfaceElevated:
      normalizeColor(colors["menu.background"]) ??
      normalizeColor(colors["editorWidget.background"]) ??
      normalizeColor(colors["sideBar.background"]) ??
      bg,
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
    tokenColors,
  };
}

export async function loadInstalledPluginsIntoRegistry(
  extensions: InstalledExtension[]
): Promise<PluginRegistrySnapshot> {
  ensureExtHostListener();
  const themes: LoadedVsCodeTheme[] = [];
  const iconThemes: LoadedIconTheme[] = [];
  const grammars: LoadedTextMateGrammar[] = [];
  const snippets: LoadedSnippet[] = [];
  const commands: ExtensionCommandItem[] = [];
  const languageByExt: Record<string, string> = {};

  for (const ext of extensions) {
    // Respect RSCode-style enable/disable toggle without uninstalling
    if (ext.enabled === false) continue;
    const contributes = (ext.manifest.contributes as Record<string, unknown> | undefined) ?? {};

    // 1. Color themes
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

    // 2. File Icon Themes (material-icon-theme, vscode-icons, etc.)
    const iconThemeDefs =
      (contributes.iconThemes as Array<{ id?: string; label?: string; path?: string }>) ?? [];
    for (const it of iconThemeDefs) {
      if (!it.path) continue;
      try {
        const raw = await readExtensionFile(ext.dir, it.path.replace(/^\.\//, ""));
        const json = JSON.parse(stripJsonComments(raw)) as Record<string, unknown>;
        const normPath = it.path.replace(/^\.\//, "").replace(/\\/g, "/");
        const lastSlash = normPath.lastIndexOf("/");
        const baseRelDir = lastSlash >= 0 ? normPath.slice(0, lastSlash) : "";
        const label = it.label || it.id || ext.id;
        iconThemes.push({
          id: `${ext.id}::${it.id || label}`,
          extensionId: ext.id,
          label,
          extensionDir: ext.dir,
          baseRelDir,
          iconDefinitions: (json.iconDefinitions as Record<string, { iconPath?: string }>) ?? {},
          fileExtensions: (json.fileExtensions as Record<string, string>) ?? {},
          fileNames: (json.fileNames as Record<string, string>) ?? {},
          folderNames: (json.folderNames as Record<string, string>) ?? {},
          folderNamesExpanded: (json.folderNamesExpanded as Record<string, string>) ?? {},
          defaultFile: typeof json.file === "string" ? json.file : undefined,
          defaultFolder: typeof json.folder === "string" ? json.folder : undefined,
          defaultFolderExpanded:
            typeof json.folderExpanded === "string" ? json.folderExpanded : undefined,
        });
      } catch {
        // Ignore unreadable icon theme
      }
    }

    // 3. Language associations
    const langDefs =
      (contributes.languages as Array<{ id?: string; extensions?: string[] }>) ?? [];
    for (const l of langDefs) {
      if (!l.id || !Array.isArray(l.extensions)) continue;
      for (const e of l.extensions) {
        languageByExt[e.toLowerCase()] = l.id;
      }
    }

    // 3b. TextMate grammars (.tmLanguage.json / .tmLanguage)
    const grammarDefs =
      (contributes.grammars as Array<{
        language?: string;
        scopeName?: string;
        path?: string;
        embeddedLanguages?: Record<string, string>;
        injectTo?: string[];
      }>) ?? [];
    for (const g of grammarDefs) {
      if (!g.scopeName || !g.path) continue;
      grammars.push({
        language: g.language || "",
        scopeName: g.scopeName,
        extensionDir: ext.dir,
        path: g.path.replace(/^\.\//, ""),
        embeddedLanguages: g.embeddedLanguages,
        injectTo: g.injectTo,
      });
    }

    // 4. Snippets
    const snipDefs =
      (contributes.snippets as Array<{ language?: string; path?: string }>) ?? [];
    for (const s of snipDefs) {
      if (!s.path) continue;
      try {
        const raw = await readExtensionFile(ext.dir, s.path.replace(/^\.\//, ""));
        const json = JSON.parse(stripJsonComments(raw)) as Record<
          string,
          { prefix?: string | string[]; body?: string | string[]; description?: string }
        >;
        for (const [name, def] of Object.entries(json)) {
          const prefixes = Array.isArray(def.prefix) ? def.prefix : def.prefix ? [def.prefix] : [];
          const bodyStr = Array.isArray(def.body) ? def.body.join("\n") : def.body ?? "";
          const cleanApply = bodyStr.replace(/\$\{\d+:([^}]+)\}/g, "$1").replace(/\$\d+/g, "");
          for (const prefix of prefixes) {
            snippets.push({
              language: s.language || "*",
              completion: {
                label: prefix,
                detail: def.description || name,
                apply: cleanApply,
                type: "snippet",
              },
            });
          }
        }
      } catch {
        // Ignore invalid snippet file
      }
    }

    // 5. Commands
    const cmdDefs =
      (contributes.commands as Array<{ command?: string; title?: string }>) ?? [];
    for (const c of cmdDefs) {
      if (!c.command) continue;
      commands.push({
        id: c.command,
        title: c.title || c.command,
        extensionId: ext.id,
      });
    }
  }

  return { themes, iconThemes, grammars, snippets, commands, languageByExt };
}

const iconDataUrlCache = new Map<string, string | null>();

function cacheIcon(key: string, url: string | null) {
  // Large data URLs can outlive their theme even after the explorer closes.
  if (url && url.length > 32_768) return;
  if (iconDataUrlCache.size >= 128) {
    const oldest = iconDataUrlCache.keys().next();
    if (!oldest.done) iconDataUrlCache.delete(oldest.value);
  }
  iconDataUrlCache.set(key, url);
}

export async function resolveIconDataUrl(
  iconTheme: LoadedIconTheme | null,
  name: string,
  isDir: boolean,
  isExpanded: boolean
): Promise<string | null> {
  if (!iconTheme) return null;
  const lower = name.toLowerCase();
  let defId: string | undefined;
  if (isDir) {
    defId =
      (isExpanded ? iconTheme.folderNamesExpanded[lower] : undefined) ??
      iconTheme.folderNames[lower] ??
      (isExpanded ? iconTheme.defaultFolderExpanded : undefined) ??
      iconTheme.defaultFolder;
  } else {
    defId = iconTheme.fileNames[lower];
    if (!defId) {
      const parts = lower.split(".");
      for (let i = 1; i < parts.length; i++) {
        const extKey = parts.slice(i).join(".");
        if (iconTheme.fileExtensions[extKey]) {
          defId = iconTheme.fileExtensions[extKey];
          break;
        }
      }
    }
    if (!defId) defId = iconTheme.defaultFile;
  }
  if (!defId) return null;
  const iconPath = iconTheme.iconDefinitions[defId]?.iconPath;
  if (!iconPath) return null;
  const rel = [iconTheme.baseRelDir, iconPath.replace(/^\.\//, "")]
    .filter(Boolean)
    .join("/")
    .replace(/\\/g, "/");
  const cacheKey = `${iconTheme.extensionDir}::${rel}`;
  if (iconDataUrlCache.has(cacheKey)) {
    return iconDataUrlCache.get(cacheKey) ?? null;
  }
  try {
    const lowerRel = rel.toLowerCase();
    if (lowerRel.endsWith(".svg")) {
      const svg = await readExtensionFile(iconTheme.extensionDir, rel);
      const url = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
      cacheIcon(cacheKey, url);
      return url;
    }
    if (lowerRel.endsWith(".png") || lowerRel.endsWith(".webp") || lowerRel.endsWith(".gif")) {
      const b64 = await readExtensionFileBase64(iconTheme.extensionDir, rel);
      const mime = lowerRel.endsWith(".png") ? "image/png" : lowerRel.endsWith(".webp") ? "image/webp" : "image/gif";
      const url = `data:${mime};base64,${b64}`;
      cacheIcon(cacheKey, url);
      return url;
    }
  } catch {
    // Ignore missing icon
  }
  cacheIcon(cacheKey, null);
  return null;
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
    // Zero-IPC fast path when no JS code extensions are active
    if (!ecoMode && hostHasActiveExtensions) {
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
    if (ecoMode || !hostHasActiveExtensions) return null;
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
        dom.style.border = "1px solid var(--line)";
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

  const extHostKeymap = keymap.of([
    {
      key: "F12",
      preventDefault: true,
      run: (view) => {
        if (ecoMode || !hostHasActiveExtensions) return false;
        const pos = view.state.selection.main.head;
        const lineObj = view.state.doc.lineAt(pos);
        const reqId = `def-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const p = new Promise<Array<{ path: string; range?: { start?: { line?: number; character?: number } } }>>((resolve) => {
          pendingDefinitions.set(reqId, { resolve });
          setTimeout(() => { if (pendingDefinitions.delete(reqId)) resolve([]); }, 600);
        });
        void sendNodeExtensionHost({
          type: "provide-definition",
          reqId,
          path: filePath,
          position: { line: lineObj.number - 1, character: pos - lineObj.from },
        }).catch(() => pendingDefinitions.delete(reqId));
        void p.then((locs) => {
          if (locs[0]?.path) {
            onExtOpenFileCallback?.(locs[0].path, (locs[0].range?.start?.line ?? 0) + 1);
          }
        });
        return true;
      },
    },
    {
      key: "F2",
      preventDefault: true,
      run: (view) => {
        if (ecoMode || !hostHasActiveExtensions) return false;
        const pos = view.state.selection.main.head;
        const lineObj = view.state.doc.lineAt(pos);
        const nextName = window.prompt("Rename symbol to:");
        if (!nextName?.trim()) return true;
        void sendNodeExtensionHost({
          type: "provide-rename",
          reqId: `ren-${Date.now()}`,
          path: filePath,
          position: { line: lineObj.number - 1, character: pos - lineObj.from },
          newName: nextName.trim(),
        }).catch(() => {});
        return true;
      },
    },
  ]);

  return [
    autocompletion({ override: [completionSource] }),
    extHostHover,
    extHostLinter,
    extDecorationsField,
    extInlayHintsField,
    extHostKeymap,
  ];
}
