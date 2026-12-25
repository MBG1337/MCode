import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  Command,
  FolderOpen,
  Keyboard,
  Palette,
  PanelLeft,
  PanelsTopLeft,
  Sparkles,
  Terminal,
  X,
} from "lucide-react";
import { spring } from "../lib/motion";
import { APPEARANCE_PRESETS } from "../store/appearancePresets";
import { useIdeStore } from "../store/useIdeStore";
import { importVscodeExtensions, importVscodeSettings } from "../types/tauri";
import type {
  AnimationLevel,
  AppearanceConfig,
  DensityMode,
} from "../types/workspace";
import { KeybindingEditor } from "./KeybindingEditor";

type TourStepId =
  | "welcome"
  | "theme"
  | "shortcuts"
  | "explorer"
  | "command"
  | "editor"
  | "ai"
  | "terminal"
  | "finish";

type Placement = "auto" | "right" | "left" | "above" | "below";

interface TourStep {
  id: TourStepId;
  eyebrow: string;
  title: string;
  description: string;
  icon: typeof Sparkles;
  target?: string;
  /** Narrow viewports spotlight the activity rail so the card still fits. */
  narrowTarget?: string;
  narrowPlacement?: Placement;
  /** Width (px) below which the narrow target is used. */
  narrowBelow?: number;
  placement?: Placement;
  wide?: boolean;
  dim?: "soft" | "normal";
}

const STEPS: TourStep[] = [
  {
    id: "welcome",
    eyebrow: "Welcome",
    title: "Make MCode yours in about a minute.",
    description:
      "A quick walkthrough of the parts that matter. Pick a look, set your shortcuts, then meet the workspace. You can leave at any time.",
    icon: Sparkles,
  },
  {
    id: "theme",
    eyebrow: "Appearance",
    title: "Pick the surface you want to live in.",
    description:
      "Themes, accent, density and motion apply live — the window behind this card updates as you choose.",
    icon: Palette,
    wide: true,
    dim: "soft",
  },
  {
    id: "shortcuts",
    eyebrow: "Keyboard",
    title: "Make the keys yours.",
    description:
      "Click any shortcut and press a new combination. These bindings drive the whole app and are saved on this machine.",
    icon: Keyboard,
    wide: true,
  },
  {
    id: "explorer",
    eyebrow: "Workspace",
    title: "Everything about the project, one rail away.",
    description:
      "Folders, search, source control, extensions and themes share this panel. One shortcut toggles it whenever you need it.",
    icon: PanelLeft,
    target: '[data-tour="explorer"]',
    narrowTarget: '[data-tour="explorer-rail"]',
    placement: "right",
  },
  {
    id: "command",
    eyebrow: "Command palette",
    title: "One keystroke to anything.",
    description:
      "Files, commands, symbols and settings all live behind one shortcut. Type a colon for line jumps or an @ for symbols.",
    icon: Command,
    target: '[data-tour="command"]',
    narrowTarget: '[data-tour="titlebar"]',
    narrowPlacement: "below",
    placement: "below",
  },
  {
    id: "editor",
    eyebrow: "Editor",
    title: "A real editor, with a preview that knows when to appear.",
    description:
      "Open an HTML file and the live preview opens beside it. Start a dev server and MCode catches the localhost URL from the terminal automatically.",
    icon: PanelsTopLeft,
    target: '[data-tour="editor-tabs"]',
    placement: "below",
  },
  {
    id: "ai",
    eyebrow: "AI panel",
    title: "An agent that can see the workspace.",
    description:
      "Chat with your coding agent here. It reads the active file and project context, and can sign in to the CLI tools you already use.",
    icon: Bot,
    target: '[data-tour="ai"]',
    narrowTarget: '[data-tour="ai-rail"]',
    narrowBelow: 840,
    placement: "left",
  },
  {
    id: "terminal",
    eyebrow: "Terminal",
    title: "Run it without leaving the window.",
    description:
      "The integrated terminal watches for localhost URLs. When your dev server prints one, the preview docks beside the editor on its own.",
    icon: Terminal,
    target: '[data-tour="terminal"]',
    narrowTarget: '[data-tour="terminal-rail"]',
    placement: "above",
  },
  {
    id: "finish",
    eyebrow: "Ready",
    title: "You're set. Let's open something.",
    description:
      "Your appearance and shortcuts are saved. You can reopen this tour any time from Help → Setup & VS Code Import.",
    icon: Check,
  },
];

const ACCENTS = [
  "#0277eb",
  "#818cf8",
  "#5b9bd5",
  "#f472b6",
  "#38bdf8",
  "#4cc38a",
  "#e5954b",
  "#ededed",
];

const DENSITIES: { value: DensityMode; label: string }[] = [
  { value: "compact", label: "Compact" },
  { value: "comfortable", label: "Comfortable" },
  { value: "spacious", label: "Spacious" },
];

const MOTION_LEVELS: { value: AnimationLevel; label: string }[] = [
  { value: "full", label: "Full" },
  { value: "reduced", label: "Reduced" },
  { value: "off", label: "Off" },
];

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Size {
  w: number;
  h: number;
}

function contrastOnHex(hex: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "#ffffff";
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? "#0a0d13" : "#ffffff";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function usesNarrowTarget(step: TourStep, width: number): boolean {
  return Boolean(step.narrowTarget) && width < (step.narrowBelow ?? 720);
}

function placeCard(
  rect: Rect | null,
  card: Size,
  viewport: Size,
  placement: Placement = "auto"
): { x: number; y: number } {
  const margin = 16;
  const gap = 20;
  const topInset = 56;

  if (!rect) {
    return {
      x: Math.max(margin, (viewport.w - card.w) / 2),
      y:
        topInset +
        Math.max(8, (viewport.h - topInset - card.h) / 2),
    };
  }

  const centeredX = clamp(
    rect.x + rect.w / 2 - card.w / 2,
    margin,
    viewport.w - card.w - margin
  );
  const centeredY = clamp(
    rect.y + rect.h / 2 - card.h / 2,
    margin,
    viewport.h - card.h - margin
  );

  let x = centeredX;
  let y = centeredY;

  if (placement === "right") {
    const rightSpace = viewport.w - (rect.x + rect.w + gap + margin);
    const leftSpace = rect.x - gap - margin;
    x =
      rightSpace >= card.w || rightSpace >= leftSpace
        ? clamp(rect.x + rect.w + gap, margin, viewport.w - card.w - margin)
        : clamp(rect.x - gap - card.w, margin, viewport.w - card.w - margin);
    y = centeredY;
  } else if (placement === "left") {
    const leftSpace = rect.x - gap - margin;
    const rightSpace = viewport.w - (rect.x + rect.w + gap + margin);
    x =
      leftSpace >= card.w || leftSpace >= rightSpace
        ? clamp(rect.x - gap - card.w, margin, viewport.w - card.w - margin)
        : clamp(rect.x + rect.w + gap, margin, viewport.w - card.w - margin);
    y = centeredY;
  } else if (placement === "below") {
    const belowSpace = viewport.h - (rect.y + rect.h + gap + margin);
    const aboveSpace = rect.y - topInset - gap;
    x = centeredX;
    y =
      belowSpace >= card.h || belowSpace >= aboveSpace
        ? clamp(rect.y + rect.h + gap, topInset, viewport.h - card.h - margin)
        : clamp(rect.y - gap - card.h, topInset, viewport.h - card.h - margin);
  } else if (placement === "above") {
    const aboveSpace = rect.y - topInset - gap;
    const belowSpace = viewport.h - (rect.y + rect.h + gap + margin);
    x = centeredX;
    y =
      aboveSpace >= card.h || aboveSpace >= belowSpace
        ? clamp(rect.y - gap - card.h, topInset, viewport.h - card.h - margin)
        : clamp(rect.y + rect.h + gap, topInset, viewport.h - card.h - margin);
  }

  return {
    x,
    y: clamp(y, topInset, viewport.h - card.h - margin),
  };
}

export function SetupWizard() {
  const open = useIdeStore((s) => s.setupOpen);
  const completeSetup = useIdeStore((s) => s.completeSetup);
  const addProject = useIdeStore((s) => s.addProject);
  const appearance = useIdeStore((s) => s.appearance);
  const ecoMode = useIdeStore((s) => s.ecoMode);
  const keybindings = useIdeStore((s) => s.keybindings);
  const setAppearance = useIdeStore((s) => s.setAppearance);
  const setLowEndMode = useIdeStore((s) => s.setLowEndMode);
  const [vscodeStatus, setVscodeStatus] = useState<string | null>(null);

  const [step, setStep] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [viewport, setViewport] = useState<Size>(() => ({
    w: typeof window === "undefined" ? 1280 : window.innerWidth,
    h: typeof window === "undefined" ? 800 : window.innerHeight,
  }));
  const [cardSize, setCardSize] = useState<Size>({ w: 560, h: 440 });

  const cardRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const initialPanels = useRef({ left: false, right: false, bottom: false });
  const wasOpen = useRef(false);

  // Remember the panel layout from the moment the tour opens so closing the
  // tour (finish or skip) puts the workspace back exactly as it was.
  useEffect(() => {
    if (open && !wasOpen.current) {
      const store = useIdeStore.getState();
      initialPanels.current = {
        left: store.leftBarOpen,
        right: store.rightAiOpen,
        bottom: store.bottomOpen,
      };
      setStep(0);
    }
    wasOpen.current = open;
  }, [open]);

  const stepDef = STEPS[step];
  const StepIcon = stepDef.icon;
  const isLast = step === STEPS.length - 1;

  const finish = () => {
    const store = useIdeStore.getState();
    store.setLeftBarOpen(initialPanels.current.left);
    store.setRightAiOpen(initialPanels.current.right);
    store.setBottomOpen(initialPanels.current.bottom);
    completeSetup();
  };

  // Open the panel a step talks about, then keep re-measuring while its
  // spring-driven width/height settles.
  useEffect(() => {
    const store = useIdeStore.getState();
    if (stepDef.id === "explorer") {
      store.setLeftBarOpen(true);
      store.setLeftBarTab("explorer");
    } else if (stepDef.id === "ai") {
      store.setRightAiOpen(true);
    } else if (stepDef.id === "terminal") {
      store.setBottomOpen(true);
      store.setBottomTab("terminal");
    }
  }, [stepDef]);

  useEffect(() => {
    const measure = () => {
      const target = usesNarrowTarget(stepDef, window.innerWidth)
        ? stepDef.narrowTarget ?? stepDef.target
        : stepDef.target;
      if (!target) {
        setRect(null);
        return;
      }
      const el = document.querySelector(target);
      if (!el) {
        setRect(null);
        return;
      }
      const box = el.getBoundingClientRect();
      setRect({
        x: box.left - 8,
        y: box.top - 8,
        w: box.width + 16,
        h: box.height + 16,
      });
    };

    measure();
    const timers = [40, 120, 240, 420, 640, 900].map((ms) =>
      window.setTimeout(measure, ms)
    );
    window.addEventListener("resize", measure);
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      window.removeEventListener("resize", measure);
    };
  }, [stepDef]);

  useEffect(() => {
    const onResize = () =>
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const update = () =>
      setCardSize({ w: el.offsetWidth, h: el.offsetHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [step]);

  const cardPosition = useMemo(() => {
    const placement = usesNarrowTarget(stepDef, viewport.w)
      ? stepDef.narrowPlacement ?? "right"
      : stepDef.placement;
    return placeCard(rect, cardSize, viewport, placement);
  }, [rect, cardSize, viewport, stepDef]);

  useEffect(() => {
    if (open) dialogRef.current?.focus();
  }, [open]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finish();
        return;
      }
      const target = event.target;
      if (event.key === "Tab") {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const focusables = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        const inside = active ? dialog.contains(active) : false;
        if (event.shiftKey) {
          if (!inside || active === dialog || active === first) {
            event.preventDefault();
            last.focus();
          }
        } else if (!inside || active === dialog || active === last) {
          event.preventDefault();
          first.focus();
        }
        return;
      }
      if (
        target instanceof HTMLElement &&
        target.closest("button, input, textarea, select, [contenteditable='true']")
      ) {
        return;
      }
      if (event.key === "Enter" || event.key === "ArrowRight") {
        event.preventDefault();
        setStep((value) => Math.min(value + 1, STEPS.length - 1));
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        setStep((value) => Math.max(value - 1, 0));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  if (!open) return null;

  const patchAppearance = (patch: Partial<AppearanceConfig>) => {
    setAppearance({ ...appearance, ...patch });
  };

  const applyPreset = (presetId: string) => {
    const preset = APPEARANCE_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    setAppearance({
      ...preset.config,
      uiFontSize: appearance.uiFontSize,
      editorFontSize: appearance.editorFontSize,
      density: appearance.density,
      animationLevel: appearance.animationLevel,
    });
  };

  const dimStrength = stepDef.dim === "soft" ? 0.46 : 0.79;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="setup-tour-title"
      ref={dialogRef}
      tabIndex={-1}
      style={{ outline: "none" }}
      className="fixed inset-0 z-[80] overflow-hidden select-none"
    >
      {/* Scrim: a floating hole for spotlight steps, a full wash otherwise. */}
      {rect ? (
        <motion.div
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 rounded-[20px]"
          initial={false}
          animate={{ x: rect.x, y: rect.y, width: rect.w, height: rect.h }}
          transition={spring.smooth}
          style={{
            border: "1px solid var(--accent-border)",
            boxShadow: `0 0 0 9999px rgba(3, 6, 11, ${dimStrength}), 0 0 42px -6px color-mix(in srgb, var(--accent) 42%, transparent)`,
            background: "transparent",
          }}
        />
      ) : (
        <motion.div
          aria-hidden
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="pointer-events-none absolute inset-0"
          style={{ background: `rgba(3, 6, 11, ${dimStrength})` }}
        />
      )}

      {/* Floating escape hatch (top-right, clear of the TitleBar's MCode logo) */}
      <div className="pointer-events-none absolute top-0 left-0 right-0 z-[2] flex items-center justify-end px-5 pt-14">
        <button
          type="button"
          onClick={finish}
          className="pointer-events-auto pressable h-7 px-2.5 rounded-lg flex items-center gap-1.5 text-[11.5px] cursor-pointer"
          style={{ color: "rgba(244,246,250,0.82)", background: "rgba(255,255,255,0.09)" }}
        >
          <span>Skip setup</span>
          <X className="w-3.5 h-3.5" strokeWidth={1.7} />
        </button>
      </div>

      {/* The card sits above the scrim and moves toward each feature. */}
      <motion.div
        className="absolute top-0 left-0 z-[3]"
        initial={false}
        animate={{ x: cardPosition.x, y: cardPosition.y }}
        transition={spring.smooth}
        style={{
          width:
            viewport.w < 720 && stepDef.narrowTarget
              ? "min(410px, calc(100vw - 96px))"
              : stepDef.wide
              ? "min(760px, calc(100vw - 32px))"
              : "min(430px, calc(100vw - 32px))",
        }}
      >
        <motion.div
          key={stepDef.id}
          ref={cardRef}
          initial={{ opacity: 0, y: 10, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={spring.smooth}
          className="mcode-glass-palette flex flex-col overflow-hidden"
          style={{ maxHeight: "calc(100vh - 72px)" }}
        >
          {/* Header */}
          <div
            className="px-5 pt-4 pb-3.5 border-b shrink-0"
            style={{ borderColor: "var(--line)" }}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0"
                  style={{
                    background: "var(--accent-soft)",
                    color: "var(--accent)",
                    boxShadow:
                      "inset 0 0 0 1px color-mix(in srgb, var(--accent) 22%, transparent)",
                  }}
                >
                  <StepIcon className="w-3.5 h-3.5" strokeWidth={1.7} />
                </span>
                <span
                  className="text-[10.5px] font-semibold uppercase tracking-[0.12em]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {stepDef.eyebrow}
                </span>
              </div>
              <span
                className="mono-font text-[10.5px] tabular-nums"
                style={{ color: "var(--text-muted)" }}
              >
                {String(step + 1).padStart(2, "0")} / {String(STEPS.length).padStart(2, "0")}
              </span>
            </div>
            <h2
              id="setup-tour-title"
              className="mt-3 text-[19px] leading-[1.2] font-semibold tracking-[-0.015em]"
              style={{ color: "var(--text-primary)" }}
            >
              {stepDef.title}
            </h2>
            <p
              className="mt-1.5 text-[12.5px] leading-[1.55]"
              style={{ color: "var(--text-secondary)" }}
            >
              {stepDef.description}
            </p>
          </div>

          {/* Step body */}
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <AnimatePresence initial={false} mode="wait">
              <motion.div
                key={stepDef.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              >
                {stepDef.id === "welcome" && <WelcomeBody />}
                {stepDef.id === "theme" && (
                  <ThemeBody
                    appearance={appearance}
                    ecoMode={ecoMode}
                    vscodeStatus={vscodeStatus}
                    onToggleEco={(v) => void setLowEndMode(v)}
                    onImportVscode={() => {
                      setVscodeStatus("Importing settings and extensions from VS Code…");
                      void Promise.all([
                        importVscodeSettings(),
                        importVscodeExtensions(),
                      ])
                        .then(async ([data, extRes]) => {
                          if (data.fontSize) {
                            patchAppearance({ editorFontSize: data.fontSize });
                          }
                          if (extRes.imported.length > 0) {
                            await useIdeStore.getState().reloadPlugins();
                          }
                          const parts: string[] = [];
                          if (data.found) {
                            parts.push(
                              data.colorTheme
                                ? `Settings ("${data.colorTheme}")`
                                : "Settings"
                            );
                          }
                          if (extRes.imported.length > 0) {
                            parts.push(`${extRes.imported.length} extensions imported`);
                          }
                          if (extRes.skipped.length > 0) {
                            parts.push(`${extRes.skipped.length} unsupported skipped`);
                          }
                          if (extRes.failed.length > 0) {
                            parts.push(`${extRes.failed.length} failed`);
                          }
                          setVscodeStatus(
                            parts.length > 0
                              ? parts.join(" · ")
                              : "No new VS Code settings or extensions found."
                          );
                        })
                        .catch(() => setVscodeStatus("Could not import from VS Code."));
                    }}
                    applyPreset={applyPreset}
                    patchAppearance={patchAppearance}
                  />
                )}
                {stepDef.id === "shortcuts" && (
                  <div className="space-y-2">
                    <KeybindingEditor compact />
                    <p className="text-[11px] leading-4" style={{ color: "var(--text-muted)" }}>
                      More keybindings live in Settings → Keybindings ({keybindings.openSettings}).
                    </p>
                  </div>
                )}
                {stepDef.id === "explorer" && (
                  <FeatureNotes
                    notes={[
                      `${keybindings.toggleExplorer} toggles the rail without losing your place`,
                      "Search, Git and Extensions are tabs in the same panel",
                      "Resize the divider to give long paths more room",
                    ]}
                  />
                )}
                {stepDef.id === "command" && (
                  <FeatureNotes
                    notes={[
                      `${keybindings.commandPalette} opens files, ${keybindings.commandActions} runs commands`,
                      "Type @ to jump to a symbol, : to a line",
                      "Everything is keyboard-first",
                    ]}
                  />
                )}
                {stepDef.id === "editor" && (
                  <FeatureNotes
                    notes={[
                      "HTML files open the preview beside the editor",
                      "Dev-server URLs printed in the terminal dock it too",
                      "Close the preview once and it stays closed for that file",
                    ]}
                  />
                )}
                {stepDef.id === "ai" && (
                  <FeatureNotes
                    notes={[
                      `${keybindings.toggleAi} toggles the panel`,
                      "The agent reads the active file and project",
                      "Use the provider pill to switch agents",
                    ]}
                  />
                )}
                {stepDef.id === "terminal" && (
                  <FeatureNotes
                    notes={[
                      `${keybindings.toggleTerminal} toggles the integrated terminal`,
                      "Localhost URLs are detected and normalized",
                      "The preview updates without stealing focus",
                    ]}
                  />
                )}
                {stepDef.id === "finish" && <FinishBody />}
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Footer */}
          <div
            className="shrink-0 px-4 py-3 border-t flex items-center justify-between gap-2"
            style={{ borderColor: "var(--line)", background: "var(--region-recessed)" }}
          >
            <div className="flex items-center gap-0.5 min-w-0 shrink">
              {STEPS.map((item, index) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.eyebrow}
                  aria-label={`Go to ${item.eyebrow}`}
                  aria-current={index === step ? "step" : undefined}
                  onClick={() => setStep(index)}
                  className="w-3.5 h-6 flex items-center justify-center cursor-pointer group shrink-0"
                >
                  <span
                    className="rounded-full transition-all"
                    style={{
                      width: index === step ? 12 : 4,
                      height: 4,
                      background:
                        index === step
                          ? "var(--accent)"
                          : index < step
                          ? "var(--line-strong)"
                          : "var(--line)",
                    }}
                  />
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {step > 0 && (
                <button
                  type="button"
                  onClick={() => setStep((value) => Math.max(0, value - 1))}
                  className="pressable h-8 px-2.5 rounded-lg text-[12px] flex items-center gap-1.5 border hover:bg-[var(--hover)] cursor-pointer"
                  style={{ borderColor: "var(--line)", color: "var(--text-secondary)" }}
                >
                  <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.7} />
                  Back
                </button>
              )}

              {isLast ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      finish();
                      void addProject();
                    }}
                    className="pressable h-8 px-3 rounded-lg text-[12px] flex items-center gap-1.5 border hover:bg-[var(--hover)] cursor-pointer"
                    style={{ borderColor: "var(--line)", color: "var(--text-primary)" }}
                  >
                    <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.7} />
                    Open folder
                  </button>
                  <button
                    type="button"
                    onClick={finish}
                    className="pressable h-8 px-3.5 rounded-lg text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer"
                    style={{
                      background: "var(--accent)",
                      color: contrastOnHex(appearance.accentColor),
                    }}
                  >
                    Start building
                    <ArrowRight className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setStep((value) => Math.min(STEPS.length - 1, value + 1))}
                  className="pressable h-8 px-3.5 rounded-lg text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer"
                  style={{
                    background: "var(--accent)",
                    color: contrastOnHex(appearance.accentColor),
                  }}
                >
                  Continue
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={2} />
                </button>
              )}
            </div>
          </div>
        </motion.div>
      </motion.div>
    </div>
  );
}

function WelcomeBody() {
  const items = [
    {
      title: "Native speed",
      copy: "Rust file ops, instant fuzzy search, CodeMirror editing.",
    },
    {
      title: "AI-native",
      copy: "Bring Claude, Codex, Gemini or Antigravity into the workspace.",
    },
    {
      title: "VS Code familiar",
      copy: "Themes, extensions and shortcuts already feel like home.",
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-2">
      {items.map((item, index) => (
        <motion.div
          key={item.title}
          initial={{ opacity: 0, x: -6 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ ...spring.smooth, delay: 0.04 * index }}
          className="flex items-start gap-2.5 rounded-lg px-3 py-2.5"
          style={{
            background: "var(--region-recessed)",
            boxShadow: "inset 0 0 0 1px var(--line)",
          }}
        >
          <span
            className="mt-0.5 w-4 h-4 rounded-full flex items-center justify-center shrink-0"
            style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
          >
            <Check className="w-2.5 h-2.5" strokeWidth={2.4} />
          </span>
          <div className="min-w-0">
            <div className="text-[12.5px] font-medium" style={{ color: "var(--text-primary)" }}>
              {item.title}
            </div>
            <div className="text-[11.5px] leading-4" style={{ color: "var(--text-muted)" }}>
              {item.copy}
            </div>
          </div>
        </motion.div>
      ))}
    </div>
  );
}

function ThemeBody({
  appearance,
  ecoMode,
  vscodeStatus,
  onToggleEco,
  onImportVscode,
  applyPreset,
  patchAppearance,
}: {
  appearance: AppearanceConfig;
  ecoMode: boolean;
  vscodeStatus: string | null;
  onToggleEco: (enabled: boolean) => void;
  onImportVscode: () => void;
  applyPreset: (id: string) => void;
  patchAppearance: (patch: Partial<AppearanceConfig>) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {APPEARANCE_PRESETS.map((preset) => {
          const selected = appearance.presetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => applyPreset(preset.id)}
              className="group rounded-xl p-1.5 text-left cursor-pointer transition-colors hover:bg-[var(--hover)]"
              style={{
                background: selected ? "var(--accent-soft)" : "transparent",
                boxShadow: selected
                  ? "inset 0 0 0 1px var(--accent-border)"
                  : "inset 0 0 0 1px var(--line)",
              }}
            >
              <div
                className="h-14 rounded-lg overflow-hidden flex"
                style={{
                  background: preset.config.surfaceBase,
                  boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.05)",
                }}
              >
                <div
                  className="w-1/4 h-full"
                  style={{
                    background: `color-mix(in srgb, ${preset.config.surfaceBase} 82%, ${preset.config.surfaceElevated})`,
                  }}
                />
                <div className="flex-1 p-2">
                  <div className="flex items-center gap-1">
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ background: preset.config.accentColor }}
                    />
                    <span
                      className="h-1 rounded-full"
                      style={{
                        width: 22,
                        background: preset.config.textPrimary,
                        opacity: 0.55,
                      }}
                    />
                  </div>
                  <div
                    className="mt-1.5 h-1 rounded-full"
                    style={{ background: preset.config.textPrimary, opacity: 0.22 }}
                  />
                  <div
                    className="mt-1 h-1 rounded-full"
                    style={{
                      width: "66%",
                      background: preset.config.textPrimary,
                      opacity: 0.14,
                    }}
                  />
                  <div className="mt-2 flex gap-1">
                    <span
                      className="h-2 rounded-[3px]"
                      style={{
                        width: 30,
                        background: preset.config.accentColor,
                        opacity: 0.85,
                      }}
                    />
                    <span
                      className="h-2 rounded-[3px]"
                      style={{
                        width: 18,
                        background: preset.config.textPrimary,
                        opacity: 0.12,
                      }}
                    />
                  </div>
                </div>
              </div>
              <div className="px-1 pt-1.5 pb-0.5 flex items-center justify-between gap-2">
                <span
                  className="text-[11.5px] font-medium truncate"
                  style={{ color: selected ? "var(--accent)" : "var(--text-primary)" }}
                >
                  {preset.name}
                </span>
                {selected && (
                  <Check
                    className="w-3 h-3 shrink-0"
                    strokeWidth={2.4}
                    style={{ color: "var(--accent)" }}
                  />
                )}
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <div
            className="text-[10.5px] font-semibold uppercase tracking-[0.12em]"
            style={{ color: "var(--text-muted)" }}
          >
            Accent
          </div>
          <div className="flex items-center gap-1.5">
            {ACCENTS.map((color) => {
              const selected =
                appearance.accentColor.toLowerCase() === color.toLowerCase();
              return (
                <button
                  key={color}
                  type="button"
                  aria-label={`Use accent ${color}`}
                  onClick={() => patchAppearance({ accentColor: color })}
                  className="w-5 h-5 rounded-full cursor-pointer transition-transform hover:scale-110"
                  style={{
                    background: color,
                    boxShadow: selected
                      ? "0 0 0 2px var(--surface-card), 0 0 0 3px var(--accent)"
                      : "inset 0 0 0 1px rgba(128,128,128,0.25)",
                  }}
                />
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <div
            className="text-[10.5px] font-semibold uppercase tracking-[0.12em]"
            style={{ color: "var(--text-muted)" }}
          >
            Density
          </div>
          <Segmented
            options={DENSITIES}
            value={appearance.density}
            onChange={(value) => patchAppearance({ density: value })}
          />
        </div>

        <div className="space-y-2">
          <div
            className="text-[10.5px] font-semibold uppercase tracking-[0.12em]"
            style={{ color: "var(--text-muted)" }}
          >
            Motion
          </div>
          <Segmented
            options={MOTION_LEVELS}
            value={appearance.animationLevel}
            onChange={(value) => patchAppearance({ animationLevel: value })}
          />
        </div>

        <div className="space-y-2">
          <div
            className="text-[10.5px] font-semibold uppercase tracking-[0.12em]"
            style={{ color: "var(--text-muted)" }}
          >
            Surface &amp; Power
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onToggleEco(!ecoMode)}
              className="h-7 px-2.5 rounded-lg text-[11px] border cursor-pointer transition-colors"
              style={{
                borderColor: ecoMode ? "rgba(76, 195, 138, 0.45)" : "var(--line)",
                background: ecoMode ? "rgba(76, 195, 138, 0.12)" : "var(--region-recessed)",
                color: ecoMode ? "var(--sem-positive)" : "var(--text-secondary)",
              }}
            >
              Power Saving: {ecoMode ? "On" : "Off"}
            </button>
            <button
              type="button"
              onClick={onImportVscode}
              className="h-7 px-2.5 rounded-lg text-[11px] border hover:bg-[var(--hover)] cursor-pointer transition-colors"
              style={{
                borderColor: "var(--line)",
                background: "var(--region-recessed)",
                color: "var(--text-primary)",
              }}
            >
              Import from VS Code
            </button>
          </div>
          {vscodeStatus && (
            <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              {vscodeStatus}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div
      className="inline-flex items-center gap-0.5 rounded-lg p-0.5"
      style={{
        background: "var(--region-recessed)",
        boxShadow: "inset 0 0 0 1px var(--line)",
      }}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className="relative h-6 px-2.5 rounded-md text-[11px] cursor-pointer transition-colors"
            style={{
              background: selected ? "var(--surface-elevated)" : "transparent",
              color: selected ? "var(--text-primary)" : "var(--text-muted)",
              boxShadow: selected ? "0 1px 2px rgba(0,0,0,0.2)" : "none",
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function FeatureNotes({ notes }: { notes: string[] }) {
  return (
    <ul className="space-y-2">
      {notes.map((note) => (
        <li key={note} className="flex items-start gap-2 text-[12px] leading-5">
          <span
            className="mt-[7px] w-1 h-1 rounded-full shrink-0"
            style={{ background: "var(--accent)" }}
          />
          <span style={{ color: "var(--text-secondary)" }}>{note}</span>
        </li>
      ))}
    </ul>
  );
}

function FinishBody() {
  const items = [
    "Appearance and theme saved",
    "Shortcuts saved to this machine",
    "Preview appears for HTML files and dev servers",
  ];
  return (
    <div className="space-y-2.5">
      {items.map((item) => (
        <div key={item} className="flex items-center gap-2 text-[12px]">
          <span
            className="w-4 h-4 rounded-full flex items-center justify-center shrink-0"
            style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
          >
            <Check className="w-2.5 h-2.5" strokeWidth={2.4} />
          </span>
          <span style={{ color: "var(--text-secondary)" }}>{item}</span>
        </div>
      ))}
    </div>
  );
}
