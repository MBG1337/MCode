import { ErrorBoundary } from "./components/ErrorBoundary";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { ActivityBar } from "./components/ActivityBar";
import { CenterWorkbench } from "./components/CenterWorkbench";
import { LeftExplorerBar } from "./components/LeftExplorerBar";
import { StatusBar } from "./components/StatusBar";
import { TitleBar } from "./components/TitleBar";
import { spring, toastVariants } from "./lib/motion";
import { matchesBinding } from "./lib/keybindings";
import { useAiStore } from "./store/useAiStore";
import { useIdeStore } from "./store/useIdeStore";
import {
  detectEnvironment,
  getWindowHandle,
  listenFsChanged,
  setEcoMode,
  updateDiscordRpc,
} from "./types/tauri";
import {
  listRemoteDir,
  respondExtPrompt,
  sendDapAction,
  setOnDebugEvent,
  setOnExtHostUpdate,
  setOnExtNotification,
  setOnExtPrompt,
  setOnExtTreeView,
  setOnExtWebview,
  setOnRemoteDir,
  setOnRemoteStatus,
  type ExtPromptRequest,
} from "./vscode/cmPluginBridge";

const RightAiPanel = lazy(() =>
  import("./components/RightAiPanel").then((m) => ({ default: m.RightAiPanel }))
);
const BottomDrawer = lazy(() =>
  import("./components/BottomDrawer").then((m) => ({ default: m.BottomDrawer }))
);
const AppearanceStudio = lazy(() =>
  import("./components/AppearanceStudio").then((m) => ({ default: m.AppearanceStudio }))
);
const CommandPalette = lazy(() =>
  import("./components/CommandPalette").then((m) => ({ default: m.CommandPalette }))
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
  if (lower.endsWith(".tsx") || lower.endsWith(".ts")) {
    return { largeImage: "typescript", largeText: "TypeScript" };
  }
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
  const borderRadius = useIdeStore((s) => s.appearance.borderRadius);
  const animationLevel = useIdeStore((s) => s.appearance.animationLevel);
  const windowAnimDuration = useIdeStore((s) => s.appearance.windowAnimDuration);
  const ecoMode = useIdeStore((s) => s.ecoMode);

  const leftBarOpen = useIdeStore((s) => s.leftBarOpen);
  const leftBarTab = useIdeStore((s) => s.leftBarTab);
  const leftBarWidth = useIdeStore((s) => s.leftBarWidth);
  const rightAiOpen = useIdeStore((s) => s.rightAiOpen);
  const rightAiWidth = useIdeStore((s) => s.rightAiWidth);
  const bottomOpen = useIdeStore((s) => s.bottomOpen);
  const drawerHeight = useIdeStore((s) => s.drawerHeight);

  // While a divider is being dragged the panel width must follow the cursor
  // exactly; springs would introduce lag and break direct manipulation.
  const [resizingPanel, setResizingPanel] = useState<"left" | "right" | "bottom" | null>(null);
  const panelTransition = (panel: "left" | "right" | "bottom") =>
    resizingPanel === panel ? { duration: 0 } : panel === "bottom" ? spring.sheet : spring.smooth;
  const appearanceOpen = useIdeStore((s) => s.appearanceOpen);
  const paletteOpen = useIdeStore((s) => s.paletteOpen);
  const setupOpen = useIdeStore((s) => s.setupOpen);
  const toasts = useIdeStore((s) => s.toasts);
  const dismissToast = useIdeStore((s) => s.dismissToast);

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

  const extSearchCount = useIdeStore((s) => s.extSearchResults.length);
  const extSearching = useIdeStore((s) => s.extSearching);

  const [isMaximized, setIsMaximized] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [windowAnimClass, setWindowAnimClass] = useState<
    "idle" | "minimizing" | "restoring" | "fullscreen"
  >("restoring");
  const [extPrompt, setExtPrompt] = useState<ExtPromptRequest | null>(null);
  const [extInputVal, setExtInputVal] = useState("");

  // Boot environment, AI keyring state, file watcher, and plugins without auto-opening exe directory
  useEffect(() => {
    let cancelled = false;
    let unlistenFs: (() => void) | undefined;
    let unlistenFocus: (() => void) | undefined;

    setOnExtHostUpdate(() => {
      void useIdeStore.getState().reloadPlugins();
    });
    setOnExtNotification((level, msg) => {
      useIdeStore
        .getState()
        .pushToast(
          "Extension",
          msg.slice(0, 140),
          level === "error" || level === "warn" ? "warning" : "info"
        );
    });
    setOnExtPrompt((req) => {
      setExtInputVal(req.value ?? "");
      setExtPrompt(req);
    });
    setOnExtTreeView((data) => {
      useIdeStore.getState().setExtTreeView(data);
    });
    setOnExtWebview((panel) => {
      useIdeStore.getState().upsertExtWebview(panel);
    });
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
    setOnRemoteDir((dir) => {
      useIdeStore.getState().setRemoteDir(dir);
    });

    void setEcoMode(useIdeStore.getState().ecoMode).catch(() => {});

    const deferTimer = window.setTimeout(() => {
      if (cancelled) return;
      void useIdeStore.getState().reloadPlugins();
      void detectEnvironment().then((env) => {
        if (!cancelled) useIdeStore.getState().setEnvInfo(env);
      });
      void useAiStore.getState().initAiStore();
      void useIdeStore.getState().loadGithubProfile();
      void useIdeStore.getState().checkUpdates(true);
    }, 450);

    let tabSyncTimer: number | undefined;
    let fsDebounceTimer: number | undefined;
    void listenFsChanged(() => {
      if (!useIdeStore.getState().activeProjectId) return;
      if (tabSyncTimer !== undefined) window.clearTimeout(tabSyncTimer);
      tabSyncTimer = window.setTimeout(() => {
        void useIdeStore.getState().syncOpenTabsFromDisk(true);
      }, 50);
      if (fsDebounceTimer !== undefined) window.clearTimeout(fsDebounceTimer);
      fsDebounceTimer = window.setTimeout(() => {
        void useIdeStore.getState().refreshWorkspace();
      }, 550);
    }).then((fn) => {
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
            setTimeout(() => setWindowAnimClass("idle"), 140);
          }
        })
        .then((fn) => {
          unlistenFocus = fn;
        });
    }

    // Global error handling: never let an uncaught error leave a blank screen.
    // The ErrorBoundary catches React render errors; these handlers catch
    // everything else (promise rejections, external script errors, etc.).
    const onError = (event: ErrorEvent | string) => {
      const msg = typeof event === "string" ? event : event?.message ?? String(event);
      useIdeStore.getState().pushToast("Unexpected error", msg.slice(0, 200), "warning");
      console.error("[MCode] Uncaught error:", msg);
    };
    const onUnhandledRejection = (reason: unknown) => {
      const msg = reason instanceof Error ? reason.message : String(reason);
      useIdeStore.getState().pushToast("Unexpected error", msg.slice(0, 200), "warning");
      console.error("[MCode] Unhandled rejection:", msg);
    };
    window.addEventListener("error", (e) => onError(e));
    window.addEventListener("unhandledrejection", (e) => onUnhandledRejection(e.reason));

    return () => {
      cancelled = true;
      window.clearTimeout(deferTimer);
      window.removeEventListener("error", (e) => onError(e));
      window.removeEventListener("unhandledrejection", (e) => onUnhandledRejection(e.reason));
      unlistenFs?.();
      unlistenFocus?.();
    };
  }, []);

  const extAutoFetchedRef = useRef(false);

  // Populate Open VSX list on first Themes visit (no infinite retry loop on error)
  useEffect(() => {
    if (
      leftBarTab === "extensions" &&
      !extAutoFetchedRef.current &&
      extSearchCount === 0 &&
      !extSearching
    ) {
      extAutoFetchedRef.current = true;
      void useIdeStore.getState().searchExtensions("");
    }
  }, [leftBarTab, extSearchCount, extSearching]);

  // Live customizable Discord Rich Presence updates
  useEffect(() => {
    const { largeImage, largeText } = discordLanguageAsset(activeFileName);
    const details = activeFileName
      ? rpcConfig.showFileName
        ? `Editing ${activeFileName}`
        : "Editing a file"
      : hasProject
      ? rpcConfig.showWorkspace && activeProjectName
        ? `In ${activeProjectName}`
        : "In a workspace"
      : "Idle in MCode";

    const stateParts: string[] = [];
    if (hasProject && rpcConfig.showWorkspace && activeProjectName) {
      stateParts.push(activeProjectName);
    }
    if (hasProject && rpcConfig.showBranch && branch) {
      stateParts.push(`(${branch})`);
    }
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

  const handleMinimize = useCallback(() => {
    const win = getWindowHandle();
    const delay =
      animationLevel === "off"
        ? 0
        : animationLevel === "reduced"
        ? 60
        : Math.min(120, windowAnimDuration);
    setWindowAnimClass("minimizing");
    setTimeout(() => {
      if (win) {
        void win.minimize();
      } else {
        setWindowAnimClass("restoring");
      }
    }, delay);
  }, [animationLevel, windowAnimDuration]);

  const handleToggleMaximize = useCallback(async () => {
    const win = getWindowHandle();
    setWindowAnimClass("fullscreen");
    if (win) {
      await win.toggleMaximize();
      setIsMaximized(await win.isMaximized());
    } else {
      setIsMaximized((v) => !v);
    }
    setTimeout(() => setWindowAnimClass("idle"), 140);
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    const win = getWindowHandle();
    const next = !isFullscreen;
    setWindowAnimClass("fullscreen");
    if (win) {
      await win.setFullscreen(next);
      setIsFullscreen(await win.isFullscreen());
    } else {
      setIsFullscreen(next);
    }
    setTimeout(() => setWindowAnimClass("idle"), 140);
  }, [isFullscreen]);

  const handleClose = useCallback(() => {
    const win = getWindowHandle();
    if (win) void win.close();
  }, []);

  const handleDragStart = useCallback((e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input, select")) return;
    const win = getWindowHandle();
    if (win) void win.startDragging();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const store = useIdeStore.getState();
      // The setup tour handles its own navigation keys and must not let global
      // shortcuts fire behind the modal overlay.
      if (store.setupOpen) return;
      // Respect editors and inputs that already handled the key.
      if (e.defaultPrevented) return;
      const keys = store.keybindings;
      if (matchesBinding(e, keys.commandActions) || e.key === "F1") {
        e.preventDefault();
        store.setPaletteOpen(true, ">");
      } else if (matchesBinding(e, keys.commandPalette)) {
        e.preventDefault();
        store.setPaletteOpen(!store.paletteOpen, "");
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g") {
        e.preventDefault();
        store.setPaletteOpen(true, ":");
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        store.setPaletteOpen(true, "@");
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        store.toggleWordWrap();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        store.setBottomOpen(true);
        store.setBottomTab("eslint");
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        store.selectLeftTab("explorer");
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "g") {
        e.preventDefault();
        store.selectLeftTab("git");
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "u") {
        e.preventDefault();
        store.setBottomOpen(true);
        store.setBottomTab("devtools");
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        store.runDetectedTask();
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === "ArrowLeft") {
        e.preventDefault();
        store.goBack();
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === "ArrowRight") {
        e.preventDefault();
        store.goForward();
      } else if (matchesBinding(e, keys.runTask)) {
        e.preventDefault();
        store.runDetectedTask();
      } else if (matchesBinding(e, keys.toggleExplorer)) {
        e.preventDefault();
        store.setLeftBarOpen(!store.leftBarOpen);
      } else if (matchesBinding(e, keys.searchWorkspace)) {
        e.preventDefault();
        store.setLeftBarOpen(true);
        store.setLeftBarTab("search");
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "x") {
        e.preventDefault();
        store.setLeftBarOpen(true);
        store.setLeftBarTab("extensions");
      } else if (matchesBinding(e, keys.toggleAi)) {
        e.preventDefault();
        store.setRightAiOpen(!store.rightAiOpen);
      } else if (matchesBinding(e, keys.toggleTerminal)) {
        e.preventDefault();
        store.setBottomOpen(!store.bottomOpen);
      } else if (matchesBinding(e, keys.openSettings)) {
        e.preventDefault();
        store.setAppearanceOpen(!store.appearanceOpen);
      } else if (e.key === "F11") {
        e.preventDefault();
        void handleToggleFullscreen();
      } else {
        const matchedCustom = store.customTasks.find((t) => matchesBinding(e, t.shortcut));
        if (matchedCustom) {
          e.preventDefault();
          store.runDetectedTask(matchedCustom);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    const onContextMenu = (e: Event) => {
      e.preventDefault();
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("contextmenu", onContextMenu);
    };
  }, [handleToggleFullscreen]);

  const shellClass = [
    "mcode-shell flex flex-col relative overflow-hidden",
    windowAnimClass === "minimizing"
      ? "window-minimizing"
      : windowAnimClass === "restoring"
      ? "window-restoring"
      : windowAnimClass === "fullscreen"
      ? "window-fullscreen-morph"
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <MotionConfig reducedMotion={ecoMode || animationLevel === "off" ? "always" : "user"}>
        <div
          className={shellClass}
          style={{
            borderRadius: isMaximized || isFullscreen ? "0px" : `${borderRadius}px`,
          }}
        >
        <div className="flex flex-col w-full h-full min-w-0">
          <TitleBar
            isMaximized={isMaximized}
            isFullscreen={isFullscreen}
            onDragStart={handleDragStart}
            onMinimize={handleMinimize}
            onToggleMaximize={() => void handleToggleMaximize()}
            onToggleFullscreen={() => void handleToggleFullscreen()}
            onClose={handleClose}
          />

          <div className="flex-1 min-h-0 flex">
            <ActivityBar />

            <AnimatePresence initial={false}>
              {leftBarOpen && (
                <motion.div
                  key="left-explorer"
                  initial={{ width: 0, opacity: 0 }}
                  animate={{ width: leftBarWidth + 1, opacity: 1 }}
                  exit={{ width: 0, opacity: 0 }}
                  transition={panelTransition("left")}
                  className="flex h-full shrink-0 overflow-hidden"
                >
                  <LeftExplorerBar />
                  <div
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setResizingPanel("left");
                      const startX = e.clientX;
                      const startW = useIdeStore.getState().leftBarWidth;
                      const onMove = (ev: globalThis.MouseEvent) => {
                        useIdeStore
                          .getState()
                          .setLeftBarWidth(Math.max(190, Math.min(440, startW + (ev.clientX - startX))));
                      };
                      const onUp = () => {
                        setResizingPanel(null);
                        window.removeEventListener("mousemove", onMove);
                        window.removeEventListener("mouseup", onUp);
                      };
                      window.addEventListener("mousemove", onMove);
                      window.addEventListener("mouseup", onUp);
                    }}
                    className="mcode-divider-v"
                  />
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex-1 min-w-0 flex flex-col">
              <div className="flex-1 min-h-0 flex mcode-region overflow-hidden">
                <ErrorBoundary onReset={() => void useIdeStore.getState().addProject()}>
                  <CenterWorkbench />
                </ErrorBoundary>
              </div>

              <AnimatePresence initial={false}>
                {bottomOpen && (
                  <motion.div
                    key="bottom-drawer"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: drawerHeight + 1, opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={panelTransition("bottom")}
                    className="flex flex-col shrink-0 mcode-region-recessed overflow-hidden"
                  >
                    <div
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setResizingPanel("bottom");
                        const startY = e.clientY;
                        const startH = useIdeStore.getState().drawerHeight;
                        const onMove = (ev: globalThis.MouseEvent) => {
                          useIdeStore
                            .getState()
                            .setDrawerHeight(Math.max(120, Math.min(480, startH + (startY - ev.clientY))));
                        };
                        const onUp = () => {
                          setResizingPanel(null);
                          window.removeEventListener("mousemove", onMove);
                          window.removeEventListener("mouseup", onUp);
                        };
                        window.addEventListener("mousemove", onMove);
                        window.addEventListener("mouseup", onUp);
                      }}
                      className="mcode-divider-h"
                    />
                    <Suspense fallback={null}>
                      <BottomDrawer />
                    </Suspense>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <AnimatePresence initial={false}>
              {rightAiOpen && (
                <motion.div
                  key="right-ai"
                  initial={{ width: 0, opacity: 0 }}
                  animate={{ width: rightAiWidth + 1, opacity: 1 }}
                  exit={{ width: 0, opacity: 0 }}
                  transition={panelTransition("right")}
                  className="flex h-full shrink-0 overflow-hidden"
                >
                  <div
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setResizingPanel("right");
                      const startX = e.clientX;
                      const startW = useIdeStore.getState().rightAiWidth;
                      const onMove = (ev: globalThis.MouseEvent) => {
                        useIdeStore
                          .getState()
                          .setRightAiWidth(Math.max(280, Math.min(640, startW + (startX - ev.clientX))));
                      };
                      const onUp = () => {
                        setResizingPanel(null);
                        window.removeEventListener("mousemove", onMove);
                        window.removeEventListener("mouseup", onUp);
                      };
                      window.addEventListener("mousemove", onMove);
                      window.addEventListener("mouseup", onUp);
                    }}
                    className="mcode-divider-v"
                  />
                  <Suspense fallback={null}>
                    <RightAiPanel />
                  </Suspense>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <StatusBar />
        </div>

        <AnimatePresence>
          {appearanceOpen && (
            <Suspense fallback={null}>
              <AppearanceStudio
                onTestMinimize={handleMinimize}
                onToggleFullscreen={() => void handleToggleFullscreen()}
              />
            </Suspense>
          )}

          {paletteOpen && (
            <Suspense fallback={null}>
              <CommandPalette
                onToggleFullscreen={() => void handleToggleFullscreen()}
              />
            </Suspense>
          )}

          {setupOpen && (
            <Suspense fallback={null}>
              <SetupWizard />
            </Suspense>
          )}
        </AnimatePresence>

        <div className="fixed bottom-9 right-4 z-50 flex flex-col gap-2 w-[320px] max-w-[calc(100vw-2rem)] pointer-events-none">
          <AnimatePresence initial={false}>
            {toasts.map((toast) => {
              const tone =
                toast.kind === "warning"
                  ? { line: "var(--sem-warning)", border: "rgba(229, 149, 75, 0.34)" }
                  : toast.kind === "success"
                  ? { line: "var(--sem-positive)", border: "rgba(76, 195, 138, 0.3)" }
                  : { line: "var(--accent)", border: "var(--line-strong)" };
              return (
                <motion.div
                  key={toast.id}
                  layout
                  variants={toastVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  role="status"
                  className="pointer-events-auto relative overflow-hidden rounded-xl border bg-[var(--surface-card)] backdrop-blur-xl flex items-start justify-between gap-3 pl-4 pr-2.5 py-2.5 select-text"
                  style={{ borderColor: tone.border, boxShadow: "var(--shadow-float)" }}
                >
                  <span
                    aria-hidden
                    className="absolute left-0 top-0 bottom-0 w-[2px]"
                    style={{ background: tone.line }}
                  />
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium leading-5" style={{ color: "var(--text-primary)" }}>
                      {toast.title}
                    </div>
                    <div className="text-[11px] leading-4 truncate" style={{ color: "var(--text-muted)" }}>
                      {toast.message}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismissToast(toast.id)}
                    aria-label="Dismiss notification"
                    className="pressable shrink-0 w-6 h-6 rounded-md flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <span className="text-[13px] leading-none">×</span>
                  </button>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>

        {extPrompt && (
          <div
            className="fixed inset-0 z-[70] flex items-start justify-center pt-20 bg-black/50"
            onClick={() => {
              respondExtPrompt(extPrompt.reqId, undefined);
              setExtPrompt(null);
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-[480px] max-w-[calc(100vw-2rem)] rounded-2xl border mcode-glass-palette p-4 space-y-3 shadow-2xl"
              style={{ borderColor: "var(--line-strong)" }}
            >
              <div className="text-[13px] font-medium" style={{ color: "var(--text-primary)" }}>
                {extPrompt.kind === "quickpick"
                  ? extPrompt.placeHolder || "Select an option"
                  : extPrompt.prompt || "Enter value"}
              </div>
              {extPrompt.kind === "quickpick" ? (
                <div className="max-h-64 overflow-y-auto space-y-1">
                  {(extPrompt.items ?? []).map((item) => (
                    <button
                      key={item.index}
                      type="button"
                      onClick={() => {
                        respondExtPrompt(extPrompt.reqId, item.index);
                        setExtPrompt(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left hover:bg-[var(--hover)] cursor-pointer flex items-center justify-between gap-2"
                    >
                      <span className="text-[12.5px] truncate" style={{ color: "var(--text-primary)" }}>
                        {item.label}
                      </span>
                      {item.description && (
                        <span className="text-[11px] truncate" style={{ color: "var(--text-muted)" }}>
                          {item.description}
                        </span>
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
                  className="space-y-3"
                >
                  <input
                    autoFocus
                    type={extPrompt.password ? "password" : "text"}
                    value={extInputVal}
                    onChange={(e) => setExtInputVal(e.target.value)}
                    placeholder={extPrompt.placeHolder || ""}
                    className="w-full h-9 px-3 rounded-xl border text-[13px] outline-none"
                    style={{
                      borderColor: "var(--accent-border)",
                      background: "var(--surface-base)",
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
                      className="h-8 px-3 rounded-lg border text-[12px] cursor-pointer"
                      style={{ borderColor: "var(--line)", color: "var(--text-secondary)" }}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="h-8 px-3.5 rounded-lg text-[12px] font-medium cursor-pointer"
                      style={{ background: "var(--accent)", color: "#ffffff" }}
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
    </MotionConfig>
  );
}

export default App;
