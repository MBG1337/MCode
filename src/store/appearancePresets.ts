import type { AppearanceConfig } from "../types/workspace";
import type { LoadedVsCodeTheme } from "../vscode/cmPluginBridge";
import { applyWorkbenchThemeToDom, BUILTIN_THEMES, DEFAULT_THEME_ID, resolveThemeTokens } from "../core/themes";

export interface AppearancePreset {
  id: string;
  name: string;
  tagline: string;
  config: AppearanceConfig;
}

export const DEFAULT_APPEARANCE: AppearanceConfig = {
  presetId: DEFAULT_THEME_ID,
  borderRadius: 6,
  surfaceBase: "rgba(9, 11, 18, 0.78)",
  surfaceElevated: "#141824",
  textPrimary: "#e6ebf5",
  textMuted: "#565f89",
  accentColor: "#7aa2f7",
  density: "compact",
  uiFontSize: 13,
  editorFontSize: 13,
  animationLevel: "full",
  windowAnimDuration: 160,
  isLightTheme: false,
};

export const APPEARANCE_PRESETS: AppearancePreset[] = BUILTIN_THEMES.map((t) => ({
  id: t.id,
  name: t.name,
  tagline: t.description,
  config: {
    ...DEFAULT_APPEARANCE,
    presetId: t.id,
    surfaceBase: t.bgEditor,
    surfaceElevated: t.bgElevated,
    textPrimary: t.textPrimary,
    textMuted: t.textMuted,
    accentColor: t.accent,
    isLightTheme: t.isLight,
  },
}));

export function applyAppearanceToDom(
  cfg: AppearanceConfig,
  pluginTheme?: LoadedVsCodeTheme | null
): void {
  const tokens = resolveThemeTokens(cfg.presetId, cfg, pluginTheme);
  applyWorkbenchThemeToDom(tokens, cfg);
}
