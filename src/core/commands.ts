/**
 * Centralized VS Code-style Command Registry.
 * Every menu item, palette action, activity icon, and keyboard shortcut
 * resolves to a registered command ID here.
 */

export interface CommandDefinition {
  id: string;
  title: string;
  category: string;
  description?: string;
  defaultKeybinding?: string;
  /** Optional context note shown in KeybindingsView */
  when?: string;
  /** Source label for KeybindingsView */
  source?: "Default" | "Extension" | "User";
}

export type CommandHandler = (...args: unknown[]) => void | Promise<void>;

const BUILTIN_COMMANDS: CommandDefinition[] = [
  // General
  { id: "workbench.action.showCommands", title: "Show All Commands", category: "View", defaultKeybinding: "Ctrl+Shift+P" },
  { id: "workbench.action.quickOpen", title: "Go to File…", category: "Go", defaultKeybinding: "Ctrl+P" },
  { id: "workbench.action.newWindow", title: "New Window", category: "File", defaultKeybinding: "Ctrl+Shift+N" },
  { id: "workbench.action.openSettings", title: "Open Settings (UI)", category: "Preferences", defaultKeybinding: "Ctrl+," },
  { id: "workbench.action.openSettingsJson", title: "Open User Settings (JSON)", category: "Preferences" },
  { id: "workbench.action.openGlobalKeybindings", title: "Open Keyboard Shortcuts", category: "Preferences", defaultKeybinding: "Ctrl+K Ctrl+S" },
  { id: "workbench.action.selectTheme", title: "Color Theme", category: "Preferences" },
  { id: "workbench.action.toggleFullScreen", title: "Toggle Full Screen", category: "View", defaultKeybinding: "F11" },
  { id: "workbench.action.reloadWindow", title: "Reload Window", category: "Developer" },
  { id: "workbench.action.openSetup", title: "Setup & VS Code Import", category: "Help" },
  { id: "workbench.action.checkUpdates", title: "Check for Updates…", category: "Help" },

  // Layout & Views
  { id: "workbench.action.toggleSidebarVisibility", title: "Toggle Primary Side Bar Visibility", category: "View", defaultKeybinding: "Ctrl+B" },
  { id: "workbench.action.toggleAuxiliaryBar", title: "Toggle Secondary Side Bar Visibility", category: "View", defaultKeybinding: "Ctrl+Alt+B" },
  { id: "workbench.action.togglePanel", title: "Toggle Panel", category: "View", defaultKeybinding: "Ctrl+J" },
  { id: "workbench.action.toggleMaximizePanel", title: "Toggle Maximized Panel", category: "View" },
  { id: "workbench.action.terminal.toggleTerminal", title: "Toggle Terminal", category: "Terminal", defaultKeybinding: "Ctrl+`" },
  { id: "workbench.action.terminal.new", title: "Create New Terminal", category: "Terminal", defaultKeybinding: "Ctrl+Shift+`" },
  { id: "workbench.action.terminal.split", title: "Split Terminal", category: "Terminal" },
  { id: "workbench.view.explorer", title: "Show Explorer", category: "View", defaultKeybinding: "Ctrl+Shift+E" },
  { id: "workbench.view.search", title: "Show Search", category: "View", defaultKeybinding: "Ctrl+Shift+F" },
  { id: "workbench.view.scm", title: "Show Source Control", category: "View", defaultKeybinding: "Ctrl+Shift+G" },
  { id: "workbench.view.debug", title: "Show Run and Debug", category: "View", defaultKeybinding: "Ctrl+Shift+D" },
  { id: "workbench.view.extensions", title: "Show Extensions", category: "View", defaultKeybinding: "Ctrl+Shift+X" },
  { id: "workbench.actions.view.problems", title: "Show Problems", category: "View", defaultKeybinding: "Ctrl+Shift+M" },
  { id: "workbench.action.output.toggleOutput", title: "Show Output", category: "View", defaultKeybinding: "Ctrl+Shift+U" },
  { id: "workbench.action.toggleZenMode", title: "Toggle Zen Mode", category: "View", defaultKeybinding: "Ctrl+K Z" },
  { id: "workbench.action.toggleCenteredLayout", title: "Toggle Centered Layout", category: "View" },
  { id: "workbench.action.toggleBreadcrumbs", title: "Toggle Breadcrumbs", category: "View" },
  { id: "editor.action.toggleMinimap", title: "Toggle Minimap", category: "View" },
  { id: "editor.action.toggleStickyScroll", title: "Toggle Sticky Scroll", category: "View" },
  { id: "workbench.action.toggleEcoMode", title: "Toggle Power Saving Mode", category: "Performance" },
  { id: "workbench.action.switchToGpui", title: "Switch to Low Usage Mode (GPUI Renderer)", category: "Performance" },

  // Files & Tabs
  { id: "workbench.action.files.newUntitledFile", title: "New Untitled Text File", category: "File", defaultKeybinding: "Ctrl+N" },
  { id: "workbench.action.files.openFile", title: "Open File…", category: "File", defaultKeybinding: "Ctrl+O" },
  { id: "workbench.action.files.openFolder", title: "Open Folder…", category: "File", defaultKeybinding: "Ctrl+K Ctrl+O" },
  { id: "workbench.action.files.save", title: "Save", category: "File", defaultKeybinding: "Ctrl+S" },
  { id: "workbench.action.files.saveAs", title: "Save As…", category: "File", defaultKeybinding: "Ctrl+Shift+S" },
  { id: "workbench.action.files.saveAll", title: "Save All", category: "File", defaultKeybinding: "Ctrl+K S" },
  { id: "workbench.action.files.toggleAutoSave", title: "Toggle Auto Save", category: "File" },
  { id: "workbench.action.files.revert", title: "Revert File", category: "File" },
  { id: "workbench.action.closeFolder", title: "Close Folder", category: "File" },
  { id: "workbench.action.closeActiveEditor", title: "Close Editor", category: "View", defaultKeybinding: "Ctrl+W" },
  { id: "workbench.action.closeAllEditors", title: "Close All Editors", category: "View", defaultKeybinding: "Ctrl+K Ctrl+W" },
  { id: "workbench.action.closeOtherEditors", title: "Close Other Editors", category: "View" },
  { id: "workbench.action.closeSavedEditors", title: "Close Saved Editors in Group", category: "View" },
  { id: "workbench.action.reopenClosedEditor", title: "Reopen Closed Editor", category: "View", defaultKeybinding: "Ctrl+Shift+T" },
  { id: "workbench.action.nextEditor", title: "Next Editor", category: "View", defaultKeybinding: "Ctrl+Tab" },
  { id: "workbench.action.previousEditor", title: "Previous Editor", category: "View", defaultKeybinding: "Ctrl+Shift+Tab" },
  { id: "workbench.action.nextEditorPage", title: "Next Editor (PageDown)", category: "View", defaultKeybinding: "Ctrl+PageDown" },
  { id: "workbench.action.previousEditorPage", title: "Previous Editor (PageUp)", category: "View", defaultKeybinding: "Ctrl+PageUp" },
  { id: "workbench.action.splitEditorRight", title: "Split Editor Right", category: "View", defaultKeybinding: "Ctrl+\\" },
  { id: "workbench.action.splitEditorDown", title: "Split Editor Down", category: "View" },
  { id: "workbench.action.focusFirstEditorGroup", title: "Focus First Editor Group", category: "View", defaultKeybinding: "Ctrl+1" },
  { id: "workbench.action.focusSecondEditorGroup", title: "Focus Second Editor Group", category: "View", defaultKeybinding: "Ctrl+2" },
  { id: "workbench.action.focusThirdEditorGroup", title: "Focus Third Editor Group", category: "View", defaultKeybinding: "Ctrl+3" },
  { id: "workbench.action.pinEditor", title: "Pin/Unpin Editor", category: "View" },
  { id: "workbench.action.openDiff", title: "Open Git Diff", category: "Source Control" },
  { id: "workbench.action.openPreview", title: "Open Live Preview", category: "View" },
  { id: "workbench.action.toggleSplitPreview", title: "Toggle Split Preview", category: "View" },

  // Navigation
  { id: "workbench.action.navigateBack", title: "Go Back", category: "Go", defaultKeybinding: "Alt+Left" },
  { id: "workbench.action.navigateForward", title: "Go Forward", category: "Go", defaultKeybinding: "Alt+Right" },
  { id: "workbench.action.gotoLine", title: "Go to Line/Column…", category: "Go", defaultKeybinding: "Ctrl+G" },
  { id: "workbench.action.gotoSymbol", title: "Go to Symbol in Editor…", category: "Go", defaultKeybinding: "Ctrl+Shift+O" },
  { id: "workbench.action.showAllSymbols", title: "Go to Symbol in Workspace…", category: "Go", defaultKeybinding: "Ctrl+T" },
  { id: "editor.action.marker.next", title: "Go to Next Problem", category: "Go", defaultKeybinding: "F8" },
  { id: "editor.action.marker.prev", title: "Go to Previous Problem", category: "Go", defaultKeybinding: "Shift+F8" },

  // Editing (CodeMirror 6)
  { id: "actions.find", title: "Find", category: "Edit", defaultKeybinding: "Ctrl+F", when: "editorTextFocus" },
  { id: "editor.action.startFindReplaceAction", title: "Replace", category: "Edit", defaultKeybinding: "Ctrl+H", when: "editorTextFocus" },
  { id: "editor.action.addSelectionToNextFindMatch", title: "Add Selection To Next Find Match", category: "Selection", defaultKeybinding: "Ctrl+D", when: "editorTextFocus" },
  { id: "editor.action.selectHighlights", title: "Select All Occurrences of Find Match", category: "Selection", defaultKeybinding: "Ctrl+Shift+L", when: "editorTextFocus" },
  { id: "editor.action.commentLine", title: "Toggle Line Comment", category: "Edit", defaultKeybinding: "Ctrl+/", when: "editorTextFocus" },
  { id: "editor.action.blockComment", title: "Toggle Block Comment", category: "Edit", defaultKeybinding: "Shift+Alt+A", when: "editorTextFocus" },
  { id: "editor.action.moveLinesUpAction", title: "Move Line Up", category: "Selection", defaultKeybinding: "Alt+Up", when: "editorTextFocus" },
  { id: "editor.action.moveLinesDownAction", title: "Move Line Down", category: "Selection", defaultKeybinding: "Alt+Down", when: "editorTextFocus" },
  { id: "editor.action.copyLinesUpAction", title: "Copy Line Up", category: "Selection", defaultKeybinding: "Shift+Alt+Up", when: "editorTextFocus" },
  { id: "editor.action.copyLinesDownAction", title: "Copy Line Down", category: "Selection", defaultKeybinding: "Shift+Alt+Down", when: "editorTextFocus" },
  { id: "editor.action.deleteLines", title: "Delete Line", category: "Edit", defaultKeybinding: "Ctrl+Shift+K", when: "editorTextFocus" },
  { id: "editor.action.formatDocument", title: "Format Document", category: "Edit", defaultKeybinding: "Shift+Alt+F", when: "editorTextFocus" },
  { id: "editor.action.triggerSuggest", title: "Trigger Suggest", category: "Edit", defaultKeybinding: "Ctrl+Space", when: "editorTextFocus" },
  { id: "editor.action.rename", title: "Rename Symbol", category: "Edit", defaultKeybinding: "F2", when: "editorTextFocus" },
  { id: "editor.action.revealDefinition", title: "Go to Definition", category: "Go", defaultKeybinding: "F12", when: "editorTextFocus" },
  { id: "editor.action.toggleWordWrap", title: "Toggle Word Wrap", category: "View", defaultKeybinding: "Alt+Z" },
  { id: "editor.action.changeTabSize", title: "Change Indentation (2 / 4 Spaces)", category: "Editor" },
  { id: "editor.action.undo", title: "Undo", category: "Edit", defaultKeybinding: "Ctrl+Z" },
  { id: "editor.action.redo", title: "Redo", category: "Edit", defaultKeybinding: "Ctrl+Y" },

  // Run & Tasks
  { id: "workbench.action.tasks.runTask", title: "Run Active Task", category: "Tasks", defaultKeybinding: "F5" },
  { id: "workbench.action.tasks.build", title: "Run Build Task", category: "Tasks", defaultKeybinding: "Ctrl+Shift+B" },
  { id: "workbench.action.eslintScan", title: "Run ESLint Diagnostics", category: "Problems" },

  // AI
  { id: "mcode.ai.newThread", title: "New AI Thread", category: "AI" },
  { id: "mcode.ai.togglePanel", title: "Toggle AI Chat", category: "AI", defaultKeybinding: "Ctrl+L" },

  // Notifications
  { id: "notifications.clearAll", title: "Clear All Notifications", category: "Notifications" },
  { id: "notifications.showList", title: "Show Notifications", category: "Notifications" },
];

class CommandRegistry {
  private definitions = new Map<string, CommandDefinition>();
  private handlers = new Map<string, CommandHandler>();
  private listeners = new Set<() => void>();

  constructor() {
    for (const def of BUILTIN_COMMANDS) {
      this.definitions.set(def.id, { ...def, source: def.source ?? "Default" });
    }
  }

  registerCommand(def: CommandDefinition, handler?: CommandHandler): () => void {
    this.definitions.set(def.id, { ...def, source: def.source ?? "Default" });
    if (handler) {
      this.handlers.set(def.id, handler);
    }
    this.notify();
    return () => {
      if (handler && this.handlers.get(def.id) === handler) {
        this.handlers.delete(def.id);
      }
      if (def.source === "Extension") {
        this.definitions.delete(def.id);
      }
      this.notify();
    };
  }

  registerHandler(id: string, handler: CommandHandler): () => void {
    this.handlers.set(id, handler);
    return () => {
      if (this.handlers.get(id) === handler) {
        this.handlers.delete(id);
      }
    };
  }

  execute(id: string, ...args: unknown[]): boolean {
    const handler = this.handlers.get(id);
    if (!handler) {
      return false;
    }
    try {
      const res = handler(...args);
      if (res instanceof Promise) {
        void res.catch((err) => {
          console.error(`[MCode Command] Error in "${id}":`, err);
        });
      }
      return true;
    } catch (err) {
      console.error(`[MCode Command] Error executing "${id}":`, err);
      return false;
    }
  }

  getAll(): CommandDefinition[] {
    return Array.from(this.definitions.values());
  }

  get(id: string): CommandDefinition | undefined {
    return this.definitions.get(id);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }
}

export const commandRegistry = new CommandRegistry();

/** Fast fuzzy subsequence score for Command Palette and Quick Open filtering. */
export function fuzzyScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const t = target.toLowerCase();
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - (t.length - q.length);
  const idx = t.indexOf(q);
  if (idx !== -1) return 500 - idx * 2 - (t.length - q.length) * 0.1;

  let qi = 0;
  let score = 0;
  let consecutive = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      score += 10 + consecutive * 6;
      if (ti === 0 || /[\s:_/\-.]/.test(t[ti - 1])) score += 8;
      consecutive++;
      qi++;
    } else {
      consecutive = 0;
    }
  }
  return qi === q.length ? score : 0;
}
