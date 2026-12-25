import { useEffect, useState } from "react";
import { Clock, Cpu, GitBranch, ShieldCheck, ShieldWarning, Users } from "@phosphor-icons/react";
import { isWorkspacePathTrusted, useIdeStore } from "../store/useIdeStore";
import { wakatimeGetStatus, wakatimeSendHeartbeat, sendNodeExtensionHost } from "../types/tauri";

function detectLang(name?: string): string {
  if (!name) return "Plain Text";
  const lower = name.toLowerCase();
  if (lower.endsWith(".tsx")) return "TypeScript JSX";
  if (lower.endsWith(".ts")) return "TypeScript";
  if (lower.endsWith(".jsx")) return "JavaScript JSX";
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "JavaScript";
  if (lower.endsWith(".rs")) return "Rust";
  if (lower.endsWith(".py") || lower.endsWith(".pyw")) return "Python";
  if (lower.endsWith(".go")) return "Go";
  if (lower.endsWith(".php")) return "PHP";
  if (lower.endsWith(".cpp") || lower.endsWith(".cc") || lower.endsWith(".cxx") || lower.endsWith(".hpp")) return "C++";
  if (lower.endsWith(".c") || lower.endsWith(".h")) return "C";
  if (lower.endsWith(".java")) return "Java";
  if (lower.endsWith(".sql")) return "SQL";
  if (lower.endsWith(".svg")) return "SVG";
  if (lower.endsWith(".xml")) return "XML";
  if (lower.endsWith(".yml") || lower.endsWith(".yaml")) return "YAML";
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return "JSON";
  if (lower.endsWith(".css")) return "CSS";
  if (lower.endsWith(".scss")) return "SCSS";
  if (lower.endsWith(".sass")) return "Sass";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "HTML";
  if (lower.endsWith(".astro")) return "Astro";
  if (lower.endsWith(".md") || lower.endsWith(".mdx")) return "Markdown";
  if (lower.endsWith(".glb")) return "3D Model (GLB)";
  if (lower.endsWith(".gltf")) return "3D Model (glTF)";
  if (lower.endsWith(".png")) return "PNG Image";
  if (lower.endsWith(".webp")) return "WebP Image";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "JPEG Image";
  if (lower.endsWith(".gif")) return "GIF Image";
  if (lower.endsWith(".svg")) return "SVG Image";
  if (lower.endsWith(".ico")) return "ICO Icon";
  if (lower.endsWith(".avif")) return "AVIF Image";
  if (lower.endsWith(".bmp")) return "Bitmap Image";
  if (lower.endsWith(".tif") || lower.endsWith(".tiff")) return "TIFF Image";
  return "Text";
}

export function StatusBar() {
  const gitBranch = useIdeStore((s) => s.gitOverview.branch);
  const activeThreadBranch = useIdeStore((s) => {
    const t = s.threads.find((item) => item.id === s.activeThreadId);
    return t?.worktreePath ? t.branch : null;
  });
  const lintCount = useIdeStore((s) => s.diagnostics.length);
  const activeCenterTarget = useIdeStore((s) => s.activeCenterTarget);
  const activeProject = useIdeStore((s) =>
    s.projects.find((p) => p.id === s.activeProjectId)
  );
  const trustedWorkspaces = useIdeStore((s) => s.trustedWorkspaces);
  const trustWorkspace = useIdeStore((s) => s.trustWorkspace);
  const restrictWorkspace = useIdeStore((s) => s.restrictWorkspace);
  const collabConnected = useIdeStore((s) => s.collabConnected);
  const collabHost = useIdeStore((s) => s.collabHost);
  const collabPeers = useIdeStore((s) => s.collabPeers);
  const extHostStatus = useIdeStore((s) => s.extHostStatus);
  const extStatusBarItems = useIdeStore((s) => s.extStatusBarItems);
  const extProgress = useIdeStore((s) => s.extProgress);
  const isTrusted = !activeProject || isWorkspacePathTrusted(activeProject.path, trustedWorkspaces);
  const activeExtProgress = Object.values(extProgress)[0];
  const extItemsList = Object.values(extStatusBarItems);
  const activeFileName = useIdeStore((s) => {
    if (!s.activeCenterTarget || s.activeCenterTarget.startsWith("special:")) return null;
    return s.openTabs.find((t) => t.path === s.activeCenterTarget)?.name ?? null;
  });
  const activeFileStats = useIdeStore((s) => s.activeFileStats);
  const cursorPos = useIdeStore((s) => s.cursorPos);
  const wordWrap = useIdeStore((s) => s.wordWrap);
  const tabSize = useIdeStore((s) => s.tabSize);
  const ecoMode = useIdeStore((s) => s.ecoMode);

  const toggleEcoMode = useIdeStore((s) => s.toggleEcoMode);
  const toggleWordWrap = useIdeStore((s) => s.toggleWordWrap);
  const toggleTabSize = useIdeStore((s) => s.toggleTabSize);
  const setPaletteOpen = useIdeStore((s) => s.setPaletteOpen);
  const selectLeftTab = useIdeStore((s) => s.selectLeftTab);
  const setBottomOpen = useIdeStore((s) => s.setBottomOpen);
  const setBottomTab = useIdeStore((s) => s.setBottomTab);
  const runEslintScan = useIdeStore((s) => s.runEslintScan);
  const setAppearanceOpen = useIdeStore((s) => s.setAppearanceOpen);

  const [wakaText, setWakaText] = useState<string | null>(null);
  const [wakaConfigured, setWakaConfigured] = useState(false);

  const branch = activeThreadBranch ?? gitBranch;

  useEffect(() => {
    let cancelled = false;
    const loadWaka = () => {
      void wakatimeGetStatus()
        .then((res) => {
          if (cancelled) return;
          setWakaConfigured(res.configured);
          setWakaText(res.todayText);
        })
        .catch(() => {});
    };
    loadWaka();
    const id = window.setInterval(loadWaka, 180_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (!activeCenterTarget || activeCenterTarget.startsWith("special:") || !activeFileName) {
      return;
    }
    void wakatimeSendHeartbeat({
      entity: activeCenterTarget,
      project: activeProject?.name ?? "MCode",
      language: detectLang(activeFileName),
      isWrite: false,
    }).catch(() => {});
  }, [activeCenterTarget, activeFileName, activeProject?.name]);

  return (
    <footer
      data-tour="status"
      className="h-7 shrink-0 border-t px-2 flex items-center justify-between text-[11.5px] leading-none tabular-nums overflow-hidden select-none"
      style={{
        background: "color-mix(in srgb, var(--surface-shell) 58%, transparent)",
        borderColor: "var(--line)",
        color: "var(--text-muted)",
      }}
    >
      <div className="flex items-center gap-0.5 min-w-0">
        <button
          type="button"
          onClick={() => selectLeftTab("git")}
          className="pressable h-6 px-2 flex items-center gap-1.5 rounded-md min-w-0 hover:bg-[var(--hover)] hover:text-[var(--text-primary)] cursor-pointer"
          title="Source Control (Ctrl+Shift+G)"
        >
          <GitBranch size={12} weight="bold" style={{ color: "var(--accent)", opacity: 0.9 }} />
          <span className="mono-font truncate max-w-44">{branch}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setBottomOpen(true);
            setBottomTab("eslint");
            void runEslintScan();
          }}
          className="pressable h-6 px-2 flex items-center gap-1.5 rounded-md hover:bg-[var(--hover)] hover:text-[var(--text-primary)] cursor-pointer"
          title="Problems / ESLint (Ctrl+Shift+M)"
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ background: lintCount > 0 ? "var(--sem-warning)" : "var(--sem-positive)" }}
          />
          <span>{lintCount > 0 ? `${lintCount} issues` : "0 issues"}</span>
        </button>

        {activeProject && (
          <button
            type="button"
            onClick={() =>
              isTrusted
                ? restrictWorkspace(activeProject.path)
                : trustWorkspace(activeProject.path)
            }
            className="pressable h-6 px-2 flex items-center gap-1 rounded-md hover:bg-[var(--hover)] hover:text-[var(--text-primary)] cursor-pointer"
            title={isTrusted ? "Workspace is Trusted (click to restrict)" : "Restricted Mode (click to trust)"}
          >
            {isTrusted ? (
              <ShieldCheck size={12} weight="bold" style={{ color: "var(--sem-positive)" }} />
            ) : (
              <ShieldWarning size={12} weight="bold" style={{ color: "var(--sem-warning)" }} />
            )}
            <span>{isTrusted ? "Trusted" : "Restricted"}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            setBottomOpen(true);
            setBottomTab("collab");
          }}
          className="pressable h-6 px-2 flex items-center gap-1 rounded-md hover:bg-[var(--hover)] hover:text-[var(--text-primary)] cursor-pointer"
          title="Live Collab (Host / Join)"
        >
          <Users
            size={12}
            weight="bold"
            style={{ color: collabConnected ? "var(--sem-positive)" : "var(--text-muted)" }}
          />
          <span>
            {collabHost?.active
              ? `Collab (${collabHost.roomCode})`
              : collabConnected
              ? `Collab (${collabPeers.length})`
              : "Collab"}
          </span>
        </button>

        {extHostStatus && extHostStatus.state !== "stopped" && (
          <button
            type="button"
            onClick={() => selectLeftTab("extensions")}
            className="pressable h-6 px-2 flex items-center gap-1 rounded-md hover:bg-[var(--hover)] hover:text-[var(--text-primary)] cursor-pointer mono-font"
            title={`Extension Host (${extHostStatus.runtime ?? "js"} ${extHostStatus.runtimeVersion ?? ""}) · ${extHostStatus.activeExtensions.length} active, ${extHostStatus.pendingExtensions.length} lazy`}
          >
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{
                background:
                  extHostStatus.state === "ready"
                    ? "var(--sem-positive)"
                    : extHostStatus.state === "crashed"
                    ? "var(--sem-negative)"
                    : "var(--sem-warning)",
              }}
            />
            <span>
              {extHostStatus.runtime ?? "ext"} ({extHostStatus.activeExtensions.length})
            </span>
          </button>
        )}

        {activeExtProgress && (
          <span className="h-6 px-2 flex items-center gap-1.5 text-[11px] truncate max-w-52" style={{ color: "var(--accent)" }}>
            <span className="w-1.5 h-1.5 rounded-full animate-pulse shrink-0" style={{ background: "var(--accent)" }} />
            <span className="truncate">{activeExtProgress.message || activeExtProgress.title}</span>
          </span>
        )}

        {extItemsList.slice(0, 4).map((item) => (
          <button
            key={item.id}
            type="button"
            disabled={!item.command}
            onClick={() => {
              if (item.command) {
                void sendNodeExtensionHost({ type: "execute-command", id: item.command, args: [] });
              }
            }}
            title={item.tooltip || item.text || item.id}
            className="pressable h-6 px-2 flex items-center rounded-md hover:bg-[var(--hover)] hover:text-[var(--text-primary)] cursor-pointer disabled:cursor-default truncate max-w-36"
          >
            <span className="truncate">{(item.text || "").replace(/\$\([^)]+\)\s*/g, "")}</span>
          </button>
        ))}
      </div>

      <div className="flex items-center gap-0.5 shrink-0">
        {activeFileName && (
          <>
            <button
              type="button"
              onClick={() => setPaletteOpen(true, ":")}
              title="Go to Line (Ctrl+G)"
              className="pressable h-6 px-2 flex items-center mono-font rounded-md hover:bg-[var(--hover)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Ln {cursorPos.line}, Col {cursorPos.col}
              {cursorPos.selected > 0 ? ` (${cursorPos.selected} sel)` : ""}
            </button>
            <button
              type="button"
              onClick={toggleTabSize}
              title="Switch Indentation (2 / 4 spaces)"
              className="pressable hidden sm:flex h-6 px-2 items-center rounded-md hover:bg-[var(--hover)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Spaces: {tabSize}
            </button>
            <span className="hidden lg:flex h-6 px-1.5 items-center">UTF-8</span>
            <button
              type="button"
              onClick={toggleWordWrap}
              title="Toggle Word Wrap (Alt+Z)"
              className="pressable hidden md:flex h-6 px-2 items-center rounded-md hover:bg-[var(--hover)] hover:text-[var(--text-primary)] cursor-pointer"
              style={{ color: wordWrap ? "var(--accent)" : undefined }}
            >
              {wordWrap ? "Wrap" : "No Wrap"}
            </button>
            <span className="hidden xl:flex h-6 px-1.5 items-center mono-font">
              {activeFileStats.lines} ln
            </span>
            <span className="h-6 px-2 flex items-center">{detectLang(activeFileName)}</span>
          </>
        )}

        <button
          type="button"
          onClick={() => setAppearanceOpen(true)}
          title={wakaConfigured ? "WakaTime active — click to manage" : "Configure WakaTime"}
          className="pressable h-6 px-2 flex items-center gap-1.5 rounded-md hover:bg-[var(--hover)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <Clock
            size={12}
            weight="regular"
            style={{ color: wakaConfigured ? "var(--accent)" : "var(--text-muted)" }}
          />
          <span>{wakaText ?? (wakaConfigured ? "WakaTime" : "WakaTime off")}</span>
        </button>

        {ecoMode && (
          <button
            type="button"
            onClick={() => void toggleEcoMode()}
            title="Power Saving Mode: On (click to turn Off)"
            className="pressable h-6 px-2 flex items-center gap-1 rounded-md hover:bg-[var(--hover)] cursor-pointer"
            style={{ color: "var(--sem-positive)" }}
          >
            <Cpu size={12} weight="regular" />
            <span>Power Saving</span>
          </button>
        )}
      </div>
    </footer>
  );
}
