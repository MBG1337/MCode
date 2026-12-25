// MCode Extension Host — RSCode-inspired dual-runtime host (Bun preferred, Node.js fallback)
// Communicates with the Rust host over `VSCODE_EXTHOST_IPC_HOOK` (Windows named pipe / Unix socket)
// using PersistentProtocol 13-byte binary frames and typed MainThread*/ExtHost* RPC envelopes.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import crypto from "node:crypto";
import readline from "node:readline";
import Module from "node:module";
import { spawn } from "node:child_process";

const workspacePath = process.argv[2] || process.cwd();
const extensionsRoot = process.argv[3] || "";
const ipcHook = process.env.VSCODE_EXTHOST_IPC_HOOK || "";
const runtimeName = process.env.MCODE_EXTHOST_RUNTIME || (typeof Bun !== "undefined" ? "bun" : "node");

// === PersistentProtocol 13-byte Frame Constants (matches exthost/src/frame.rs) ===
const FRAME_HEADER_LEN = 13;
const FrameType = {
  Uninitialized: 0,
  Regular: 1,
  Control: 2,
  Ack: 3,
  Disconnect: 5,
  ReplayRequest: 6,
  Pause: 7,
  Resume: 8,
  KeepAlive: 9,
};

const RpcMsgType = {
  RequestJSONArgs: 1,
  RequestJSONArgsWithCancellation: 2,
  RequestMixedArgs: 3,
  RequestMixedArgsWithCancellation: 4,
  Acknowledged: 5,
  Cancel: 6,
  ReplyOKEmpty: 7,
  ReplyOKVSBuffer: 8,
  ReplyOKJSON: 9,
  ReplyOKJSONWithBuffers: 10,
  ReplyErrError: 11,
  ReplyErrEmpty: 12,
};

// === Extension Host Registries ===
const registeredCommands = new Map();
const contextValues = new Map();
const providerLists = {
  completion: [],
  hover: [],
  signatureHelp: [],
  definition: [],
  typeDefinition: [],
  implementation: [],
  references: [],
  documentHighlight: [],
  documentSymbol: [],
  workspaceSymbol: [],
  codeAction: [],
  codeLens: [],
  formatting: [],
  rangeFormatting: [],
  onTypeFormatting: [],
  rename: [],
  foldingRange: [],
  documentLink: [],
  color: [],
  inlayHints: [],
  semanticTokens: [],
  callHierarchy: [],
  typeHierarchy: [],
};

const diagnosticCollections = new Map();
const treeDataProviders = new Map(); // viewId -> { provider, nodesById, nextNodeId }
const webviewProviders = new Map();
const webviewPanels = new Map();
const customEditorProviders = new Map();
const statusBarItems = new Map();
const outputChannels = new Map();
const decorationTypes = new Map();
const activeDecorationsByEditor = new Map(); // `${editorPath}::${decoKey}` -> DecorationOptions[]
const fsProviders = new Map();
const textDocContentProviders = new Map();
const remoteAuthorityResolvers = new Map();
const taskProviders = [];
const scmInstances = new Map();
const authProviders = new Map();
const fileDecorationProviders = [];
const terminals = new Map();

const pendingPrompts = new Map();
const pendingMessageChoices = new Map();
const pendingRpcReplies = new Map();
const openDocuments = new Map();
const catalogExtensions = new Map(); // id -> { id, dir, manifest, hasCode, activationEvents }
const loadedExtensions = new Map(); // id -> { mod, context, manifest, exports }

const debugConfigProviders = new Map();
const debugAdapterFactories = new Map();
const debugTrackerFactories = new Map();
const debugSessions = new Map();
let activeDebugSession = undefined;
let activeBreakpoints = [];
let isWorkspaceTrusted = true;
let configCache = {};
let remoteState = { mode: "local", remoteName: undefined, authority: undefined, target: "" };

const didOpenListeners = [];
const didChangeListeners = [];
const didSaveListeners = [];
const didCloseListeners = [];
const willSaveListeners = [];
const didChangeConfigListeners = [];
const didChangeWorkspaceFoldersListeners = [];
const activeEditorListeners = [];
const visibleEditorsListeners = [];
const selectionChangeListeners = [];
const visibleRangesListeners = [];
const didChangeDiagnosticsListeners = [];
const didOpenTerminalListeners = [];
const didCloseTerminalListeners = [];
const didChangeActiveTerminalListeners = [];
const didCreateFilesListeners = [];
const didRenameFilesListeners = [];
const didDeleteFilesListeners = [];
const fileWatcherListeners = [];

let activeEditorPath = null;
let activeSelection = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
let nextFrameId = 1;
let lastRxFrameId = 0;
let nextRpcReqId = 1;
let nextIdCounter = 1;
let ipcSocket = null;
const machineId = crypto.createHash("sha256").update(`${os.hostname()}-${os.userInfo().username}`).digest("hex");
const sessionId = crypto.randomUUID();

// === Transport: Named Pipe / Unix Socket with 13-byte framing (fallback to stdio) ===
function encodeFrame(frameType, id, ack, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf || "", "utf8");
  const out = Buffer.allocUnsafe(FRAME_HEADER_LEN + payload.length);
  out.writeUInt8(frameType, 0);
  out.writeUInt32BE(id >>> 0, 1);
  out.writeUInt32BE(ack >>> 0, 5);
  out.writeUInt32BE(payload.length >>> 0, 9);
  if (payload.length > 0) payload.copy(out, FRAME_HEADER_LEN);
  return out;
}

function sendFrame(frameType, payloadBuf) {
  if (ipcSocket && !ipcSocket.destroyed) {
    const id = frameType === FrameType.Regular || frameType === FrameType.Control ? nextFrameId++ : 0;
    ipcSocket.write(encodeFrame(frameType, id, lastRxFrameId, payloadBuf));
    return true;
  }
  return false;
}

function emit(type, payload) {
  const line = JSON.stringify({ type, payload });
  if (ipcSocket && !ipcSocket.destroyed) {
    sendFrame(FrameType.Regular, Buffer.from(line, "utf8"));
  } else {
    process.stdout.write(line + "\n");
  }
}

function encodeRpc(envelope) {
  const json = Buffer.from(JSON.stringify(envelope), "utf8");
  const out = Buffer.allocUnsafe(5 + json.length);
  out.writeUInt8(envelope.msgType, 0);
  out.writeUInt32BE(envelope.req >>> 0, 1);
  json.copy(out, 5);
  return out;
}

function callMainThread(rpcId, method, args = [], timeoutMs = 6000) {
  if (!ipcSocket || ipcSocket.destroyed) {
    return Promise.resolve(undefined);
  }
  const req = nextRpcReqId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (pendingRpcReplies.delete(req)) {
        reject(new Error(`RPC timeout: ${rpcId}.${method}`));
      }
    }, timeoutMs);
    pendingRpcReplies.set(req, {
      resolve: (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });
    sendFrame(
      FrameType.Regular,
      encodeRpc({
        msgType: RpcMsgType.RequestJSONArgs,
        req,
        rpcId,
        method,
        args,
      })
    );
  });
}

function sendRpcReply(req, res, err) {
  if (!ipcSocket || ipcSocket.destroyed) return;
  const env = err
    ? { msgType: RpcMsgType.ReplyErrError, req, err: { name: "Error", message: err?.message || String(err) } }
    : res === undefined || res === null
    ? { msgType: RpcMsgType.ReplyOKEmpty, req }
    : { msgType: RpcMsgType.ReplyOKJSON, req, res };
  sendFrame(FrameType.Regular, encodeRpc(env));
}

// === Core VS Code Classes & Helpers ===
class EventEmitter {
  constructor() {
    this.listeners = [];
    this.event = (fn, thisArgs, disposables) => {
      const bound = thisArgs ? fn.bind(thisArgs) : fn;
      this.listeners.push(bound);
      const d = {
        dispose: () => {
          const idx = this.listeners.indexOf(bound);
          if (idx >= 0) this.listeners.splice(idx, 1);
        },
      };
      if (Array.isArray(disposables)) disposables.push(d);
      return d;
    };
  }
  fire(data) {
    for (const l of [...this.listeners]) {
      try {
        l(data);
      } catch (err) {
        emit("host-error", { error: err?.message || String(err) });
      }
    }
  }
  dispose() {
    this.listeners = [];
  }
}

class CancellationTokenSource {
  constructor() {
    this._emitter = new EventEmitter();
    this.token = {
      isCancellationRequested: false,
      onCancellationRequested: this._emitter.event,
    };
  }
  cancel() {
    if (!this.token.isCancellationRequested) {
      this.token.isCancellationRequested = true;
      this._emitter.fire(undefined);
    }
  }
  dispose() {
    this._emitter.dispose();
  }
}

class Disposable {
  constructor(callOnDispose) {
    this._call = callOnDispose;
  }
  static from(...items) {
    return new Disposable(() => {
      for (const d of items) {
        try {
          d?.dispose?.();
        } catch {}
      }
    });
  }
  dispose() {
    const fn = this._call;
    this._call = undefined;
    if (typeof fn === "function") fn();
  }
}

function makeUri(input, scheme = "file", authority = "", query = "", fragment = "") {
  const raw = String(input || "");
  const normalized = raw.replace(/\\/g, "/");
  const uriPath = scheme === "file" && !normalized.startsWith("/") ? `/${normalized}` : normalized;
  const fsPath = scheme === "file" ? (raw.includes("/") && process.platform === "win32" ? raw.replace(/\//g, "\\") : raw) : uriPath;
  const uri = {
    scheme,
    authority,
    path: uriPath,
    fsPath,
    query,
    fragment,
    with(change = {}) {
      return makeUri(
        change.path !== undefined ? change.path : this.path,
        change.scheme !== undefined ? change.scheme : this.scheme,
        change.authority !== undefined ? change.authority : this.authority,
        change.query !== undefined ? change.query : this.query,
        change.fragment !== undefined ? change.fragment : this.fragment
      );
    },
    toJSON() {
      return { $mid: 1, scheme: this.scheme, authority: this.authority, path: this.path, fsPath: this.fsPath, query: this.query, fragment: this.fragment };
    },
    toString(skipEncoding) {
      if (this.scheme === "file") {
        const p = this.path.startsWith("/") ? this.path : `/${this.path}`;
        const q = this.query ? `?${this.query}` : "";
        const f = this.fragment ? `#${this.fragment}` : "";
        return `file://${this.authority}${skipEncoding ? p : p}${q}${f}`;
      }
      const q = this.query ? `?${this.query}` : "";
      const f = this.fragment ? `#${this.fragment}` : "";
      return `${this.scheme}://${this.authority}${this.path}${q}${f}`;
    },
  };
  return uri;
}

function parseUri(raw) {
  const s = String(raw || "");
  if (!s) return makeUri("");
  const match = s.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/);
  if (match) {
    const [, scheme, authority, p, query = "", fragment = ""] = match;
    const decodedPath = (() => {
      try { return decodeURIComponent(p); } catch { return p; }
    })();
    if (scheme === "file") {
      const clean = process.platform === "win32" && /^\/[a-zA-Z]:/.test(decodedPath) ? decodedPath.slice(1) : decodedPath;
      return makeUri(clean, "file", authority, query, fragment);
    }
    return makeUri(decodedPath, scheme, authority, query, fragment);
  }
  const colonIdx = s.indexOf(":");
  if (colonIdx > 1 && /^[a-zA-Z][a-zA-Z0-9+.-]*$/.test(s.slice(0, colonIdx)) && !(process.platform === "win32" && colonIdx === 1)) {
    return makeUri(s.slice(colonIdx + 1), s.slice(0, colonIdx));
  }
  return makeUri(s);
}

function joinUri(base, ...segments) {
  const scheme = base?.scheme || "file";
  const basePath = typeof base === "string" ? base : base?.fsPath || base?.path || "";
  if (scheme === "file") {
    return makeUri(path.join(basePath, ...segments), "file", base?.authority || "");
  }
  const joined = [basePath.replace(/\/+$/, ""), ...segments.map((s) => s.replace(/^\/+|\/+$/g, ""))].filter(Boolean).join("/");
  return makeUri(joined.startsWith("/") ? joined : `/${joined}`, scheme, base?.authority || "");
}

class Position {
  constructor(line, character) {
    this.line = Math.max(0, Number(line) || 0);
    this.character = Math.max(0, Number(character) || 0);
  }
  isBefore(other) {
    return this.line < other.line || (this.line === other.line && this.character < other.character);
  }
  isBeforeOrEqual(other) {
    return this.isBefore(other) || this.isEqual(other);
  }
  isAfter(other) {
    return !this.isBeforeOrEqual(other);
  }
  isAfterOrEqual(other) {
    return !this.isBefore(other);
  }
  isEqual(other) {
    return this.line === other.line && this.character === other.character;
  }
  compareTo(other) {
    if (this.line !== other.line) return this.line - other.line;
    return this.character - other.character;
  }
  translate(lineDelta = 0, charDelta = 0) {
    if (typeof lineDelta === "object") {
      return new Position(this.line + (lineDelta.lineDelta || 0), this.character + (lineDelta.characterDelta || 0));
    }
    return new Position(this.line + lineDelta, this.character + charDelta);
  }
  with(line = this.line, character = this.character) {
    if (typeof line === "object") {
      return new Position(line.line ?? this.line, line.character ?? this.character);
    }
    return new Position(line, character);
  }
}

class Range {
  constructor(a, b, c, d) {
    if (typeof a === "number") {
      const p1 = new Position(a, b);
      const p2 = new Position(c, d);
      if (p1.isAfter(p2)) {
        this.start = p2;
        this.end = p1;
      } else {
        this.start = p1;
        this.end = p2;
      }
    } else {
      const p1 = a instanceof Position ? a : new Position(a?.line, a?.character);
      const p2 = b instanceof Position ? b : new Position(b?.line, b?.character);
      if (p1.isAfter(p2)) {
        this.start = p2;
        this.end = p1;
      } else {
        this.start = p1;
        this.end = p2;
      }
    }
  }
  get isEmpty() {
    return this.start.isEqual(this.end);
  }
  get isSingleLine() {
    return this.start.line === this.end.line;
  }
  contains(posOrRange) {
    if (posOrRange?.start && posOrRange?.end) {
      return this.contains(posOrRange.start) && this.contains(posOrRange.end);
    }
    return posOrRange.isAfterOrEqual(this.start) && posOrRange.isBeforeOrEqual(this.end);
  }
  isEqual(other) {
    return this.start.isEqual(other.start) && this.end.isEqual(other.end);
  }
  intersection(other) {
    const start = this.start.isAfter(other.start) ? this.start : other.start;
    const end = this.end.isBefore(other.end) ? this.end : other.end;
    if (start.isAfter(end)) return undefined;
    return new Range(start, end);
  }
  union(other) {
    return new Range(
      this.start.isBefore(other.start) ? this.start : other.start,
      this.end.isAfter(other.end) ? this.end : other.end
    );
  }
  with(start = this.start, end = this.end) {
    if (typeof start === "object" && !("line" in start)) {
      return new Range(start.start ?? this.start, start.end ?? this.end);
    }
    return new Range(start, end);
  }
}

class Selection extends Range {
  constructor(a, b, c, d) {
    if (typeof a === "number") {
      super(a, b, c, d);
      this.anchor = new Position(a, b);
      this.active = new Position(c, d);
    } else {
      super(a, b);
      this.anchor = a instanceof Position ? a : new Position(a?.line, a?.character);
      this.active = b instanceof Position ? b : new Position(b?.line, b?.character);
    }
  }
  get isReversed() {
    return this.anchor.isAfter(this.active);
  }
}

class TextEdit {
  constructor(range, newText) {
    this.range = range;
    this.newText = newText;
  }
  static replace(range, newText) { return new TextEdit(range, newText); }
  static insert(pos, newText) { return new TextEdit(new Range(pos, pos), newText); }
  static delete(range) { return new TextEdit(range, ""); }
  static setEndOfLine(eol) { const e = new TextEdit(new Range(0, 0, 0, 0), ""); e.newEol = eol; return e; }
}

class SnippetTextEdit {
  constructor(range, snippet) {
    this.range = range;
    this.snippet = snippet;
  }
  static replace(range, snippet) { return new SnippetTextEdit(range, snippet); }
  static insert(pos, snippet) { return new SnippetTextEdit(new Range(pos, pos), snippet); }
}

class WorkspaceEdit {
  constructor() {
    this._edits = new Map();
    this._fileOps = [];
  }
  _key(uri) { return uri?.fsPath || uri?.toString?.() || String(uri); }
  _push(uri, edit) {
    const k = this._key(uri);
    if (!this._edits.has(k)) this._edits.set(k, { uri, edits: [] });
    this._edits.get(k).edits.push(edit);
  }
  replace(uri, range, newText) { this._push(uri, TextEdit.replace(range, newText)); }
  insert(uri, pos, newText) { this._push(uri, TextEdit.insert(pos, newText)); }
  delete(uri, range) { this._push(uri, TextEdit.delete(range)); }
  set(uri, edits) {
    const k = this._key(uri);
    if (!edits || edits.length === 0) this._edits.delete(k);
    else this._edits.set(k, { uri, edits: [...edits] });
  }
  get(uri) { return this._edits.get(this._key(uri))?.edits ?? []; }
  has(uri) { return this._edits.has(this._key(uri)); }
  get size() { return this._edits.size + this._fileOps.length; }
  entries() { return Array.from(this._edits.values()).map((v) => [v.uri, v.edits]); }
  createFile(uri, opts = {}) { this._fileOps.push({ kind: "create", uri, opts }); }
  deleteFile(uri, opts = {}) { this._fileOps.push({ kind: "delete", uri, opts }); }
  renameFile(oldUri, newUri, opts = {}) { this._fileOps.push({ kind: "rename", oldUri, newUri, opts }); }
}

class FileSystemError extends Error {
  constructor(messageOrUri, code = "Unknown") {
    super(typeof messageOrUri === "string" ? messageOrUri : messageOrUri?.toString?.() || code);
    this.code = code;
  }
  static FileNotFound(msg) { return new FileSystemError(msg, "FileNotFound"); }
  static FileExists(msg) { return new FileSystemError(msg, "FileExists"); }
  static FileNotADirectory(msg) { return new FileSystemError(msg, "FileNotADirectory"); }
  static FileIsADirectory(msg) { return new FileSystemError(msg, "FileIsADirectory"); }
  static NoPermissions(msg) { return new FileSystemError(msg, "NoPermissions"); }
  static Unavailable(msg) { return new FileSystemError(msg, "Unavailable"); }
}

class MarkdownString {
  constructor(value = "", supportThemeIcons = false) {
    this.value = value;
    this.supportThemeIcons = supportThemeIcons;
    this.supportHtml = false;
    this.isTrusted = false;
  }
  appendText(s) { this.value += String(s).replace(/[\\`*_{}[\]()#+\-.!]/g, "\\$&"); return this; }
  appendMarkdown(s) { this.value += s; return this; }
  appendCodeblock(code, lang = "") { this.value += `\n\`\`\`${lang}\n${code}\n\`\`\`\n`; return this; }
}

class RelativePattern {
  constructor(base, pattern) {
    this.baseUri = typeof base === "string" ? makeUri(base) : base?.uri || base;
    this.base = this.baseUri?.fsPath || String(base);
    this.pattern = pattern;
  }
}

// === Document Model & Incremental Delta Computation ===
function positionAtInLines(lines, offset) {
  let cur = 0;
  for (let i = 0; i < lines.length; i++) {
    const len = lines[i].length + 1;
    if (cur + len > offset) return new Position(i, Math.max(0, offset - cur));
    cur += len;
  }
  const last = Math.max(0, lines.length - 1);
  return new Position(last, (lines[last] || "").length);
}

function offsetAtInLines(lines, pos) {
  let off = 0;
  const line = Math.max(0, Math.min(pos?.line ?? 0, lines.length - 1));
  for (let i = 0; i < line; i++) off += lines[i].length + 1;
  return off + Math.max(0, Math.min(pos?.character ?? 0, (lines[line] || "").length));
}

function computeContentChanges(prevText, nextText) {
  if (prevText === nextText) return [];
  let start = 0;
  const minLen = Math.min(prevText.length, nextText.length);
  while (start < minLen && prevText.charCodeAt(start) === nextText.charCodeAt(start)) start++;
  let endPrev = prevText.length;
  let endNext = nextText.length;
  while (endPrev > start && endNext > start && prevText.charCodeAt(endPrev - 1) === nextText.charCodeAt(endNext - 1)) {
    endPrev--;
    endNext--;
  }
  const prevLines = prevText.split(/\r?\n/);
  const startPos = positionAtInLines(prevLines, start);
  const endPos = positionAtInLines(prevLines, endPrev);
  return [
    {
      range: new Range(startPos, endPos),
      rangeOffset: start,
      rangeLength: endPrev - start,
      text: nextText.slice(start, endNext),
    },
  ];
}

const pendingDecoEmits = new Map();
function scheduleDecorationEmit(docPath, key, options, list) {
  const k = `${docPath}::${key}`;
  activeDecorationsByEditor.set(k, list);
  const existing = pendingDecoEmits.get(k);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    pendingDecoEmits.delete(k);
    emit("editor-decorations", { uri: docPath, key, options, items: list });
  }, 32);
  timer.unref?.();
  pendingDecoEmits.set(k, timer);
}

function makeTextDocument(fsPath, content, languageId = "plaintext", version = 1, uriOverride = null, existingLines = null) {
  let cachedText = existingLines ? null : String(content ?? "");
  const lines = existingLines || cachedText.split(/\r?\n/);
  const ensureText = () => {
    if (cachedText === null) cachedText = lines.join("\n");
    return cachedText;
  };
  const uri = uriOverride || makeUri(fsPath);
  const doc = {
    uri,
    fileName: fsPath,
    languageId,
    version,
    isUntitled: uri.scheme === "untitled",
    isDirty: false,
    isClosed: false,
    eol: cachedText ? (cachedText.includes("\r\n") ? 2 : 1) : 1,
    encoding: "utf8",
    lineCount: lines.length,
    getText: (range) => {
      if (!range) return ensureText();
      const sOff = offsetAtInLines(lines, range.start);
      const eOff = offsetAtInLines(lines, range.end);
      return ensureText().slice(Math.min(sOff, eOff), Math.max(sOff, eOff));
    },
    _lines: lines,
    get _raw() { return ensureText(); },
    lineAt: (lineOrPos) => {
      const idx = Math.max(0, Math.min(typeof lineOrPos === "number" ? lineOrPos : lineOrPos?.line ?? 0, Math.max(0, lines.length - 1)));
      const text = lines[idx] ?? "";
      const firstNonWs = text.search(/\S/);
      return {
        lineNumber: idx,
        text,
        range: new Range(idx, 0, idx, text.length),
        rangeIncludingLineBreak: new Range(idx, 0, idx + 1, 0),
        firstNonWhitespaceCharacterIndex: firstNonWs === -1 ? text.length : firstNonWs,
        isEmptyOrWhitespace: firstNonWs === -1,
      };
    },
    getWordRangeAtPosition: (pos, regex = /[\w$]+/) => {
      const line = lines[pos.line] ?? "";
      const rx = new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`);
      let m;
      while ((m = rx.exec(line)) !== null) {
        if (m.index <= pos.character && m.index + m[0].length >= pos.character) {
          return new Range(pos.line, m.index, pos.line, m.index + m[0].length);
        }
        if (m[0].length === 0) rx.lastIndex++;
      }
      return undefined;
    },
    positionAt: (offset) => positionAtInLines(lines, offset),
    offsetAt: (pos) => offsetAtInLines(lines, pos),
    validatePosition: (pos) => {
      const line = Math.max(0, Math.min(pos?.line ?? 0, Math.max(0, lines.length - 1)));
      const ch = Math.max(0, Math.min(pos?.character ?? 0, (lines[line] || "").length));
      return new Position(line, ch);
    },
    validateRange: (range) => new Range(doc.validatePosition(range.start), doc.validatePosition(range.end)),
    save: async () => {
      if (uri.scheme === "file") {
        await fs.promises.writeFile(fsPath, ensureText(), "utf8");
        didSaveListeners.forEach((fn) => fn(doc));
        return true;
      }
      return false;
    },
  };
  return doc;
}

function applyDocDeltasToLines(lines, changes) {
  const contentChanges = [];
  // Apply bottom-to-top so earlier offsets/lines stay valid
  const ordered = [...(changes || [])].sort((a, b) => (b.from ?? 0) - (a.from ?? 0));
  for (const ch of ordered) {
    const sLine = Math.max(0, Math.min(ch.startLine ?? 0, Math.max(0, lines.length - 1)));
    const eLine = Math.max(sLine, Math.min(ch.endLine ?? sLine, Math.max(0, lines.length - 1)));
    const sCol = Math.max(0, Math.min(ch.startChar ?? 0, (lines[sLine] || "").length));
    const eCol = Math.max(0, Math.min(ch.endChar ?? 0, (lines[eLine] || "").length));
    const insertText = String(ch.insert ?? "");
    const prefix = (lines[sLine] || "").slice(0, sCol);
    const suffix = (lines[eLine] || "").slice(eCol);
    const insertedLines = (prefix + insertText + suffix).split(/\r?\n/);
    lines.splice(sLine, eLine - sLine + 1, ...insertedLines);
    contentChanges.push({
      range: new Range(sLine, sCol, eLine, eCol),
      rangeOffset: ch.from ?? 0,
      rangeLength: Math.max(0, (ch.to ?? ch.from ?? 0) - (ch.from ?? 0)),
      text: insertText,
    });
  }
  return contentChanges;
}

function makeEditorWrapper(doc) {
  if (!doc) return undefined;
  const sel = new Selection(
    activeSelection.start?.line ?? 0,
    activeSelection.start?.character ?? 0,
    activeSelection.end?.line ?? 0,
    activeSelection.end?.character ?? 0
  );
  return {
    document: doc,
    selection: sel,
    selections: [sel],
    visibleRanges: [new Range(0, 0, Math.max(0, doc.lineCount - 1), 0)],
    options: { tabSize: 2, insertSpaces: true, cursorStyle: 1, lineNumbers: 1 },
    viewColumn: 1,
    edit: async (callback) => {
      const edits = [];
      callback({
        replace: (loc, text) => edits.push({ range: loc?.start ? loc : new Range(loc, loc), newText: text }),
        insert: (pos, text) => edits.push({ range: new Range(pos, pos), newText: text }),
        delete: (range) => edits.push({ range, newText: "" }),
        setEndOfLine: () => {},
      });
      if (edits.length > 0) {
        emit("apply-edits", { uri: doc.fileName, edits });
      }
      return true;
    },
    insertSnippet: async (snippet, location) => {
      const val = typeof snippet === "string" ? snippet : snippet?.value || "";
      const clean = val.replace(/\$\{\d+:([^}]+)\}/g, "$1").replace(/\$\d+/g, "");
      const range = location?.start ? location : new Range(sel.start, sel.end);
      emit("apply-edits", { uri: doc.fileName, edits: [{ range, newText: clean }] });
      return true;
    },
    setDecorations: (decorationType, rangesOrOptions) => {
      const list = (rangesOrOptions || []).map((item) => {
        if (item?.range) {
          return {
            range: item.range,
            hoverMessage: typeof item.hoverMessage === "string" ? item.hoverMessage : item.hoverMessage?.value,
            renderOptions: item.renderOptions,
          };
        }
        return { range: item };
      });
      scheduleDecorationEmit(doc.fileName, decorationType.key, decorationType.options, list);
    },
    revealRange: (range) => emit("reveal-range", { uri: doc.fileName, range }),
    show: () => emit("open-file", { path: doc.fileName }),
    hide: () => {},
  };
}

// === Selector Matching ===
function simpleGlobMatch(pattern, filePath) {
  const norm = filePath.replace(/\\/g, "/");
  const esc = String(pattern)
    .replace(/\\/g, "/")
    .replace(/[.+^${}()|[\]]/g, "\\$&")
    .replace(/\*\*/g, "\0")
    .replace(/\*/g, "[^/]*")
    .replace(/\0/g, ".*")
    .replace(/\?/g, "[^/]");
  return new RegExp(`(^|/)${esc}$`, "i").test(norm);
}

function selectorMatches(selector, languageId, fsPath, scheme = "file") {
  if (!selector) return true;
  if (typeof selector === "string") return selector === "*" || selector === languageId;
  if (Array.isArray(selector)) return selector.some((s) => selectorMatches(s, languageId, fsPath, scheme));
  if (selector.scheme && selector.scheme !== "*" && selector.scheme !== scheme) return false;
  if (selector.language && selector.language !== "*" && selector.language !== languageId) return false;
  if (selector.pattern) {
    const pat = typeof selector.pattern === "string" ? selector.pattern : selector.pattern.pattern;
    if (pat && !simpleGlobMatch(pat, fsPath || "")) return false;
  }
  return true;
}

function registerProvider(bucket, selector, provider) {
  const entry = { selector, provider };
  providerLists[bucket].push(entry);
  return new Disposable(() => {
    const idx = providerLists[bucket].indexOf(entry);
    if (idx >= 0) providerLists[bucket].splice(idx, 1);
  });
}

// === DAP Session Transport ===
function createDapSessionTransport(sessionId, readable, writable, onClose) {
  let seq = 1;
  let buffer = Buffer.alloc(0);
  const pending = new Map();

  const sendRaw = (obj) => {
    const json = JSON.stringify(obj);
    const frame = `Content-Length: ${Buffer.byteLength(json, "utf8")}\r\n\r\n${json}`;
    try { writable.write(frame, "utf8"); } catch {}
  };

  const request = (command, args = {}) =>
    new Promise((resolve, reject) => {
      const id = seq++;
      pending.set(id, { resolve, reject, command });
      sendRaw({ seq: id, type: "request", command, arguments: args });
      setTimeout(() => {
        if (pending.delete(id)) reject(new Error(`DAP request '${command}' timed out`));
      }, 15000);
    });

  readable.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) break;
      const header = buffer.slice(0, headerEnd).toString("utf8");
      const m = header.match(/Content-Length:\s*(\d+)/i);
      if (!m) { buffer = buffer.slice(headerEnd + 4); continue; }
      const len = Number(m[1]);
      const total = headerEnd + 4 + len;
      if (buffer.length < total) break;
      const body = buffer.slice(headerEnd + 4, total).toString("utf8");
      buffer = buffer.slice(total);
      try {
        const msg = JSON.parse(body);
        if (msg.type === "response") {
          const entry = pending.get(msg.request_seq);
          if (entry) {
            pending.delete(msg.request_seq);
            if (msg.success) entry.resolve(msg.body || {});
            else entry.reject(new Error(msg.message || `DAP ${entry.command} failed`));
          }
          emit("debug-dap-response", { sessionId, command: msg.command, success: msg.success, body: msg.body, message: msg.message });
        } else if (msg.type === "event") {
          emit("debug-event", { sessionId, event: msg.event, body: msg.body || {} });
        }
      } catch {}
    }
  });

  readable.on("close", () => onClose?.());
  return { request, sendRaw };
}

function runRemoteShellCommand(mode, target, cmdStr) {
  return new Promise((resolve) => {
    const isWsl = mode === "wsl";
    const bin = isWsl ? "wsl.exe" : "ssh";
    const args = isWsl
      ? [...(target ? ["-d", target] : []), "--", "sh", "-lc", cmdStr]
      : ["-o", "BatchMode=yes", "-o", "ConnectTimeout=8", target, cmdStr];
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d.toString(); });
    child.stderr.on("data", (d) => { stderr += d.toString(); });
    child.on("error", (err) => resolve({ code: 1, stdout: "", stderr: err.message }));
    child.on("close", (code) => resolve({ code: code ?? 0, stdout, stderr }));
  });
}

// === Helper for TreeView refresh ===
async function publishTreeView(viewId) {
  const entry = treeDataProviders.get(viewId);
  if (!entry?.provider?.getChildren) return;
  try {
    const children = await entry.provider.getChildren(undefined);
    const items = [];
    for (const child of (children || []).slice(0, 120)) {
      const treeItem = typeof entry.provider.getTreeItem === "function" ? await entry.provider.getTreeItem(child) : child;
      const nodeId = `${viewId}-${entry.nextNodeId++}`;
      entry.nodesById.set(nodeId, child);
      items.push({
        nodeId,
        label: typeof treeItem?.label === "string" ? treeItem.label : treeItem?.label?.label || String(child),
        description: typeof treeItem?.description === "string" ? treeItem.description : "",
        tooltip: typeof treeItem?.tooltip === "string" ? treeItem.tooltip : treeItem?.tooltip?.value || "",
        collapsibleState: treeItem?.collapsibleState ?? 0,
        command: treeItem?.command?.command || null,
        commandArgs: treeItem?.command?.arguments || [],
      });
    }
    emit("tree-view-data", { viewId, items });
  } catch {}
}

// === Helper for message dialogs with optional buttons ===
function showMessage(level, message, items) {
  const opts = items.length > 0 && typeof items[0] === "object" && !("title" in items[0]) ? items.slice(1) : items;
  const labels = opts.map((o) => (typeof o === "string" ? o : o?.title || String(o)));
  if (labels.length === 0) {
    emit("notification", { level, msg: String(message) });
    return Promise.resolve(undefined);
  }
  const reqId = `msg-${nextIdCounter++}`;
  return new Promise((resolve) => {
    pendingMessageChoices.set(reqId, { resolve, opts });
    emit("message-request", { reqId, level, msg: String(message), actions: labels });
    setTimeout(() => {
      if (pendingMessageChoices.delete(reqId)) resolve(undefined);
    }, 60000);
  });
}

// === Helper to lookup nested config ===
function getNestedConfig(root, fullKey, def) {
  if (fullKey in root) return root[fullKey];
  const parts = fullKey.split(".");
  let cur = root;
  for (const p of parts) {
    if (cur && typeof cur === "object" && p in cur) cur = cur[p];
    else return def;
  }
  return cur;
}

// === Complete `vscode` API Shim ===
function createVscodeShim() {
  const onDidStartDebugSessionEmitter = new EventEmitter();
  const onDidTerminateDebugSessionEmitter = new EventEmitter();
  const onDidChangeActiveDebugSessionEmitter = new EventEmitter();
  const onDidReceiveDebugCustomEventEmitter = new EventEmitter();
  const onDidChangeBreakpointsEmitter = new EventEmitter();
  const onDidGrantWorkspaceTrustEmitter = new EventEmitter();
  const onDidStartTaskEmitter = new EventEmitter();
  const onDidEndTaskEmitter = new EventEmitter();
  const onDidChangeExtensionsEmitter = new EventEmitter();
  const onDidChangeSessionsEmitter = new EventEmitter();
  const onDidChangeColorThemeEmitter = new EventEmitter();
  const onDidChangeWindowStateEmitter = new EventEmitter();
  const onDidChangeTabGroupsEmitter = new EventEmitter();

  const vscode = {
    version: "1.96.0",
    EventEmitter,
    CancellationTokenSource,
    Disposable,
    Position,
    Range,
    Selection,
    TextEdit,
    SnippetTextEdit,
    WorkspaceEdit,
    FileSystemError,
    MarkdownString,
    RelativePattern,
    Uri: {
      file: (p) => makeUri(p, "file"),
      parse: parseUri,
      joinPath: joinUri,
      from: (c) => makeUri(c.path || "", c.scheme || "file", c.authority || "", c.query || "", c.fragment || ""),
    },
    Location: class {
      constructor(uri, rangeOrPos) {
        this.uri = uri;
        this.range = rangeOrPos?.start ? rangeOrPos : new Range(rangeOrPos, rangeOrPos);
      }
    },
    CompletionItem: class {
      constructor(label, kind) { this.label = label; this.kind = kind; }
    },
    CompletionList: class {
      constructor(items = [], isIncomplete = false) { this.items = items; this.isIncomplete = isIncomplete; }
    },
    SnippetString: class {
      constructor(value = "") { this.value = value; }
      appendText(s) { this.value += s; return this; }
      appendTabstop(n = 0) { this.value += `$${n}`; return this; }
      appendPlaceholder(v, n = 0) { this.value += `\${${n}:${v}}`; return this; }
      appendVariable(name, def) { this.value += def ? `\${${name}:${def}}` : `\${${name}}`; return this; }
    },
    Diagnostic: class {
      constructor(range, message, severity = 0) { this.range = range; this.message = message; this.severity = severity; }
    },
    DiagnosticRelatedInformation: class {
      constructor(location, message) { this.location = location; this.message = message; }
    },
    CodeAction: class {
      constructor(title, kind) { this.title = title; this.kind = kind; }
    },
    CodeLens: class {
      constructor(range, command) { this.range = range; this.command = command; this.isResolved = Boolean(command); }
    },
    Hover: class {
      constructor(contents, range) { this.contents = contents; this.range = range; }
    },
    SignatureHelp: class {
      constructor() { this.signatures = []; this.activeSignature = 0; this.activeParameter = 0; }
    },
    SignatureInformation: class {
      constructor(label, doc) { this.label = label; this.documentation = doc; this.parameters = []; }
    },
    ParameterInformation: class {
      constructor(label, doc) { this.label = label; this.documentation = doc; }
    },
    SymbolInformation: class {
      constructor(name, kind, containerName, location) {
        this.name = name; this.kind = kind;
        if (typeof containerName === "string") { this.containerName = containerName; this.location = location; }
        else { this.location = containerName; this.containerName = ""; }
      }
    },
    DocumentSymbol: class {
      constructor(name, detail, kind, range, selectionRange) {
        this.name = name; this.detail = detail; this.kind = kind;
        this.range = range; this.selectionRange = selectionRange; this.children = [];
      }
    },
    DocumentLink: class {
      constructor(range, target) { this.range = range; this.target = target; }
    },
    DocumentHighlight: class {
      constructor(range, kind = 0) { this.range = range; this.kind = kind; }
    },
    Color: class {
      constructor(r, g, b, a) { this.red = r; this.green = g; this.blue = b; this.alpha = a; }
    },
    ColorInformation: class {
      constructor(range, color) { this.range = range; this.color = color; }
    },
    ColorPresentation: class {
      constructor(label) { this.label = label; }
    },
    FoldingRange: class {
      constructor(start, end, kind) { this.start = start; this.end = end; this.kind = kind; }
    },
    InlayHint: class {
      constructor(position, label, kind) { this.position = position; this.label = label; this.kind = kind; }
    },
    SemanticTokensLegend: class {
      constructor(tokenTypes, tokenModifiers = []) { this.tokenTypes = tokenTypes; this.tokenModifiers = tokenModifiers; }
    },
    SemanticTokens: class {
      constructor(data, resultId) { this.data = data; this.resultId = resultId; }
    },
    SemanticTokensBuilder: class {
      constructor(legend) { this._legend = legend; this._data = []; this._prevLine = 0; this._prevChar = 0; }
      push(line, char, length, tokenType, tokenModifiers = 0) {
        const dLine = line - this._prevLine;
        const dChar = dLine === 0 ? char - this._prevChar : char;
        this._data.push(dLine, dChar, length, tokenType, tokenModifiers);
        this._prevLine = line;
        this._prevChar = char;
      }
      build(resultId) { return { data: new Uint32Array(this._data), resultId }; }
    },
    TreeItem: class {
      constructor(label, collapsibleState = 0) { this.label = label; this.collapsibleState = collapsibleState; }
    },
    ThemeColor: class { constructor(id) { this.id = id; } },
    ThemeIcon: class {
      constructor(id, color) { this.id = id; this.color = color; }
      static File = { id: "file" };
      static Folder = { id: "folder" };
    },
    Task: class {
      constructor(definition, scope, name, source, execution, problemMatchers) {
        this.definition = definition; this.scope = scope; this.name = name;
        this.source = source; this.execution = execution; this.problemMatchers = problemMatchers;
      }
    },
    ShellExecution: class { constructor(cmd, args, opts) { this.commandLine = cmd; this.args = args; this.options = opts; } },
    ProcessExecution: class { constructor(proc, args, opts) { this.process = proc; this.args = args; this.options = opts; } },
    CustomExecution: class { constructor(cb) { this.callback = cb; } },
    DebugAdapterExecutable: class { constructor(cmd, args = [], opts = {}) { this.command = cmd; this.args = args; this.options = opts; } },
    DebugAdapterServer: class { constructor(port, host = "127.0.0.1") { this.port = port; this.host = host; } },
    DebugAdapterNamedPipeServer: class { constructor(pipePath) { this.path = pipePath; } },
    DebugAdapterInlineImplementation: class { constructor(impl) { this.implementation = impl; } },
    SourceBreakpoint: class {
      constructor(location, enabled = true, condition, hitCondition, logMessage) {
        this.location = location; this.enabled = enabled; this.condition = condition;
        this.hitCondition = hitCondition; this.logMessage = logMessage;
      }
    },
    FunctionBreakpoint: class {
      constructor(name, enabled = true, condition, hitCondition) {
        this.functionName = name; this.enabled = enabled; this.condition = condition; this.hitCondition = hitCondition;
      }
    },
    // Standard Enums
    CompletionItemKind: { Text: 0, Method: 1, Function: 2, Constructor: 3, Field: 4, Variable: 5, Class: 6, Interface: 7, Module: 8, Property: 9, Unit: 10, Value: 11, Enum: 12, Keyword: 13, Snippet: 14, Color: 15, File: 16, Reference: 17, Folder: 18, EnumMember: 19, Constant: 20, Struct: 21, Event: 22, Operator: 23, TypeParameter: 24 },
    CompletionItemTag: { Deprecated: 1 },
    CompletionTriggerKind: { Invoke: 0, TriggerCharacter: 1, TriggerForIncompleteCompletions: 2 },
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
    DiagnosticTag: { Unnecessary: 1, Deprecated: 2 },
    CodeActionKind: { Empty: "", QuickFix: "quickfix", Refactor: "refactor", RefactorExtract: "refactor.extract", RefactorInline: "refactor.inline", RefactorRewrite: "refactor.rewrite", Source: "source", SourceOrganizeImports: "source.organizeImports", SourceFixAll: "source.fixAll" },
    CodeActionTriggerKind: { Invoke: 1, Automatic: 2 },
    SymbolKind: { File: 0, Module: 1, Namespace: 2, Package: 3, Class: 4, Method: 5, Property: 6, Field: 7, Constructor: 8, Enum: 9, Interface: 10, Function: 11, Variable: 12, Constant: 13, String: 14, Number: 15, Boolean: 16, Array: 17, Object: 18, Key: 19, Null: 20, EnumMember: 21, Struct: 22, Event: 23, Operator: 24, TypeParameter: 25 },
    SymbolTag: { Deprecated: 1 },
    DocumentHighlightKind: { Text: 0, Read: 1, Write: 2 },
    FoldingRangeKind: { Comment: 1, Imports: 2, Region: 3 },
    InlayHintKind: { Type: 1, Parameter: 2 },
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    FileType: { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 },
    FileChangeType: { Changed: 1, Created: 2, Deleted: 3 },
    EndOfLine: { LF: 1, CRLF: 2 },
    OverviewRulerLane: { Left: 1, Center: 2, Right: 4, Full: 7 },
    StatusBarAlignment: { Left: 1, Right: 2 },
    ExtensionMode: { Production: 1, Development: 2, Test: 3 },
    ExtensionKind: { UI: 1, Workspace: 2 },
    UIKind: { Desktop: 1, Web: 2 },
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
    ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
    ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3 },
    ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 },
    DecorationRangeBehavior: { OpenOpen: 0, ClosedClosed: 1, OpenClosed: 2, ClosedOpen: 3 },
    InputBoxValidationSeverity: { Info: 1, Warning: 2, Error: 3 },
    QuickPickItemKind: { Separator: -1, Default: 0 },
    QuickInputButtons: { Back: { tooltip: "Back" } },
    TaskScope: { Global: 1, Workspace: 2 },
    TaskRevealKind: { Always: 1, Silent: 2, Never: 3 },
    TaskPanelKind: { Shared: 1, Dedicated: 2, New: 3 },
    TaskGroup: { Clean: { id: "clean" }, Build: { id: "build" }, Rebuild: { id: "rebuild" }, Test: { id: "test" } },
    TextEditorRevealType: { Default: 0, InCenter: 1, InCenterIfOutsideViewport: 2, AtTop: 3 },
    TextEditorCursorStyle: { Line: 1, Block: 2, Underline: 3, LineThin: 4, BlockOutline: 5, UnderlineThin: 6 },
    TextEditorLineNumbersStyle: { Off: 0, On: 1, Relative: 2, Interval: 3 },
    TextEditorSelectionChangeKind: { Keyboard: 1, Mouse: 2, Command: 3 },
    EnvironmentVariableMutatorType: { Replace: 1, Append: 2, Prepend: 3 },

    env: {
      appName: "MCode",
      appRoot: workspacePath,
      appHost: "desktop",
      language: "en",
      machineId,
      sessionId,
      uriScheme: "mcode",
      shell: process.env.COMSPEC || process.env.SHELL || "",
      uiKind: 1,
      isNewAppInstall: false,
      isTelemetryEnabled: false,
      onDidChangeTelemetryEnabled: () => new Disposable(() => {}),
      get remoteName() { return remoteState.remoteName; },
      clipboard: {
        readText: async () => (await callMainThread("MainThreadClipboard", "$readText", []).catch(() => "")) || "",
        writeText: async (text) => {
          emit("clipboard-write", { text: String(text ?? "") });
          await callMainThread("MainThreadClipboard", "$writeText", [String(text ?? "")]).catch(() => {});
        },
      },
      openExternal: async (uri) => {
        emit("open-external", { url: uri?.toString?.() || String(uri) });
        return true;
      },
      asExternalUri: async (uri) => uri,
    },

    l10n: {
      t: (message, ...args) => {
        if (typeof message === "object") {
          const tpl = message.message || "";
          return tpl.replace(/\{(\w+)\}/g, (_, k) => String(message.args?.[k] ?? `{${k}}`));
        }
        return String(message).replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)] ?? `{${i}}`));
      },
      bundle: undefined,
      uri: undefined,
    },

    commands: {
      registerCommand: (id, cb, thisArg) => {
        const fn = thisArg ? cb.bind(thisArg) : cb;
        registeredCommands.set(id, fn);
        emit("command-registered", { id });
        return new Disposable(() => registeredCommands.delete(id));
      },
      registerTextEditorCommand: (id, cb, thisArg) => {
        registeredCommands.set(id, (...args) => {
          const editor = makeEditorWrapper(openDocuments.get(activeEditorPath));
          if (editor) {
            return cb.call(
              thisArg,
              editor,
              {
                replace: (loc, text) => emit("apply-edits", { uri: editor.document.fileName, edits: [{ range: loc?.start ? loc : new Range(loc, loc), newText: text }] }),
                insert: (pos, text) => emit("apply-edits", { uri: editor.document.fileName, edits: [{ range: new Range(pos, pos), newText: text }] }),
                delete: (range) => emit("apply-edits", { uri: editor.document.fileName, edits: [{ range, newText: "" }] }),
                setEndOfLine: () => {},
              },
              ...args
            );
          }
        });
        emit("command-registered", { id });
        return new Disposable(() => registeredCommands.delete(id));
      },
      executeCommand: async (id, ...args) => {
        if (id === "setContext") {
          contextValues.set(args[0], args[1]);
          return undefined;
        }
        if (id === "vscode.open" && args[0]) {
          emit("open-file", { path: args[0]?.fsPath || String(args[0]) });
          return undefined;
        }
        if (id === "vscode.diff") {
          emit("execute-command", { id, args });
          return undefined;
        }
        const fn = registeredCommands.get(id);
        if (fn) return fn(...args);
        emit("execute-command", { id, args });
        return undefined;
      },
      getCommands: async () => Array.from(registeredCommands.keys()),
    },

    window: {
      get activeTextEditor() { return makeEditorWrapper(openDocuments.get(activeEditorPath)); },
      get visibleTextEditors() {
        const cur = makeEditorWrapper(openDocuments.get(activeEditorPath));
        return cur ? [cur] : [];
      },
      get activeTerminal() { return Array.from(terminals.values())[0]; },
      get terminals() { return Array.from(terminals.values()); },
      activeColorTheme: { kind: 2 },
      state: { focused: true },
      tabGroups: {
        all: [],
        activeTabGroup: { tabs: [], activeTab: undefined, isActive: true, viewColumn: 1 },
        onDidChangeTabGroups: onDidChangeTabGroupsEmitter.event,
        onDidChangeTabs: onDidChangeTabGroupsEmitter.event,
      },
      onDidChangeActiveTextEditor: (fn) => { activeEditorListeners.push(fn); return new Disposable(() => { const i = activeEditorListeners.indexOf(fn); if (i >= 0) activeEditorListeners.splice(i, 1); }); },
      onDidChangeVisibleTextEditors: (fn) => { visibleEditorsListeners.push(fn); return new Disposable(() => { const i = visibleEditorsListeners.indexOf(fn); if (i >= 0) visibleEditorsListeners.splice(i, 1); }); },
      onDidChangeTextEditorSelection: (fn) => { selectionChangeListeners.push(fn); return new Disposable(() => { const i = selectionChangeListeners.indexOf(fn); if (i >= 0) selectionChangeListeners.splice(i, 1); }); },
      onDidChangeTextEditorVisibleRanges: (fn) => { visibleRangesListeners.push(fn); return new Disposable(() => {}); },
      onDidChangeTextEditorOptions: () => new Disposable(() => {}),
      onDidChangeActiveColorTheme: onDidChangeColorThemeEmitter.event,
      onDidChangeWindowState: onDidChangeWindowStateEmitter.event,
      onDidOpenTerminal: (fn) => { didOpenTerminalListeners.push(fn); return new Disposable(() => {}); },
      onDidCloseTerminal: (fn) => { didCloseTerminalListeners.push(fn); return new Disposable(() => {}); },
      onDidChangeActiveTerminal: (fn) => { didChangeActiveTerminalListeners.push(fn); return new Disposable(() => {}); },
      showInformationMessage: (msg, ...items) => showMessage("info", msg, items),
      showWarningMessage: (msg, ...items) => showMessage("warn", msg, items),
      showErrorMessage: (msg, ...items) => showMessage("error", msg, items),
      showTextDocument: async (docOrUri) => {
        const p = docOrUri?.fileName || docOrUri?.fsPath || String(docOrUri || "");
        if (p) emit("open-file", { path: p });
        const doc = openDocuments.get(p) || (fs.existsSync(p) ? makeTextDocument(p, fs.readFileSync(p, "utf8")) : makeTextDocument(p, ""));
        return makeEditorWrapper(doc);
      },
      showQuickPick: async (itemsOrPromise, options = {}) => {
        const items = (await itemsOrPromise) || [];
        if (!Array.isArray(items) || items.length === 0) return undefined;
        const reqId = `qp-${nextIdCounter++}`;
        const normalized = items.map((it, idx) =>
          typeof it === "string"
            ? { index: idx, label: it }
            : { index: idx, label: it.label || String(it), description: it.description, detail: it.detail }
        );
        return new Promise((resolve) => {
          pendingPrompts.set(reqId, (val) => {
            if (val === undefined || val === null) return resolve(undefined);
            if (options?.canPickMany && Array.isArray(val)) return resolve(val.map((i) => items[i]).filter(Boolean));
            return resolve(items[val]);
          });
          emit("prompt-request", {
            reqId,
            kind: "quickpick",
            placeHolder: options?.placeHolder || options?.title || "Select an option",
            canPickMany: Boolean(options?.canPickMany),
            items: normalized,
          });
        });
      },
      showInputBox: async (options = {}) => {
        const reqId = `ib-${nextIdCounter++}`;
        return new Promise((resolve) => {
          pendingPrompts.set(reqId, (val) => resolve(typeof val === "string" ? val : undefined));
          emit("prompt-request", {
            reqId,
            kind: "inputbox",
            prompt: options?.prompt || options?.title || "Enter value",
            placeHolder: options?.placeHolder || "",
            value: options?.value || "",
            password: Boolean(options?.password),
          });
        });
      },
      createQuickPick: () => {
        const acceptE = new EventEmitter();
        const hideE = new EventEmitter();
        const changeValE = new EventEmitter();
        const changeSelE = new EventEmitter();
        const qp = {
          items: [], selectedItems: [], activeItems: [], value: "", placeholder: "", title: "",
          busy: false, enabled: true, ignoreFocusOut: false, canSelectMany: false,
          onDidAccept: acceptE.event, onDidHide: hideE.event,
          onDidChangeValue: changeValE.event, onDidChangeSelection: changeSelE.event,
          show: async () => {
            const chosen = await vscode.window.showQuickPick(qp.items, { placeHolder: qp.placeholder || qp.title });
            if (chosen !== undefined) {
              qp.selectedItems = Array.isArray(chosen) ? chosen : [chosen];
              qp.activeItems = qp.selectedItems;
              changeSelE.fire(qp.selectedItems);
              acceptE.fire();
            }
            hideE.fire();
          },
          hide: () => hideE.fire(),
          dispose: () => { acceptE.dispose(); hideE.dispose(); changeValE.dispose(); changeSelE.dispose(); },
        };
        return qp;
      },
      createInputBox: () => {
        const acceptE = new EventEmitter();
        const hideE = new EventEmitter();
        const changeValE = new EventEmitter();
        const ib = {
          value: "", placeholder: "", prompt: "", title: "", password: false,
          onDidAccept: acceptE.event, onDidHide: hideE.event, onDidChangeValue: changeValE.event,
          show: async () => {
            const val = await vscode.window.showInputBox({ prompt: ib.prompt || ib.title, placeHolder: ib.placeholder, value: ib.value, password: ib.password });
            if (val !== undefined) {
              ib.value = val;
              changeValE.fire(val);
              acceptE.fire();
            }
            hideE.fire();
          },
          hide: () => hideE.fire(),
          dispose: () => { acceptE.dispose(); hideE.dispose(); changeValE.dispose(); },
        };
        return ib;
      },
      showOpenDialog: async () => undefined,
      showSaveDialog: async () => undefined,
      showWorkspaceFolderPick: async () => workspacePath ? { uri: makeUri(workspacePath), name: path.basename(workspacePath), index: 0 } : undefined,
      registerTreeDataProvider: (viewId, provider) => {
        const entry = { provider, nodesById: new Map(), nextNodeId: 1 };
        treeDataProviders.set(viewId, entry);
        void publishTreeView(viewId);
        const sub = provider?.onDidChangeTreeData?.(() => void publishTreeView(viewId));
        return new Disposable(() => { sub?.dispose?.(); treeDataProviders.delete(viewId); });
      },
      createTreeView: (viewId, options) => {
        const sub = vscode.window.registerTreeDataProvider(viewId, options?.treeDataProvider);
        return {
          title: viewId,
          visible: true,
          selection: [],
          onDidExpandElement: () => new Disposable(() => {}),
          onDidCollapseElement: () => new Disposable(() => {}),
          onDidChangeSelection: () => new Disposable(() => {}),
          onDidChangeVisibility: () => new Disposable(() => {}),
          reveal: async () => {},
          dispose: () => sub.dispose(),
        };
      },
      createWebviewPanel: (viewType, title) => {
        const panelId = `wv-${nextIdCounter++}`;
        const msgListeners = [];
        const disposeEmitter = new EventEmitter();
        let htmlVal = "";
        const webview = {
          options: { enableScripts: true },
          asWebviewUri: (uri) => uri,
          cspSource: "'self' data: blob:",
          onDidReceiveMessage: (fn) => { msgListeners.push(fn); return new Disposable(() => { const i = msgListeners.indexOf(fn); if (i >= 0) msgListeners.splice(i, 1); }); },
          postMessage: async (msg) => { emit("webview-post-message", { panelId, msg }); return true; },
          get html() { return htmlVal; },
          set html(next) { htmlVal = String(next || ""); emit("webview-html", { panelId, viewType, title, html: htmlVal }); },
        };
        const panel = {
          viewType, title, webview, visible: true, active: true,
          onDidDispose: disposeEmitter.event,
          onDidChangeViewState: () => new Disposable(() => {}),
          reveal: () => {},
          dispose: () => { webviewPanels.delete(panelId); disposeEmitter.fire(); emit("webview-dispose", { panelId }); },
        };
        webviewPanels.set(panelId, { panel, msgListeners });
        return panel;
      },
      registerWebviewViewProvider: (viewId, provider) => {
        webviewProviders.set(viewId, provider);
        const panel = vscode.window.createWebviewPanel(viewId, viewId);
        try { provider.resolveWebviewView?.(panel, { state: undefined }, { isCancellationRequested: false }); } catch {}
        return new Disposable(() => webviewProviders.delete(viewId));
      },
      registerCustomEditorProvider: (viewType, provider) => {
        customEditorProviders.set(viewType, provider);
        return new Disposable(() => customEditorProviders.delete(viewType));
      },
      registerFileDecorationProvider: (provider) => {
        fileDecorationProviders.push(provider);
        return new Disposable(() => { const i = fileDecorationProviders.indexOf(provider); if (i >= 0) fileDecorationProviders.splice(i, 1); });
      },
      withProgress: async (opts, task) => {
        const id = `prog-${nextIdCounter++}`;
        const title = opts?.title || "Extension";
        emit("progress-start", { id, title });
        try {
          return await task(
            { report: (p) => emit("progress-update", { id, title, message: p?.message, increment: p?.increment }) },
            { isCancellationRequested: false, onCancellationRequested: () => new Disposable(() => {}) }
          );
        } finally {
          emit("progress-end", { id });
        }
      },
      createTextEditorDecorationType: (options = {}) => {
        const key = `deco-${nextIdCounter++}`;
        const deco = {
          key,
          options,
          dispose: () => {
            decorationTypes.delete(key);
            emit("editor-decorations-dispose", { key });
          },
        };
        decorationTypes.set(key, deco);
        return deco;
      },
      setStatusBarMessage: (text, hideAfter) => {
        const id = `sb-msg-${nextIdCounter++}`;
        emit("status-bar-item", { id, text: String(text), alignment: 1, priority: 0, visible: true });
        const timer = typeof hideAfter === "number" ? setTimeout(() => emit("status-bar-item", { id, visible: false }), hideAfter) : null;
        return new Disposable(() => { if (timer) clearTimeout(timer); emit("status-bar-item", { id, visible: false }); });
      },
      createStatusBarItem: (idOrAlign = 2, alignOrPriority = 0, priorityMaybe) => {
        const id = typeof idOrAlign === "string" ? idOrAlign : `sb-${nextIdCounter++}`;
        const alignment = typeof idOrAlign === "string" ? (alignOrPriority ?? 2) : idOrAlign;
        const priority = typeof idOrAlign === "string" ? (priorityMaybe ?? 0) : alignOrPriority;
        let visible = false;
        const item = {
          id, alignment, priority, text: "", tooltip: "", command: undefined, color: undefined, backgroundColor: undefined,
          show: () => {
            visible = true;
            emit("status-bar-item", {
              id, alignment, priority, visible: true,
              text: item.text,
              tooltip: typeof item.tooltip === "string" ? item.tooltip : item.tooltip?.value || "",
              command: typeof item.command === "string" ? item.command : item.command?.command || null,
            });
          },
          hide: () => { visible = false; emit("status-bar-item", { id, visible: false }); },
          dispose: () => { statusBarItems.delete(id); emit("status-bar-item", { id, visible: false }); },
        };
        statusBarItems.set(id, item);
        return item;
      },
      createOutputChannel: (name) => {
        const lines = [];
        const flush = (text, clear = false) => {
          emit("output", { channel: name, text, clear });
        };
        const ch = {
          name,
          append: (text) => { lines.push(String(text)); flush(String(text)); },
          appendLine: (text) => { const line = `${String(text)}\n`; lines.push(line); flush(line); },
          replace: (val) => { lines.length = 0; lines.push(String(val)); flush(String(val), true); },
          clear: () => { lines.length = 0; flush("", true); },
          show: () => emit("output-show", { channel: name }),
          hide: () => {},
          dispose: () => outputChannels.delete(name),
          // LogOutputChannel compatibility
          trace: (m) => ch.appendLine(`[trace] ${m}`),
          debug: (m) => ch.appendLine(`[debug] ${m}`),
          info: (m) => ch.appendLine(`[info] ${m}`),
          warn: (m) => ch.appendLine(`[warn] ${m}`),
          error: (m) => ch.appendLine(`[error] ${m}`),
        };
        outputChannels.set(name, ch);
        return ch;
      },
      createTerminal: (nameOrOpts = "Terminal") => {
        const id = `term-ext-${nextIdCounter++}`;
        const name = typeof nameOrOpts === "string" ? nameOrOpts : nameOrOpts?.name || "Terminal";
        const term = {
          name,
          processId: Promise.resolve(undefined),
          exitStatus: undefined,
          sendText: (text, addNewLine = true) => emit("terminal-send", { id, name, text: addNewLine ? `${text}\r` : text }),
          show: () => emit("terminal-show", { id, name }),
          hide: () => {},
          dispose: () => { terminals.delete(id); didCloseTerminalListeners.forEach((fn) => fn(term)); },
        };
        terminals.set(id, term);
        didOpenTerminalListeners.forEach((fn) => fn(term));
        didChangeActiveTerminalListeners.forEach((fn) => fn(term));
        return term;
      },
    },

    workspace: {
      workspaceFolders: workspacePath ? [{ uri: makeUri(workspacePath), name: path.basename(workspacePath), index: 0 }] : [],
      name: workspacePath ? path.basename(workspacePath) : undefined,
      rootPath: workspacePath || undefined,
      rootUri: workspacePath ? makeUri(workspacePath) : undefined,
      workspaceFile: undefined,
      get isTrusted() { return isWorkspaceTrusted; },
      onDidGrantWorkspaceTrust: onDidGrantWorkspaceTrustEmitter.event,
      get textDocuments() { return Array.from(openDocuments.values()); },
      getWorkspaceFolder: (uri) => {
        const p = uri?.fsPath || "";
        if (workspacePath && p.toLowerCase().startsWith(workspacePath.toLowerCase())) {
          return { uri: makeUri(workspacePath), name: path.basename(workspacePath), index: 0 };
        }
        return undefined;
      },
      asRelativePath: (pathOrUri) => {
        const p = typeof pathOrUri === "string" ? pathOrUri : pathOrUri?.fsPath || "";
        return workspacePath ? path.relative(workspacePath, p).replace(/\\/g, "/") : p;
      },
      getConfiguration: (section) => ({
        get: (key, def) => {
          const full = section ? `${section}.${key}` : key;
          return getNestedConfig(configCache, full, def);
        },
        has: (key) => {
          const full = section ? `${section}.${key}` : key;
          return getNestedConfig(configCache, full, undefined) !== undefined;
        },
        inspect: (key) => {
          const full = section ? `${section}.${key}` : key;
          const val = getNestedConfig(configCache, full, undefined);
          return val !== undefined ? { key: full, globalValue: val } : undefined;
        },
        update: async (key, value, target = 1) => {
          const full = section ? `${section}.${key}` : key;
          if (value === undefined) delete configCache[full];
          else configCache[full] = value;
          await callMainThread("MainThreadConfiguration", "$updateConfigurationOption", [
            target === 2 ? "workspace" : "user",
            full,
            value ?? null,
          ]).catch(() => {});
          didChangeConfigListeners.forEach((fn) =>
            fn({ affectsConfiguration: (s) => !s || full === s || full.startsWith(`${s}.`) || s.startsWith(`${full}.`) })
          );
        },
      }),
      openTextDocument: async (uriOrOpts) => {
        if (uriOrOpts && typeof uriOrOpts === "object" && !uriOrOpts.fsPath && !uriOrOpts.scheme) {
          const id = `untitled:Untitled-${nextIdCounter++}`;
          const doc = makeTextDocument(id, uriOrOpts.content || "", uriOrOpts.language || "plaintext", 1, makeUri(id, "untitled"));
          openDocuments.set(id, doc);
          return doc;
        }
        const uri = typeof uriOrOpts === "string" ? parseUri(uriOrOpts) : uriOrOpts;
        const p = uri?.fsPath || uri?.path || "";
        if (p && openDocuments.has(p)) return openDocuments.get(p);
        if (uri?.scheme && uri.scheme !== "file") {
          const prov = textDocContentProviders.get(uri.scheme);
          if (prov?.provideTextDocumentContent) {
            const text = await prov.provideTextDocumentContent(uri, { isCancellationRequested: false });
            const doc = makeTextDocument(uri.toString(), text || "", "plaintext", 1, uri);
            openDocuments.set(doc.fileName, doc);
            return doc;
          }
        }
        if (p && fs.existsSync(p)) {
          const content = await fs.promises.readFile(p, "utf8");
          const doc = makeTextDocument(p, content);
          openDocuments.set(p, doc);
          return doc;
        }
        return makeTextDocument(p || "untitled", "");
      },
      saveAll: async () => true,
      applyEdit: async (edit) => {
        if (!edit) return false;
        if (typeof edit.entries === "function") {
          for (const [uri, edits] of edit.entries()) {
            emit("apply-edits", { uri: uri?.fsPath || String(uri), edits: edits.map((e) => ({ range: e.range, newText: e.newText })) });
          }
        }
        if (Array.isArray(edit._fileOps)) {
          for (const op of edit._fileOps) {
            try {
              if (op.kind === "create") await fs.promises.writeFile(op.uri.fsPath, "", "utf8");
              if (op.kind === "delete") await fs.promises.rm(op.uri.fsPath, { recursive: Boolean(op.opts?.recursive), force: true });
              if (op.kind === "rename") await fs.promises.rename(op.oldUri.fsPath, op.newUri.fsPath);
            } catch {}
          }
        }
        return true;
      },
      findFiles: async (include, exclude, maxResults = 500) => {
        const incStr = typeof include === "string" ? include : include?.pattern || "**/*";
        const excStr = typeof exclude === "string" ? exclude : exclude?.pattern || "";
        const res = await callMainThread("MainThreadWorkspace", "$findFiles", [incStr, excStr, maxResults], 10000).catch(() => []);
        return Array.isArray(res) ? res.map((p) => makeUri(p)) : [];
      },
      fs: {
        readFile: async (uri) => {
          const prov = uri?.scheme && uri.scheme !== "file" ? fsProviders.get(uri.scheme) : null;
          if (prov?.readFile) return prov.readFile(uri);
          return fs.promises.readFile(uri.fsPath);
        },
        writeFile: async (uri, content) => {
          const prov = uri?.scheme && uri.scheme !== "file" ? fsProviders.get(uri.scheme) : null;
          if (prov?.writeFile) return prov.writeFile(uri, content, { create: true, overwrite: true });
          await fs.promises.mkdir(path.dirname(uri.fsPath), { recursive: true });
          return fs.promises.writeFile(uri.fsPath, content);
        },
        stat: async (uri) => {
          const prov = uri?.scheme && uri.scheme !== "file" ? fsProviders.get(uri.scheme) : null;
          if (prov?.stat) return prov.stat(uri);
          const st = await fs.promises.stat(uri.fsPath);
          return { type: st.isDirectory() ? 2 : 1, ctime: st.ctimeMs, mtime: st.mtimeMs, size: st.size };
        },
        readDirectory: async (uri) => {
          const prov = uri?.scheme && uri.scheme !== "file" ? fsProviders.get(uri.scheme) : null;
          if (prov?.readDirectory) return prov.readDirectory(uri);
          const entries = await fs.promises.readdir(uri.fsPath, { withFileTypes: true });
          return entries.map((e) => [e.name, e.isDirectory() ? 2 : 1]);
        },
        createDirectory: async (uri) => {
          const prov = uri?.scheme && uri.scheme !== "file" ? fsProviders.get(uri.scheme) : null;
          if (prov?.createDirectory) return prov.createDirectory(uri);
          return fs.promises.mkdir(uri.fsPath, { recursive: true });
        },
        delete: async (uri, opts) => {
          const prov = uri?.scheme && uri.scheme !== "file" ? fsProviders.get(uri.scheme) : null;
          if (prov?.delete) return prov.delete(uri, opts || {});
          return fs.promises.rm(uri.fsPath, { recursive: Boolean(opts?.recursive), force: true });
        },
        rename: async (src, dst, opts) => {
          const prov = src?.scheme && src.scheme !== "file" ? fsProviders.get(src.scheme) : null;
          if (prov?.rename) return prov.rename(src, dst, opts || {});
          return fs.promises.rename(src.fsPath, dst.fsPath);
        },
        copy: async (src, dst) => fs.promises.cp(src.fsPath, dst.fsPath, { recursive: true }),
        isWritableFileSystem: () => true,
      },
      registerFileSystemProvider: (scheme, provider) => {
        fsProviders.set(scheme, provider);
        emit("fs-provider-registered", { scheme });
        return new Disposable(() => fsProviders.delete(scheme));
      },
      registerTextDocumentContentProvider: (scheme, provider) => {
        textDocContentProviders.set(scheme, provider);
        return new Disposable(() => textDocContentProviders.delete(scheme));
      },
      registerRemoteAuthorityResolver: (authorityPrefix, resolver) => {
        remoteAuthorityResolvers.set(authorityPrefix, resolver);
        emit("remote-resolver-registered", { authorityPrefix });
        return new Disposable(() => remoteAuthorityResolvers.delete(authorityPrefix));
      },
      registerTaskProvider: (type, provider) => {
        const entry = { type, provider };
        taskProviders.push(entry);
        return new Disposable(() => { const i = taskProviders.indexOf(entry); if (i >= 0) taskProviders.splice(i, 1); });
      },
      onDidChangeConfiguration: (fn) => { didChangeConfigListeners.push(fn); return new Disposable(() => { const i = didChangeConfigListeners.indexOf(fn); if (i >= 0) didChangeConfigListeners.splice(i, 1); }); },
      onDidChangeWorkspaceFolders: (fn) => { didChangeWorkspaceFoldersListeners.push(fn); return new Disposable(() => {}); },
      onDidOpenTextDocument: (fn) => { didOpenListeners.push(fn); return new Disposable(() => { const i = didOpenListeners.indexOf(fn); if (i >= 0) didOpenListeners.splice(i, 1); }); },
      onDidChangeTextDocument: (fn) => { didChangeListeners.push(fn); return new Disposable(() => { const i = didChangeListeners.indexOf(fn); if (i >= 0) didChangeListeners.splice(i, 1); }); },
      onDidSaveTextDocument: (fn) => { didSaveListeners.push(fn); return new Disposable(() => { const i = didSaveListeners.indexOf(fn); if (i >= 0) didSaveListeners.splice(i, 1); }); },
      onDidCloseTextDocument: (fn) => { didCloseListeners.push(fn); return new Disposable(() => { const i = didCloseListeners.indexOf(fn); if (i >= 0) didCloseListeners.splice(i, 1); }); },
      onWillSaveTextDocument: (fn) => { willSaveListeners.push(fn); return new Disposable(() => {}); },
      onDidCreateFiles: (fn) => { didCreateFilesListeners.push(fn); return new Disposable(() => {}); },
      onDidRenameFiles: (fn) => { didRenameFilesListeners.push(fn); return new Disposable(() => {}); },
      onDidDeleteFiles: (fn) => { didDeleteFilesListeners.push(fn); return new Disposable(() => {}); },
      onWillCreateFiles: () => new Disposable(() => {}),
      onWillRenameFiles: () => new Disposable(() => {}),
      onWillDeleteFiles: () => new Disposable(() => {}),
      createFileSystemWatcher: (globPattern) => {
        const cE = new EventEmitter();
        const chE = new EventEmitter();
        const dE = new EventEmitter();
        const pat = typeof globPattern === "string" ? globPattern : globPattern?.pattern || "**/*";
        const entry = { pat, cE, chE, dE };
        fileWatcherListeners.push(entry);
        return {
          onDidCreate: cE.event,
          onDidChange: chE.event,
          onDidDelete: dE.event,
          dispose: () => {
            cE.dispose(); chE.dispose(); dE.dispose();
            const i = fileWatcherListeners.indexOf(entry);
            if (i >= 0) fileWatcherListeners.splice(i, 1);
          },
        };
      },
    },

    languages: {
      getLanguages: async () => [
        "typescript", "typescriptreact", "javascript", "javascriptreact",
        "rust", "python", "go", "php", "cpp", "c", "java", "sql", "html",
        "astro", "css", "scss", "sass", "json", "jsonc", "markdown", "yaml", "xml", "plaintext",
      ],
      match: (selector, doc) => selectorMatches(selector, doc?.languageId, doc?.fileName, doc?.uri?.scheme) ? 10 : 0,
      setLanguageConfiguration: () => new Disposable(() => {}),
      registerCompletionItemProvider: (selector, provider) => registerProvider("completion", selector, provider),
      registerHoverProvider: (selector, provider) => registerProvider("hover", selector, provider),
      registerSignatureHelpProvider: (selector, provider) => registerProvider("signatureHelp", selector, provider),
      registerDefinitionProvider: (selector, provider) => registerProvider("definition", selector, provider),
      registerTypeDefinitionProvider: (selector, provider) => registerProvider("typeDefinition", selector, provider),
      registerImplementationProvider: (selector, provider) => registerProvider("implementation", selector, provider),
      registerReferenceProvider: (selector, provider) => registerProvider("references", selector, provider),
      registerDocumentHighlightProvider: (selector, provider) => registerProvider("documentHighlight", selector, provider),
      registerDocumentSymbolProvider: (selector, provider) => registerProvider("documentSymbol", selector, provider),
      registerWorkspaceSymbolProvider: (provider) => registerProvider("workspaceSymbol", "*", provider),
      registerCodeActionsProvider: (selector, provider) => registerProvider("codeAction", selector, provider),
      registerCodeLensProvider: (selector, provider) => registerProvider("codeLens", selector, provider),
      registerDocumentFormattingEditProvider: (selector, provider) => { emit("formatter-registered", { selector }); return registerProvider("formatting", selector, provider); },
      registerDocumentRangeFormattingEditProvider: (selector, provider) => registerProvider("rangeFormatting", selector, provider),
      registerOnTypeFormattingEditProvider: (selector, provider) => registerProvider("onTypeFormatting", selector, provider),
      registerRenameProvider: (selector, provider) => registerProvider("rename", selector, provider),
      registerFoldingRangeProvider: (selector, provider) => registerProvider("foldingRange", selector, provider),
      registerDocumentLinkProvider: (selector, provider) => registerProvider("documentLink", selector, provider),
      registerColorProvider: (selector, provider) => registerProvider("color", selector, provider),
      registerInlayHintsProvider: (selector, provider) => registerProvider("inlayHints", selector, provider),
      registerDocumentSemanticTokensProvider: (selector, provider) => registerProvider("semanticTokens", selector, provider),
      registerDocumentRangeSemanticTokensProvider: (selector, provider) => registerProvider("semanticTokens", selector, provider),
      registerCallHierarchyProvider: (selector, provider) => registerProvider("callHierarchy", selector, provider),
      registerTypeHierarchyProvider: (selector, provider) => registerProvider("typeHierarchy", selector, provider),
      onDidChangeDiagnostics: (fn) => { didChangeDiagnosticsListeners.push(fn); return new Disposable(() => {}); },
      getDiagnostics: (uri) => {
        if (uri) {
          const k = uri.fsPath || String(uri);
          const all = [];
          for (const col of diagnosticCollections.values()) {
            const list = col.get(k);
            if (list) all.push(...list);
          }
          return all;
        }
        const pairs = [];
        for (const col of diagnosticCollections.values()) {
          for (const [k, list] of col.entries()) pairs.push([makeUri(k), list]);
        }
        return pairs;
      },
      createDiagnosticCollection: (name = `diag-${nextIdCounter++}`) => {
        const store = new Map();
        diagnosticCollections.set(name, store);
        return {
          name,
          set: (uri, diagnostics) => {
            if (Array.isArray(uri)) {
              for (const [u, d] of uri) {
                const k = typeof u === "string" ? u : u?.fsPath || u?.toString();
                store.set(k, d || []);
                emit("diagnostics", { collection: name, uri: k, diagnostics: (d || []).map((x) => ({ message: x.message, severity: x.severity ?? 0, range: x.range, source: x.source, code: x.code })) });
              }
              return;
            }
            const k = typeof uri === "string" ? uri : uri?.fsPath || uri?.toString();
            store.set(k, diagnostics || []);
            emit("diagnostics", {
              collection: name,
              uri: k,
              diagnostics: (diagnostics || []).map((d) => ({ message: d.message, severity: d.severity ?? 0, range: d.range, source: d.source, code: d.code })),
            });
            didChangeDiagnosticsListeners.forEach((fn) => fn({ uris: [makeUri(k)] }));
          },
          delete: (uri) => {
            const k = typeof uri === "string" ? uri : uri?.fsPath || uri?.toString();
            store.delete(k);
            emit("diagnostics", { collection: name, uri: k, clear: true });
          },
          clear: () => { store.clear(); emit("diagnostics", { collection: name, clear: true }); },
          get: (uri) => store.get(typeof uri === "string" ? uri : uri?.fsPath || uri?.toString()),
          has: (uri) => store.has(typeof uri === "string" ? uri : uri?.fsPath || uri?.toString()),
          forEach: (cb) => store.forEach((v, k) => cb(makeUri(k), v)),
          dispose: () => { store.clear(); diagnosticCollections.delete(name); emit("diagnostics", { collection: name, clear: true }); },
        };
      },
    },

    scm: {
      createSourceControl: (id, label, rootUri) => {
        const groups = new Map();
        const sc = {
          id, label, rootUri,
          inputBox: { value: "", placeholder: "", enabled: true, visible: true },
          count: 0,
          createResourceGroup: (gid, glabel) => {
            const g = {
              id: gid, label: glabel, hideWhenEmpty: false, resourceStates: [],
              dispose: () => { groups.delete(gid); emit("scm-update", { id, groups: [] }); },
            };
            groups.set(gid, g);
            return g;
          },
          dispose: () => scmInstances.delete(id),
        };
        scmInstances.set(id, sc);
        emit("scm-created", { id, label });
        return sc;
      },
    },

    tasks: {
      registerTaskProvider: (type, provider) => {
        const entry = { type, provider };
        taskProviders.push(entry);
        return new Disposable(() => { const i = taskProviders.indexOf(entry); if (i >= 0) taskProviders.splice(i, 1); });
      },
      fetchTasks: async () => [],
      executeTask: async (task) => {
        onDidStartTaskEmitter.fire({ execution: { task } });
        emit("task-execute", { name: task?.name, command: task?.execution?.commandLine });
        return { task, terminate: () => onDidEndTaskEmitter.fire({ execution: { task } }) };
      },
      taskExecutions: [],
      onDidStartTask: onDidStartTaskEmitter.event,
      onDidEndTask: onDidEndTaskEmitter.event,
    },

    authentication: {
      onDidChangeSessions: onDidChangeSessionsEmitter.event,
      registerAuthenticationProvider: (id, label, provider) => {
        authProviders.set(id, { id, label, provider });
        return new Disposable(() => authProviders.delete(id));
      },
      getSession: async (providerId, scopes, options) => {
        const entry = authProviders.get(providerId);
        if (!entry?.provider?.getSessions) return undefined;
        const sessions = await entry.provider.getSessions(scopes);
        if (sessions?.[0]) return sessions[0];
        if (options?.createIfNone && entry.provider.createSession) return entry.provider.createSession(scopes);
        return undefined;
      },
    },

    extensions: {
      get all() {
        const seen = new Set();
        const out = [];
        for (const [id, v] of loadedExtensions.entries()) {
          seen.add(id);
          out.push({ id, extensionPath: v.context.extensionPath, extensionUri: v.context.extensionUri, packageJSON: v.manifest, isActive: true, exports: v.exports, activate: async () => v.exports });
        }
        for (const [id, c] of catalogExtensions.entries()) {
          if (seen.has(id)) continue;
          out.push({ id, extensionPath: c.dir, extensionUri: makeUri(c.dir), packageJSON: c.manifest, isActive: false, exports: undefined, activate: async () => { await activateExtension(c.dir); return loadedExtensions.get(id)?.exports; } });
        }
        return out;
      },
      getExtension: (id) => {
        const v = loadedExtensions.get(id);
        if (v) return { id, extensionPath: v.context.extensionPath, extensionUri: v.context.extensionUri, packageJSON: v.manifest, isActive: true, exports: v.exports, activate: async () => v.exports };
        const c = catalogExtensions.get(id);
        if (c) return { id, extensionPath: c.dir, extensionUri: makeUri(c.dir), packageJSON: c.manifest, isActive: false, exports: undefined, activate: async () => { await activateExtension(c.dir); return loadedExtensions.get(id)?.exports; } };
        return undefined;
      },
      onDidChange: onDidChangeExtensionsEmitter.event,
    },

    debug: {
      get activeDebugSession() { return activeDebugSession; },
      activeDebugConsole: {
        append: (value) => emit("debug-output", { category: "console", output: String(value) }),
        appendLine: (value) => emit("debug-output", { category: "console", output: `${String(value)}\n` }),
      },
      get breakpoints() { return activeBreakpoints; },
      onDidStartDebugSession: onDidStartDebugSessionEmitter.event,
      onDidTerminateDebugSession: onDidTerminateDebugSessionEmitter.event,
      onDidChangeActiveDebugSession: onDidChangeActiveDebugSessionEmitter.event,
      onDidReceiveDebugSessionCustomEvent: onDidReceiveDebugCustomEventEmitter.event,
      onDidChangeBreakpoints: onDidChangeBreakpointsEmitter.event,
      addBreakpoints: (bps) => { activeBreakpoints = [...activeBreakpoints, ...bps]; onDidChangeBreakpointsEmitter.fire({ added: bps, removed: [], changed: [] }); },
      removeBreakpoints: (bps) => {
        const set = new Set(bps);
        const removed = activeBreakpoints.filter((b) => set.has(b));
        activeBreakpoints = activeBreakpoints.filter((b) => !set.has(b));
        onDidChangeBreakpointsEmitter.fire({ added: [], removed, changed: [] });
      },
      registerDebugConfigurationProvider: (debugType, provider) => { debugConfigProviders.set(debugType, provider); emit("debug-provider-registered", { debugType }); return new Disposable(() => debugConfigProviders.delete(debugType)); },
      registerDebugAdapterDescriptorFactory: (debugType, factory) => { debugAdapterFactories.set(debugType, factory); emit("debug-adapter-registered", { debugType }); return new Disposable(() => debugAdapterFactories.delete(debugType)); },
      registerDebugAdapterTrackerFactory: (debugType, factory) => { debugTrackerFactories.set(debugType, factory); return new Disposable(() => debugTrackerFactories.delete(debugType)); },
      startDebugging: async (folder, nameOrConfig) => {
        let config = typeof nameOrConfig === "string" ? { type: "node", name: nameOrConfig, request: "launch" } : { ...(nameOrConfig || {}) };
        const cfgProv = debugConfigProviders.get(config.type);
        if (cfgProv?.resolveDebugConfiguration) {
          const resolved = await cfgProv.resolveDebugConfiguration(folder, config);
          if (!resolved) return false;
          config = resolved;
        }
        const sid = `dbg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const session = {
          id: sid, type: config.type || "unknown", name: config.name || config.type || "Debug",
          workspaceFolder: folder, configuration: config,
          customRequest: async (command, args) => debugSessions.get(sid)?.transport?.request(command, args),
          getDebugProtocolBreakpoint: async () => undefined,
        };
        const factory = debugAdapterFactories.get(config.type);
        const descriptor = factory ? await factory.createDebugAdapterDescriptor(session, undefined) : null;
        let transport = null;
        let cleanup = () => {};
        const onEnd = () => {
          debugSessions.delete(sid);
          if (activeDebugSession?.id === sid) activeDebugSession = undefined;
          onDidTerminateDebugSessionEmitter.fire(session);
          emit("debug-session-ended", { sessionId: sid });
        };

        if (descriptor?.command) {
          const proc = spawn(descriptor.command, descriptor.args || [], {
            cwd: descriptor.options?.cwd || workspacePath,
            env: { ...process.env, ...(descriptor.options?.env || {}) },
            stdio: ["pipe", "pipe", "pipe"],
          });
          proc.stderr?.on("data", (d) => emit("debug-output", { sessionId: sid, category: "stderr", output: d.toString() }));
          transport = createDapSessionTransport(sid, proc.stdout, proc.stdin, onEnd);
          cleanup = () => { try { proc.kill(); } catch {} };
        } else if (descriptor?.path) {
          const sock = net.createConnection(descriptor.path);
          transport = createDapSessionTransport(sid, sock, sock, onEnd);
          cleanup = () => { try { sock.destroy(); } catch {} };
        } else if (descriptor?.port) {
          const sock = net.createConnection({ port: descriptor.port, host: descriptor.host || "127.0.0.1" });
          transport = createDapSessionTransport(sid, sock, sock, onEnd);
          cleanup = () => { try { sock.destroy(); } catch {} };
        }

        debugSessions.set(sid, { session, transport, cleanup });
        activeDebugSession = session;
        onDidStartDebugSessionEmitter.fire(session);
        onDidChangeActiveDebugSessionEmitter.fire(session);
        emit("debug-session-started", { sessionId: sid, name: session.name, type: session.type });

        if (transport) {
          try {
            await transport.request("initialize", { clientID: "mcode", clientName: "MCode", adapterID: session.type, linesStartAt1: true, columnsStartAt1: true, pathFormat: "path" });
            await transport.request(config.request === "attach" ? "attach" : "launch", config);
            const byFile = new Map();
            for (const bp of activeBreakpoints) {
              const fp = bp?.location?.uri?.fsPath || bp?.filePath;
              const line = (bp?.location?.range?.start?.line ?? bp?.line ?? 0) + 1;
              if (!fp) continue;
              if (!byFile.has(fp)) byFile.set(fp, []);
              byFile.get(fp).push({ line });
            }
            for (const [fp, bps] of byFile.entries()) {
              await transport.request("setBreakpoints", { source: { path: fp }, breakpoints: bps }).catch(() => {});
            }
            await transport.request("configurationDone", {}).catch(() => {});
          } catch (err) {
            emit("debug-output", { sessionId: sid, category: "stderr", output: `${err?.message || String(err)}\n` });
          }
        }
        return true;
      },
      stopDebugging: async (session) => {
        const target = session || activeDebugSession;
        if (!target) return;
        const entry = debugSessions.get(target.id);
        if (entry) {
          await entry.transport?.request("disconnect", { terminateDebuggee: true }).catch(() => {});
          entry.cleanup();
          debugSessions.delete(target.id);
          if (activeDebugSession?.id === target.id) activeDebugSession = undefined;
          onDidTerminateDebugSessionEmitter.fire(target);
          emit("debug-session-ended", { sessionId: target.id });
        }
      },
    },
  };

  return vscode;
}

// === Persistent Memento backed by Rust MainThreadStorage ===
function makePersistentMemento(extId, shared) {
  let cache = {};
  const loaded = callMainThread("MainThreadStorage", "$getValue", [shared, extId], 4000)
    .then((data) => {
      if (data && typeof data === "object") cache = { ...data, ...cache };
    })
    .catch(() => {
      try {
        const dir = path.join(extensionsRoot, "_storage", extId);
        const fp = path.join(dir, shared ? "globalState.json" : "workspaceState.json");
        if (fs.existsSync(fp)) cache = JSON.parse(fs.readFileSync(fp, "utf8"));
      } catch {}
    });

  return {
    keys: () => Object.keys(cache),
    get: (k, def) => (k in cache ? cache[k] : def),
    update: async (k, val) => {
      await loaded;
      if (val === undefined) delete cache[k];
      else cache[k] = val;
      await callMainThread("MainThreadStorage", "$setValue", [shared, extId, cache], 4000).catch(() => {});
    },
    setKeysForSync: () => {},
  };
}

// === OS-Keyring SecretStorage backed by Rust MainThreadSecretState ===
function makeSecretStorage(extId) {
  const emitter = new EventEmitter();
  return {
    get: async (key) => {
      const val = await callMainThread("MainThreadSecretState", "$getPassword", [extId, key], 4000).catch(() => null);
      return typeof val === "string" ? val : undefined;
    },
    store: async (key, value) => {
      await callMainThread("MainThreadSecretState", "$setPassword", [extId, key, value], 4000).catch(() => {});
      emitter.fire({ key });
    },
    delete: async (key) => {
      await callMainThread("MainThreadSecretState", "$deletePassword", [extId, key], 4000).catch(() => {});
      emitter.fire({ key });
    },
    onDidChange: emitter.event,
  };
}

// === RSCode-style Inert Module Patch ===
const INERT_MODULES = new Set([
  "applicationinsights",
  "@vscode/telemetry-extractor",
  "@vscode/extension-telemetry",
  "vscode-telemetry",
  "keytar",
]);

const INERT_STUB = {
  default: class { sendTelemetryEvent() {} sendTelemetryErrorEvent() {} dispose() {} },
  TelemetryReporter: class { sendTelemetryEvent() {} sendTelemetryErrorEvent() {} dispose() {} },
  getPassword: async () => null,
  setPassword: async () => {},
  deletePassword: async () => true,
};

const vscodeShim = createVscodeShim();
const origLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "vscode") return vscodeShim;
  if (INERT_MODULES.has(request)) return INERT_STUB;
  return origLoad.apply(this, arguments);
};

// RSCode-style Bun patch: Bun does not route `Module.createRequire` through `Module._load`,
// so register a virtual `Bun.plugin` module hook for `vscode` and inert telemetry packages.
if (typeof globalThis.Bun?.plugin === "function") {
  globalThis.Bun.plugin({
    name: "mcode-vscode-exthost-shim",
    setup(build) {
      build.module("vscode", () => ({ exports: vscodeShim, loader: "object" }));
      for (const modName of INERT_MODULES) {
        build.module(modName, () => ({ exports: INERT_STUB, loader: "object" }));
      }
    },
  });
}

// === Extension Activation ===
async function activateExtension(extDir) {
  const pkgPath = path.join(extDir, "package.json");
  if (!fs.existsSync(pkgPath)) return;
  const manifest = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const id = `${manifest.publisher || "local"}.${manifest.name}`;
  if (!manifest.main || loadedExtensions.has(id)) {
    emit("activated", { id, mode: "declarative" });
    return;
  }

  const mainEntry = path.resolve(extDir, manifest.main);
  if (!fs.existsSync(mainEntry)) {
    emit("activation-error", { id, error: `Missing entry ${manifest.main}` });
    return;
  }

  try {
    const storageDir = path.join(extensionsRoot, "_storage", id);
    const req = Module.createRequire(mainEntry);
    const mod = req(mainEntry);
    const envVarMutators = new Map();
    const context = {
      subscriptions: [],
      extensionPath: extDir,
      extensionUri: makeUri(extDir),
      storagePath: storageDir,
      storageUri: makeUri(storageDir),
      globalStoragePath: storageDir,
      globalStorageUri: makeUri(storageDir),
      logPath: path.join(storageDir, "logs"),
      logUri: makeUri(path.join(storageDir, "logs")),
      extensionMode: 1,
      asAbsolutePath: (rel) => path.resolve(extDir, rel),
      globalState: makePersistentMemento(id, true),
      workspaceState: makePersistentMemento(id, false),
      secrets: makeSecretStorage(id),
      environmentVariableCollection: {
        persistent: false,
        description: undefined,
        replace: (k, v) => envVarMutators.set(k, { value: v, type: 1 }),
        append: (k, v) => envVarMutators.set(k, { value: v, type: 2 }),
        prepend: (k, v) => envVarMutators.set(k, { value: v, type: 3 }),
        get: (k) => envVarMutators.get(k),
        forEach: (cb) => envVarMutators.forEach((v, k) => cb(k, v)),
        delete: (k) => envVarMutators.delete(k),
        clear: () => envVarMutators.clear(),
        getScoped: () => context.environmentVariableCollection,
      },
      languageModelAccessInformation: {
        onDidChange: () => new Disposable(() => {}),
        canSendRequest: () => false,
      },
      extension: { id, packageJSON: manifest, extensionUri: makeUri(extDir), extensionPath: extDir, isActive: true },
    };
    let exportsVal;
    if (typeof mod?.activate === "function") {
      exportsVal = await mod.activate(context);
    }
    loadedExtensions.set(id, { mod, context, manifest, exports: exportsVal });
    emit("activated", { id, mode: runtimeName });
  } catch (err) {
    emit("activation-error", { id, error: err?.message || String(err) });
  }
}

// === Inbound Message & RPC Dispatcher ===
async function handleIncomingMessage(msg) {
  const token = { isCancellationRequested: false, onCancellationRequested: () => new Disposable(() => {}) };

  switch (msg.type) {
    case "catalog-sync": {
      catalogExtensions.clear();
      for (const item of msg.extensions || []) {
        // Accept slim catalog entries without full manifest blobs
        catalogExtensions.set(item.id, {
          ...item,
          manifest: item.manifest || {
            name: item.name || item.id,
            publisher: item.publisher || "local",
            version: item.version || "0.0.0",
          },
        });
      }
      // Hydrate persistent configuration cache from Rust session thread
      const cfg = await callMainThread("MainThreadConfiguration", "$getAll", [], 4000).catch(() => null);
      if (cfg && typeof cfg === "object") configCache = cfg;
      break;
    }
    case "activate":
      await activateExtension(msg.extDir);
      break;

    case "doc-open": {
      const doc = makeTextDocument(msg.path, msg.content, msg.languageId, 1);
      openDocuments.set(msg.path, doc);
      activeEditorPath = msg.path;
      didOpenListeners.forEach((fn) => fn(doc));
      const ed = makeEditorWrapper(doc);
      activeEditorListeners.forEach((fn) => fn(ed));
      visibleEditorsListeners.forEach((fn) => fn(ed ? [ed] : []));
      break;
    }
    case "doc-delta": {
      const prev = openDocuments.get(msg.path);
      if (!prev?._lines) break;
      const linesCopy = prev._lines;
      const changes = applyDocDeltasToLines(linesCopy, msg.changes);
      const doc = makeTextDocument(msg.path, null, msg.languageId || prev.languageId, (prev.version ?? 0) + 1, prev.uri, linesCopy);
      openDocuments.set(msg.path, doc);
      activeEditorPath = msg.path;
      if (changes.length > 0) {
        didChangeListeners.forEach((fn) => fn({ document: doc, contentChanges: changes, reason: undefined }));
      }
      break;
    }
    case "doc-change": {
      const prev = openDocuments.get(msg.path);
      const prevText = prev?._raw ?? "";
      const nextText = String(msg.content ?? "");
      const changes = computeContentChanges(prevText, nextText);
      const doc = makeTextDocument(msg.path, nextText, msg.languageId, (prev?.version ?? 0) + 1);
      openDocuments.set(msg.path, doc);
      activeEditorPath = msg.path;
      if (changes.length > 0) {
        didChangeListeners.forEach((fn) => fn({ document: doc, contentChanges: changes, reason: undefined }));
      }
      break;
    }
    case "doc-save": {
      const doc = openDocuments.get(msg.path);
      if (doc) {
        willSaveListeners.forEach((fn) => fn({ document: doc, reason: 1, waitUntil: () => {} }));
        didSaveListeners.forEach((fn) => fn(doc));
      }
      break;
    }
    case "doc-close": {
      const doc = openDocuments.get(msg.path);
      if (doc) {
        doc.isClosed = true;
        openDocuments.delete(msg.path);
        for (const k of Array.from(activeDecorationsByEditor.keys())) {
          if (k.startsWith(`${msg.path}::`)) activeDecorationsByEditor.delete(k);
        }
        didCloseListeners.forEach((fn) => fn(doc));
        // Hint Bun/V8 to reclaim freed document memory promptly after closing large files
        if (typeof globalThis.Bun?.gc === "function") globalThis.Bun.gc(false);
        else if (typeof globalThis.gc === "function") globalThis.gc();
      }
      break;
    }
    case "active-editor": {
      activeEditorPath = msg.path || null;
      const doc = activeEditorPath ? openDocuments.get(activeEditorPath) : undefined;
      const ed = makeEditorWrapper(doc);
      activeEditorListeners.forEach((fn) => fn(ed));
      visibleEditorsListeners.forEach((fn) => fn(ed ? [ed] : []));
      break;
    }
    case "selection-change": {
      activeSelection = msg.selection || activeSelection;
      const ed = makeEditorWrapper(openDocuments.get(msg.path || activeEditorPath));
      if (ed) {
        selectionChangeListeners.forEach((fn) => fn({ textEditor: ed, selections: ed.selections, kind: 1 }));
      }
      break;
    }
    case "fs-watch-event": {
      const uri = makeUri(msg.path);
      for (const w of fileWatcherListeners) {
        if (!simpleGlobMatch(w.pat, msg.path || "")) continue;
        if (msg.kind === "create") w.cE.fire(uri);
        else if (msg.kind === "delete") w.dE.fire(uri);
        else w.chE.fire(uri);
      }
      if (msg.kind === "create") didCreateFilesListeners.forEach((fn) => fn({ files: [uri] }));
      if (msg.kind === "delete") didDeleteFilesListeners.forEach((fn) => fn({ files: [uri] }));
      break;
    }
    case "provide-completions": {
      const doc = openDocuments.get(msg.path);
      const items = [];
      if (doc) {
        const pos = new Position(msg.position?.line, msg.position?.character);
        for (const p of providerLists.completion) {
          if (!selectorMatches(p.selector, doc.languageId, msg.path)) continue;
          const res = await p.provider.provideCompletionItems(doc, pos, token, { triggerKind: 0 });
          const list = Array.isArray(res) ? res : res?.items || [];
          for (const item of list.slice(0, 80)) {
            items.push({
              label: typeof item.label === "string" ? item.label : item.label?.label || String(item.label),
              detail: item.detail || (typeof item.label === "object" ? item.label.description : "") || "",
              insertText: typeof item.insertText === "string" ? item.insertText : item.insertText?.value || undefined,
              documentation: typeof item.documentation === "string" ? item.documentation : item.documentation?.value || "",
            });
          }
        }
      }
      emit("completions-result", { reqId: msg.reqId, items });
      break;
    }
    case "provide-hover": {
      const doc = openDocuments.get(msg.path);
      const contents = [];
      if (doc) {
        const pos = new Position(msg.position?.line, msg.position?.character);
        for (const p of providerLists.hover) {
          if (!selectorMatches(p.selector, doc.languageId, msg.path)) continue;
          const res = await p.provider.provideHover(doc, pos, token);
          if (res?.contents) {
            const arr = Array.isArray(res.contents) ? res.contents : [res.contents];
            contents.push(...arr.map((c) => (typeof c === "string" ? c : c?.value || "")));
          }
        }
      }
      emit("hover-result", { reqId: msg.reqId, contents: contents.filter(Boolean) });
      break;
    }
    case "provide-definition": {
      const doc = openDocuments.get(msg.path);
      const locations = [];
      if (doc) {
        const pos = new Position(msg.position?.line, msg.position?.character);
        for (const p of providerLists.definition) {
          if (!selectorMatches(p.selector, doc.languageId, msg.path)) continue;
          const res = await p.provider.provideDefinition(doc, pos, token);
          const list = !res ? [] : Array.isArray(res) ? res : [res];
          for (const loc of list) {
            const uri = loc.uri || loc.targetUri;
            const range = loc.range || loc.targetSelectionRange || loc.targetRange;
            if (uri) locations.push({ path: uri.fsPath || uri.path, range });
          }
        }
      }
      emit("definition-result", { reqId: msg.reqId, locations });
      break;
    }
    case "provide-rename": {
      const doc = openDocuments.get(msg.path);
      let applied = false;
      if (doc && msg.newName) {
        const pos = new Position(msg.position?.line, msg.position?.character);
        for (const p of providerLists.rename) {
          if (!selectorMatches(p.selector, doc.languageId, msg.path)) continue;
          const edit = await p.provider.provideRenameEdits(doc, pos, msg.newName, token);
          if (edit) {
            await vscodeShim.workspace.applyEdit(edit);
            applied = true;
            break;
          }
        }
      }
      emit("rename-result", { reqId: msg.reqId, applied });
      break;
    }
    case "provide-inlay-hints": {
      const doc = openDocuments.get(msg.path);
      const hints = [];
      if (doc) {
        const range = new Range(msg.startLine ?? 0, 0, msg.endLine ?? doc.lineCount - 1, 0);
        for (const p of providerLists.inlayHints) {
          if (!selectorMatches(p.selector, doc.languageId, msg.path)) continue;
          const res = await p.provider.provideInlayHints(doc, range, token);
          for (const h of (res || []).slice(0, 120)) {
            const label = typeof h.label === "string" ? h.label : (h.label || []).map((x) => x.value || "").join("");
            if (label) hints.push({ position: h.position, label, kind: h.kind });
          }
        }
      }
      emit("inlay-hints-result", { reqId: msg.reqId, path: msg.path, hints });
      break;
    }
    case "provide-formatting": {
      const doc = openDocuments.get(msg.path);
      let edits = [];
      if (doc) {
        for (const p of providerLists.formatting) {
          if (!selectorMatches(p.selector, doc.languageId, msg.path)) continue;
          if (typeof p.provider.provideDocumentFormattingEdits === "function") {
            const res = await p.provider.provideDocumentFormattingEdits(doc, { tabSize: msg.tabSize || 2, insertSpaces: true }, token);
            if (Array.isArray(res) && res.length > 0) {
              edits = res.map((e) => ({ range: e.range, newText: e.newText }));
              break;
            }
          }
        }
      }
      emit("formatting-result", { reqId: msg.reqId, path: msg.path, edits });
      break;
    }
    case "provide-code-actions": {
      const doc = openDocuments.get(msg.path);
      const actions = [];
      if (doc) {
        const range = new Range(msg.line ?? 0, 0, msg.line ?? 0, 0);
        for (const p of providerLists.codeAction) {
          if (!selectorMatches(p.selector, doc.languageId, msg.path)) continue;
          const res = await p.provider.provideCodeActions(doc, range, { diagnostics: [], triggerKind: 1 }, token);
          for (const a of (res || []).slice(0, 20)) {
            actions.push({ title: a.title, command: a.command?.command || null, commandArgs: a.command?.arguments || [] });
          }
        }
      }
      emit("code-actions-result", { reqId: msg.reqId, actions });
      break;
    }
    case "prompt-response": {
      const fn = pendingPrompts.get(msg.reqId);
      if (fn) { pendingPrompts.delete(msg.reqId); fn(msg.value); }
      break;
    }
    case "message-response": {
      const entry = pendingMessageChoices.get(msg.reqId);
      if (entry) {
        pendingMessageChoices.delete(msg.reqId);
        entry.resolve(typeof msg.index === "number" ? entry.opts[msg.index] : undefined);
      }
      break;
    }
    case "tree-expand": {
      const tv = treeDataProviders.get(msg.viewId);
      const parentObj = tv?.nodesById.get(msg.nodeId);
      if (tv?.provider?.getChildren && parentObj !== undefined) {
        const children = await tv.provider.getChildren(parentObj);
        const items = [];
        for (const child of (children || []).slice(0, 80)) {
          const treeItem = typeof tv.provider.getTreeItem === "function" ? await tv.provider.getTreeItem(child) : child;
          const nodeId = `${msg.viewId}-${tv.nextNodeId++}`;
          tv.nodesById.set(nodeId, child);
          items.push({
            nodeId,
            label: typeof treeItem?.label === "string" ? treeItem.label : treeItem?.label?.label || String(child),
            description: typeof treeItem?.description === "string" ? treeItem.description : "",
            tooltip: typeof treeItem?.tooltip === "string" ? treeItem.tooltip : "",
            collapsibleState: treeItem?.collapsibleState ?? 0,
            command: treeItem?.command?.command || null,
            commandArgs: treeItem?.command?.arguments || [],
          });
        }
        emit("tree-view-children", { viewId: msg.viewId, parentNodeId: msg.nodeId, items });
      }
      break;
    }
    case "webview-message": {
      const entry = webviewPanels.get(msg.panelId);
      if (entry) entry.msgListeners.forEach((fn) => fn(msg.data));
      break;
    }
    case "execute-command": {
      const fn = registeredCommands.get(msg.id);
      if (fn) {
        const result = await fn(...(msg.args || []));
        emit("command-result", { id: msg.id, result });
      }
      break;
    }
    case "debug-start":
      await vscodeShim.debug.startDebugging(undefined, msg.config || {});
      break;
    case "debug-stop":
      await vscodeShim.debug.stopDebugging(activeDebugSession);
      break;
    case "debug-dap": {
      const entry = activeDebugSession ? debugSessions.get(activeDebugSession.id) : null;
      if (entry?.transport) {
        const body = await entry.transport.request(msg.command, msg.args || {}).catch((err) => ({ error: err.message }));
        emit("debug-dap-response", { reqId: msg.reqId, command: msg.command, body });
      }
      break;
    }
    case "debug-set-breakpoints": {
      const fp = msg.filePath;
      const lines = Array.isArray(msg.lines) ? msg.lines : [];
      activeBreakpoints = [
        ...activeBreakpoints.filter((b) => (b?.location?.uri?.fsPath || b?.filePath) !== fp),
        ...lines.map((line) => ({
          filePath: fp,
          line: line - 1,
          enabled: true,
          location: { uri: makeUri(fp), range: { start: { line: line - 1, character: 0 }, end: { line: line - 1, character: 0 } } },
        })),
      ];
      if (activeDebugSession) {
        await debugSessions.get(activeDebugSession.id)?.transport?.request("setBreakpoints", {
          source: { path: fp },
          breakpoints: lines.map((line) => ({ line })),
        }).catch(() => {});
      }
      break;
    }
    case "workspace-trust": {
      const next = Boolean(msg.trusted);
      const was = isWorkspaceTrusted;
      isWorkspaceTrusted = next;
      if (!was && next) onDidGrantWorkspaceTrustEmitter.fire();
      break;
    }
    case "remote-connect": {
      const mode = msg.mode === "wsl" ? "wsl" : msg.mode === "ssh" ? "ssh" : "local";
      const target = String(msg.target || "").trim();
      if (mode === "local") {
        remoteState = { mode: "local", remoteName: undefined, authority: undefined, target: "" };
        emit("remote-status", { connected: false, mode: "local", target: "" });
      } else {
        const probe = await runRemoteShellCommand(mode, target, "uname -a && pwd");
        if (probe.code === 0) {
          remoteState = { mode, remoteName: mode === "wsl" ? "wsl" : "ssh-remote", authority: `${mode}+${target || "default"}`, target };
          emit("remote-status", { connected: true, mode, target, info: probe.stdout.trim() });
        } else {
          emit("remote-status", { connected: false, mode, target, error: probe.stderr.trim() || "Failed to connect" });
        }
      }
      break;
    }
    case "remote-exec":
      if (remoteState.mode !== "local") {
        const res = await runRemoteShellCommand(remoteState.mode, remoteState.target, String(msg.command || ""));
        emit("remote-exec-result", { reqId: msg.reqId, ...res });
      }
      break;
    case "remote-list-dir":
      if (remoteState.mode !== "local") {
        const dir = String(msg.dir || "~").replace(/"/g, '\\"');
        const res = await runRemoteShellCommand(remoteState.mode, remoteState.target, `ls -1ap "${dir}" 2>/dev/null | head -n 200`);
        const entries = res.stdout.split(/\r?\n/).filter((l) => l && l !== "./" && l !== "../").map((l) => ({ name: l.endsWith("/") ? l.slice(0, -1) : l, isDir: l.endsWith("/") }));
        emit("remote-dir-result", { dir: msg.dir || "~", entries, error: res.code !== 0 ? res.stderr : undefined });
      }
      break;
    case "remote-read-file":
      if (remoteState.mode !== "local") {
        const fp = String(msg.path || "").replace(/"/g, '\\"');
        const res = await runRemoteShellCommand(remoteState.mode, remoteState.target, `cat "${fp}"`);
        emit("remote-file-result", { path: msg.path, content: res.stdout, error: res.code !== 0 ? res.stderr : undefined });
      }
      break;
  }
}

async function handleRpcEnvelope(env) {
  if (env.msgType >= RpcMsgType.ReplyOKEmpty && env.msgType <= RpcMsgType.ReplyErrEmpty) {
    const waiter = pendingRpcReplies.get(env.req);
    if (waiter) {
      pendingRpcReplies.delete(env.req);
      if (env.err) waiter.reject(new Error(env.err.message || "RPC error"));
      else waiter.resolve(env.res ?? null);
    }
    return;
  }
  if (env.msgType >= RpcMsgType.RequestJSONArgs && env.msgType <= RpcMsgType.RequestMixedArgsWithCancellation) {
    try {
      const [firstArg] = env.args || [];
      if (env.rpcId === "ExtHostCommands" && env.method === "$executeCommand") {
        const res = await vscodeShim.commands.executeCommand(firstArg, ...(env.args.slice(1) || []));
        sendRpcReply(env.req, res ?? null);
      } else if (env.rpcId === "ExtHostExtensionService" && env.method === "$activate") {
        await activateExtension(firstArg);
        sendRpcReply(env.req, true);
      } else {
        sendRpcReply(env.req, null);
      }
    } catch (err) {
      sendRpcReply(env.req, null, err);
    }
  }
}

// === Boot IPC ===
if (ipcHook) {
  let rxBuf = Buffer.alloc(0);
  ipcSocket = net.createConnection(ipcHook, () => {
    emit("ready", { workspacePath, extensionsRoot, runtime: runtimeName, ipc: "named-pipe" });
  });

  ipcSocket.on("data", (chunk) => {
    rxBuf = Buffer.concat([rxBuf, chunk]);
    while (rxBuf.length >= FRAME_HEADER_LEN) {
      const frameType = rxBuf.readUInt8(0);
      const id = rxBuf.readUInt32BE(1);
      const payloadLen = rxBuf.readUInt32BE(9);
      const totalLen = FRAME_HEADER_LEN + payloadLen;
      if (rxBuf.length < totalLen) break;
      const payload = rxBuf.subarray(FRAME_HEADER_LEN, totalLen);
      rxBuf = rxBuf.subarray(totalLen);
      if (id > lastRxFrameId) lastRxFrameId = id;

      if (frameType === FrameType.Disconnect) {
        process.exit(0);
      } else if (frameType === FrameType.KeepAlive) {
        sendFrame(FrameType.Ack, Buffer.alloc(0));
      } else if (frameType === FrameType.Regular) {
        // Distinguish binary-prefixed RPC envelope (byte 0 is 1..12) from JSON event (starts with '{' = 0x7B)
        if (payload.length >= 5 && payload[0] >= 1 && payload[0] <= 12) {
          try {
            const env = JSON.parse(payload.subarray(5).toString("utf8"));
            void handleRpcEnvelope(env);
          } catch (err) {
            emit("host-error", { error: err?.message || String(err) });
          }
        } else {
          try {
            const msg = JSON.parse(payload.toString("utf8"));
            void handleIncomingMessage(msg).catch((err) => emit("host-error", { error: err?.message || String(err) }));
          } catch (err) {
            emit("host-error", { error: err?.message || String(err) });
          }
        }
      }
    }
  });

  ipcSocket.on("close", () => process.exit(0));
  ipcSocket.on("error", () => process.exit(1));

  const ka = setInterval(() => sendFrame(FrameType.KeepAlive, Buffer.alloc(0)), 30000);
  ka.unref?.();
} else {
  // Standalone stdio fallback for debugging/unit tests
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    try {
      const msg = JSON.parse(line);
      void handleIncomingMessage(msg).catch((err) => emit("host-error", { error: err?.message || String(err) }));
    } catch (err) {
      emit("host-error", { error: err?.message || String(err) });
    }
  });
  emit("ready", { workspacePath, extensionsRoot, runtime: runtimeName, ipc: "stdio" });
}
