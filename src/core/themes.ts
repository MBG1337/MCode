import type { AppearanceConfig } from "../types/workspace";
import type { LoadedVsCodeTheme } from "../vscode/cmPluginBridge";

export interface WorkbenchThemeTokens {
  id: string;
  name: string;
  description: string;
  isLight: boolean;
  bgCanvas: string;
  bgTitlebar: string;
  bgActivitybar: string;
  bgSidebar: string;
  bgEditor: string;
  bgPanel: string;
  bgStatusbar: string;
  bgStatusbarText: string;
  bgElevated: string;
  bgEditorSolid: string;
  bgInput: string;
  bgHover: string;
  bgActive: string;
  bgSelection: string;
  borderSubtle: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentHover: string;
  accentFg: string;
  accentSecondary: string;
  semPositive: string;
  semNegative: string;
  semWarning: string;
  semInfo: string;
  tabActiveBg: string;
  tabInactiveBg: string;
  sashHover: string;
}

export const BUILTIN_THEMES: WorkbenchThemeTokens[] = [
  {
    id: "tokyo-night-glass",
    name: "Tokyo Night",
    description: "Deep indigo with crisp Tokyo Night syntax accents",
    isLight: false,
    bgCanvas: "#07080d",
    bgTitlebar: "#0b0d16",
    bgActivitybar: "#0a0c14",
    bgSidebar: "#0c0f19",
    bgEditor: "#090b12",
    bgPanel: "#0a0d16",
    bgStatusbar: "#080a10",
    bgStatusbarText: "#a9b1d6",
    bgElevated: "#141824",
    bgEditorSolid: "#0d1018",
    bgInput: "#06080e",
    bgHover: "rgba(255, 255, 255, 0.085)",
    bgActive: "rgba(122, 162, 247, 0.14)",
    bgSelection: "rgba(122, 162, 247, 0.24)",
    borderSubtle: "rgba(255, 255, 255, 0.06)",
    borderStrong: "rgba(255, 255, 255, 0.12)",
    textPrimary: "#e6ebf5",
    textSecondary: "#9aa5ce",
    textMuted: "#565f89",
    accent: "#7aa2f7",
    accentHover: "#8fb4ff",
    accentFg: "#0b0e17",
    accentSecondary: "#7dcfff",
    semPositive: "#9ece6a",
    semNegative: "#f7768e",
    semWarning: "#e0af68",
    semInfo: "#7dcfff",
    tabActiveBg: "#0e111c",
    tabInactiveBg: "#0a0c14",
    sashHover: "#7aa2f7",
  },
  {
    id: "vscode-dark-modern",
    name: "Dark Modern",
    description: "Solid neutral dark workbench with cobalt accent",
    isLight: false,
    bgCanvas: "#181818",
    bgTitlebar: "#181818",
    bgActivitybar: "#181818",
    bgSidebar: "#181818",
    bgEditor: "#1f1f1f",
    bgPanel: "#181818",
    bgStatusbar: "#181818",
    bgStatusbarText: "#cccccc",
    bgElevated: "#252526",
    bgEditorSolid: "#1f1f1f",
    bgInput: "#313131",
    bgHover: "rgba(255, 255, 255, 0.06)",
    bgActive: "rgba(255, 255, 255, 0.1)",
    bgSelection: "rgba(0, 120, 212, 0.34)",
    borderSubtle: "#2b2b2b",
    borderStrong: "#3c3c3c",
    textPrimary: "#cccccc",
    textSecondary: "#b0b0b0",
    textMuted: "#7d8590",
    accent: "#0078d4",
    accentHover: "#1c8ae6",
    accentFg: "#ffffff",
    accentSecondary: "#3794ff",
    semPositive: "#3fb950",
    semNegative: "#f14c4c",
    semWarning: "#cca700",
    semInfo: "#3794ff",
    tabActiveBg: "#1f1f1f",
    tabInactiveBg: "#181818",
    sashHover: "#0078d4",
  },
  {
    id: "mcode-obsidian",
    name: "MCode Obsidian",
    description: "Deep obsidian canvas with cobalt highlights",
    isLight: false,
    bgCanvas: "#05070b",
    bgTitlebar: "#090c14",
    bgActivitybar: "#080b12",
    bgSidebar: "#0a0e16",
    bgEditor: "#080a10",
    bgPanel: "#090c14",
    bgStatusbar: "#07090f",
    bgStatusbarText: "#a6b0c3",
    bgElevated: "#101521",
    bgEditorSolid: "#0a0d14",
    bgInput: "#06090e",
    bgHover: "rgba(255, 255, 255, 0.06)",
    bgActive: "rgba(2, 119, 235, 0.15)",
    bgSelection: "rgba(2, 119, 235, 0.28)",
    borderSubtle: "rgba(255, 255, 255, 0.06)",
    borderStrong: "rgba(255, 255, 255, 0.12)",
    textPrimary: "#eef1f6",
    textSecondary: "#a6b0c3",
    textMuted: "#6d778c",
    accent: "#38bdf8",
    accentHover: "#56cbf9",
    accentFg: "#06101a",
    accentSecondary: "#60a5fa",
    semPositive: "#4cc38a",
    semNegative: "#e5484d",
    semWarning: "#e5954b",
    semInfo: "#38bdf8",
    tabActiveBg: "#0c101a",
    tabInactiveBg: "#080b12",
    sashHover: "#38bdf8",
  },
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    description: "Warm pastel dark palette",
    isLight: false,
    bgCanvas: "#0d0d16",
    bgTitlebar: "#11111b",
    bgActivitybar: "#11111b",
    bgSidebar: "#161622",
    bgEditor: "#181826",
    bgPanel: "#11111b",
    bgStatusbar: "#0e0e17",
    bgStatusbarText: "#bac2de",
    bgElevated: "#1e1e2e",
    bgEditorSolid: "#181825",
    bgInput: "#11111b",
    bgHover: "rgba(205, 214, 244, 0.07)",
    bgActive: "rgba(137, 180, 250, 0.16)",
    bgSelection: "rgba(137, 180, 250, 0.26)",
    borderSubtle: "rgba(255, 255, 255, 0.06)",
    borderStrong: "rgba(255, 255, 255, 0.12)",
    textPrimary: "#cdd6f4",
    textSecondary: "#bac2de",
    textMuted: "#7f849c",
    accent: "#89b4fa",
    accentHover: "#a6c8ff",
    accentFg: "#11111b",
    accentSecondary: "#89dceb",
    semPositive: "#a6e3a1",
    semNegative: "#f38ba8",
    semWarning: "#f9e2af",
    semInfo: "#89dceb",
    tabActiveBg: "#1e1e2e",
    tabInactiveBg: "#11111b",
    sashHover: "#89b4fa",
  },
  {
    id: "github-dark",
    name: "GitHub Dark Default",
    description: "Low-glare slate dark workbench",
    isLight: false,
    bgCanvas: "#010409",
    bgTitlebar: "#010409",
    bgActivitybar: "#0d1117",
    bgSidebar: "#010409",
    bgEditor: "#0d1117",
    bgPanel: "#010409",
    bgStatusbar: "#0d1117",
    bgStatusbarText: "#8b949e",
    bgElevated: "#161b22",
    bgEditorSolid: "#0d1117",
    bgInput: "#0d1117",
    bgHover: "rgba(177, 186, 196, 0.12)",
    bgActive: "rgba(177, 186, 196, 0.18)",
    bgSelection: "rgba(56, 139, 253, 0.32)",
    borderSubtle: "rgba(240, 246, 252, 0.08)",
    borderStrong: "rgba(240, 246, 252, 0.14)",
    textPrimary: "#e6edf3",
    textSecondary: "#c9d1d9",
    textMuted: "#7d8590",
    accent: "#2f81f7",
    accentHover: "#58a6ff",
    accentFg: "#ffffff",
    accentSecondary: "#58a6ff",
    semPositive: "#3fb950",
    semNegative: "#f85149",
    semWarning: "#d29922",
    semInfo: "#58a6ff",
    tabActiveBg: "#0d1117",
    tabInactiveBg: "#010409",
    sashHover: "#2f81f7",
  },
  {
    id: "vscode-light-modern",
    name: "Light Modern",
    description: "Soft daylight workbench for bright rooms",
    isLight: true,
    bgCanvas: "#eef2f7",
    bgTitlebar: "#f8fafc",
    bgActivitybar: "#f4f7fb",
    bgSidebar: "#f8fafc",
    bgEditor: "#ffffff",
    bgPanel: "#f8fafc",
    bgStatusbar: "#f1f5f9",
    bgStatusbarText: "#3b3b3b",
    bgElevated: "#ffffff",
    bgEditorSolid: "#ffffff",
    bgInput: "#ffffff",
    bgHover: "rgba(15, 23, 42, 0.05)",
    bgActive: "rgba(0, 95, 184, 0.1)",
    bgSelection: "rgba(0, 95, 184, 0.18)",
    borderSubtle: "rgba(15, 23, 42, 0.08)",
    borderStrong: "rgba(15, 23, 42, 0.14)",
    textPrimary: "#1e293b",
    textSecondary: "#475569",
    textMuted: "#64748b",
    accent: "#005fb8",
    accentHover: "#004e9a",
    accentFg: "#ffffff",
    accentSecondary: "#0284c7",
    semPositive: "#1a7f37",
    semNegative: "#cf222e",
    semWarning: "#9a6700",
    semInfo: "#0969da",
    tabActiveBg: "#ffffff",
    tabInactiveBg: "#f1f5f9",
    sashHover: "#005fb8",
  },
];

export const DEFAULT_THEME_ID = "tokyo-night-glass";

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 122,
      parseInt(clean[1] + clean[1], 16) || 162,
      parseInt(clean[2] + clean[2], 16) || 247,
    ];
  }
  const full = clean.padEnd(6, "0").slice(0, 6);
  return [
    parseInt(full.slice(0, 2), 16) || 122,
    parseInt(full.slice(2, 4), 16) || 162,
    parseInt(full.slice(4, 6), 16) || 247,
  ];
}

function parseHexRgb(hex: string): [number, number, number] {
  return hexToRgb(hex);
}

/**
 * Flattens #rrggbbaa / #rgba / rgba() / transparent colors onto an opaque
 * backing color so menus, dropdowns, tooltips, and popovers never render
 * see-through regardless of what a VS Code plugin theme defines.
 */
function toOpaqueHex(
  raw: string | undefined,
  fallback: string,
  backingHex: string
): string {
  if (!raw) return fallback;
  const s = raw.trim().toLowerCase();
  if (!s || s === "transparent") return fallback;

  const [br, bg, bb] = parseHexRgb(backingHex);
  const blend = (r: number, g: number, b: number, a: number) => {
    const ca = Math.max(0, Math.min(1, a));
    const rr = Math.round(r * ca + br * (1 - ca));
    const rg = Math.round(g * ca + bg * (1 - ca));
    const rb = Math.round(b * ca + bb * (1 - ca));
    const toH = (v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0");
    return `#${toH(rr)}${toH(rg)}${toH(rb)}`;
  };

  if (s.startsWith("#")) {
    const h = s.slice(1);
    if (h.length === 3) {
      return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`;
    }
    if (h.length === 4) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      const a = parseInt(h[3] + h[3], 16) / 255;
      return blend(r, g, b, a);
    }
    if (h.length === 6) {
      return `#${h}`;
    }
    if (h.length === 8) {
      const r = parseInt(h.slice(0, 2), 16);
      const g = parseInt(h.slice(2, 4), 16);
      const b = parseInt(h.slice(4, 6), 16);
      const a = parseInt(h.slice(6, 8), 16) / 255;
      if (a < 0.99) {
        return a <= 0.15 ? fallback : blend(r, g, b, a);
      }
      return `#${h.slice(0, 6)}`;
    }
    return fallback;
  }

  const rgbaMatch = s.match(
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)$/
  );
  if (rgbaMatch) {
    const r = Number(rgbaMatch[1]);
    const g = Number(rgbaMatch[2]);
    const b = Number(rgbaMatch[3]);
    const a = rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) : 1;
    if (a < 0.99) {
      return a <= 0.15 ? fallback : blend(r, g, b, a);
    }
    return blend(r, g, b, 1);
  }

  return fallback;
}

export function resolveThemeTokens(
  themeId: string,
  appearance: AppearanceConfig,
  pluginTheme?: LoadedVsCodeTheme | null
): WorkbenchThemeTokens {
  const base =
    BUILTIN_THEMES.find((t) => t.id === themeId) ??
    BUILTIN_THEMES.find((t) => t.id === appearance.presetId) ??
    BUILTIN_THEMES[0];

  const ui = pluginTheme?.uiColors;
  if (ui) {
    const isLight = ui.isLightTheme;
    const editorFallback = isLight ? "#ffffff" : "#111318";
    const overlayFallback = isLight ? "#f6f8fa" : "#1a1d24";
    const editor = toOpaqueHex(ui.surfaceBase, base.bgEditor, editorFallback);
    const editorSolid = toOpaqueHex(ui.surfaceBase, editorFallback, editorFallback);
    const chrome = toOpaqueHex(ui.surfaceShell ?? ui.surfaceSidebar, base.bgTitlebar, editorSolid);
    const sidebar = toOpaqueHex(ui.surfaceSidebar, base.bgSidebar, editorSolid);
    const elevated = toOpaqueHex(
      ui.surfaceCard ?? ui.surfaceSidebar ?? ui.surfaceBase,
      overlayFallback,
      editorSolid
    );
    const accent = toOpaqueHex(ui.accentColor, base.accent, elevated);
    return {
      ...base,
      id: pluginTheme.id,
      name: pluginTheme.label,
      isLight,
      bgTitlebar: chrome,
      bgActivitybar: chrome,
      bgSidebar: sidebar,
      bgEditor: editor,
      bgEditorSolid: editorSolid,
      bgPanel: sidebar,
      bgStatusbar: chrome,
      bgStatusbarText: ui.textPrimary ?? base.textPrimary,
      bgElevated: elevated,
      bgInput: isLight ? "#ffffff" : toOpaqueHex(ui.surfaceBase, "#14171f", "#14171f"),
      borderSubtle: ui.glassBorder ?? base.borderSubtle,
      textPrimary: ui.textPrimary ?? base.textPrimary,
      textSecondary: ui.textPrimary ?? base.textSecondary,
      textMuted: ui.textMuted ?? base.textMuted,
      accent,
      accentHover: accent,
      sashHover: accent,
      tabActiveBg: editor,
      tabInactiveBg: chrome,
    };
  }

  return base;
}

export function applyWorkbenchThemeToDom(
  tokens: WorkbenchThemeTokens,
  appearance: AppearanceConfig
): void {
  const root = document.documentElement;
  const accentRgb = hexToRgb(tokens.accent);
  const animMs =
    appearance.animationLevel === "off"
      ? 0
      : appearance.animationLevel === "reduced"
      ? 70
      : Math.min(160, appearance.windowAnimDuration || 160);

  // Opaque workbench surfaces
  root.style.setProperty("--bg-canvas", tokens.bgCanvas);

  root.style.setProperty("--glass-titlebar", tokens.bgTitlebar);
  root.style.setProperty("--glass-activitybar", tokens.bgActivitybar);
  root.style.setProperty("--glass-sidebar", tokens.bgSidebar);
  root.style.setProperty("--glass-editor", tokens.bgEditor);
  root.style.setProperty("--glass-panel", tokens.bgPanel);
  const overlaySolid = toOpaqueHex(
    tokens.bgElevated,
    tokens.isLight ? "#ffffff" : "#1a1d24",
    tokens.isLight ? "#f6f8fa" : "#141824"
  );
  const editorSolid = toOpaqueHex(
    tokens.bgEditorSolid,
    tokens.isLight ? "#ffffff" : "#0d1018",
    tokens.isLight ? "#ffffff" : "#0d1018"
  );

  root.style.setProperty("--glass-statusbar", tokens.bgStatusbar);
  root.style.setProperty("--glass-overlay", overlaySolid);
  root.style.setProperty("--bg-overlay-solid", overlaySolid);
  root.style.setProperty("--bg-editor-solid", editorSolid);

  // Workbench mapped tokens
  root.style.setProperty("--bg-titlebar", tokens.bgTitlebar);
  root.style.setProperty("--bg-activitybar", tokens.bgActivitybar);
  root.style.setProperty("--bg-sidebar", tokens.bgSidebar);
  root.style.setProperty("--bg-editor", tokens.bgEditor);
  root.style.setProperty("--bg-panel", tokens.bgPanel);
  root.style.setProperty("--bg-statusbar", tokens.bgStatusbar);
  root.style.setProperty("--bg-statusbar-text", tokens.bgStatusbarText);
  root.style.setProperty("--bg-elevated", overlaySolid);
  root.style.setProperty("--bg-input", tokens.bgInput);
  root.style.setProperty("--bg-hover", tokens.bgHover);
  root.style.setProperty("--bg-active", tokens.bgActive);
  root.style.setProperty("--bg-selection", tokens.bgSelection);
  root.style.setProperty("--border-subtle", tokens.borderSubtle);
  root.style.setProperty("--border-strong", tokens.borderStrong);
  root.style.setProperty("--border-focus", tokens.accent);
  root.style.setProperty("--tab-active-bg", tokens.tabActiveBg);
  root.style.setProperty("--tab-inactive-bg", tokens.tabInactiveBg);
  root.style.setProperty("--sash-hover", tokens.sashHover);

  root.style.setProperty("--text-primary", tokens.textPrimary);
  root.style.setProperty("--text-secondary", tokens.textSecondary);
  root.style.setProperty("--text-muted", tokens.textMuted);
  root.style.setProperty("--accent", tokens.accent);
  root.style.setProperty("--accent-hover", tokens.accentHover);
  root.style.setProperty("--accent-fg", tokens.accentFg);
  root.style.setProperty("--accent-secondary", tokens.accentSecondary);
  root.style.setProperty("--accent-rgb", `${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}`);
  root.style.setProperty("--accent-glow", `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, 0.22)`);
  root.style.setProperty("--accent-soft", `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, 0.14)`);
  root.style.setProperty(
    "--accent-border",
    `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, ${tokens.isLight ? 0.42 : 0.44})`
  );


  root.style.setProperty("--sem-positive", tokens.semPositive);
  root.style.setProperty("--sem-negative", tokens.semNegative);
  root.style.setProperty("--sem-warning", tokens.semWarning);
  root.style.setProperty("--sem-info", tokens.semInfo);

  // Compatibility aliases
  root.style.setProperty("--surface-shell", tokens.bgCanvas);
  root.style.setProperty("--surface-base", tokens.bgEditor);
  root.style.setProperty("--surface-sidebar", tokens.bgSidebar);
  root.style.setProperty("--surface-card", overlaySolid);
  root.style.setProperty("--surface-elevated", overlaySolid);
  root.style.setProperty("--region-sidebar", tokens.bgSidebar);
  root.style.setProperty("--region-recessed", tokens.bgPanel);
  root.style.setProperty("--region-float", overlaySolid);
  root.style.setProperty("--line", tokens.borderSubtle);
  root.style.setProperty("--line-strong", tokens.borderStrong);
  root.style.setProperty("--hover", tokens.bgHover);
  root.style.setProperty("--pressed", tokens.bgActive);
  root.style.setProperty("--glass-border", tokens.borderSubtle);
  root.style.setProperty("--ui-font-size", `${appearance.uiFontSize}px`);
  root.style.setProperty("--editor-font-size", `${appearance.editorFontSize}px`);
  root.style.setProperty("--anim-ms", `${animMs}ms`);
  root.style.setProperty("--ease-workbench", "cubic-bezier(0.16, 1, 0.3, 1)");
  root.style.setProperty("--ease-vscode", "cubic-bezier(0.16, 1, 0.3, 1)");

  root.dataset.theme = tokens.isLight ? "light" : "dark";
  root.dataset.motion = appearance.animationLevel;
  root.dataset.density = appearance.density;
}
