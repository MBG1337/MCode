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
    tagline: "Deep #090b10 obsidian glass with cobalt blue accents",
    config: DEFAULT_APPEARANCE,
  },
  {
    id: "cherry-blossom",
    name: "Cherry Blossom",
    tagline: "Twilight plum glass canvas with soft sakura pink accents",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "cherry-blossom",
      surfaceBase: "#140c14",
      surfaceElevated: "#211422",
      textPrimary: "#fdf2f6",
      textMuted: "#ab8b99",
      accentColor: "#f472b6",
    },
  },
  {
    id: "dark-purple",
    name: "Dark Purple",
    tagline: "Midnight violet surfaces with electric purple highlights",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "dark-purple",
      surfaceBase: "#0f0a1a",
      surfaceElevated: "#1b132e",
      textPrimary: "#f5f3ff",
      textMuted: "#9b8ec4",
      accentColor: "#a855f7",
    },
  },
  {
    id: "monochrome",
    name: "Monochrome",
    tagline: "Zero-hue noir zinc canvas with crisp white accents",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "monochrome",
      surfaceBase: "#0a0a0a",
      surfaceElevated: "#161616",
      textPrimary: "#fafafa",
      textMuted: "#8a8a8e",
      accentColor: "#f4f4f5",
    },
  },
  {
    id: "emerald-forest",
    name: "Emerald Forest",
    tagline: "Deep pine-slate canvas with vibrant emerald highlights",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "emerald-forest",
      surfaceBase: "#08120e",
      surfaceElevated: "#10221a",
      textPrimary: "#ecfdf5",
      textMuted: "#7fa895",
      accentColor: "#34d399",
    },
  },
  {
    id: "amber-ember",
    name: "Amber Ember",
    tagline: "Warm roasted charcoal with glowing amber accents",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "amber-ember",
      surfaceBase: "#120e0a",
      surfaceElevated: "#1f1711",
      textPrimary: "#fffbeb",
      textMuted: "#a89480",
      accentColor: "#f59e0b",
    },
  },
  {
    id: "crimson-velvet",
    name: "Crimson Velvet",
    tagline: "Deep wine-obsidian canvas with rose crimson highlights",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "crimson-velvet",
      surfaceBase: "#14090c",
      surfaceElevated: "#221015",
      textPrimary: "#fff1f2",
      textMuted: "#ab848c",
      accentColor: "#fb7185",
    },
  },
  {
    id: "arctic-cyan",
    name: "Arctic Cyan",
    tagline: "Deep ocean slate with bright ice-cyan highlights",
    config: {
      ...DEFAULT_APPEARANCE,
      presetId: "arctic-cyan",
      surfaceBase: "#08131a",
      surfaceElevated: "#0f212c",
      textPrimary: "#ecfeff",
      textMuted: "#7fa6b8",
      accentColor: "#22d3ee",
    },
  },
  {
    id: "paper-light",
    name: "Paper Light",
    tagline: "Daylight neutral surface with warm terracotta ink",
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
