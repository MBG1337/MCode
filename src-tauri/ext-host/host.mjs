import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import Module from "node:module";
import { spawn } from "node:child_process";
import net from "node:net";

const workspacePath = process.argv[2] || process.cwd();
const extensionsRoot = process.argv[3] || "";

const registeredCommands = new Map();
const completionProviders = [];
const hoverProviders = [];
const formattingProviders = [];
const codeActionProviders = [];
const definitionProviders = [];
const treeDataProviders = new Map();
const webviewProviders = new Map();
const webviewPanels = new Map();
const pendingPrompts = new Map();
const openDocuments = new Map();
const loadedExtensions = new Map();
const fsProviders = new Map();
const remoteAuthorityResolvers = new Map();

const debugConfigProviders = new Map();
const debugAdapterFactories = new Map();
const debugTrackerFactories = new Map();
const debugSessions = new Map();
let activeDebugSession = undefined;
let activeBreakpoints = [];
let isWorkspaceTrusted = true;
let remoteState = { mode: "local", remoteName: undefined, authority: undefined, target: "" };

const didOpenListeners = [];
const didChangeListeners = [];
const didSaveListeners = [];
const didCloseListeners = [];
const activeEditorListeners = [];
const selectionChangeListeners = [];

let activeEditorPath = null;
let activeSelection = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

function emit(type, payload) {
  process.stdout.write(JSON.stringify({ type, payload }) + "\n");
}

function makeUri(fsPath) {
  const raw = String(fsPath || "");
  const normalized = raw.replace(/\\/g, "/");
  return {
    scheme: "file",
    authority: "",
    fsPath: raw,
    path: normalized.startsWith("/") ? normalized : `/${normalized}`,
    query: "",
    fragment: "",
    with(change) {
      return makeUri(change?.path ?? change?.fsPath ?? raw);
    },
    toJSON() {
      return { scheme: "file", path: this.path, fsPath: this.fsPath };
    },
    toString: () => `file:///${normalized.replace(/^\/+/, "")}`,
  };
}

function joinUri(base, ...segments) {
  const basePath = typeof base === "string" ? base : base?.fsPath || base?.path || "";
  return makeUri(path.join(basePath, ...segments));
}

function positionAtInLines(lines, offset) {
  let cur = 0;
  for (let i = 0; i < lines.length; i++) {
    const len = lines[i].length + 1;
    if (cur + len > offset) return { line: i, character: Math.max(0, offset - cur) };
    cur += len;
  }
  const last = Math.max(0, lines.length - 1);
  return { line: last, character: (lines[last] || "").length };
}

function offsetAtInLines(lines, pos) {
  let off = 0;
  const line = Math.max(0, Math.min(pos?.line ?? 0, lines.length - 1));
  for (let i = 0; i < line; i++) off += lines[i].length + 1;
  return off + Math.max(0, Math.min(pos?.character ?? 0, (lines[line] || "").length));
}

function makeTextDocument(fsPath, content, languageId = "plaintext", version = 1) {
  const lines = content.split(/\r?\n/);
  const doc = {
    uri: makeUri(fsPath),
    fileName: fsPath,
    languageId,
    version,
    isDirty: false,
    isClosed: false,
    eol: content.includes("\r\n") ? 2 : 1,
    lineCount: lines.length,
    getText: (range) => {
      if (!range) return content;
      const startOff = offsetAtInLines(lines, range.start);
      const endOff = offsetAtInLines(lines, range.end);
      return content.slice(Math.min(startOff, endOff), Math.max(startOff, endOff));
    },
    lineAt: (lineOrPos) => {
      const idx = Math.max(
        0,
        Math.min(typeof lineOrPos === "number" ? lineOrPos : lineOrPos?.line ?? 0, Math.max(0, lines.length - 1))
      );
      const text = lines[idx] ?? "";
      const firstNonWs = text.search(/\S/);
      return {
        lineNumber: idx,
        text,
        range: { start: { line: idx, character: 0 }, end: { line: idx, character: text.length } },
        rangeIncludingLineBreak: { start: { line: idx, character: 0 }, end: { line: idx + 1, character: 0 } },
        firstNonWhitespaceCharacterIndex: firstNonWs === -1 ? text.length : firstNonWs,
        isEmptyOrWhitespace: firstNonWs === -1,
      };
    },
    positionAt: (offset) => positionAtInLines(lines, offset),
    offsetAt: (pos) => offsetAtInLines(lines, pos),
    validatePosition: (pos) => {
      const line = Math.max(0, Math.min(pos?.line ?? 0, Math.max(0, lines.length - 1)));
      const character = Math.max(0, Math.min(pos?.character ?? 0, (lines[line] || "").length));
      return { line, character };
    },
    validateRange: (range) => ({
      start: doc.validatePosition(range.start),
      end: doc.validatePosition(range.end),
    }),
    getWordRangeAtPosition: (pos, regex = /[A-Za-z0-9_$]+/) => {
      const lineIdx = Math.max(0, Math.min(pos?.line ?? 0, Math.max(0, lines.length - 1)));
      const lineText = lines[lineIdx] ?? "";
      const ch = Math.max(0, Math.min(pos?.character ?? 0, lineText.length));
      const flags = regex.flags.includes("g") ? regex.flags : `${regex.flags}g`;
      const re = new RegExp(regex.source, flags);
      let m;
      while ((m = re.exec(lineText)) !== null) {
        if (m.index <= ch && m.index + m[0].length >= ch) {
          return {
            start: { line: lineIdx, character: m.index },
            end: { line: lineIdx, character: m.index + m[0].length },
          };
        }
        if (m[0].length === 0) re.lastIndex++;
      }
      return undefined;
    },
    save: async () => true,
  };
  return doc;
}

class Position {
  constructor(line, character) {
    this.line = line;
    this.character = character;
  }
  isEqual(other) {
    return this.line === other?.line && this.character === other?.character;
  }
  translate(lineDelta = 0, charDelta = 0) {
    return new Position(this.line + lineDelta, this.character + charDelta);
  }
  with(line = this.line, character = this.character) {
    return new Position(line, character);
  }
}

class Range {
  constructor(start, end, c, d) {
    if (typeof start === "number") {
      this.start = new Position(start, end);
      this.end = new Position(c, d);
    } else {
      this.start = start;
      this.end = end;
    }
  }
  get isEmpty() {
    return this.start.line === this.end.line && this.start.character === this.end.character;
  }
  get isSingleLine() {
    return this.start.line === this.end.line;
  }
  contains(posOrRange) {
    if (posOrRange?.start) {
      return this.contains(posOrRange.start) && this.contains(posOrRange.end);
    }
    const p = posOrRange;
    if (!p) return false;
    if (p.line < this.start.line || p.line > this.end.line) return false;
    if (p.line === this.start.line && p.character < this.start.character) return false;
    if (p.line === this.end.line && p.character > this.end.character) return false;
    return true;
  }
}

class Selection extends Range {
  constructor(anchor, active, c, d) {
    if (typeof anchor === "number") {
      super(anchor, active, c, d);
      this.anchor = new Position(anchor, active);
      this.active = new Position(c, d);
    } else {
      super(anchor, active);
      this.anchor = anchor;
      this.active = active;
    }
  }
}

class TextEdit {
  constructor(range, newText) {
    this.range = range;
    this.newText = newText;
  }
  static replace(range, newText) {
    return new TextEdit(range, newText);
  }
  static insert(position, newText) {
    return new TextEdit(new Range(position, position), newText);
  }
  static delete(range) {
    return new TextEdit(range, "");
  }
}

class WorkspaceEdit {
  constructor() {
    this._edits = [];
  }
  replace(uri, range, newText) {
    this._edits.push({ uri: uri?.fsPath || uri?.toString(), range, newText });
  }
  insert(uri, position, newText) {
    this._edits.push({ uri: uri?.fsPath || uri?.toString(), range: new Range(position, position), newText });
  }
  delete(uri, range) {
    this._edits.push({ uri: uri?.fsPath || uri?.toString(), range, newText: "" });
  }
  set(uri, edits) {
    for (const e of edits || []) {
      this._edits.push({ uri: uri?.fsPath || uri?.toString(), range: e.range, newText: e.newText });
    }
  }
  entries() {
    return this._edits.map((e) => [makeUri(e.uri), [new TextEdit(e.range, e.newText)]]);
  }
}

function makeEditorWrapper(doc) {
  if (!doc) return undefined;
  return {
    document: doc,
    selection: new Selection(
      new Position(activeSelection.start.line, activeSelection.start.character),
      new Position(activeSelection.end.line, activeSelection.end.character)
    ),
    selections: [
      new Selection(
        new Position(activeSelection.start.line, activeSelection.start.character),
        new Position(activeSelection.end.line, activeSelection.end.character)
      ),
    ],
    options: { tabSize: 2, insertSpaces: true },
    edit: async (cb) => {
      const builder = {
        edits: [],
        replace: (rangeOrSel, text) => builder.edits.push({ range: rangeOrSel, newText: text }),
        insert: (pos, text) => builder.edits.push({ range: new Range(pos, pos), newText: text }),
        delete: (range) => builder.edits.push({ range, newText: "" }),
      };
      cb(builder);
      if (builder.edits.length > 0) {
        emit("apply-edits", { uri: doc.fileName, edits: builder.edits });
      }
      return true;
    },
    setDecorations: () => {},
    revealRange: () => {},
  };
}

class EventEmitter {
  constructor() {
    this.listeners = [];
    this.event = (fn) => {
      this.listeners.push(fn);
      return {
        dispose: () => {
          this.listeners = this.listeners.filter((l) => l !== fn);
        },
      };
    };
  }
  fire(data) {
    for (const l of this.listeners) {
      try {
        l(data);
      } catch {}
    }
  }
  dispose() {
    this.listeners = [];
  }
}

function createDapSessionTransport(sessionId, config, readable, writable, onClose) {
  let seq = 1;
  let buffer = Buffer.alloc(0);
  const pending = new Map();

  const sendRaw = (obj) => {
    const json = JSON.stringify(obj);
    const frame = `Content-Length: ${Buffer.byteLength(json, "utf8")}\r\n\r\n${json}`;
    try {
      writable.write(frame, "utf8");
    } catch {}
  };

  const request = (command, args = {}) =>
    new Promise((resolve, reject) => {
      const id = seq++;
      pending.set(id, { resolve, reject, command });
      sendRaw({ seq: id, type: "request", command, arguments: args });
      setTimeout(() => {
        if (pending.delete(id)) {
          reject(new Error(`DAP request '${command}' timed out`));
        }
      }, 15000);
    });

  readable.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) break;
      const header = buffer.slice(0, headerEnd).toString("utf8");
      const m = header.match(/Content-Length:\s*(\d+)/i);
      if (!m) {
        buffer = buffer.slice(headerEnd + 4);
        continue;
      }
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

function createVscodeShim() {
  const onDidStartDebugSessionEmitter = new EventEmitter();
  const onDidTerminateDebugSessionEmitter = new EventEmitter();
  const onDidChangeActiveDebugSessionEmitter = new EventEmitter();
  const onDidReceiveDebugCustomEventEmitter = new EventEmitter();
  const onDidChangeBreakpointsEmitter = new EventEmitter();
  const onDidGrantWorkspaceTrustEmitter = new EventEmitter();

  return {
    version: "1.96.0",
    env: {
      appName: "MCode",
      appRoot: workspacePath,
      language: "en",
      uriScheme: "mcode",
      get remoteName() {
        return remoteState.remoteName;
      },
      machineId: "mcode-" + (typeof crypto === "object" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : "dev"),
      sessionId: "mcode-session-" + Date.now(),
      clipboard: {
        readText: async () => "",
        writeText: async () => {},
      },
      openExternal: async (uri) => {
        emit("open-external", { url: uri?.toString?.() || String(uri) });
        return true;
      },
    },
    Uri: {
      file: makeUri,
      parse: (raw) => makeUri(String(raw || "").replace(/^file:\/\/\/?/, "")),
      joinPath: joinUri,
    },
    Position,
    Range,
    Selection,
    TextEdit,
    WorkspaceEdit,
    Location: class {
      constructor(uri, rangeOrPos) {
        this.uri = uri;
        this.range = rangeOrPos?.start ? rangeOrPos : new Range(rangeOrPos, rangeOrPos);
      }
    },
    CompletionItem: class {
      constructor(label, kind) {
        this.label = label;
        this.kind = kind;
      }
    },
    CompletionList: class {
      constructor(items = [], isIncomplete = false) {
        this.items = items;
        this.isIncomplete = isIncomplete;
      }
    },
    SnippetString: class {
      constructor(value = "") {
        this.value = value;
      }
    },
    CompletionItemKind: {
      Text: 0,
      Method: 1,
      Function: 2,
      Constructor: 3,
      Field: 4,
      Variable: 5,
      Class: 6,
      Interface: 7,
      Module: 8,
      Property: 9,
      Unit: 10,
      Value: 11,
      Enum: 12,
      Keyword: 13,
      Snippet: 14,
      Color: 15,
      File: 16,
      Reference: 17,
      Folder: 18,
    },
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
    Diagnostic: class {
      constructor(range, message, severity = 0) {
        this.range = range;
        this.message = message;
        this.severity = severity;
      }
    },
    CodeActionKind: {
      Empty: "",
      QuickFix: "quickfix",
      Refactor: "refactor",
      RefactorExtract: "refactor.extract",
      RefactorInline: "refactor.inline",
      RefactorRewrite: "refactor.rewrite",
      Source: "source",
      SourceOrganizeImports: "source.organizeImports",
      SourceFixAll: "source.fixAll",
    },
    CodeAction: class {
      constructor(title, kind) {
        this.title = title;
        this.kind = kind;
      }
    },
    Hover: class {
      constructor(contents, range) {
        this.contents = contents;
        this.range = range;
      }
    },
    MarkdownString: class {
      constructor(value = "") {
        this.value = value;
      }
      appendMarkdown(s) {
        this.value += s;
        return this;
      }
      appendCodeblock(code, lang = "") {
        this.value += `\n\`\`\`${lang}\n${code}\n\`\`\`\n`;
        return this;
      }
      appendText(s) {
        this.value += s;
        return this;
      }
    },
    ThemeColor: class {
      constructor(id) {
        this.id = id;
      }
    },
    ThemeIcon: class {
      constructor(id, color) {
        this.id = id;
        this.color = color;
      }
    },
    EndOfLine: { LF: 1, CRLF: 2 },
    FileType: { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 },
    FileChangeType: { Changed: 1, Created: 2, Deleted: 3 },
    OverviewRulerLane: { Left: 1, Center: 2, Right: 4, Full: 7 },
    StatusBarAlignment: { Left: 1, Right: 2 },
    ExtensionMode: { Production: 1, Development: 2, Test: 3 },
    DebugAdapterExecutable: class {
      constructor(command, args = [], options = {}) {
        this.command = command;
        this.args = args;
        this.options = options;
      }
    },
    DebugAdapterServer: class {
      constructor(port, host = "127.0.0.1") {
        this.port = port;
        this.host = host;
      }
    },
    DebugAdapterInlineImplementation: class {
      constructor(implementation) {
        this.implementation = implementation;
      }
    },
    SourceBreakpoint: class {
      constructor(location, enabled = true, condition, hitCondition, logMessage) {
        this.location = location;
        this.enabled = enabled;
        this.condition = condition;
        this.hitCondition = hitCondition;
        this.logMessage = logMessage;
      }
    },
    FunctionBreakpoint: class {
      constructor(functionName, enabled = true, condition, hitCondition) {
        this.functionName = functionName;
        this.enabled = enabled;
        this.condition = condition;
        this.hitCondition = hitCondition;
      }
    },
    CancellationTokenSource: class {
      constructor() {
        this.token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => {} }) };
      }
      cancel() {
        this.token.isCancellationRequested = true;
      }
      dispose() {}
    },
    Disposable: {
      from: (...items) => ({
        dispose: () => items.forEach((d) => d?.dispose?.()),
      }),
    },
    EventEmitter,
    commands: {
      registerCommand: (id, cb) => {
        registeredCommands.set(id, cb);
        emit("command-registered", { id });
        return { dispose: () => registeredCommands.delete(id) };
      },
      registerTextEditorCommand: (id, cb) => {
        registeredCommands.set(id, (...args) => {
          const editor = makeEditorWrapper(openDocuments.get(activeEditorPath));
          if (editor) return cb(editor, { replace() {}, insert() {}, delete() {} }, ...args);
        });
        emit("command-registered", { id });
        return { dispose: () => registeredCommands.delete(id) };
      },
      executeCommand: async (id, ...args) => {
        const fn = registeredCommands.get(id);
        if (fn) return fn(...args);
        emit("execute-command", { id, args });
        return undefined;
      },
      getCommands: async () => Array.from(registeredCommands.keys()),
    },
    window: {
      get activeTextEditor() {
        return makeEditorWrapper(openDocuments.get(activeEditorPath));
      },
      get visibleTextEditors() {
        return Array.from(openDocuments.values()).map((d) => makeEditorWrapper(d));
      },
      onDidChangeActiveTextEditor: (fn) => {
        activeEditorListeners.push(fn);
        return { dispose: () => {} };
      },
      onDidChangeTextEditorSelection: (fn) => {
        selectionChangeListeners.push(fn);
        return { dispose: () => {} };
      },
      showTextDocument: async (docOrUri) => {
        const p = typeof docOrUri === "string" ? docOrUri : docOrUri?.fsPath || docOrUri?.fileName;
        if (p) emit("open-file", { path: p });
        return makeEditorWrapper(openDocuments.get(p));
      },
      showInformationMessage: async (msg, ...items) => {
        emit("notification", { level: "info", msg, items });
        return items[0];
      },
      showWarningMessage: async (msg, ...items) => {
        emit("notification", { level: "warn", msg, items });
        return items[0];
      },
      showErrorMessage: async (msg, ...items) => {
        emit("notification", { level: "error", msg, items });
        return items[0];
      },
      showQuickPick: async (items, options = {}) => {
        const resolved = await items;
        const arr = Array.isArray(resolved) ? resolved : [];
        const normalized = arr.map((it, idx) =>
          typeof it === "string"
            ? { index: idx, label: it, description: "", detail: "" }
            : { index: idx, label: it?.label || String(it), description: it?.description || "", detail: it?.detail || "" }
        );
        const reqId = `qp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        return new Promise((resolve) => {
          pendingPrompts.set(reqId, (pickedIdx) => {
            if (typeof pickedIdx === "number" && pickedIdx >= 0 && pickedIdx < arr.length) {
              resolve(arr[pickedIdx]);
            } else {
              resolve(undefined);
            }
          });
          emit("prompt-request", {
            reqId,
            kind: "quickpick",
            placeHolder: options?.placeHolder || options?.title || "Select an option",
            items: normalized,
          });
        });
      },
      showInputBox: async (options = {}) => {
        const reqId = `ib-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
      registerTreeDataProvider: (viewId, provider) => {
        treeDataProviders.set(viewId, provider);
        void (async () => {
          try {
            const roots = (await provider.getChildren?.()) || [];
            const items = await Promise.all(
              roots.slice(0, 60).map(async (el) => {
                const ti = provider.getTreeItem ? await provider.getTreeItem(el) : el;
                return {
                  label: typeof ti?.label === "string" ? ti.label : ti?.label?.label || String(ti?.label || "Item"),
                  description: ti?.description || "",
                  tooltip: typeof ti?.tooltip === "string" ? ti.tooltip : "",
                  collapsibleState: ti?.collapsibleState ?? 0,
                  command: ti?.command?.command || null,
                };
              })
            );
            emit("tree-view-data", { viewId, items });
          } catch {}
        })();
        return { dispose: () => treeDataProviders.delete(viewId) };
      },
      createTreeView: (viewId, options) => {
        const reg = options?.treeDataProvider
          ? vscodeShim.window.registerTreeDataProvider(viewId, options.treeDataProvider)
          : { dispose: () => {} };
        return {
          visible: true,
          selection: [],
          onDidChangeSelection: () => ({ dispose: () => {} }),
          onDidChangeVisibility: () => ({ dispose: () => {} }),
          reveal: async () => {},
          dispose: () => reg.dispose(),
        };
      },
      createWebviewPanel: (viewType, title, _showOptions, _options) => {
        const panelId = `wv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const msgListeners = [];
        let htmlVal = "";
        const webview = {
          options: {},
          cspSource: "self",
          asWebviewUri: (uri) => uri,
          postMessage: async (data) => {
            emit("webview-post-message", { panelId, data });
            return true;
          },
          onDidReceiveMessage: (fn) => {
            msgListeners.push(fn);
            return { dispose: () => {} };
          },
          get html() {
            return htmlVal;
          },
          set html(next) {
            htmlVal = String(next || "");
            emit("webview-html", { panelId, viewType, title, html: htmlVal });
          },
        };
        const panel = {
          viewType,
          title,
          webview,
          visible: true,
          active: true,
          onDidDispose: () => ({ dispose: () => {} }),
          onDidChangeViewState: () => ({ dispose: () => {} }),
          reveal: () => {},
          dispose: () => webviewPanels.delete(panelId),
        };
        webviewPanels.set(panelId, { panel, msgListeners });
        return panel;
      },
      registerWebviewViewProvider: (viewId, provider) => {
        webviewProviders.set(viewId, provider);
        return { dispose: () => webviewProviders.delete(viewId) };
      },
      withProgress: async (_opts, task) =>
        task({ report: () => {} }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => {} }) }),
      createTextEditorDecorationType: () => ({ key: `deco-${Date.now()}`, dispose: () => {} }),
      createStatusBarItem: (alignment = 2, priority = 0) => ({
        alignment,
        priority,
        text: "",
        tooltip: "",
        command: undefined,
        show: () => {},
        hide: () => {},
        dispose: () => {},
      }),
      createOutputChannel: (name) => ({
        name,
        append: (text) => emit("output", { channel: name, text }),
        appendLine: (text) => emit("output", { channel: name, text: `${text}\n` }),
        clear: () => {},
        show: () => {},
        hide: () => {},
        dispose: () => {},
      }),
    },
    workspace: {
      name: path.basename(workspacePath),
      rootPath: workspacePath,
      rootUri: makeUri(workspacePath),
      workspaceFile: undefined,
      workspaceFolders: [{ uri: makeUri(workspacePath), name: path.basename(workspacePath), index: 0 }],
      get textDocuments() {
        return Array.from(openDocuments.values());
      },
      saveAll: async () => true,
      getWorkspaceFolder: (uri) => {
        const p = uri?.fsPath || "";
        if (p.toLowerCase().startsWith(workspacePath.toLowerCase())) {
          return { uri: makeUri(workspacePath), name: path.basename(workspacePath), index: 0 };
        }
        return undefined;
      },
      asRelativePath: (pathOrUri) => {
        const p = typeof pathOrUri === "string" ? pathOrUri : pathOrUri?.fsPath || "";
        return path.relative(workspacePath, p).replace(/\\/g, "/");
      },
      getConfiguration: () => ({
        get: (_k, def) => def,
        has: () => false,
        inspect: () => undefined,
        update: async () => {},
      }),
      openTextDocument: async (uriOrPath) => {
        const p = typeof uriOrPath === "string" ? uriOrPath : uriOrPath?.fsPath;
        if (p && openDocuments.has(p)) return openDocuments.get(p);
        if (p && fs.existsSync(p)) {
          const content = fs.readFileSync(p, "utf8");
          const doc = makeTextDocument(p, content);
          openDocuments.set(p, doc);
          return doc;
        }
        return makeTextDocument(p || "untitled", "");
      },
      applyEdit: async (edit) => {
        const byUri = new Map();
        for (const [uri, edits] of edit.entries()) {
          const key = uri.fsPath || uri.toString();
          const list = byUri.get(key) || [];
          list.push(...edits);
          byUri.set(key, list);
        }
        for (const [uri, edits] of byUri.entries()) {
          emit("apply-edits", { uri, edits });
        }
        return true;
      },
      findFiles: async () => [],
      fs: {
        readFile: async (uri) => {
          const prov = uri?.scheme && uri.scheme !== "file" ? fsProviders.get(uri.scheme) : null;
          if (prov?.readFile) return prov.readFile(uri);
          return fs.promises.readFile(uri.fsPath);
        },
        writeFile: async (uri, content) => {
          const prov = uri?.scheme && uri.scheme !== "file" ? fsProviders.get(uri.scheme) : null;
          if (prov?.writeFile) return prov.writeFile(uri, content, { create: true, overwrite: true });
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
      },
      registerFileSystemProvider: (scheme, provider) => {
        fsProviders.set(scheme, provider);
        emit("fs-provider-registered", { scheme });
        return { dispose: () => fsProviders.delete(scheme) };
      },
      registerRemoteAuthorityResolver: (authorityPrefix, resolver) => {
        remoteAuthorityResolvers.set(authorityPrefix, resolver);
        emit("remote-resolver-registered", { authorityPrefix });
        return { dispose: () => remoteAuthorityResolvers.delete(authorityPrefix) };
      },
      onDidChangeConfiguration: () => ({ dispose: () => {} }),
      onDidChangeWorkspaceFolders: () => ({ dispose: () => {} }),
      get isTrusted() {
        return isWorkspaceTrusted;
      },
      onDidGrantWorkspaceTrust: onDidGrantWorkspaceTrustEmitter.event,
      onDidOpenTextDocument: (fn) => {
        didOpenListeners.push(fn);
        return { dispose: () => {} };
      },
      onDidChangeTextDocument: (fn) => {
        didChangeListeners.push(fn);
        return { dispose: () => {} };
      },
      onDidSaveTextDocument: (fn) => {
        didSaveListeners.push(fn);
        return { dispose: () => {} };
      },
      onDidCloseTextDocument: (fn) => {
        didCloseListeners.push(fn);
        return { dispose: () => {} };
      },
      createFileSystemWatcher: () => ({
        onDidCreate: () => ({ dispose: () => {} }),
        onDidChange: () => ({ dispose: () => {} }),
        onDidDelete: () => ({ dispose: () => {} }),
        dispose: () => {},
      }),
    },
    languages: {
      getLanguages: async () => [
        "typescript",
        "typescriptreact",
        "javascript",
        "javascriptreact",
        "rust",
        "python",
        "go",
        "php",
        "cpp",
        "java",
        "sql",
        "html",
        "astro",
        "css",
        "scss",
        "json",
        "markdown",
        "yaml",
        "xml",
      ],
      setLanguageConfiguration: () => ({ dispose: () => {} }),
      registerCompletionItemProvider: (selector, provider) => {
        const entry = { selector, provider };
        completionProviders.push(entry);
        return {
          dispose: () => {
            const idx = completionProviders.indexOf(entry);
            if (idx >= 0) completionProviders.splice(idx, 1);
          },
        };
      },
      registerHoverProvider: (selector, provider) => {
        const entry = { selector, provider };
        hoverProviders.push(entry);
        return {
          dispose: () => {
            const idx = hoverProviders.indexOf(entry);
            if (idx >= 0) hoverProviders.splice(idx, 1);
          },
        };
      },
      registerDocumentFormattingEditProvider: (selector, provider) => {
        const entry = { selector, provider };
        formattingProviders.push(entry);
        emit("formatter-registered", { selector });
        return {
          dispose: () => {
            const idx = formattingProviders.indexOf(entry);
            if (idx >= 0) formattingProviders.splice(idx, 1);
          },
        };
      },
      registerDocumentRangeFormattingEditProvider: (selector, provider) => {
        const entry = { selector, provider };
        formattingProviders.push(entry);
        return {
          dispose: () => {
            const idx = formattingProviders.indexOf(entry);
            if (idx >= 0) formattingProviders.splice(idx, 1);
          },
        };
      },
      registerCodeActionsProvider: (selector, provider) => {
        const entry = { selector, provider };
        codeActionProviders.push(entry);
        return { dispose: () => {} };
      },
      registerDefinitionProvider: (selector, provider) => {
        const entry = { selector, provider };
        definitionProviders.push(entry);
        return { dispose: () => {} };
      },
      registerSignatureHelpProvider: () => ({ dispose: () => {} }),
      createDiagnosticCollection: (name) => ({
        name,
        set: (uri, diagnostics) => {
          emit("diagnostics", {
            collection: name,
            uri: typeof uri === "string" ? uri : uri?.fsPath || uri?.toString(),
            diagnostics: (diagnostics || []).map((d) => ({
              message: d.message,
              severity: d.severity ?? 0,
              range: d.range,
            })),
          });
        },
        delete: (uri) =>
          emit("diagnostics", {
            collection: name,
            uri: typeof uri === "string" ? uri : uri?.fsPath || uri?.toString(),
            clear: true,
          }),
        clear: () => emit("diagnostics", { collection: name, clear: true }),
        dispose: () => emit("diagnostics", { collection: name, clear: true }),
      }),
    },
    extensions: {
      get all() {
        return Array.from(loadedExtensions.entries()).map(([id, v]) => ({
          id,
          extensionPath: v.context.extensionPath,
          packageJSON: v.manifest,
          isActive: true,
          exports: v.exports,
        }));
      },
      getExtension: (id) => {
        const v = loadedExtensions.get(id);
        if (!v) return undefined;
        return {
          id,
          extensionPath: v.context.extensionPath,
          packageJSON: v.manifest,
          isActive: true,
          exports: v.exports,
          activate: async () => v.exports,
        };
      },
      onDidChange: () => ({ dispose: () => {} }),
    },
    debug: {
      get activeDebugSession() {
        return activeDebugSession;
      },
      activeDebugConsole: {
        append: (value) => emit("debug-output", { category: "console", output: String(value) }),
        appendLine: (value) => emit("debug-output", { category: "console", output: `${String(value)}\n` }),
      },
      get breakpoints() {
        return activeBreakpoints;
      },
      onDidStartDebugSession: onDidStartDebugSessionEmitter.event,
      onDidTerminateDebugSession: onDidTerminateDebugSessionEmitter.event,
      onDidChangeActiveDebugSession: onDidChangeActiveDebugSessionEmitter.event,
      onDidReceiveDebugSessionCustomEvent: onDidReceiveDebugCustomEventEmitter.event,
      onDidChangeBreakpoints: onDidChangeBreakpointsEmitter.event,
      addBreakpoints: (bps) => {
        activeBreakpoints = [...activeBreakpoints, ...bps];
        onDidChangeBreakpointsEmitter.fire({ added: bps, removed: [], changed: [] });
      },
      removeBreakpoints: (bps) => {
        const set = new Set(bps);
        const removed = activeBreakpoints.filter((b) => set.has(b));
        activeBreakpoints = activeBreakpoints.filter((b) => !set.has(b));
        onDidChangeBreakpointsEmitter.fire({ added: [], removed, changed: [] });
      },
      registerDebugConfigurationProvider: (debugType, provider) => {
        debugConfigProviders.set(debugType, provider);
        emit("debug-provider-registered", { debugType });
        return { dispose: () => debugConfigProviders.delete(debugType) };
      },
      registerDebugAdapterDescriptorFactory: (debugType, factory) => {
        debugAdapterFactories.set(debugType, factory);
        emit("debug-adapter-registered", { debugType });
        return { dispose: () => debugAdapterFactories.delete(debugType) };
      },
      registerDebugAdapterTrackerFactory: (debugType, factory) => {
        debugTrackerFactories.set(debugType, factory);
        return { dispose: () => debugTrackerFactories.delete(debugType) };
      },
      startDebugging: async (folder, nameOrConfig) => {
        let config = typeof nameOrConfig === "string"
          ? { type: "node", name: nameOrConfig, request: "launch" }
          : { ...(nameOrConfig || {}) };
        const cfgProv = debugConfigProviders.get(config.type);
        if (cfgProv?.resolveDebugConfiguration) {
          const resolved = await cfgProv.resolveDebugConfiguration(folder, config);
          if (!resolved) return false;
          config = resolved;
        }
        const sessionId = `dbg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const session = {
          id: sessionId,
          type: config.type || "unknown",
          name: config.name || config.type || "Debug",
          workspaceFolder: folder,
          configuration: config,
          customRequest: async (command, args) => {
            const entry = debugSessions.get(sessionId);
            if (!entry?.transport) return undefined;
            return entry.transport.request(command, args);
          },
          getDebugProtocolBreakpoint: async () => undefined,
        };

        const factory = debugAdapterFactories.get(config.type);
        const descriptor = factory ? await factory.createDebugAdapterDescriptor(session, undefined) : null;
        let transport = null;
        let cleanup = () => {};

        if (descriptor?.command) {
          const proc = spawn(descriptor.command, descriptor.args || [], {
            cwd: descriptor.options?.cwd || workspacePath,
            env: { ...process.env, ...(descriptor.options?.env || {}) },
            stdio: ["pipe", "pipe", "pipe"],
          });
          proc.stderr?.on("data", (d) => emit("debug-output", { sessionId, category: "stderr", output: d.toString() }));
          transport = createDapSessionTransport(sessionId, config, proc.stdout, proc.stdin, () => {
            debugSessions.delete(sessionId);
            if (activeDebugSession?.id === sessionId) activeDebugSession = undefined;
            onDidTerminateDebugSessionEmitter.fire(session);
            emit("debug-session-ended", { sessionId });
          });
          cleanup = () => {
            try { proc.kill(); } catch {}
          };
        } else if (descriptor?.port) {
          const sock = net.createConnection({ port: descriptor.port, host: descriptor.host || "127.0.0.1" });
          transport = createDapSessionTransport(sessionId, config, sock, sock, () => {
            debugSessions.delete(sessionId);
            if (activeDebugSession?.id === sessionId) activeDebugSession = undefined;
            onDidTerminateDebugSessionEmitter.fire(session);
            emit("debug-session-ended", { sessionId });
          });
          cleanup = () => {
            try { sock.destroy(); } catch {}
          };
        }

        debugSessions.set(sessionId, { session, transport, cleanup });
        activeDebugSession = session;
        onDidStartDebugSessionEmitter.fire(session);
        onDidChangeActiveDebugSessionEmitter.fire(session);
        emit("debug-session-started", { sessionId, name: session.name, type: session.type });

        if (transport) {
          try {
            await transport.request("initialize", {
              clientID: "mcode",
              clientName: "MCode",
              adapterID: session.type,
              linesStartAt1: true,
              columnsStartAt1: true,
              pathFormat: "path",
            });
            const reqType = config.request === "attach" ? "attach" : "launch";
            await transport.request(reqType, config);
            const byFile = new Map();
            for (const bp of activeBreakpoints) {
              const filePath = bp?.location?.uri?.fsPath || bp?.filePath;
              const line = (bp?.location?.range?.start?.line ?? bp?.line ?? 0) + 1;
              if (!filePath) continue;
              if (!byFile.has(filePath)) byFile.set(filePath, []);
              byFile.get(filePath).push({ line });
            }
            for (const [filePath, bps] of byFile.entries()) {
              await transport.request("setBreakpoints", {
                source: { path: filePath },
                breakpoints: bps,
              }).catch(() => {});
            }
            await transport.request("configurationDone", {}).catch(() => {});
          } catch (err) {
            emit("debug-output", { sessionId, category: "stderr", output: `${err?.message || String(err)}\n` });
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
}

function selectorMatches(selector, languageId, fsPath) {
  if (!selector) return true;
  if (typeof selector === "string") return selector === "*" || selector === languageId;
  if (Array.isArray(selector)) return selector.some((s) => selectorMatches(s, languageId, fsPath));
  if (selector.language && selector.language !== "*" && selector.language !== languageId) return false;
  if (selector.pattern && !fsPath.includes(selector.pattern.replace("**/*", ""))) return false;
  return true;
}

function makePersistentMemento(filePath) {
  let cache = {};
  try {
    if (fs.existsSync(filePath)) {
      cache = JSON.parse(fs.readFileSync(filePath, "utf8"));
    }
  } catch {}
  return {
    keys: () => Object.keys(cache),
    get: (k, def) => (k in cache ? cache[k] : def),
    update: async (k, val) => {
      if (val === undefined) delete cache[k];
      else cache[k] = val;
      try {
        await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
        await fs.promises.writeFile(filePath, JSON.stringify(cache, null, 2));
      } catch {}
    },
    setKeysForSync: () => {},
  };
}

const vscodeShim = createVscodeShim();
const origLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "vscode") return vscodeShim;
  return origLoad.apply(this, arguments);
};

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
      globalState: makePersistentMemento(path.join(storageDir, "globalState.json")),
      workspaceState: makePersistentMemento(path.join(storageDir, "workspaceState.json")),
      secrets: {
        get: async () => undefined,
        store: async () => {},
        delete: async () => {},
        onDidChange: () => ({ dispose: () => {} }),
      },
      extension: { id, packageJSON: manifest, extensionUri: makeUri(extDir), extensionPath: extDir, isActive: true },
    };
    let exportsVal;
    if (typeof mod?.activate === "function") {
      exportsVal = await mod.activate(context);
    }
    loadedExtensions.set(id, { mod, context, manifest, exports: exportsVal });
    emit("activated", { id, mode: "node" });
  } catch (err) {
    emit("activation-error", { id, error: err?.message || String(err) });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  try {
    const msg = JSON.parse(line);
    if (msg.type === "activate") {
      await activateExtension(msg.extDir);
    } else if (msg.type === "doc-open") {
      const doc = makeTextDocument(msg.path, msg.content, msg.languageId, 1);
      openDocuments.set(msg.path, doc);
      activeEditorPath = msg.path;
      didOpenListeners.forEach((fn) => fn(doc));
      activeEditorListeners.forEach((fn) => fn(makeEditorWrapper(doc)));
    } else if (msg.type === "doc-change") {
      const prev = openDocuments.get(msg.path);
      const doc = makeTextDocument(msg.path, msg.content, msg.languageId, (prev?.version ?? 0) + 1);
      openDocuments.set(msg.path, doc);
      activeEditorPath = msg.path;
      didChangeListeners.forEach((fn) => fn({ document: doc, contentChanges: [] }));
    } else if (msg.type === "doc-save") {
      const doc = openDocuments.get(msg.path);
      if (doc) didSaveListeners.forEach((fn) => fn(doc));
    } else if (msg.type === "active-editor") {
      activeEditorPath = msg.path || null;
      const doc = activeEditorPath ? openDocuments.get(activeEditorPath) : undefined;
      activeEditorListeners.forEach((fn) => fn(makeEditorWrapper(doc)));
    } else if (msg.type === "provide-completions") {
      const doc = openDocuments.get(msg.path);
      const items = [];
      if (doc) {
        for (const p of completionProviders) {
          if (!selectorMatches(p.selector, doc.languageId, msg.path)) continue;
          const res = await p.provider.provideCompletionItems(doc, msg.position, { isCancellationRequested: false }, {});
          const list = Array.isArray(res) ? res : res?.items || [];
          for (const item of list.slice(0, 60)) {
            items.push({
              label: typeof item.label === "string" ? item.label : item.label?.label || String(item.label),
              detail: item.detail || "",
              insertText: typeof item.insertText === "string" ? item.insertText : item.insertText?.value || undefined,
            });
          }
        }
      }
      emit("completions-result", { reqId: msg.reqId, items });
    } else if (msg.type === "provide-hover") {
      const doc = openDocuments.get(msg.path);
      const contents = [];
      if (doc) {
        for (const p of hoverProviders) {
          if (!selectorMatches(p.selector, doc.languageId, msg.path)) continue;
          const res = await p.provider.provideHover(doc, msg.position, { isCancellationRequested: false });
          if (res?.contents) {
            const arr = Array.isArray(res.contents) ? res.contents : [res.contents];
            contents.push(...arr.map((c) => (typeof c === "string" ? c : c?.value || "")));
          }
        }
      }
      emit("hover-result", { reqId: msg.reqId, contents: contents.filter(Boolean) });
    } else if (msg.type === "provide-formatting") {
      const doc = openDocuments.get(msg.path);
      let edits = [];
      if (doc) {
        for (const p of formattingProviders) {
          if (!selectorMatches(p.selector, doc.languageId, msg.path)) continue;
          if (typeof p.provider.provideDocumentFormattingEdits === "function") {
            const res = await p.provider.provideDocumentFormattingEdits(
              doc,
              { tabSize: msg.tabSize || 2, insertSpaces: true },
              { isCancellationRequested: false }
            );
            if (Array.isArray(res) && res.length > 0) {
              edits = res.map((e) => ({ range: e.range, newText: e.newText }));
              break;
            }
          }
        }
      }
      emit("formatting-result", { reqId: msg.reqId, path: msg.path, edits });
    } else if (msg.type === "prompt-response") {
      const fn = pendingPrompts.get(msg.reqId);
      if (fn) {
        pendingPrompts.delete(msg.reqId);
        fn(msg.value);
      }
    } else if (msg.type === "webview-message") {
      const entry = webviewPanels.get(msg.panelId);
      if (entry) {
        entry.msgListeners.forEach((fn) => fn(msg.data));
      }
    } else if (msg.type === "execute-command") {
      const fn = registeredCommands.get(msg.id);
      if (fn) {
        const result = await fn(...(msg.args || []));
        emit("command-result", { id: msg.id, result });
      }
    } else if (msg.type === "debug-start") {
      await vscodeShim.debug.startDebugging(undefined, msg.config || {});
    } else if (msg.type === "debug-stop") {
      await vscodeShim.debug.stopDebugging(activeDebugSession);
    } else if (msg.type === "debug-dap") {
      const entry = activeDebugSession ? debugSessions.get(activeDebugSession.id) : null;
      if (entry?.transport) {
        const body = await entry.transport.request(msg.command, msg.args || {}).catch((err) => ({ error: err.message }));
        emit("debug-dap-response", { reqId: msg.reqId, command: msg.command, body });
      }
    } else if (msg.type === "debug-set-breakpoints") {
      const filePath = msg.filePath;
      const lines = Array.isArray(msg.lines) ? msg.lines : [];
      activeBreakpoints = [
        ...activeBreakpoints.filter((b) => (b?.location?.uri?.fsPath || b?.filePath) !== filePath),
        ...lines.map((line) => ({
          filePath,
          line: line - 1,
          enabled: true,
          location: { uri: makeUri(filePath), range: { start: { line: line - 1, character: 0 }, end: { line: line - 1, character: 0 } } },
        })),
      ];
      if (activeDebugSession) {
        const entry = debugSessions.get(activeDebugSession.id);
        await entry?.transport?.request("setBreakpoints", {
          source: { path: filePath },
          breakpoints: lines.map((line) => ({ line })),
        }).catch(() => {});
      }
    } else if (msg.type === "remote-connect") {
      const mode = msg.mode === "wsl" ? "wsl" : msg.mode === "ssh" ? "ssh" : "local";
      const target = String(msg.target || "").trim();
      if (mode === "local") {
        remoteState = { mode: "local", remoteName: undefined, authority: undefined, target: "" };
        emit("remote-status", { connected: false, mode: "local", target: "" });
      } else {
        const probe = await runRemoteShellCommand(mode, target, "uname -a && pwd");
        if (probe.code === 0) {
          remoteState = {
            mode,
            remoteName: mode === "wsl" ? "wsl" : "ssh-remote",
            authority: `${mode}+${target || "default"}`,
            target,
          };
          emit("remote-status", {
            connected: true,
            mode,
            target,
            info: probe.stdout.trim(),
          });
        } else {
          emit("remote-status", {
            connected: false,
            mode,
            target,
            error: probe.stderr.trim() || "Failed to connect",
          });
        }
      }
    } else if (msg.type === "remote-exec") {
      if (remoteState.mode !== "local") {
        const res = await runRemoteShellCommand(remoteState.mode, remoteState.target, String(msg.command || ""));
        emit("remote-exec-result", { reqId: msg.reqId, ...res });
      }
    } else if (msg.type === "remote-list-dir") {
      if (remoteState.mode !== "local") {
        const dir = String(msg.dir || "~").replace(/"/g, '\\"');
        const res = await runRemoteShellCommand(
          remoteState.mode,
          remoteState.target,
          `ls -1ap "${dir}" 2>/dev/null | head -n 200`
        );
        const entries = res.stdout
          .split(/\r?\n/)
          .filter((l) => l && l !== "./" && l !== "../")
          .map((l) => ({
            name: l.endsWith("/") ? l.slice(0, -1) : l,
            isDir: l.endsWith("/"),
          }));
        emit("remote-dir-result", { dir: msg.dir || "~", entries, error: res.code !== 0 ? res.stderr : undefined });
      }
    } else if (msg.type === "workspace-trust") {
      const next = Boolean(msg.trusted);
      const was = isWorkspaceTrusted;
      isWorkspaceTrusted = next;
      if (!was && next) {
        onDidGrantWorkspaceTrustEmitter.fire();
      }
    } else if (msg.type === "remote-read-file") {
      if (remoteState.mode !== "local") {
        const fp = String(msg.path || "").replace(/"/g, '\\"');
        const res = await runRemoteShellCommand(remoteState.mode, remoteState.target, `cat "${fp}"`);
        emit("remote-file-result", { path: msg.path, content: res.stdout, error: res.code !== 0 ? res.stderr : undefined });
      }
    }
  } catch (err) {
    emit("host-error", { error: err?.message || String(err) });
  }
});

emit("ready", { workspacePath, extensionsRoot });
