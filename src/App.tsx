import { lazy, Suspense, useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { ActivityBar } from "./components/ActivityBar";
import { CenterWorkbench } from "./components/CenterWorkbench";
import { LeftExplorerBar } from "./components/LeftExplorerBar";
import { StatusBar } from "./components/StatusBar";
import { TitleBar } from "./components/TitleBar";
import { useAiStore } from "./store/useAiStore";
import { useIdeStore } from "./store/useIdeStore";
import {
  detectEnvironment,
  getWindowHandle,
  listenFsChanged,
  setEcoMode,
  updateDiscordRpc,
} from "./types/tauri";
import { setOnExtHostUpdate } from "./vscode/cmPluginBridge";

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
  const rightAiOpen = useIdeStore((s) => s.rightAiOpen);
  const bottomOpen = useIdeStore((s) => s.bottomOpen);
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

  // Boot environment, AI keyring state, file watcher, and plugins without auto-opening exe directory
  useEffect(() => {
    let cancelled = false;
    let unlistenFs: (() => void) | undefined;
    let unlistenFocus: (() => void) | undefined;

    setOnExtHostUpdate(() => {
      void useIdeStore.getState().reloadPlugins();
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
    }, 450);

    let fsDebounceTimer: number | undefined;
    void listenFsChanged(() => {
      if (!useIdeStore.getState().activeProjectId) return;
      if (fsDebounceTimer !== undefined) window.clearTimeout(fsDebounceTimer);
      fsDebounceTimer = window.setTimeout(() => {
        void useIdeStore.getState().refreshWorkspace();
      }, 600);
    }).then((fn) => {
      unlistenFs = () => {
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

    return () => {
      cancelled = true;
      window.clearTimeout(deferTimer);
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
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        store.setPaletteOpen(true, ">");
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "p" || e.key.toLowerCase() === "k")) {
        e.preventDefault();
        store.setPaletteOpen(!store.paletteOpen, "");
      } else if (e.key === "F5") {
        e.preventDefault();
        store.runDetectedTask();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        store.setLeftBarOpen(!store.leftBarOpen);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        store.setLeftBarOpen(true);
        store.setLeftBarTab("search");
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "x") {
        e.preventDefault();
        store.setLeftBarOpen(true);
        store.setLeftBarTab("extensions");
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
        e.preventDefault();
        store.setRightAiOpen(!store.rightAiOpen);
      } else if ((e.ctrlKey || e.metaKey) && e.key === "`") {
        e.preventDefault();
        store.setBottomOpen(!store.bottomOpen);
      } else if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        store.setAppearanceOpen(!store.appearanceOpen);
      } else if (e.key === "F11") {
        e.preventDefault();
        void handleToggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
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
    <MotionConfig reducedMotion={ecoMode ? "always" : "user"}>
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
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -12 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  className="flex h-full shrink-0"
                >
                  <LeftExplorerBar />
                  <div
                    onMouseDown={(e) => {
                      e.preventDefault();
                      const startX = e.clientX;
                      const startW = useIdeStore.getState().leftBarWidth;
                      const onMove = (ev: globalThis.MouseEvent) => {
                        useIdeStore
                          .getState()
                          .setLeftBarWidth(Math.max(190, Math.min(440, startW + (ev.clientX - startX))));
                      };
                      const onUp = () => {
                        window.removeEventListener("mousemove", onMove);
                        window.removeEventListener("mouseup", onUp);
                      };
                      window.addEventListener("mousemove", onMove);
                      window.addEventListener("mouseup", onUp);
                    }}
                    className="w-1 cursor-col-resize border-l hover:bg-[var(--accent)]/50 transition-colors"
                    style={{ borderColor: "var(--glass-border)" }}
                  />
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex-1 min-w-0 flex flex-col">
              <div className="flex-1 min-h-0 flex">
                <CenterWorkbench />
              </div>

              <AnimatePresence initial={false}>
                {bottomOpen && (
                  <motion.div
                    key="bottom-drawer"
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 12 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    className="flex flex-col shrink-0"
                  >
                    <div
                      onMouseDown={(e) => {
                        e.preventDefault();
                        const startY = e.clientY;
                        const startH = useIdeStore.getState().drawerHeight;
                        const onMove = (ev: globalThis.MouseEvent) => {
                          useIdeStore
                            .getState()
                            .setDrawerHeight(Math.max(120, Math.min(480, startH + (startY - ev.clientY))));
                        };
                        const onUp = () => {
                          window.removeEventListener("mousemove", onMove);
                          window.removeEventListener("mouseup", onUp);
                        };
                        window.addEventListener("mousemove", onMove);
                        window.addEventListener("mouseup", onUp);
                      }}
                      className="h-1 cursor-row-resize border-t hover:bg-[var(--accent)]/50 transition-colors"
                      style={{ borderColor: "var(--glass-border)" }}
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
                  initial={{ opacity: 0, x: 12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 12 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  className="flex h-full shrink-0"
                >
                  <div
                    onMouseDown={(e) => {
                      e.preventDefault();
                      const startX = e.clientX;
                      const startW = useIdeStore.getState().rightAiWidth;
                      const onMove = (ev: globalThis.MouseEvent) => {
                        useIdeStore
                          .getState()
                          .setRightAiWidth(Math.max(280, Math.min(640, startW + (startX - ev.clientX))));
                      };
                      const onUp = () => {
                        window.removeEventListener("mousemove", onMove);
                        window.removeEventListener("mouseup", onUp);
                      };
                      window.addEventListener("mousemove", onMove);
                      window.addEventListener("mouseup", onUp);
                    }}
                    className="w-1 cursor-col-resize border-l hover:bg-[var(--accent)]/50 transition-colors"
                    style={{ borderColor: "var(--glass-border)" }}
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

        {toasts.length > 0 && (
          <div className="fixed bottom-9 right-4 z-50 flex flex-col gap-2 max-w-xs w-full pointer-events-none">
            {toasts.map((toast) => (
              <div
                key={toast.id}
                className="pointer-events-auto t3-surface px-3.5 py-2.5 rounded-xl border shadow-lg flex items-start justify-between gap-2"
                style={{
                  borderColor:
                    toast.kind === "warning"
                      ? "rgba(229, 149, 75, 0.4)"
                      : toast.kind === "success"
                      ? "rgba(76, 195, 138, 0.35)"
                      : "var(--glass-border)",
                }}
              >
                <div className="min-w-0">
                  <div className="text-[12px] font-medium" style={{ color: "var(--text-primary)" }}>
                    {toast.title}
                  </div>
                  <div className="text-[11px] truncate" style={{ color: "var(--text-muted)" }}>
                    {toast.message}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  className="text-[11px] px-1 hover:text-[var(--text-primary)] cursor-pointer"
                  style={{ color: "var(--text-muted)" }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </MotionConfig>
  );
}

export default App;
