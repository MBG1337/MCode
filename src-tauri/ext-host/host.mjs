import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import Module from "node:module";

const workspacePath = process.argv[2] || process.cwd();
const extensionsRoot = process.argv[3] || "";

const registeredCommands = new Map();
const completionProviders = [];
const hoverProviders = [];
const openDocuments = new Map();
const loadedExtensions = new Map();

const didOpenListeners = [];
const didChangeListeners = [];
const didSaveListeners = [];

function emit(type, payload) {
  process.stdout.write(JSON.stringify({ type, payload }) + "\n");
}

function makeUri(fsPath) {
  const normalized = fsPath.replace(/\\/g, "/");
  return {
    scheme: "file",
    fsPath,
    path: normalized,
    toString: () => `file:///${normalized.replace(/^\/+/, "")}`,
  };
}

function makeTextDocument(fsPath, content, languageId = "plaintext") {
  const lines = content.split(/\r?\n/);
  return {
    uri: makeUri(fsPath),
    fileName: fsPath,
    languageId,
    version: 1,
    isDirty: false,
    lineCount: lines.length,
    getText: () => content,
    lineAt: (lineOrPos) => {
      const idx = typeof lineOrPos === "number" ? lineOrPos : lineOrPos?.line ?? 0;
      const text = lines[idx] ?? "";
      return { lineNumber: idx, text, range: { start: { line: idx, character: 0 }, end: { line: idx, character: text.length } } };
    },
    positionAt: (offset) => {
      let cur = 0;
      for (let i = 0; i < lines.length; i++) {
        const len = lines[i].length + 1;
        if (cur + len > offset) return { line: i, character: offset - cur };
        cur += len;
      }
      return { line: Math.max(0, lines.length - 1), character: 0 };
    },
    offsetAt: (pos) => {
      let off = 0;
      for (let i = 0; i < Math.min(pos.line, lines.length); i++) off += lines[i].length + 1;
      return off + (pos.character || 0);
    },
  };
}

function createVscodeShim() {
  return {
    version: "1.96.0",
    env: {
      appName: "MCode",
      appRoot: workspacePath,
      language: "en",
    },
    Uri: {
      file: makeUri,
      parse: (raw) => makeUri(raw.replace(/^file:\/\/\/?/, "")),
    },
    Position: class {
      constructor(line, character) {
        this.line = line;
        this.character = character;
      }
    },
    Range: class {
      constructor(start, end, c, d) {
        if (typeof start === "number") {
          this.start = { line: start, character: end };
          this.end = { line: c, character: d };
        } else {
          this.start = start;
          this.end = end;
        }
      }
    },
    CompletionItem: class {
      constructor(label, kind) {
        this.label = label;
        this.kind = kind;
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
    },
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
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
    },
    commands: {
      registerCommand: (id, cb) => {
        registeredCommands.set(id, cb);
        emit("command-registered", { id });
        return { dispose: () => registeredCommands.delete(id) };
      },
      executeCommand: async (id, ...args) => {
        const fn = registeredCommands.get(id);
        if (fn) return fn(...args);
        emit("execute-command", { id, args });
        return undefined;
      },
    },
    window: {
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
      createOutputChannel: (name) => ({
        name,
        append: (text) => emit("output", { channel: name, text }),
        appendLine: (text) => emit("output", { channel: name, text: `${text}\n` }),
        show: () => {},
        dispose: () => {},
      }),
    },
    workspace: {
      workspaceFolders: [{ uri: makeUri(workspacePath), name: path.basename(workspacePath), index: 0 }],
      get textDocuments() {
        return Array.from(openDocuments.values());
      },
      getConfiguration: () => ({
        get: (_k, def) => def,
        has: () => false,
        update: async () => {},
      }),
      onDidChangeConfiguration: () => ({ dispose: () => {} }),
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
    },
    languages: {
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
        clear: () => emit("diagnostics", { collection: name, clear: true }),
        dispose: () => emit("diagnostics", { collection: name, clear: true }),
      }),
    },
    Disposable: {
      from: (...items) => ({
        dispose: () => items.forEach((d) => d?.dispose?.()),
      }),
    },
    EventEmitter: class {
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
        for (const l of this.listeners) l(data);
      }
      dispose() {
        this.listeners = [];
      }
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
    const req = Module.createRequire(mainEntry);
    const mod = req(mainEntry);
    const context = {
      subscriptions: [],
      extensionPath: extDir,
      extensionUri: makeUri(extDir),
      globalStorageUri: makeUri(path.join(extensionsRoot, "_storage", id)),
      globalState: { get: (_k, d) => d, update: async () => {} },
      workspaceState: { get: (_k, d) => d, update: async () => {} },
    };
    if (typeof mod?.activate === "function") {
      await mod.activate(context);
    }
    loadedExtensions.set(id, { mod, context });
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
      const doc = makeTextDocument(msg.path, msg.content, msg.languageId);
      openDocuments.set(msg.path, doc);
      didOpenListeners.forEach((fn) => fn(doc));
    } else if (msg.type === "doc-change") {
      const doc = makeTextDocument(msg.path, msg.content, msg.languageId);
      openDocuments.set(msg.path, doc);
      didChangeListeners.forEach((fn) => fn({ document: doc, contentChanges: [] }));
    } else if (msg.type === "doc-save") {
      const doc = openDocuments.get(msg.path);
      if (doc) didSaveListeners.forEach((fn) => fn(doc));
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
      let contents = [];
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
    } else if (msg.type === "execute-command") {
      const fn = registeredCommands.get(msg.id);
      if (fn) {
        const result = await fn(...(msg.args || []));
        emit("command-result", { id: msg.id, result });
      }
    }
  } catch (err) {
    emit("host-error", { error: err?.message || String(err) });
  }
});

emit("ready", { workspacePath, extensionsRoot });
