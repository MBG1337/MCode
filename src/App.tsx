import { lazy, Suspense, useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { MotionConfig } from "framer-motion";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  copyLineDown,
  copyLineUp,
  deleteLine,
  moveLineDown,
  moveLineUp,
  redo,
  toggleBlockComment,
  toggleComment,
  undo,
} from "@codemirror/commands";
import { startCompletion } from "@codemirror/autocomplete";
import { nextDiagnostic, previousDiagnostic } from "@codemirror/lint";
import { openSearchPanel, selectNextOccurrence, selectSelectionMatches } from "@codemirror/search";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ActivityBar } from "./components/workbench/ActivityBar";
import { CommandPalette } from "./components/workbench/CommandPalette";
import { EditorGrid } from "./components/workbench/EditorGrid";
import { NotificationToasts } from "./components/workbench/NotificationToasts";
import { RenameModal } from "./components/workbench/RenameModal";
import { Sash } from "./components/workbench/Sash";
import { SecondarySideBar } from "./components/workbench/SecondarySideBar";
import { SideBar } from "./components/workbench/SideBar";
import { StartupSplash } from "./components/workbench/StartupSplash";
import { StatusBar } from "./components/workbench/StatusBar";
import { TitleBar } from "./components/workbench/TitleBar";
import { commandRegistry } from "./core/commands";
import { keybindingService } from "./core/keybindings";
import { useLayoutStore } from "./core/layoutStore";
import { applyWorkbenchThemeToDom, resolveThemeTokens } from "./core/themes";
import { getRegisteredEditorView } from "./lib/aiContext";
import { useAiStore } from "./store/useAiStore";
import { useIdeStore } from "./store/useIdeStore";
import {
  detectEnvironment,
  getWindowHandle,
  isTauriRuntime,
  killAllPtys,
  listenExtHostStatus,
  listenFsChanged,
  pickFileDialog,
  registerWorkspaceRoot,
  sendNodeExtensionHost,
  setEcoMode,
  switchToGpuiMode,
  updateDiscordRpc,
  writeTextFile,
} from "./types/tauri";
import {
  listRemoteDir,
  requestExtFormat,
  respondExtMessage,
  respondExtPrompt,
  sendDapAction,
  setOnDebugEvent,
  setOnExtHostUpdate,
  setOnExtMessage,
  setOnExtNotification,
  setOnExtOpenFile,
  setOnExtOutput,
  setOnExtProgress,
  setOnExtPrompt,
  setOnExtStatusBar,
  setOnExtTerminalSend,
  setOnExtTreeChildren,
  setOnExtTreeView,
  setOnExtWebview,
  setOnExtWebviewDispose,
  setOnExtWebviewPostMsg,
  setOnRemoteDir,
  setOnRemoteStatus,
  type ExtMessageRequest,
  type ExtPromptRequest,
} from "./vscode/cmPluginBridge";

const Panel = lazy(() =>
  import("./components/workbench/Panel").then((m) => ({ default: m.Panel }))
);
const SetupWizard = lazy(() =>
  import("./components/SetupWizard").then((m) => ({ default: m.SetupWizard }))
);

function discordLanguageAsset(fileName: string | null): {
  largeImage: string;
  largeText: string;
} {
  if (!fileName) {
    return { largeImage: "mcode_badge", largeText: "MCode · Made by MBG" };
  }
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".tsx") || lower.endsWith(".ts")) return { largeImage: "typescript", largeText: "TypeScript" };
  if (lower.endsWith(".jsx") || lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    return { largeImage: "javascript", largeText: "JavaScript" };
  }
  if (lower.endsWith(".rs")) return { largeImage: "rust", largeText: "Rust" };
  if (lower.endsWith(".py")) return { largeImage: "python", largeText: "Python" };
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return { largeImage: "json", largeText: "JSON" };
  if (lower.endsWith(".css") || lower.endsWith(".scss")) return { largeImage: "css", largeText: "CSS" };
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return { largeImage: "html", largeText: "HTML" };
  if (lower.endsWith(".md") || lower.endsWith(".mdx")) return { largeImage: "markdown", largeText: "Markdown" };
  if (lower.endsWith(".cpp") || lower.endsWith(".c") || lower.endsWith(".h") || lower.endsWith(".hpp")) {
    return { largeImage: "cpp", largeText: "C / C++" };
  }
  if (lower.endsWith(".go")) return { largeImage: "go", largeText: "Go" };
  return { largeImage: "mcode_badge", largeText: "MCode · Made by MBG" };
}

export function App() {
  const animationLevel = useIdeStore((s) => s.appearance.animationLevel);
  const windowAnimDuration = useIdeStore((s) => s.appearance.windowAnimDuration);
  const appearance = useIdeStore((s) => s.appearance);
  const ecoMode = useIdeStore((s) => s.ecoMode);
  const setupOpen = useIdeStore((s) => s.setupOpen);
  const activePluginThemeId = useIdeStore((s) => s.activePluginThemeId);
  const pluginThemes = useIdeStore((s) => s.pluginRegistry.themes);
  const extWebviews = useIdeStore((s) => s.extWebviews);
  const extSearchCount = useIdeStore((s) => s.extSearchResults.length);
  const extSearching = useIdeStore((s) => s.extSearching);
  const leftBarTab = useIdeStore((s) => s.leftBarTab);
  const hasProject = useIdeStore((s) => s.projects.length > 0 && !!s.activeProjectId);
  const activeProjectName = useIdeStore(
    (s) => s.projects.find((p) => p.id === s.activeProjectId)?.name ?? ""
  );
  const branch = useIdeStore((s) => {
    const activeThread = s.threads.find((t) => t.id === s.activeThreadId);
    return activeThread?.worktreePath ? activeThread.branch : s.gitOverview.branch;
  });
  const activeFileName = useIdeStore((s) => {
    if (!s.activeCenterTarget || s.activeCenterTarget.startsWith("special:")) return null;
    return s.openTabs.find((t) => t.path === s.activeCenterTarget)?.name ?? null;
  });
  const rpcConfig = useIdeStore((s) => s.rpcConfig);
  const setRpcStatus = useIdeStore((s) => s.setRpcStatus);

  // Workbench Layout Store
  const primarySideBarOpen = useLayoutStore((s) => s.primarySideBarOpen);
  const preferredPrimaryWidth = useLayoutStore((s) => s.primarySideBarWidth);
  const primarySideBarView = useLayoutStore((s) => s.primarySideBarView);
  const secondarySideBarOpen = useLayoutStore((s) => s.secondarySideBarOpen);
  const preferredSecondaryWidth = useLayoutStore((s) => s.secondarySideBarWidth);
  const panelOpen = useLayoutStore((s) => s.panelOpen);
  const preferredPanelHeight = useLayoutStore((s) => s.panelHeight);
  const panelMaximized = useLayoutStore((s) => s.panelMaximized);
  const zenMode = useLayoutStore((s) => s.zenMode);
  const themeId = useLayoutStore((s) => s.settings.themeId);
  const setPrimarySideBarWidth = useLayoutStore((s) => s.setPrimarySideBarWidth);
  const setSecondarySideBarWidth = useLayoutStore((s) => s.setSecondarySideBarWidth);
  const setPanelHeight = useLayoutStore((s) => s.setPanelHeight);
  const setIsResizing = useLayoutStore((s) => s.setIsResizing);

  const [isMaximized, setIsMaximized] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const sideBudget = viewport.width - 48 - 240;
  const maxPrimary = sideBudget - (secondarySideBarOpen ? 220 : 0);
  const primarySideBarWidth = Math.min(preferredPrimaryWidth, maxPrimary);
  const maxSecondary = sideBudget - (primarySideBarOpen ? primarySideBarWidth : 0);
  const secondarySideBarWidth = Math.min(preferredSecondaryWidth, maxSecondary);
  const panelHeight = Math.min(preferredPanelHeight, viewport.height - 220);

  useEffect(() => {
    const win = getWindowHandle();
    let timer: number | undefined;
    const resize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (win) {
          void win.isMaximized().then(setIsMaximized).catch(() => {});
          void win.isFullscreen().then(setIsFullscreen).catch(() => {});
        }
      }, 80);
    };
    window.addEventListener("resize", resize);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", resize);
    };
  }, []);
  const [windowAnimClass, setWindowAnimClass] = useState<"idle" | "minimizing" | "restoring">("idle");
  const [introPhase, setIntroPhase] = useState<"playing" | "docking" | "done">(() => {
    if (typeof window === "undefined") return "done";
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const ide = useIdeStore.getState();
    return reduced || ide.ecoMode || ide.appearance.animationLevel !== "full" ? "done" : "playing";
  });
  const [showNavGreeting, setShowNavGreeting] = useState(true);
  const [extPrompt, setExtPrompt] = useState<ExtPromptRequest | null>(null);
  const [extInputVal, setExtInputVal] = useState("");
  const [extMessage, setExtMessage] = useState<ExtMessageRequest | null>(null);

  const handleIntroDockStart = useCallback(() => {
    setIntroPhase((prev) => (prev === "playing" ? "docking" : prev));
  }, []);

  const handleIntroComplete = useCallback(() => {
    setIntroPhase("done");
    setShowNavGreeting(true);
  }, []);

  // Show time-of-day greeting for 6s after startup docking when a workspace is open
  useEffect(() => {
    if (introPhase !== "done" || !hasProject) return;
    const timer = window.setTimeout(() => setShowNavGreeting(false), 6000);
    return () => window.clearTimeout(timer);
  }, [introPhase, hasProject]);

  // Apply workbench theme tokens immediately on change
  useEffect(() => {
    const activePluginTheme = pluginThemes.find((t) => t.id === activePluginThemeId) ?? null;
    const tokens = resolveThemeTokens(themeId, appearance, activePluginTheme);
    applyWorkbenchThemeToDom(tokens, appearance);
  }, [themeId, appearance, activePluginThemeId, pluginThemes]);

  // Unified open-file helper keeping useIdeStore and useLayoutStore editor groups in sync
  const openFileInGroup = useCallback(async (filePath: string, name?: string, groupId?: string) => {
    const label = name ?? filePath.split(/[\\/]/).filter(Boolean).pop() ?? filePath;
    await useIdeStore.getState().openFile(filePath, label);
    useLayoutStore.getState().openTabInGroup({ key: filePath, label }, groupId);
  }, []);

  const closeTabInGroup = useCallback((groupId: string, tabKey: string) => {
    const nextActive = useLayoutStore.getState().closeTabInGroup(groupId, tabKey);
    const stillOpenElsewhere = useLayoutStore
      .getState()
      .groups.some((g) => g.tabs.some((t) => t.key === tabKey));
    if (!stillOpenElsewhere && !tabKey.startsWith("special:")) {
      useIdeStore.getState().closeFileTab(tabKey);
    } else if (!stillOpenElsewhere && tabKey === "special:diff") {
      useIdeStore.getState().closeSpecialTab("diff");
    } else if (!stillOpenElsewhere && tabKey === "special:preview") {
      useIdeStore.getState().closeSpecialTab("preview");
    } else if (!stillOpenElsewhere && tabKey.startsWith("special:webview:")) {
      useIdeStore.getState().closeExtWebview(tabKey.replace("special:webview:", ""));
    }
    if (nextActive && !nextActive.startsWith("special:settings") && !nextActive.startsWith("special:keybindings")) {
      useIdeStore.getState().setActiveCenterTarget(nextActive);
    }
  }, []);

  // Sync extension webviews into active editor group
  useEffect(() => {
    for (const wv of extWebviews) {
      const key = `special:webview:${wv.panelId}`;
      const alreadyOpen = useLayoutStore.getState().groups.some((g) => g.tabs.some((t) => t.key === key));
      if (!alreadyOpen) {
        useLayoutStore.getState().openTabInGroup({ key, label: wv.title || wv.viewType });
      }
    }
  }, [extWebviews]);

  // Mirror toast notifications into Notification Center history
  useEffect(() => {
    const onNotif = (e: Event) => {
      const detail = (e as CustomEvent<{ title: string; message: string; kind?: "info" | "success" | "warning" }>).detail;
      if (detail) {
        useLayoutStore.getState().addNotification({
          title: detail.title,
          message: detail.message,
          kind: detail.kind ?? "info",
        });
      }
    };
    window.addEventListener("mcode:notification", onNotif);
    return () => window.removeEventListener("mcode:notification", onNotif);
  }, []);

  // Window actions
  const handleMinimize = useCallback(() => {
    const win = getWindowHandle();
    const delay = animationLevel === "off" ? 0 : animationLevel === "reduced" ? 60 : Math.min(110, windowAnimDuration);
    setWindowAnimClass("minimizing");
    window.setTimeout(() => {
      if (win) void win.minimize();
      else setWindowAnimClass("restoring");
    }, delay);
  }, [animationLevel, windowAnimDuration]);

  const handleToggleMaximize = useCallback(async () => {
    const win = getWindowHandle();
    if (win) {
      await win.toggleMaximize();
      setIsMaximized(await win.isMaximized());
    } else {
      setIsMaximized((v) => !v);
    }
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    const win = getWindowHandle();
    const next = !isFullscreen;
    if (win) {
      await win.setFullscreen(next);
      setIsFullscreen(await win.isFullscreen());
    } else {
      setIsFullscreen(next);
    }
  }, [isFullscreen]);

  const handleClose = useCallback(() => {
    const win = getWindowHandle();
    if (win) void win.close();
  }, []);

  const handleDragStart = useCallback((e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input, select, [role='menu']")) return;
    const win = getWindowHandle();
    if (win) void win.startDragging();
  }, []);

  // Register ALL VS Code workbench commands into commandRegistry
  useEffect(() => {
    const getActiveTab = () => {
      const l = useLayoutStore.getState();
      const g = l.groups.find((gr) => gr.id === l.activeGroupId) ?? l.groups[0];
      return { group: g, key: g?.activeTabKey ?? null };
    };

    const runOnEditor = (fn: (view: NonNullable<ReturnType<typeof getRegisteredEditorView>>, filePath: string) => unknown) => {
      const { key } = getActiveTab();
      if (!key || key.startsWith("special:")) return;
      const view = getRegisteredEditorView(key);
      if (view) {
        fn(view, key);
        view.focus();
      }
    };

    const saveAsActive = async () => {
      const { key } = getActiveTab();
      if (!key || key.startsWith("special:")) return;
      const ide = useIdeStore.getState();
      const content = ide.drafts[key] ?? "";
      if (isTauriRuntime()) {
        const dest = await saveDialog({ defaultPath: key.startsWith("untitled:") ? key.replace("untitled:", "") : key });
        if (!dest) return;
        await writeTextFile(dest, content);
        const name = dest.split(/[\\/]/).filter(Boolean).pop() ?? dest;
        useLayoutStore.getState().renameTabKey(key, dest, name);
        ide.closeFileTab(key);
        await openFileInGroup(dest, name);
        useLayoutStore.getState().setStatusMessage(`Saved ${name}`);
      } else {
        ide.pushToast("Save As", "Native save dialog requires Tauri desktop runtime.", "info");
      }
    };

    const cleanups: Array<() => void> = [
      // General
      commandRegistry.registerHandler("workbench.action.showCommands", () => useIdeStore.getState().setPaletteOpen(true, ">")),
      commandRegistry.registerHandler("workbench.action.quickOpen", () => {
        const s = useIdeStore.getState();
        s.setPaletteOpen(!s.paletteOpen, "");
      }),
      commandRegistry.registerHandler("workbench.action.newWindow", () => {
        useLayoutStore.getState().setStatusMessage("Multi-window launch requires a second MCode instance", 2500);
      }),
      commandRegistry.registerHandler("workbench.action.openSettings", () => {
        useLayoutStore.getState().setSettingsMode("ui");
        useLayoutStore.getState().openTabInGroup({ key: "special:settings", label: "Settings" });
      }),
      commandRegistry.registerHandler("workbench.action.openSettingsJson", () => {
        useLayoutStore.getState().setSettingsMode("json");
        useLayoutStore.getState().openTabInGroup({ key: "special:settings", label: "Settings" });
      }),
      commandRegistry.registerHandler("workbench.action.openGlobalKeybindings", () => {
        useLayoutStore.getState().openTabInGroup({ key: "special:keybindings", label: "Keyboard Shortcuts" });
      }),
      commandRegistry.registerHandler("workbench.action.selectTheme", () => {
        useIdeStore.getState().setPaletteOpen(true, ">Color Theme:");
      }),
      commandRegistry.registerHandler("workbench.action.toggleFullScreen", () => void handleToggleFullscreen()),
      commandRegistry.registerHandler("workbench.action.reloadWindow", () => window.location.reload()),
      commandRegistry.registerHandler("workbench.action.openSetup", () => useIdeStore.getState().setSetupOpen(true)),
      commandRegistry.registerHandler("workbench.action.checkUpdates", () => void useIdeStore.getState().checkUpdates(false)),

      // Layout & Views
      commandRegistry.registerHandler("workbench.action.toggleSidebarVisibility", () => {
        const l = useLayoutStore.getState();
        l.setPrimarySideBarOpen(!l.primarySideBarOpen);
      }),
      commandRegistry.registerHandler("workbench.action.toggleAuxiliaryBar", () => {
        const l = useLayoutStore.getState();
        l.setSecondarySideBarOpen(!l.secondarySideBarOpen);
      }),
      commandRegistry.registerHandler("mcode.ai.togglePanel", () => {
        const l = useLayoutStore.getState();
        if (l.secondarySideBarOpen && l.secondarySideBarView === "ai") l.setSecondarySideBarOpen(false);
        else l.setSecondarySideBarView("ai");
      }),
      commandRegistry.registerHandler("mcode.ai.newThread", () => {
        useLayoutStore.getState().setSecondarySideBarView("ai");
        const ide = useIdeStore.getState();
        useAiStore.getState().newThread(ide.activeProjectId, ide.gitOverview.branch);
      }),
      commandRegistry.registerHandler("workbench.action.togglePanel", () => {
        const l = useLayoutStore.getState();
        l.setPanelOpen(!l.panelOpen);
      }),
      commandRegistry.registerHandler("workbench.action.toggleMaximizePanel", () => {
        const l = useLayoutStore.getState();
        l.setPanelMaximized(!l.panelMaximized);
      }),
      commandRegistry.registerHandler("workbench.action.terminal.toggleTerminal", () => {
        const l = useLayoutStore.getState();
        if (l.panelOpen && l.panelTab === "terminal") l.setPanelOpen(false);
        else l.setPanelTab("terminal");
      }),
      commandRegistry.registerHandler("workbench.action.terminal.new", () => {
        useIdeStore.getState().addTerminal();
        useLayoutStore.getState().setPanelTab("terminal");
      }),
      commandRegistry.registerHandler("workbench.action.terminal.split", () => {
        useIdeStore.getState().addTerminal();
        window.setTimeout(() => {
          const latest = useIdeStore.getState().activeTerminalId;
          useLayoutStore.getState().setSplitTerminalIds([latest]);
          useLayoutStore.getState().setPanelTab("terminal");
        }, 0);
      }),
      commandRegistry.registerHandler("workbench.view.explorer", () => {
        useLayoutStore.getState().selectPrimaryView("explorer");
        useIdeStore.getState().setLeftBarTab("explorer");
      }),
      commandRegistry.registerHandler("workbench.view.search", () => {
        useLayoutStore.getState().selectPrimaryView("search", true);
        useIdeStore.getState().setLeftBarTab("search");
      }),
      commandRegistry.registerHandler("workbench.view.scm", () => {
        useLayoutStore.getState().selectPrimaryView("scm", true);
        useIdeStore.getState().setLeftBarTab("git");
      }),
      commandRegistry.registerHandler("workbench.view.debug", () => {
        useLayoutStore.getState().selectPrimaryView("debug", true);
      }),
      commandRegistry.registerHandler("workbench.view.extensions", () => {
        useLayoutStore.getState().selectPrimaryView("extensions", true);
        useIdeStore.getState().setLeftBarTab("extensions");
      }),
      commandRegistry.registerHandler("workbench.actions.view.problems", () => {
        useLayoutStore.getState().setPanelTab("problems");
      }),
      commandRegistry.registerHandler("workbench.action.output.toggleOutput", () => {
        useLayoutStore.getState().setPanelTab("output");
      }),
      commandRegistry.registerHandler("workbench.action.toggleZenMode", () => useLayoutStore.getState().toggleZenMode()),
      commandRegistry.registerHandler("workbench.action.toggleCenteredLayout", () => useLayoutStore.getState().toggleCenteredLayout()),
      commandRegistry.registerHandler("workbench.action.toggleBreadcrumbs", () => {
        const s = useLayoutStore.getState().settings;
        useLayoutStore.getState().updateSettings({ breadcrumbs: !s.breadcrumbs });
      }),
      commandRegistry.registerHandler("editor.action.toggleMinimap", () => {
        const s = useLayoutStore.getState().settings;
        useLayoutStore.getState().updateSettings({ minimap: !s.minimap });
      }),
      commandRegistry.registerHandler("editor.action.toggleStickyScroll", () => {
        const s = useLayoutStore.getState().settings;
        useLayoutStore.getState().updateSettings({ stickyScroll: !s.stickyScroll });
      }),
      commandRegistry.registerHandler("workbench.action.toggleEcoMode", () => void useIdeStore.getState().toggleEcoMode()),
      commandRegistry.registerHandler("workbench.action.switchToGpui", () => {
        const st = useIdeStore.getState();
        const activeProj = st.projects.find((p) => p.id === st.activeProjectId) ?? st.projects[0] ?? null;
        void switchToGpuiMode(activeProj?.path ?? null).catch((err) => {
          useIdeStore.getState().pushToast(
            "Low Usage Mode unavailable",
            err instanceof Error ? err.message : String(err),
            "warning"
          );
        });
      }),

      // Files & Tabs
      commandRegistry.registerHandler("workbench.action.files.newUntitledFile", () => {
        const { key, label } = useLayoutStore.getState().nextUntitledKey();
        useIdeStore.setState((s) => ({
          openTabs: [...s.openTabs, { path: key, name: label, savedContent: "", isDirty: false, bytes: 0 }],
          drafts: { ...s.drafts, [key]: "" },
          activeCenterTarget: key,
        }));
        useLayoutStore.getState().openTabInGroup({ key, label, isUntitled: true });
      }),
      commandRegistry.registerHandler("workbench.action.files.openFile", async () => {
        const file = await pickFileDialog();
        if (!file) return;
        const lastSep = Math.max(file.lastIndexOf("\\"), file.lastIndexOf("/"));
        if (lastSep > 0) await registerWorkspaceRoot(file.slice(0, lastSep)).catch(() => {});
        await openFileInGroup(file);
      }),
      commandRegistry.registerHandler("workbench.action.files.openFolder", () => void useIdeStore.getState().addProject()),
      commandRegistry.registerHandler("workbench.action.files.save", async () => {
        const { key } = getActiveTab();
        if (!key || key.startsWith("special:")) return;
        if (key.startsWith("untitled:")) {
          await saveAsActive();
          return;
        }
        await useIdeStore.getState().saveFile(key);
        useLayoutStore.getState().setStatusMessage(`Saved ${key.split(/[\\/]/).pop()}`);
      }),
      commandRegistry.registerHandler("workbench.action.files.saveAs", saveAsActive),
      commandRegistry.registerHandler("workbench.action.files.saveAll", async () => {
        await useIdeStore.getState().saveAllFiles();
        useLayoutStore.getState().setStatusMessage("Saved all modified files");
      }),
      commandRegistry.registerHandler("workbench.action.files.toggleAutoSave", () => {
        useIdeStore.getState().toggleAutoSave();
        const next = useIdeStore.getState().autoSave;
        useLayoutStore.getState().updateSettings({ autoSave: next });
      }),
      commandRegistry.registerHandler("workbench.action.files.revert", () => {
        const { key } = getActiveTab();
        if (key && !key.startsWith("special:") && !key.startsWith("untitled:")) {
          void useIdeStore.getState().revertFile(key);
        }
      }),
      commandRegistry.registerHandler("workbench.action.closeFolder", () => {
        useIdeStore.getState().closeFolder();
        useLayoutStore.getState().closeAllTabsAllGroups();
      }),
      commandRegistry.registerHandler("workbench.action.closeActiveEditor", () => {
        const { group, key } = getActiveTab();
        if (group && key) closeTabInGroup(group.id, key);
      }),
      commandRegistry.registerHandler("workbench.action.closeAllEditors", () => {
        useLayoutStore.getState().closeAllTabsAllGroups();
        useIdeStore.getState().closeAllTabs();
      }),
      commandRegistry.registerHandler("workbench.action.closeOtherEditors", () => {
        const { group, key } = getActiveTab();
        if (group && key) useLayoutStore.getState().closeOtherTabsInGroup(group.id, key);
      }),
      commandRegistry.registerHandler("workbench.action.closeSavedEditors", () => {
        const { group } = getActiveTab();
        if (!group) return;
        const openTabs = useIdeStore.getState().openTabs;
        useLayoutStore.getState().closeSavedTabsInGroup(group.id, (k) => openTabs.some((t) => t.path === k && t.isDirty));
      }),
      commandRegistry.registerHandler("workbench.action.reopenClosedEditor", () => {
        const restored = useLayoutStore.getState().reopenClosedTab();
        if (restored && !restored.key.startsWith("special:") && !restored.key.startsWith("untitled:")) {
          void openFileInGroup(restored.key, restored.label);
        }
      }),
      commandRegistry.registerHandler("workbench.action.nextEditor", () => {
        const next = useLayoutStore.getState().cycleTab("next");
        if (next && !next.startsWith("special:settings") && !next.startsWith("special:keybindings")) {
          useIdeStore.getState().setActiveCenterTarget(next);
        }
      }),
      commandRegistry.registerHandler("workbench.action.previousEditor", () => {
        const prev = useLayoutStore.getState().cycleTab("prev");
        if (prev && !prev.startsWith("special:settings") && !prev.startsWith("special:keybindings")) {
          useIdeStore.getState().setActiveCenterTarget(prev);
        }
      }),
      commandRegistry.registerHandler("workbench.action.nextEditorPage", () => {
        commandRegistry.execute("workbench.action.nextEditor");
      }),
      commandRegistry.registerHandler("workbench.action.previousEditorPage", () => {
        commandRegistry.execute("workbench.action.previousEditor");
      }),
      commandRegistry.registerHandler("workbench.action.splitEditorRight", () => useLayoutStore.getState().splitGroup("horizontal")),
      commandRegistry.registerHandler("workbench.action.splitEditorDown", () => useLayoutStore.getState().splitGroup("vertical")),
      commandRegistry.registerHandler("workbench.action.focusFirstEditorGroup", () => useLayoutStore.getState().focusGroupByIndex(0)),
      commandRegistry.registerHandler("workbench.action.focusSecondEditorGroup", () => useLayoutStore.getState().focusGroupByIndex(1)),
      commandRegistry.registerHandler("workbench.action.focusThirdEditorGroup", () => useLayoutStore.getState().focusGroupByIndex(2)),
      commandRegistry.registerHandler("workbench.action.pinEditor", () => {
        const { group, key } = getActiveTab();
        if (group && key) useLayoutStore.getState().togglePinTab(group.id, key);
      }),
      commandRegistry.registerHandler("workbench.action.openDiff", () => {
        useIdeStore.getState().openDiffInCenter();
        useLayoutStore.getState().openTabInGroup({ key: "special:diff", label: "Git Diff" });
      }),
      commandRegistry.registerHandler("workbench.action.openPreview", () => {
        useIdeStore.getState().openPreviewInCenter();
        useLayoutStore.getState().openTabInGroup({ key: "special:preview", label: "Preview" });
      }),
      commandRegistry.registerHandler("workbench.action.toggleSplitPreview", () => useIdeStore.getState().toggleSplitPreview()),

      // Navigation
      commandRegistry.registerHandler("workbench.action.navigateBack", () => useIdeStore.getState().goBack()),
      commandRegistry.registerHandler("workbench.action.navigateForward", () => useIdeStore.getState().goForward()),
      commandRegistry.registerHandler("workbench.action.gotoLine", () => useIdeStore.getState().setPaletteOpen(true, ":")),
      commandRegistry.registerHandler("workbench.action.gotoSymbol", () => useIdeStore.getState().setPaletteOpen(true, "@")),
      commandRegistry.registerHandler("workbench.action.showAllSymbols", () => useIdeStore.getState().setPaletteOpen(true, "#")),
      commandRegistry.registerHandler("editor.action.marker.next", () => runOnEditor(nextDiagnostic)),
      commandRegistry.registerHandler("editor.action.marker.prev", () => runOnEditor(previousDiagnostic)),

      // Editing (CodeMirror 6)
      commandRegistry.registerHandler("actions.find", () => runOnEditor(openSearchPanel)),
      commandRegistry.registerHandler("editor.action.startFindReplaceAction", () => runOnEditor(openSearchPanel)),
      commandRegistry.registerHandler("editor.action.addSelectionToNextFindMatch", () => runOnEditor(selectNextOccurrence)),
      commandRegistry.registerHandler("editor.action.selectHighlights", () => runOnEditor(selectSelectionMatches)),
      commandRegistry.registerHandler("editor.action.commentLine", () => runOnEditor(toggleComment)),
      commandRegistry.registerHandler("editor.action.blockComment", () => runOnEditor(toggleBlockComment)),
      commandRegistry.registerHandler("editor.action.moveLinesUpAction", () => runOnEditor(moveLineUp)),
      commandRegistry.registerHandler("editor.action.moveLinesDownAction", () => runOnEditor(moveLineDown)),
      commandRegistry.registerHandler("editor.action.copyLinesUpAction", () => runOnEditor(copyLineUp)),
      commandRegistry.registerHandler("editor.action.copyLinesDownAction", () => runOnEditor(copyLineDown)),
      commandRegistry.registerHandler("editor.action.deleteLines", () => runOnEditor(deleteLine)),
      commandRegistry.registerHandler("editor.action.triggerSuggest", () => runOnEditor(startCompletion)),
      commandRegistry.registerHandler("editor.action.undo", () => runOnEditor(undo)),
      commandRegistry.registerHandler("editor.action.redo", () => runOnEditor(redo)),
      commandRegistry.registerHandler("editor.action.formatDocument", () => {
        const { key } = getActiveTab();
        if (key && !key.startsWith("special:") && !key.startsWith("untitled:")) {
          requestExtFormat(key, useIdeStore.getState().tabSize);
          useLayoutStore.getState().setStatusMessage("Formatting document…", 1400);
        }
      }),
      commandRegistry.registerHandler("editor.action.rename", () => {
        runOnEditor((view, filePath) => {
          const word = view.state.wordAt(view.state.selection.main.head);
          if (!word) return;
          const name = view.state.sliceDoc(word.from, word.to);
          if (name) {
            useLayoutStore.getState().setRenameModal({ filePath, symbolName: name, from: word.from, to: word.to });
          }
        });
      }),
      commandRegistry.registerHandler("editor.action.revealDefinition", () => {
        runOnEditor((view) => {
          const word = view.state.wordAt(view.state.selection.main.head);
          if (!word) return;
          const name = view.state.sliceDoc(word.from, word.to);
          if (!name) return;
          const text = view.state.doc.toString();
          const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const defRe = new RegExp(`(?:function|class|interface|type|const|let|var|fn|struct|enum|trait|def|func)\\s+${escaped}\\b`);
          const m = defRe.exec(text);
          if (m) {
            view.dispatch({ selection: { anchor: m.index }, scrollIntoView: true });
          } else {
            useLayoutStore.getState().selectPrimaryView("search", true);
            void useIdeStore.getState().runWorkspaceSearch(name, true);
          }
        });
      }),
      commandRegistry.registerHandler("editor.action.toggleWordWrap", () => {
        useIdeStore.getState().toggleWordWrap();
        useLayoutStore.getState().updateSettings({ wordWrap: useIdeStore.getState().wordWrap });
      }),
      commandRegistry.registerHandler("editor.action.changeTabSize", () => {
        useIdeStore.getState().toggleTabSize();
        useLayoutStore.getState().updateSettings({ tabSize: useIdeStore.getState().tabSize });
      }),

      // Run & Tasks
      commandRegistry.registerHandler("workbench.action.tasks.runTask", () => {
        useIdeStore.getState().runDetectedTask();
        useLayoutStore.getState().setPanelTab("terminal");
      }),
      commandRegistry.registerHandler("workbench.action.tasks.build", () => {
        useIdeStore.getState().runDetectedTask();
        useLayoutStore.getState().setPanelTab("terminal");
      }),
      commandRegistry.registerHandler("workbench.action.eslintScan", () => {
        useLayoutStore.getState().setPanelTab("problems");
        void useIdeStore.getState().runEslintScan();
      }),

      // Notifications
      commandRegistry.registerHandler("notifications.clearAll", () => useLayoutStore.getState().clearNotifications()),
      commandRegistry.registerHandler("notifications.showList", () => useLayoutStore.getState().setNotificationCenterOpen(true)),
    ];

    return () => {
      for (const dispose of cleanups) dispose();
    };
  }, [handleToggleFullscreen, openFileInGroup, closeTabInGroup]);

  // Global chord-aware KeybindingService listener
  useEffect(() => {
    keybindingService.setChordListener((chord) => {
      useLayoutStore.getState().setPendingChordLabel(chord);
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (useIdeStore.getState().setupOpen) return;
      if (e.defaultPrevented) return;
      const editorFocused =
        document.activeElement instanceof HTMLElement &&
        Boolean(document.activeElement.closest(".cm-editor"));
      keybindingService.handleKeyDown(e, { editorFocused });
    };

    const onContextMenu = (e: Event) => {
      e.preventDefault();
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("contextmenu", onContextMenu);
    return () => {
      keybindingService.setChordListener(null);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("contextmenu", onContextMenu);
    };
  }, []);

  // Boot environment, AI keyring state, file watcher, and VS Code extension host
  useEffect(() => {
    let cancelled = false;
    let unlistenFs: (() => void) | undefined;
    let unlistenFocus: (() => void) | undefined;
    let unlistenExtStatus: (() => void) | undefined;

    setOnExtHostUpdate(() => void useIdeStore.getState().reloadPlugins());
    setOnExtNotification((level, msg) => {
      useIdeStore.getState().pushToast("Extension", msg.slice(0, 140), level === "error" || level === "warn" ? "warning" : "info");
    });
    setOnExtPrompt((req) => {
      setExtInputVal(req.value ?? "");
      setExtPrompt(req);
    });
    setOnExtMessage((req) => setExtMessage(req));
    setOnExtTreeView((data) => useIdeStore.getState().setExtTreeView(data));
    setOnExtTreeChildren(({ viewId, parentNodeId, items }) => useIdeStore.getState().mergeExtTreeChildren(viewId, parentNodeId, items));
    setOnExtWebview((panel) => useIdeStore.getState().upsertExtWebview(panel));
    setOnExtWebviewDispose((panelId) => useIdeStore.getState().closeExtWebview(panelId));
    setOnExtWebviewPostMsg((panelId, msg) => {
      const iframe = document.querySelector<HTMLIFrameElement>(`iframe[data-panel-id="${CSS.escape(panelId)}"]`);
      iframe?.contentWindow?.postMessage({ __mcodeToWebview: true, panelId, msg }, "*");
    });
    setOnExtStatusBar((item) => useIdeStore.getState().setExtStatusBarItem(item));
    setOnExtOutput((ev) => useIdeStore.getState().appendExtOutput(ev));
    setOnExtProgress((ev) => useIdeStore.getState().updateExtProgress(ev));
    setOnExtOpenFile((filePath) => {
      const name = filePath.split(/[\\/]/).pop() || filePath;
      void openFileInGroup(filePath, name);
    });
    setOnExtTerminalSend((_name, text) => {
      useIdeStore.getState().runInTerminal(text);
      useLayoutStore.getState().setPanelTab("terminal");
    });
    void listenExtHostStatus((status) => {
      if (!cancelled) useIdeStore.getState().setExtHostStatus(status);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenExtStatus = fn;
    });
    void sendNodeExtensionHost;
    setOnDebugEvent((ev) => {
      useIdeStore.getState().handleDebugEvent(ev);
      if (ev.kind === "dap-event" && ev.event === "stopped") {
        const threadId = typeof ev.body?.threadId === "number" ? ev.body.threadId : 1;
        sendDapAction("stackTrace", { threadId, startFrame: 0, levels: 20 });
      }
    });
    setOnRemoteStatus((st) => {
      useIdeStore.getState().setRemoteStatus(st);
      if (st.connected) {
        useIdeStore.getState().pushToast("Remote", `Connected (${st.mode}: ${st.target || "default"})`, "info");
        listRemoteDir("~");
      } else if (st.error) {
        useIdeStore.getState().pushToast("Remote Error", st.error, "warning");
      }
    });
    setOnRemoteDir((dir) => useIdeStore.getState().setRemoteDir(dir));

    void setEcoMode(useIdeStore.getState().ecoMode).catch(() => {});
    // Resolve GitHub profile right away so the post-splash greeting shows the account name
    void useIdeStore.getState().loadGithubProfile();

    const deferTimer = window.setTimeout(() => {
      if (cancelled) return;
      void useIdeStore.getState().reloadPlugins();
      void useIdeStore.getState().loadExtStores();
      void useIdeStore.getState().refreshExtHostStatus();
      void detectEnvironment().then((env) => {
        if (!cancelled) useIdeStore.getState().setEnvInfo(env);
      });
      void useAiStore.getState().initAiStore();
      void useIdeStore.getState().checkUpdates(true);
    }, 450);

    let tabSyncTimer: number | undefined;
    let fsDebounceTimer: number | undefined;
    void listenFsChanged(() => {
      if (cancelled || !useIdeStore.getState().activeProjectId) return;
      if (tabSyncTimer !== undefined) window.clearTimeout(tabSyncTimer);
      tabSyncTimer = window.setTimeout(() => void useIdeStore.getState().syncOpenTabsFromDisk(true), 50);
      if (fsDebounceTimer !== undefined) window.clearTimeout(fsDebounceTimer);
      fsDebounceTimer = window.setTimeout(() => void useIdeStore.getState().refreshWorkspace(), 550);
    }).then((fn) => {
      if (cancelled) return fn();
      unlistenFs = () => {
        if (tabSyncTimer !== undefined) window.clearTimeout(tabSyncTimer);
        if (fsDebounceTimer !== undefined) window.clearTimeout(fsDebounceTimer);
        fn();
      };
    });

    const win = getWindowHandle();
    if (win) {
      void win.isMaximized().then((m) => {
        if (!cancelled) setIsMaximized(m);
      });
      void win
        .onFocusChanged(({ payload: focused }) => {
          if (focused) {
            setWindowAnimClass("restoring");
            window.setTimeout(() => setWindowAnimClass("idle"), 140);
          }
        })
        .then((fn) => {
          if (cancelled) fn();
          else unlistenFocus = fn;
        });
    }

    const onError = (event: ErrorEvent | string) => {
      const msg = typeof event === "string" ? event : event?.message ?? String(event);
      useIdeStore.getState().pushToast("Unexpected error", msg.slice(0, 200), "warning");
      console.error("[MCode] Uncaught error:", msg);
    };
    const onUnhandledRejection = (e: PromiseRejectionEvent) => {
      const msg = e.reason instanceof Error ? e.reason.message : String(e.reason);
      useIdeStore.getState().pushToast("Unexpected error", msg.slice(0, 200), "warning");
      console.error("[MCode] Unhandled rejection:", msg);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);
    const onBeforeUnload = () => {
      void killAllPtys().catch(() => {});
    };
    window.addEventListener("beforeunload", onBeforeUnload);

    return () => {
      cancelled = true;
      window.clearTimeout(deferTimer);
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
      window.removeEventListener("beforeunload", onBeforeUnload);
      unlistenFs?.();
      unlistenFocus?.();
      unlistenExtStatus?.();
    };
  }, [openFileInGroup]);

  // Populate Open VSX list on first Extensions visit
  const extAutoFetchedRef = useRef(false);
  useEffect(() => {
    if (
      (primarySideBarView === "extensions" || leftBarTab === "extensions") &&
      !extAutoFetchedRef.current &&
      extSearchCount === 0 &&
      !extSearching
    ) {
      extAutoFetchedRef.current = true;
      void useIdeStore.getState().searchExtensions("");
    }
  }, [primarySideBarView, leftBarTab, extSearchCount, extSearching]);

  // Discord Rich Presence live updates
  useEffect(() => {
    const { largeImage, largeText } = discordLanguageAsset(activeFileName);
    const details = activeFileName
      ? rpcConfig.showFileName ? `Editing ${activeFileName}` : "Editing a file"
      : hasProject
      ? rpcConfig.showWorkspace && activeProjectName ? `In ${activeProjectName}` : "In a workspace"
      : "Idle in MCode";
    const stateParts: string[] = [];
    if (hasProject && rpcConfig.showWorkspace && activeProjectName) stateParts.push(activeProjectName);
    if (hasProject && rpcConfig.showBranch && branch) stateParts.push(`(${branch})`);
    const stateText = stateParts.length > 0 ? stateParts.join(" ") : "Ready to code";

    const rpcTimer = window.setTimeout(() => {
      void updateDiscordRpc(
        rpcConfig.enabled,
        rpcConfig.clientId,
        details,
        stateText,
        largeImage,
        largeText,
        rpcConfig.smallImageKey || "mcode_badge",
        "MCode · Made by MBG",
        rpcConfig.showElapsedTime
      )
        .then(setRpcStatus)
        .catch(() => {});
    }, 700);
    return () => window.clearTimeout(rpcTimer);
  }, [
    rpcConfig.enabled,
    rpcConfig.clientId,
    rpcConfig.smallImageKey,
    rpcConfig.showFileName,
    rpcConfig.showWorkspace,
    rpcConfig.showBranch,
    rpcConfig.showElapsedTime,
    activeFileName,
    hasProject,
    activeProjectName,
    branch,
    setRpcStatus,
  ]);

  const shellClass = [
    "mcode-shell w-screen h-screen flex flex-col overflow-hidden select-none",
    windowAnimClass === "minimizing" ? "window-minimizing" : windowAnimClass === "restoring" ? "window-restoring" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <MotionConfig reducedMotion={ecoMode || animationLevel === "off" || animationLevel === "reduced" ? "always" : "user"}>
      <div
        className={shellClass}
        style={
          introPhase !== "done"
            ? {
                opacity: introPhase === "playing" ? 0.18 : 1,
                transition: "opacity 260ms var(--ease-out)",
              }
            : undefined
        }
      >
        {/* 1. Title Bar (35px) */}
        {!zenMode && (
          <TitleBar
            isMaximized={isMaximized}
            isFullscreen={isFullscreen}
            logoVisible={introPhase === "done"}
            showGreeting={showNavGreeting}
            onDragStart={handleDragStart}
            onMinimize={handleMinimize}
            onToggleMaximize={() => void handleToggleMaximize()}
            onToggleFullscreen={() => void handleToggleFullscreen()}
            onClose={handleClose}
          />
        )}

        {/* Middle Workbench Row */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* 2. Activity Bar (48px fixed left) */}
          {!zenMode && <ActivityBar />}

          {/* 3. Primary Side Bar (default 260px, resizable 170-600px) */}
          {!zenMode && (
            <div
              className={[
                "h-full shrink-0 overflow-hidden flex",
                "wb-primary-pane",
              ].join(" ")}
              style={{
                width: primarySideBarOpen ? primarySideBarWidth : 0,

              }}
            >
              {primarySideBarOpen && (
                <SideBar onOpenFile={(p, n) => void openFileInGroup(p, n)} />
              )}
            </div>
          )}

          {!zenMode && primarySideBarOpen && (
            <Sash
              direction="vertical"
              onDragStart={() => setIsResizing("primary")}
              onDragEnd={() => setIsResizing(null)}
              onResize={(delta) => setPrimarySideBarWidth(Math.min(primarySideBarWidth + delta, sideBudget - (secondarySideBarOpen ? secondarySideBarWidth : 0)))}
              onDoubleClick={() => setPrimarySideBarWidth(260)}
            />
          )}

          {/* 4 & 5. Center Editor Group Area + Bottom Panel */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
            <div
              className={
                panelOpen && panelMaximized && !zenMode
                  ? "hidden"
                  : "flex-1 min-h-0 flex overflow-hidden"
              }
            >
              <ErrorBoundary onReset={() => void useIdeStore.getState().addProject()}>
                <EditorGrid
                  onOpenFileInGroup={(p, n, g) => void openFileInGroup(p, n, g)}
                  onCloseTab={closeTabInGroup}
                />
              </ErrorBoundary>
            </div>

            {!zenMode && panelOpen && !panelMaximized && (
              <Sash
                direction="horizontal"
                onDragStart={() => setIsResizing("panel")}
                onDragEnd={() => setIsResizing(null)}
                onResize={(delta) => setPanelHeight(Math.min(viewport.height - 220, panelHeight - delta))}
                onDoubleClick={() => setPanelHeight(240)}
              />
            )}

            {!zenMode && (
              <div
                className={[
                  "w-full shrink-0 overflow-hidden flex",
                  panelOpen && panelMaximized ? "flex-1" : "",
                  "wb-panel-pane",
                ].join(" ")}
                style={{
                  height: panelOpen ? (panelMaximized ? "100%" : panelHeight) : 0,

                }}
              >
                {panelOpen && (
                  <Suspense fallback={null}>
                    <Panel onOpenFile={(p, n) => void openFileInGroup(p, n)} />
                  </Suspense>
                )}
              </div>
            )}
          </div>

          {/* 6. Secondary Side Bar (optional right pane, hidden by default) */}
          {!zenMode && secondarySideBarOpen && (
            <Sash
              direction="vertical"
              onDragStart={() => setIsResizing("secondary")}
              onDragEnd={() => setIsResizing(null)}
              onResize={(delta) => setSecondarySideBarWidth(Math.min(maxSecondary, secondarySideBarWidth - delta))}
              onDoubleClick={() => setSecondarySideBarWidth(340)}
            />
          )}

          {!zenMode && (
            <div
              className={[
                "h-full shrink-0 overflow-hidden flex",
                "wb-secondary-pane",
              ].join(" ")}
              style={{
                width: secondarySideBarOpen ? secondarySideBarWidth : 0,

              }}
            >
              {secondarySideBarOpen && <SecondarySideBar />}
            </div>
          )}
        </div>

        {/* 7. Status Bar (22px) */}
        {!zenMode && <StatusBar />}

        {/* Floating Overlays */}
        <CommandPalette onOpenFile={(p, n) => void openFileInGroup(p, n)} />
        <NotificationToasts />
        <RenameModal />

        {setupOpen && (
          <Suspense fallback={null}>
            <SetupWizard />
          </Suspense>
        )}

        {/* Extension Host Message Modal */}
        {extMessage && (
          <div
            className="fixed inset-0 z-[95] flex items-start justify-center pt-24 bg-black/45"
            onClick={() => {
              respondExtMessage(extMessage.reqId, undefined);
              setExtMessage(null);
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="glass-overlay vscode-palette-enter w-[440px] max-w-[calc(100vw-2rem)] rounded-[8px] p-4 space-y-3"
            >
              <div
                className="text-[11px] uppercase tracking-[0.08em] font-semibold"
                style={{
                  color:
                    extMessage.level === "error"
                      ? "var(--sem-negative)"
                      : extMessage.level === "warn"
                      ? "var(--sem-warning)"
                      : "var(--accent)",
                }}
              >
                Extension {extMessage.level}
              </div>
              <div className="text-[12.5px] leading-5" style={{ color: "var(--text-primary)" }}>
                {extMessage.msg}
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    respondExtMessage(extMessage.reqId, undefined);
                    setExtMessage(null);
                  }}
                  className="h-[26px] px-3 rounded-[2px] border text-[12px] cursor-pointer hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
                >
                  Dismiss
                </button>
                {extMessage.actions.map((label, idx) => (
                  <button
                    key={`${label}-${idx}`}
                    type="button"
                    onClick={() => {
                      respondExtMessage(extMessage.reqId, idx);
                      setExtMessage(null);
                    }}
                    className="h-[26px] px-3 rounded-[2px] text-[12px] font-medium cursor-pointer"
                    style={{
                      background: idx === 0 ? "var(--accent)" : "var(--bg-input)",
                      color: idx === 0 ? "var(--accent-fg)" : "var(--text-primary)",
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Extension Host QuickPick / InputBox Modal */}
        {extPrompt && (
          <div
            className="fixed inset-0 z-[95] flex items-start justify-center pt-16 bg-black/45"
            onClick={() => {
              respondExtPrompt(extPrompt.reqId, undefined);
              setExtPrompt(null);
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="glass-overlay vscode-palette-enter w-[500px] max-w-[calc(100vw-2rem)] rounded-[8px] p-3 space-y-2.5"
            >
              <div className="text-[12.5px] font-medium" style={{ color: "var(--text-primary)" }}>
                {extPrompt.kind === "quickpick"
                  ? extPrompt.placeHolder || "Select an option"
                  : extPrompt.prompt || "Enter value"}
              </div>
              {extPrompt.kind === "quickpick" ? (
                <div className="max-h-64 overflow-y-auto space-y-0.5">
                  {(extPrompt.items ?? []).map((item) => (
                    <button
                      key={item.index}
                      type="button"
                      onClick={() => {
                        respondExtPrompt(extPrompt.reqId, item.index);
                        setExtPrompt(null);
                      }}
                      className="w-full h-[26px] px-2.5 rounded-[2px] text-left hover:bg-[var(--accent)] hover:text-white cursor-pointer flex items-center justify-between gap-2 text-[12px]"
                    >
                      <span className="truncate">{item.label}</span>
                      {item.description && (
                        <span className="text-[11px] opacity-70 truncate">{item.description}</span>
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    respondExtPrompt(extPrompt.reqId, extInputVal);
                    setExtPrompt(null);
                  }}
                  className="space-y-2"
                >
                  <input
                    autoFocus
                    type={extPrompt.password ? "password" : "text"}
                    value={extInputVal}
                    onChange={(e) => setExtInputVal(e.target.value)}
                    placeholder={extPrompt.placeHolder || ""}
                    className="w-full h-[28px] px-2.5 rounded-[2px] border text-[12.5px] outline-none focus:border-[var(--border-focus)]"
                    style={{
                      borderColor: "var(--border-strong)",
                      background: "var(--bg-input)",
                      color: "var(--text-primary)",
                    }}
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        respondExtPrompt(extPrompt.reqId, undefined);
                        setExtPrompt(null);
                      }}
                      className="h-[26px] px-3 rounded-[2px] border text-[12px] cursor-pointer"
                      style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="h-[26px] px-3 rounded-[2px] text-[12px] font-medium cursor-pointer"
                      style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                    >
                      OK
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}
      </div>

      {!isMaximized && !isFullscreen && getWindowHandle() &&
        (["North", "South", "East", "West", "NorthEast", "NorthWest", "SouthEast", "SouthWest"] as const).map(edge => (
          <div key={edge} aria-hidden className="native-edge" data-edge={edge}
            onPointerDown={event => {
              if (event.button !== 0 || !event.isPrimary) return;
              event.preventDefault();
              event.stopPropagation();
              void getWindowHandle()?.startResizeDragging(edge).catch(console.warn);
            }}
          />
        ))}
      {introPhase !== "done" && (
        <StartupSplash
          onDockStart={handleIntroDockStart}
          onComplete={handleIntroComplete}
        />
      )}
    </MotionConfig>
  );
}

export default App;
