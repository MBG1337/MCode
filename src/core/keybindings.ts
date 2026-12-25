import { commandRegistry } from "./commands";

/**
 * Centralized, conflict-aware VS Code KeybindingService supporting:
 * - Single key combinations (e.g. "Ctrl+Shift+P", "F1", "Ctrl+`")
 * - Two-step chords (e.g. "Ctrl+K Ctrl+S", "Ctrl+K Z", "Ctrl+K S", "Ctrl+K Ctrl+W")
 * - macOS Cmd / Windows-Linux Ctrl display normalization
 * - User overrides persisted to localStorage
 */

const STORAGE_KEY = "mcode.keybindings.v2";
const CHORD_TIMEOUT_MS = 1600;

export const isMac =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

export interface KeybindingEntry {
  commandId: string;
  key: string; // empty string means explicitly unbound
  source: "Default" | "User";
}

export interface ParsedStroke {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
}

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "CapsLock", "Dead"]);

export function normalizeKeyName(raw: string): string {
  if (!raw) return "";
  if (raw === " " || raw === "Spacebar" || raw.toLowerCase() === "space") return "Space";
  if (raw === "Esc" || raw === "Escape") return "Escape";
  if (raw === "ArrowUp" || raw === "Up") return "Up";
  if (raw === "ArrowDown" || raw === "Down") return "Down";
  if (raw === "ArrowLeft" || raw === "Left") return "Left";
  if (raw === "ArrowRight" || raw === "Right") return "Right";
  if (raw === "Backquote" || raw === "`" || raw === "~") return "`";
  if (raw === "Backslash" || raw === "\\") return "\\";
  if (raw === "Slash" || raw === "/") return "/";
  if (raw === "Comma" || raw === ",") return ",";
  if (raw === "Period" || raw === ".") return ".";
  if (raw === "PageUp") return "PageUp";
  if (raw === "PageDown") return "PageDown";
  if (raw === "Tab") return "Tab";
  if (raw === "Enter") return "Enter";
  if (raw === "Backspace") return "Backspace";
  if (raw === "Delete") return "Delete";
  if (raw.length === 1) return raw.toUpperCase();
  if (/^F\d{1,2}$/i.test(raw)) return raw.toUpperCase();
  return raw;
}

/** Normalize KeyboardEvent into canonical key name, handling shifted punctuation cleanly. */
function eventKeyName(event: KeyboardEvent): string {
  // Handle special physical keys so Shift+`/` or Ctrl+` work consistently across layouts
  if (event.code === "Backquote") return "`";
  if (event.code === "Backslash") return "\\";
  if (event.code === "Slash") return "/";
  if (event.code === "Comma") return ",";
  if (event.code === "Space") return "Space";
  if (event.code.startsWith("Digit") && event.code.length === 6) {
    return event.code.slice(5);
  }
  if (event.code.startsWith("Key") && event.code.length === 4) {
    return event.code.slice(3).toUpperCase();
  }
  return normalizeKeyName(event.key);
}

export function parseStroke(stroke: string): ParsedStroke {
  const tokens = stroke
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  const keyRaw = tokens[tokens.length - 1] ?? "";
  const mods = new Set(tokens.slice(0, -1).map((m) => m.toLowerCase()));
  return {
    ctrl: mods.has("ctrl") || mods.has("cmd") || mods.has("command") || mods.has("meta") || mods.has("mod"),
    shift: mods.has("shift"),
    alt: mods.has("alt") || mods.has("option"),
    key: normalizeKeyName(keyRaw),
  };
}

export function parseBindingChord(binding: string): ParsedStroke[] {
  if (!binding.trim()) return [];
  return binding
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(parseStroke);
}

export function strokeToCanonical(stroke: ParsedStroke): string {
  const parts: string[] = [];
  if (stroke.ctrl) parts.push("Ctrl");
  if (stroke.alt) parts.push("Alt");
  if (stroke.shift) parts.push("Shift");
  if (stroke.key) parts.push(stroke.key);
  return parts.join("+");
}

export function bindingToCanonical(binding: string): string {
  return parseBindingChord(binding).map(strokeToCanonical).join(" ");
}

export function formatBindingForDisplay(binding?: string | null): string {
  if (!binding) return "";
  return parseBindingChord(binding)
    .map((stroke) => {
      const parts: string[] = [];
      if (stroke.ctrl) parts.push(isMac ? "Cmd" : "Ctrl");
      if (stroke.alt) parts.push(isMac ? "Opt" : "Alt");
      if (stroke.shift) parts.push("Shift");
      parts.push(stroke.key);
      return parts.join("+");
    })
    .join(" ");
}

export function eventMatchesStroke(event: KeyboardEvent, stroke: ParsedStroke): boolean {
  const hasMod = isMac ? event.metaKey : event.ctrlKey || event.metaKey;
  if (hasMod !== stroke.ctrl) return false;
  if (event.shiftKey !== stroke.shift) return false;
  if (event.altKey !== stroke.alt) return false;
  return eventKeyName(event) === stroke.key;
}

export function captureStroke(event: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  if (event.key === "Escape") return null;
  const key = eventKeyName(event);
  const isFn = /^F\d{1,2}$/.test(key);
  const hasMod = event.ctrlKey || event.metaKey || event.altKey;
  if (!hasMod && !isFn) return null;
  return strokeToCanonical({
    ctrl: event.ctrlKey || event.metaKey,
    alt: event.altKey,
    shift: event.shiftKey,
    key,
  });
}

/** Alias keybindings in addition to each command's primary defaultKeybinding. */
const EXTRA_BINDINGS: Array<{ commandId: string; key: string }> = [
  { commandId: "workbench.action.showCommands", key: "F1" },
];

class KeybindingService {
  private overrides = new Map<string, string>();
  private listeners = new Set<() => void>();
  private pendingChord: string | null = null;
  private chordTimer: number | null = null;
  private onChordChange: ((chord: string | null) => void) | null = null;

  constructor() {
    this.loadOverrides();
  }

  private loadOverrides(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, string>;
      if (parsed && typeof parsed === "object") {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === "string") {
            this.overrides.set(k, v ? bindingToCanonical(v) : "");
          }
        }
      }
    } catch {
      // ignore corrupted storage
    }
  }

  private saveOverrides(): void {
    try {
      const obj: Record<string, string> = {};
      for (const [k, v] of this.overrides.entries()) {
        obj[k] = v;
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
    } catch {
      // ignore quota error
    }
  }

  setChordListener(cb: ((chord: string | null) => void) | null): void {
    this.onChordChange = cb;
  }

  getBinding(commandId: string): string {
    if (this.overrides.has(commandId)) {
      return this.overrides.get(commandId) ?? "";
    }
    const def = commandRegistry.get(commandId);
    return def?.defaultKeybinding ? bindingToCanonical(def.defaultKeybinding) : "";
  }

  getDisplayBinding(commandId: string): string {
    return formatBindingForDisplay(this.getBinding(commandId));
  }

  getAllEntries(): KeybindingEntry[] {
    return commandRegistry.getAll().map((cmd) => ({
      commandId: cmd.id,
      key: this.getBinding(cmd.id),
      source: this.overrides.has(cmd.id) ? "User" : "Default",
    }));
  }

  setBinding(commandId: string, binding: string): void {
    const canonical = binding.trim() ? bindingToCanonical(binding) : "";
    const defDefault = commandRegistry.get(commandId)?.defaultKeybinding;
    const normDefault = defDefault ? bindingToCanonical(defDefault) : "";
    if (canonical === normDefault) {
      this.overrides.delete(commandId);
    } else {
      this.overrides.set(commandId, canonical);
    }
    this.saveOverrides();
    this.notify();
  }

  resetBinding(commandId: string): void {
    this.overrides.delete(commandId);
    this.saveOverrides();
    this.notify();
  }

  resetAll(): void {
    this.overrides.clear();
    this.saveOverrides();
    this.notify();
  }

  getConflicts(commandId: string, binding?: string): string[] {
    const target = binding !== undefined ? bindingToCanonical(binding) : this.getBinding(commandId);
    if (!target) return [];
    const conflicts: string[] = [];
    for (const cmd of commandRegistry.getAll()) {
      if (cmd.id === commandId) continue;
      if (this.getBinding(cmd.id) === target) {
        conflicts.push(cmd.id);
      }
    }
    return conflicts;
  }

  clearChord(): void {
    if (this.chordTimer !== null) {
      window.clearTimeout(this.chordTimer);
      this.chordTimer = null;
    }
    if (this.pendingChord !== null) {
      this.pendingChord = null;
      this.onChordChange?.(null);
    }
  }

  getPendingChord(): string | null {
    return this.pendingChord;
  }

  private getEffectiveBindings(): Array<{ commandId: string; chord: ParsedStroke[]; canonical: string }> {
    const list: Array<{ commandId: string; chord: ParsedStroke[]; canonical: string }> = [];
    for (const cmd of commandRegistry.getAll()) {
      const key = this.getBinding(cmd.id);
      if (!key) continue;
      const chord = parseBindingChord(key);
      if (chord.length > 0) {
        list.push({ commandId: cmd.id, chord, canonical: key });
      }
    }
    for (const extra of EXTRA_BINDINGS) {
      const chord = parseBindingChord(extra.key);
      if (chord.length > 0) {
        list.push({ commandId: extra.commandId, chord, canonical: bindingToCanonical(extra.key) });
      }
    }
    return list;
  }

  /**
   * Handles a global keydown event.
   * Returns true if the event matched a chord prefix or executed a command.
   */
  handleKeyDown(event: KeyboardEvent, opts?: { editorFocused?: boolean }): boolean {
    if (MODIFIER_KEYS.has(event.key)) return false;

    const effective = this.getEffectiveBindings();

    // Commands that CodeMirror natively executes inside the editor — skip global intercept
    // unless invoked outside the editor text area (or handled via command palette/menu).
    const cmNativeCommands = new Set([
      "actions.find",
      "editor.action.startFindReplaceAction",
      "editor.action.addSelectionToNextFindMatch",
      "editor.action.selectHighlights",
      "editor.action.commentLine",
      "editor.action.blockComment",
      "editor.action.moveLinesUpAction",
      "editor.action.moveLinesDownAction",
      "editor.action.copyLinesUpAction",
      "editor.action.copyLinesDownAction",
      "editor.action.deleteLines",
      "editor.action.triggerSuggest",
      "editor.action.undo",
      "editor.action.redo",
    ]);

    // Step 2 of an active chord
    if (this.pendingChord) {
      if (event.key === "Escape") {
        event.preventDefault();
        this.clearChord();
        return true;
      }
      const firstStroke = parseStroke(this.pendingChord);
      const secondStroke: ParsedStroke = {
        ctrl: isMac ? event.metaKey : event.ctrlKey || event.metaKey,
        alt: event.altKey,
        shift: event.shiftKey,
        key: eventKeyName(event),
      };

      // Also support pressing Ctrl+K then bare key (e.g. Ctrl+K S or Ctrl+K Z)
      const matched = effective.find((entry) => {
        if (entry.chord.length !== 2) return false;
        if (strokeToCanonical(entry.chord[0]) !== strokeToCanonical(firstStroke)) return false;
        const targetSecond = entry.chord[1];
        return (
          targetSecond.key === secondStroke.key &&
          targetSecond.ctrl === secondStroke.ctrl &&
          targetSecond.alt === secondStroke.alt &&
          targetSecond.shift === secondStroke.shift
        );
      });

      const prevChordLabel = formatBindingForDisplay(this.pendingChord);
      this.clearChord();

      if (matched) {
        event.preventDefault();
        event.stopPropagation();
        commandRegistry.execute(matched.commandId);
        return true;
      }

      // If nothing matched, keep event swallowed if modifiers were held for second stroke
      if (secondStroke.ctrl || secondStroke.alt) {
        event.preventDefault();
        void prevChordLabel;
        return true;
      }
      return false;
    }

    // Check if this keydown starts a two-step chord (e.g. Ctrl+K)
    const startsChord = effective.some(
      (entry) => entry.chord.length === 2 && eventMatchesStroke(event, entry.chord[0])
    );
    if (startsChord) {
      event.preventDefault();
      event.stopPropagation();
      const firstCanonical = strokeToCanonical({
        ctrl: isMac ? event.metaKey : event.ctrlKey || event.metaKey,
        alt: event.altKey,
        shift: event.shiftKey,
        key: eventKeyName(event),
      });
      this.pendingChord = firstCanonical;
      this.onChordChange?.(formatBindingForDisplay(firstCanonical));
      this.chordTimer = window.setTimeout(() => {
        this.clearChord();
      }, CHORD_TIMEOUT_MS);
      return true;
    }

    // Check single-stroke bindings
    const matches = effective.filter(
      (entry) => entry.chord.length === 1 && eventMatchesStroke(event, entry.chord[0])
    );
    if (matches.length === 0) return false;

    const target = matches[0];
    const inInput =
      event.target instanceof HTMLElement &&
      Boolean(event.target.closest("input, textarea, select")) &&
      !event.target.closest(".cm-editor");

    // Let standard text inputs keep Ctrl+Z/Y/F/H/W/etc. unless it's a shell-level command
    if (inInput) {
      const allowInInput = new Set([
        "workbench.action.showCommands",
        "workbench.action.quickOpen",
        "workbench.action.openSettings",
        "workbench.action.toggleSidebarVisibility",
        "workbench.action.toggleAuxiliaryBar",
        "workbench.action.togglePanel",
        "workbench.action.terminal.toggleTerminal",
        "workbench.action.toggleFullScreen",
        "workbench.view.explorer",
        "workbench.view.search",
        "workbench.view.scm",
        "workbench.view.debug",
        "workbench.view.extensions",
        "workbench.actions.view.problems",
      ]);
      if (!allowInInput.has(target.commandId)) {
        return false;
      }
    }

    if (opts?.editorFocused && cmNativeCommands.has(target.commandId)) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation();
    commandRegistry.execute(target.commandId);
    return true;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }
}

export const keybindingService = new KeybindingService();
