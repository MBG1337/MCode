import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Download, FolderUp, Package, Palette, RefreshCw, Search, Trash2 } from "lucide-react";
import type { InstalledExtension, OpenVsxItem } from "../types/workspace";
import type { LoadedIconTheme, LoadedVsCodeTheme } from "../vscode/cmPluginBridge";

interface ExtensionsPanelProps {
  installed: InstalledExtension[];
  themes: LoadedVsCodeTheme[];
  activeThemeId: string | null;
  iconThemes: LoadedIconTheme[];
  activeIconThemeId: string | null;
  searchResults: OpenVsxItem[];
  searching: boolean;
  installingId: string | null;
  installProgress?: number | null;
  error: string | null;
  onSearch: (query: string, category?: string) => void;
  onInstallUrl: (item: OpenVsxItem) => void;
  onInstallLocalVsix: () => void;
  onUninstall: (id: string) => void;
  onSelectTheme: (themeId: string | null) => void;
  onSelectIconTheme: (iconThemeId: string | null) => void;
}

const CATEGORIES = [
  { id: "All", label: "All" },
  { id: "Themes", label: "Themes" },
  { id: "Programming Languages", label: "Languages" },
  { id: "Formatters", label: "Formatters" },
  { id: "Linters", label: "Linters" },
  { id: "Snippets", label: "Snippets" },
];

function formatDownloads(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${Math.round(count / 1_000)}k`;
  return String(count);
}

const BLOCKED_PROPRIETARY_NAMESPACES = new Set([
  "antigravity",
  "anthropic",
  "anysphere",
  "cursor",
  "codeium",
  "windsurf",
  "tabnine",
  "supermaven",
  "augment",
  "ms-vsliveshare",
  "visualstudioexptteam",
]);

const BLOCKED_PROPRIETARY_KEYWORDS = [
  "antigravity",
  "claude-code",
  "claude code",
  "openai.chatgpt",
  "github.copilot",
  "github copilot",
  "copilot chat",
  "cursor ai",
  "windsurf",
  "vsliveshare",
  "live share",
  "github.codespaces",
];

function isBlockedProprietaryExtension(item: OpenVsxItem): boolean {
  const ns = item.namespace.toLowerCase();
  if (BLOCKED_PROPRIETARY_NAMESPACES.has(ns)) return true;
  const hay = `${item.id} ${item.name} ${item.displayName}`.toLowerCase();
  return BLOCKED_PROPRIETARY_KEYWORDS.some((kw) => hay.includes(kw));
}

function StyledDropdown({
  value,
  placeholder,
  options,
  onChange,
}: {
  value: string | null;
  placeholder: string;
  options: Array<{ id: string; label: string }>;
  onChange: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onDocDown);
    return () => window.removeEventListener("mousedown", onDocDown);
  }, [open]);

  const activeLabel = options.find((o) => o.id === value)?.label ?? placeholder;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full h-8 px-2.5 rounded-xl border text-[12px] flex items-center justify-between gap-2 cursor-pointer transition-colors hover:bg-[var(--hover)]"
        style={{
          borderColor: value ? "var(--accent-border)" : "var(--line)",
          background: value ? "var(--accent-soft)" : "var(--surface-card)",
          color: "var(--text-primary)",
          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)",
        }}
      >
        <span className="truncate">{activeLabel}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          style={{ color: "var(--text-muted)" }}
        />
      </button>
      {open && (
        <div
          className="absolute left-0 right-0 top-full mt-1 z-30 rounded-xl border p-1 max-h-56 overflow-y-auto shadow-xl"
          style={{
            borderColor: "var(--glass-border, var(--line))",
            background: "var(--surface-card)",
            backdropFilter: "blur(18px) saturate(160%)",
          }}
        >
          <button
            type="button"
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
            className="w-full px-2 py-1.5 rounded-lg text-[11.5px] flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-[var(--hover)]"
            style={{ color: !value ? "var(--accent)" : "var(--text-muted)" }}
          >
            <span className="truncate">{placeholder}</span>
            {!value && <Check className="w-3.5 h-3.5 shrink-0" />}
          </button>
          {options.map((opt) => {
            const active = opt.id === value;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onChange(opt.id);
                  setOpen(false);
                }}
                className="w-full px-2 py-1.5 rounded-lg text-[11.5px] flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-[var(--hover)]"
                style={{
                  color: active ? "var(--text-primary)" : "var(--text-muted)",
                  background: active ? "var(--accent-soft)" : "transparent",
                }}
              >
                <span className="truncate">{opt.label}</span>
                {active && <Check className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ExtensionsPanel({
  installed,
  themes,
  activeThemeId,
  iconThemes,
  activeIconThemeId,
  searchResults,
  searching,
  installingId,
  installProgress,
  error,
  onSearch,
  onInstallUrl,
  onInstallLocalVsix,
  onUninstall,
  onSelectTheme,
  onSelectIconTheme,
}: ExtensionsPanelProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const installedIds = new Set(installed.map((e) => e.id));
  const visibleSearchResults = searchResults.filter((item) => !isBlockedProprietaryExtension(item));

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Search + Local VSIX */}
      <div className="p-2 border-b space-y-2 shrink-0" style={{ borderColor: "var(--line)" }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSearch(query, category);
          }}
          className="flex items-center gap-2"
        >
          <div
            className="flex-1 h-8 flex items-center gap-2 px-2.5 rounded-xl border"
            style={{
              borderColor: "var(--line)",
              background: "rgba(255, 255, 255, 0.035)",
            }}
          >
            <Search className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} style={{ color: "var(--text-muted)" }} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Plugin Store (Open VSX)"
              className="w-full bg-transparent outline-none text-[12px]"
              style={{ color: "var(--text-primary)" }}
            />
          </div>
          <button
            type="button"
            onClick={() => onSearch(query, category)}
            disabled={searching}
            title="Refresh Open VSX extensions"
            className="w-8 h-8 rounded-xl border flex items-center justify-center hover:bg-[var(--hover)] transition-colors cursor-pointer shrink-0 disabled:opacity-50"
            style={{ borderColor: "var(--line)", color: "var(--text-muted)", background: "rgba(255, 255, 255, 0.03)" }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${searching ? "animate-spin" : ""}`} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={onInstallLocalVsix}
            title="Install local .vsix extension"
            className="w-8 h-8 rounded-xl border flex items-center justify-center hover:bg-[var(--hover)] transition-colors cursor-pointer shrink-0"
            style={{ borderColor: "var(--line)", color: "var(--text-muted)", background: "rgba(255, 255, 255, 0.03)" }}
          >
            <FolderUp className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </form>

        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          {CATEGORIES.map((cat) => {
            const active = category === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setCategory(cat.id);
                  onSearch(query, cat.id);
                }}
                className="h-6 px-2 rounded-lg text-[11px] border shrink-0 cursor-pointer transition-colors"
                style={{
                  borderColor: active ? "var(--accent-border)" : "var(--line)",
                  background: active ? "var(--accent-soft)" : "transparent",
                  color: active ? "var(--accent)" : "var(--text-muted)",
                }}
              >
                {cat.label}
              </button>
            );
          })}
        </div>

        <div className="text-[11px] leading-4" style={{ color: "var(--text-muted)" }}>
          Open VSX &amp; local .vsix (themes, snippets, languages, formatters &amp; JS plugins)
        </div>
      </div>

      {error && (
        <div
          className="m-2 p-2 rounded-md border text-[12px]"
          style={{
            borderColor: "var(--accent-border)",
            background: "var(--surface-card)",
            color: "var(--sem-warning)",
          }}
        >
          {error}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-2 space-y-4">
        {/* Extension Themes Switcher (compact dropdown) */}
        {themes.length > 0 && (
          <section className="space-y-1.5">
            <div className="px-1 text-[12px] font-medium flex items-center justify-between" style={{ color: "var(--text-muted)" }}>
              <span className="flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Plugin Themes ({themes.length})</span>
              </span>
              {activeThemeId && (
                <button
                  type="button"
                  onClick={() => onSelectTheme(null)}
                  className="text-[11px] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
            <StyledDropdown
              value={activeThemeId}
              placeholder="MCode Default"
              options={themes.map((t) => ({ id: t.id, label: t.label }))}
              onChange={onSelectTheme}
            />
          </section>
        )}

        {/* File Icon Themes Switcher (compact dropdown) */}
        {iconThemes.length > 0 && (
          <section className="space-y-1.5">
            <div className="px-1 text-[12px] font-medium flex items-center justify-between" style={{ color: "var(--text-muted)" }}>
              <span className="flex items-center gap-1.5">
                <Package className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>File Icon Themes ({iconThemes.length})</span>
              </span>
              {activeIconThemeId && (
                <button
                  type="button"
                  onClick={() => onSelectIconTheme(null)}
                  className="text-[11px] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
            <StyledDropdown
              value={activeIconThemeId}
              placeholder="Built-in File Icons"
              options={iconThemes.map((it) => ({ id: it.id, label: it.label }))}
              onChange={onSelectIconTheme}
            />
          </section>
        )}

        {/* Installed Plugins & Themes */}
        <section className="space-y-1">
          <div className="px-1 text-[12px] font-medium tabular-nums" style={{ color: "var(--text-muted)" }}>
            Installed Plugins &amp; Themes ({installed.length})
          </div>
          {installed.length === 0 ? (
            <div className="px-1 py-2 text-[12px]" style={{ color: "var(--text-muted)" }}>
              No plugins or themes installed yet
            </div>
          ) : (
            installed.map((ext) => {
              const displayName =
                (ext.manifest.displayName as string | undefined) ??
                (ext.manifest.name as string | undefined) ??
                ext.id;
              const version = (ext.manifest.version as string | undefined) ?? "0.0.0";
              const contribs = (ext.manifest.contributes as Record<string, unknown> | undefined) ?? {};
              const tags: string[] = [];
              const tCount = Array.isArray(contribs.themes) ? contribs.themes.length : 0;
              const iCount = Array.isArray(contribs.iconThemes) ? contribs.iconThemes.length : 0;
              const gCount = Array.isArray(contribs.grammars) ? contribs.grammars.length : 0;
              const cCount = Array.isArray(contribs.commands) ? contribs.commands.length : 0;
              if (tCount > 0) tags.push(`${tCount} ${tCount === 1 ? "theme" : "themes"}`);
              if (iCount > 0) tags.push(`${iCount} icons`);
              if (gCount > 0) tags.push(`${gCount} ${gCount === 1 ? "grammar" : "grammars"}`);
              if (cCount > 0) tags.push(`${cCount} cmds`);
              if (typeof ext.manifest.main === "string") tags.push("JS plugin");
              if (tags.length === 0) tags.push("plugin");
              return (
                <div
                  key={ext.id}
                  className="t3-card rounded-xl p-2.5 flex items-center justify-between gap-2"
                  style={{
                    background: "rgba(255, 255, 255, 0.03)",
                    boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.05)",
                  }}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Package className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} style={{ color: "var(--accent)" }} />
                      <span className="text-[12px] font-medium truncate">{displayName}</span>
                    </div>
                    <div className="text-[11px] mono-font truncate tabular-nums" style={{ color: "var(--text-muted)" }}>
                      {ext.id} · v{version} · {tags.join(" · ")}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUninstall(ext.id)}
                    title="Uninstall"
                    className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--hover)] transition-colors cursor-pointer shrink-0"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              );
            })
          )}
        </section>

        {/* Open VSX Marketplace Results */}
        <section className="space-y-1">
          <div className="px-1 text-[12px] font-medium" style={{ color: "var(--text-muted)" }}>
            {searching ? "Searching Plugin Store…" : "Plugin Store (Open VSX)"}
          </div>
          {visibleSearchResults.map((item) => {
            const isInstalled = installedIds.has(item.id);
            const isInstalling = installingId === item.id;
            const pct = isInstalling ? installProgress ?? 0 : 0;
            return (
              <div
                key={item.id}
                className="t3-card rounded-xl p-2.5 space-y-1.5"
                style={{
                  background: "rgba(255, 255, 255, 0.03)",
                  boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.05)",
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium truncate">{item.displayName}</div>
                    <div className="text-[11px] mono-font truncate tabular-nums" style={{ color: "var(--text-muted)" }}>
                      {item.namespace} · {formatDownloads(item.downloadCount)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isInstalled || isInstalling}
                    onClick={() => onInstallUrl(item)}
                    className="h-6 px-2.5 rounded-lg text-[11px] font-medium border flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-75 shrink-0 tabular-nums"
                    style={{
                      borderColor: isInstalled ? "var(--line)" : "var(--accent-border)",
                      background: isInstalled ? "transparent" : "var(--surface-elevated)",
                      color: isInstalled ? "var(--text-muted)" : "var(--text-primary)",
                    }}
                  >
                    <Download className="w-3 h-3" strokeWidth={1.5} />
                    <span>
                      {isInstalled ? "Installed" : isInstalling ? `${pct}%` : "Install"}
                    </span>
                  </button>
                </div>
                {isInstalling && (
                  <div className="h-1 w-full rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.08)" }}>
                    <div
                      className="h-full transition-all duration-150"
                      style={{ width: `${Math.max(4, pct)}%`, background: "var(--accent)" }}
                    />
                  </div>
                )}
                {item.description && (
                  <p className="text-[11px] line-clamp-2 leading-4" style={{ color: "var(--text-muted)" }}>
                    {item.description}
                  </p>
                )}
              </div>
            );
          })}
        </section>
      </div>
    </div>
  );
}
