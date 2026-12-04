/**
 * Single source of truth for the globally handled keyboard commands.
 *
 * Bindings are stored as human-readable strings ("Ctrl+Shift+P") so the same
 * value can power both the matcher and the keycap UI. Editing them in Settings
 * or the setup tour updates the live shortcut table in the store.
 */

export type KeyCommandId =
  | "commandPalette"
  | "commandActions"
  | "searchWorkspace"
  | "toggleExplorer"
  | "toggleAi"
  | "toggleTerminal"
  | "openSettings"
  | "runTask";

export interface KeyCommandDef {
  id: KeyCommandId;
  label: string;
  group: string;
  defaultBinding: string;
}

export const KEY_COMMANDS: KeyCommandDef[] = [
  {
    id: "commandPalette",
    label: "Quick open & commands",
    group: "Navigate",
    defaultBinding: "Ctrl+P",
  },
  {
    id: "commandActions",
    label: "Show all commands",
    group: "Navigate",
    defaultBinding: "Ctrl+Shift+P",
  },
  {
    id: "searchWorkspace",
    label: "Search in workspace",
    group: "Navigate",
    defaultBinding: "Ctrl+Shift+F",
  },
  {
    id: "toggleExplorer",
    label: "Toggle explorer",
    group: "Panels",
    defaultBinding: "Ctrl+B",
  },
  {
    id: "toggleAi",
    label: "Toggle AI panel",
    group: "Panels",
    defaultBinding: "Ctrl+L",
  },
  {
    id: "toggleTerminal",
    label: "Toggle terminal",
    group: "Panels",
    defaultBinding: "Ctrl+`",
  },
  {
    id: "openSettings",
    label: "Open settings",
    group: "System",
    defaultBinding: "Ctrl+Alt+A",
  },
  {
    id: "runTask",
    label: "Run workspace task",
    group: "System",
    defaultBinding: "F5",
  },
];

export type KeybindingMap = Record<KeyCommandId, string>;

export const DEFAULT_KEYBINDINGS: KeybindingMap = KEY_COMMANDS.reduce(
  (acc, cmd) => {
    acc[cmd.id] = cmd.defaultBinding;
    return acc;
  },
  {} as KeybindingMap
);

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "CapsLock", "Dead"]);

function normalizeKeyName(key: string): string {
  if (key === " " || key === "Spacebar") return "Space";
  if (key === "Esc") return "Escape";
  if (key.length === 1) return key.toUpperCase();
  return key;
}

function parseBinding(binding: string) {
  const parts = binding
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  const key = parts[parts.length - 1] ?? "";
  const mods = new Set(parts.slice(0, -1).map((part) => part.toLowerCase()));
  return {
    key: normalizeKeyName(key),
    ctrl: mods.has("ctrl") || mods.has("meta") || mods.has("cmd") || mods.has("command"),
    shift: mods.has("shift"),
    alt: mods.has("alt") || mods.has("option"),
  };
}

/** True when a keydown event matches a stored binding, modifiers included. */
export function matchesBinding(event: KeyboardEvent, binding?: string | null): boolean {
  if (!binding) return false;
  const parsed = parseBinding(binding);
  if ((event.ctrlKey || event.metaKey) !== parsed.ctrl) return false;
  if (event.shiftKey !== parsed.shift) return false;
  if (event.altKey !== parsed.alt) return false;
  return normalizeKeyName(event.key) === parsed.key;
}

/**
 * Turn a keydown into a binding string. Returns null while only modifiers are
 * held, for Escape (used to cancel capture), and for unmodified typing keys so
 * users cannot shadow normal editing.
 */
export function captureBinding(event: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  if (event.key === "Escape") return null;

  const isFunctionKey = /^F\d{1,2}$/.test(event.key);
  const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
  if (!hasModifier && !isFunctionKey) return null;

  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  parts.push(normalizeKeyName(event.key));
  return parts.join("+");
}

/** Split a binding into individual keycaps for display. */
export function bindingToKeys(binding?: string | null): string[] {
  if (!binding) return ["Unassigned"];
  return binding.split("+").map((part) => part.trim());
}

/** Ids of other commands currently using the same binding. */
export function conflictingCommands(
  keybindings: KeybindingMap,
  id: KeyCommandId,
  binding: string
): KeyCommandId[] {
  if (!binding) return [];
  return (Object.keys(keybindings) as KeyCommandId[]).filter(
    (other) => other !== id && keybindings[other] === binding
  );
}
