import type { AppearanceConfig } from "../types/workspace";
import type { LoadedVsCodeTheme } from "../vscode/cmPluginBridge";

export interface AppearancePreset {
  id: string;
  name: string;
  tagline: string;
  config: AppearanceConfig;
}

export const DEFAULT_APPEARANCE: AppearanceConfig = {
  presetId: "mcode-obsidian",
  borderRadius: 14,
  surfaceBase: "#090b10",
  surfaceElevated: "#161b27",
  textPrimary: "#eef1f6",
  textMuted: "#6d778c",
  accentColor: "#0277eb",
  density: "compact",
  uiFontSize: 13,
  editorFontSize: 13,
  animationLevel: "full",
  windowAnimDuration: 140,
  isLightTheme: false,
  liquidGlass: true,
  glassBlur: 18,
};

export const APPEARANCE_PRESETS: AppearancePreset[] = [
  {
    id: "mcode-obsidian",
    name: "MCode Obsidian",
    tagline: "Obsidian #090b10 glass canvas with MCode cobalt accents",
    config: DEFAULT_APPEARANCE,
  },
  {
    id: "t3-slate",
    name: "T3 Deep Slate",
    tagline: "Layered #11151e slate with cyan accents & glass navbar",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "t3-slate",
      surfaceBase: "#11151e",
      surfaceElevated: "#181e2c",
      textPrimary: "#f1f5f9",
      textMuted: "#94a3b8",
    },
  },
  {
    id: "t3-indigo",
    name: "T3 Indigo",
    tagline: "Deep slate canvas with indigo tab indicators",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "t3-indigo",
      accentColor: "#818cf8",
    },
  },
  {
    id: "navy-silver",
    name: "Navy & Silver",
    tagline: "Deep midnight navy with cool silver-blue accents",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "navy-silver",
      surfaceBase: "#09111f",
      surfaceElevated: "#101b2e",
      textPrimary: "#edf2f8",
      textMuted: "#8ea3be",
      accentColor: "#93b4d9",
    },
  },
  {
    id: "obsidian-ink",
    name: "Obsidian Ink",
    tagline: "Low-GPU #0d0f14 slate with warm ember indicator",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "obsidian-ink",
      surfaceBase: "#0b0c10",
      surfaceElevated: "#14161d",
      textPrimary: "#f5f5f7",
      textMuted: "#8e929e",
      accentColor: "#e5954b",
    },
  },
  {
    id: "graphite-matte",
    name: "Graphite Matte",
    tagline: "Neutral dark graphite with ember highlight",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "graphite-matte",
      surfaceBase: "#141415",
      surfaceElevated: "#19191b",
      textMuted: "#85858b",
      accentColor: "#e5954b",
    },
  },
  {
    id: "graphite-mono",
    name: "Graphite Mono",
    tagline: "Zero-hue graphite with crisp alabaster accents",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "graphite-mono",
      surfaceBase: "#141415",
      surfaceElevated: "#19191b",
      textMuted: "#85858b",
      accentColor: "#ededed",
    },
  },
  {
    id: "steel-cobalt",
    name: "Steel Cobalt",
    tagline: "Deep #0d0f14 surfaces with calm cobalt selection",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "steel-cobalt",
      accentColor: "#5b9bd5",
    },
  },
  {
    id: "paper-light",
    name: "Paper Light",
    tagline: "Daylight neutral surface with graphite ink",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "paper-light",
      surfaceBase: "#fafafa",
      surfaceElevated: "#ffffff",
      textPrimary: "#171717",
      textMuted: "#737373",
      accentColor: "#c26d24",
      isLightTheme: true,
    },
  },
];

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 0,
      parseInt(clean[1] + clean[1], 16) || 0,
      parseInt(clean[2] + clean[2], 16) || 0,
    ];
  }
  const full = clean.padEnd(6, "0").slice(0, 6);
  return [
    parseInt(full.slice(0, 2), 16) || 13,
    parseInt(full.slice(2, 4), 16) || 15,
    parseInt(full.slice(4, 6), 16) || 20,
  ];
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): string {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r}, ${g}, ${bl})`;
}

export function applyAppearanceToDom(
  cfg: AppearanceConfig,
  pluginTheme?: LoadedVsCodeTheme | null
): void {
  const ui = pluginTheme?.uiColors;
  const isLight = ui ? ui.isLightTheme : cfg.isLightTheme;
  const surfaceBase = ui?.surfaceBase ?? cfg.surfaceBase;
  const surfaceElevated = ui?.surfaceElevated ?? cfg.surfaceElevated;
  const textPrimary = ui?.textPrimary ?? cfg.textPrimary;
  const textMuted = ui?.textMuted ?? cfg.textMuted;
  const accentColor = ui?.accentColor ?? cfg.accentColor;

  const root = document.documentElement;
  const textRgb = hexToRgb(textPrimary);
  const mutedRgb = hexToRgb(textMuted);
  const accentRgb = hexToRgb(accentColor);

  const animMs =
    !cfg.liquidGlass || cfg.animationLevel === "off"
      ? 0
      : cfg.animationLevel === "reduced"
      ? 80
      : Math.min(140, cfg.windowAnimDuration);

  const sidebarHex = ui?.surfaceSidebar ?? (isLight ? "#f1f5f9" : "rgba(13, 17, 26, 0.72)");
  const shellHex = ui?.surfaceShell ?? (isLight ? "#e2e8f0" : "#06080d");
  const cardSurface = ui?.surfaceCard ?? (isLight ? "#ffffff" : "rgba(16, 20, 29, 0.76)");
  const raisedHex = surfaceElevated;

  root.style.setProperty("--surface-shell", shellHex);
  root.style.setProperty("--surface-base", surfaceBase);
  root.style.setProperty("--surface-sidebar", sidebarHex);
  root.style.setProperty("--surface-card", cardSurface);
  root.style.setProperty("--surface-elevated", raisedHex);

  root.style.setProperty("--text-primary", textPrimary);
  root.style.setProperty("--text-secondary", mixRgb(textRgb, mutedRgb, isLight ? 0.5 : 0.42));
  root.style.setProperty("--text-muted", textMuted);

  root.style.setProperty("--accent", accentColor);
  root.style.setProperty("--accent-rgb", `${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}`);
  root.style.setProperty("--accent-soft", `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, 0.16)`);
  root.style.setProperty(
    "--accent-border",
    `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, ${isLight ? 0.42 : 0.48})`
  );

  root.style.setProperty("--sem-positive", isLight ? "#16a34a" : "#4cc38a");
  root.style.setProperty("--sem-negative", isLight ? "#dc2626" : "#e5484d");
  root.style.setProperty("--sem-warning", isLight ? "#d97706" : "#e5954b");

  root.style.setProperty(
    "--glass-border",
    ui?.glassBorder ??
      (isLight
        ? "rgba(15, 23, 42, 0.14)"
        : "rgba(255, 255, 255, 0.09)")
  );
  root.style.setProperty("--radius-panel", `${cfg.borderRadius}px`);
  root.style.setProperty("--radius-item", `${Math.max(8, cfg.borderRadius - 4)}px`);
  root.style.setProperty("--glass-blur", `${cfg.liquidGlass ? (cfg.glassBlur ?? 18) : 0}px`);
  root.style.setProperty("--ui-font-size", `${cfg.uiFontSize}px`);
  root.style.setProperty("--editor-font-size", `${cfg.editorFontSize}px`);
  root.style.setProperty("--anim-ms", `${animMs}ms`);
  root.dataset.density = cfg.density;
  root.dataset.motion = cfg.animationLevel;
  root.dataset.theme = isLight ? "light" : "dark";
  root.dataset.lowEnd = cfg.liquidGlass ? "false" : "true";
}
