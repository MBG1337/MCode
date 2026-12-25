import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Cpu, Download, FolderUp, Package, Palette, Plus, Power, RefreshCw, Search, Trash2, X } from "lucide-react";
import { importVscodeExtensions, listVscodeExtensions } from "../types/tauri";
import type { ExtensionHostStatus, ExtensionStoreConfig, InstalledExtension, OpenVsxItem, VsCodeExtensionCandidate } from "../types/workspace";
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
  hostStatus?: ExtensionHostStatus | null;
  stores?: ExtensionStoreConfig[];
  activeStoreId?: string;
  onRestartHost?: () => void;
  onToggleEnabled?: (id: string, enabled: boolean) => void;
  onSelectStore?: (storeId: string) => void;
  onAddStore?: (name: string, apiUrl: string) => void;
  onSearch: (query: string, category?: string) => void;
  onInstallUrl: (item: OpenVsxItem) => void;
  onInstallLocalVsix: () => void;
  onUninstall: (id: string) => void;
  onSelectTheme: (themeId: string | null) => void;
  onSelectIconTheme: (iconThemeId: string | null) => void;
  onReloadPlugins?: () => void;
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
            borderColor: "var(--border-strong)",
            background: "var(--bg-overlay-solid)",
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
  hostStatus,
  stores,
  activeStoreId,
  onRestartHost,
  onToggleEnabled,
  onSelectStore,
  onAddStore,
  onSearch,
  onInstallUrl,
  onInstallLocalVsix,
  onUninstall,
  onSelectTheme,
  onSelectIconTheme,
  onReloadPlugins,
}: ExtensionsPanelProps) {
  const [page, setPage] = useState("Store");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [showHostLogs, setShowHostLogs] = useState(false);
  const [addingStore, setAddingStore] = useState(false);
  const [newStoreName, setNewStoreName] = useState("");
  const [newStoreUrl, setNewStoreUrl] = useState("");
  const [vscOpen, setVscOpen] = useState(false);
  const [vscLoading, setVscLoading] = useState(false);
  const [vscImporting, setVscImporting] = useState(false);
  const [vscCandidates, setVscCandidates] = useState<VsCodeExtensionCandidate[]>([]);
  const [vscSelected, setVscSelected] = useState<Set<string>>(new Set());
  const [vscStatus, setVscStatus] = useState<string | null>(null);
  const installedIds = new Set(installed.map((e) => e.id));
  const visibleSearchResults = searchResults.filter((item) => !isBlockedProprietaryExtension(item));

  const openVscImport = async () => {
    setVscOpen(true);
    setVscLoading(true);
    setVscStatus(null);
    try {
      const list = await listVscodeExtensions();
      setVscCandidates(list);
      const defaults = new Set(
        list.filter((c) => !c.blocked && !c.alreadyInstalled).map((c) => c.id)
      );
      setVscSelected(defaults);
      if (list.length === 0) {
        setVscStatus("No VS Code extensions found on this machine.");
      }
    } catch (err) {
      setVscStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setVscLoading(false);
    }
  };

  const runVscImport = async () => {
    const ids = Array.from(vscSelected);
    if (ids.length === 0) return;
    setVscImporting(true);
    setVscStatus(null);
    try {
      const res = await importVscodeExtensions(ids);
      const parts = [`Imported ${res.imported.length}`];
      if (res.skipped.length > 0) parts.push(`${res.skipped.length} skipped`);
      if (res.failed.length > 0) parts.push(`${res.failed.length} failed`);
      setVscStatus(parts.join(" · "));
      onReloadPlugins?.();
      const updated = await listVscodeExtensions();
      setVscCandidates(updated);
      setVscSelected(new Set());
    } catch (err) {
      setVscStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setVscImporting(false);
    }
  };

  return (
    <div className="plugin-library flex-1 min-h-0 flex flex-col overflow-y-auto">
      <div className="store-tabs" role="group" aria-label="Extension sections">
        {["Store", "Installed", "Manage"].map(label => (
          <button key={label} aria-pressed={page === label} onClick={() => setPage(label)}>
            {label}{label === "Installed" && installed.length ? ' ' + installed.length : ''}
          </button>
        ))}
      </div>
      {page === "Manage" && (
      <div className="px-2 py-1.5 border-b space-y-1.5 shrink-0" style={{ borderColor: "var(--line)", background: "rgba(255,255,255,0.015)" }}>
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <button
            type="button"
            onClick={() => setShowHostLogs((v) => !v)}
            className="flex items-center gap-1.5 min-w-0 cursor-pointer hover:text-[var(--text-primary)]"
            style={{ color: "var(--text-muted)" }}
            title="Show Extension Host status & logs"
          >
            <Cpu className="w-3 h-3 shrink-0" style={{ color: hostStatus?.state === "ready" ? "var(--sem-positive)" : hostStatus?.state === "crashed" ? "var(--sem-negative)" : "var(--text-muted)" }} />
            <span className="truncate">
              {hostStatus?.runtime ? `${hostStatus.runtime.toUpperCase()} · ` : ""}
              {hostStatus?.activeExtensions.length ?? 0} active
            </span>
          </button>
          {onRestartHost && (
            <button
              type="button"
              onClick={onRestartHost}
              title="Restart Extension Host"
              className="h-7 px-2 rounded-lg border text-[12px] hover:bg-[var(--hover)] cursor-pointer shrink-0"
              style={{ borderColor: "var(--line)", color: "var(--text-muted)" }}
            >
              Restart
            </button>
          )}
        </div>
        <p className="text-xs text-[var(--text-secondary)]">{hostStatus?.pendingExtensions.length ?? 0} on demand · {hostStatus?.declarativeCount ?? 0} without runtime</p>
        {showHostLogs && (
          <div
            className="max-h-24 overflow-y-auto rounded-lg border p-1.5 mono-font text-[10px] space-y-0.5 whitespace-pre-wrap"
            style={{ borderColor: "var(--line)", background: "var(--surface-base)", color: "var(--text-muted)" }}
          >
            {(hostStatus?.logs ?? []).length === 0 ? (
              <span>Host is idle (zero JS spawned until an extension activates).</span>
            ) : (
              (hostStatus?.logs ?? []).slice(-18).map((line, i) => <div key={i}>{line}</div>)
            )}
          </div>
        )}
        {stores && stores.length > 0 && onSelectStore && (
          <div className="flex items-center gap-1">
            <div className="flex-1 min-w-0">
              <StyledDropdown
                value={activeStoreId === "all" ? null : activeStoreId ?? null}
                placeholder="All Stores (Open VSX)"
                options={stores.map((s) => ({ id: s.id, label: s.name }))}
                onChange={(id) => {
                  onSelectStore(id ?? "all");
                  onSearch(query, category);
                }}
              />
            </div>
            {onAddStore && (
              <button
                type="button"
                onClick={() => setAddingStore((v) => !v)}
                title="Add Open VSX-compatible store"
                className="w-8 h-8 rounded-xl border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer shrink-0"
                style={{ borderColor: "var(--line)", color: "var(--text-muted)" }}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
        {addingStore && onAddStore && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newStoreName.trim() || !newStoreUrl.trim()) return;
              onAddStore(newStoreName.trim(), newStoreUrl.trim());
              setNewStoreName("");
              setNewStoreUrl("");
              setAddingStore(false);
            }}
            className="space-y-1 pt-1"
          >
            <input
              value={newStoreName}
              onChange={(e) => setNewStoreName(e.target.value)}
              placeholder="Store name"
              className="w-full h-7 px-2 rounded-lg border bg-transparent text-[11px] outline-none"
              style={{ borderColor: "var(--line)" }}
            />
            <input
              value={newStoreUrl}
              onChange={(e) => setNewStoreUrl(e.target.value)}
              placeholder="https://open-vsx.org/api"
              className="w-full h-7 px-2 rounded-lg border bg-transparent text-[11px] mono-font outline-none"
              style={{ borderColor: "var(--line)" }}
            />
            <button
              type="submit"
              className="w-full h-7 rounded-lg text-[11px] font-medium cursor-pointer"
              style={{ background: "var(--accent)", color: "#fff" }}
            >
              Add Store
            </button>
          </form>
        )}
      </div>

      )}
      {page === "Store" && (
      <div className="p-2 border-b space-y-2 shrink-0" style={{ borderColor: "var(--line)" }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSearch(query, category);
          }}
          className="flex items-center gap-2"
        >
          <div
            className="flex-1 min-w-0 h-8 flex items-center gap-2 px-2.5 rounded-lg border"
            style={{
              borderColor: "var(--line)",
              background: "rgba(255, 255, 255, 0.035)",
            }}
          >
            <Search className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} style={{ color: "var(--text-muted)" }} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search extensions"
              className="w-full min-w-0 bg-transparent outline-none text-[12px]"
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

        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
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
                  color: active ? "var(--accent)" : "var(--text-secondary)",
                }}
              >
                {cat.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="text-[11px] leading-4 truncate" style={{ color: "var(--text-muted)" }}>
            Local extensions
          </div>
          <button
            type="button"
            onClick={() => (vscOpen ? setVscOpen(false) : void openVscImport())}
            className="h-6 px-2 rounded-lg text-[10.5px] font-medium border shrink-0 cursor-pointer hover:bg-[var(--hover)] transition-colors"
            style={{
              borderColor: vscOpen ? "var(--accent-border)" : "var(--line)",
              background: vscOpen ? "var(--accent-soft)" : "rgba(255, 255, 255, 0.03)",
              color: vscOpen ? "var(--accent)" : "var(--text-primary)",
            }}
          >
            Import from VS Code
          </button>
        </div>

        {vscOpen && (
          <div
            className="rounded-xl border p-2 space-y-2"
            style={{ borderColor: "var(--line)", background: "var(--surface-base)" }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium" style={{ color: "var(--text-primary)" }}>
                VS Code Extensions
              </span>
              <button
                type="button"
                onClick={() => setVscOpen(false)}
                className="w-5 h-5 rounded flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
                style={{ color: "var(--text-muted)" }}
                title="Close"
              >
                <X className="w-3 h-3" />
              </button>
            </div>

            {vscLoading ? (
              <div className="text-[11px] py-1" style={{ color: "var(--text-muted)" }}>
                Scanning ~/.vscode/extensions…
              </div>
            ) : vscCandidates.length > 0 ? (
              <div className="max-h-44 overflow-y-auto space-y-1 pr-0.5">
                {vscCandidates.map((cand) => {
                  const checked = vscSelected.has(cand.id);
                  return (
                    <label
                      key={cand.id}
                      title={cand.blockedReason ?? cand.description ?? cand.id}
                      className={`flex items-start gap-2 p-1.5 rounded-lg border text-[11px] ${
                        cand.blocked ? "opacity-55 cursor-not-allowed" : "cursor-pointer hover:bg-[var(--hover)]"
                      }`}
                      style={{
                        borderColor: checked ? "var(--accent-border)" : "var(--line)",
                        background: checked ? "var(--accent-soft)" : "transparent",
                      }}
                    >
                      <input
                        type="checkbox"
                        disabled={cand.blocked || vscImporting}
                        checked={checked}
                        onChange={() => {
                          setVscSelected((prev) => {
                            const next = new Set(prev);
                            if (next.has(cand.id)) next.delete(cand.id);
                            else next.add(cand.id);
                            return next;
                          });
                        }}
                        className="mt-0.5 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="truncate font-medium" style={{ color: "var(--text-primary)" }}>
                            {cand.displayName}
                          </span>
                          {cand.blocked ? (
                            <span className="text-[9.5px] px-1 py-0.5 rounded shrink-0" style={{ background: "rgba(229,149,75,0.16)", color: "var(--sem-warning)" }}>
                              Unsupported
                            </span>
                          ) : cand.alreadyInstalled ? (
                            <span className="text-[9.5px] px-1 py-0.5 rounded shrink-0" style={{ background: "rgba(76,195,138,0.16)", color: "var(--sem-positive)" }}>
                              Installed
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[10px] truncate" style={{ color: "var(--text-muted)" }}>
                          v{cand.version} · {cand.blocked ? cand.blockedReason : cand.summary}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            ) : null}

            {vscStatus && (
              <div className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                {vscStatus}
              </div>
            )}

            {vscCandidates.some((c) => !c.blocked) && (
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  disabled={vscImporting || vscSelected.size === 0}
                  onClick={() => void runVscImport()}
                  className="h-6 px-2.5 rounded-lg text-[11px] font-medium cursor-pointer disabled:opacity-45"
                  style={{ background: "var(--accent)", color: "#fff" }}
                >
                  {vscImporting ? "Importing…" : `Import selected (${vscSelected.size})`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      )}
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

      <div key={page} className="p-2.5 space-y-4">
        {/* Extension Themes Switcher (compact dropdown) */}
        {page === "Manage" && themes.length > 0 && (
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
        {page === "Manage" && iconThemes.length > 0 && (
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

        {page === "Installed" && (
        <section className="space-y-1">
          <div className="px-1 text-[12px] font-medium tabular-nums" style={{ color: "var(--text-muted)" }}>
            Your extensions
          </div>
          {installed.length === 0 ? (
            <div className="px-1 py-2 text-[12px]" style={{ color: "var(--text-muted)" }}>
              No plugins or themes installed yet
            </div>
          ) : (
            installed.map((ext) => {
              const displayName =
                ext.displayName ??
                (ext.manifest.displayName as string | undefined) ??
                (ext.manifest.name as string | undefined) ??
                ext.id;
              const version = ext.version ?? (ext.manifest.version as string | undefined) ?? "0.0.0";
              const isEnabled = ext.enabled !== false;
              const isActive = hostStatus?.activeExtensions.includes(ext.id) ?? false;
              const contribs = (ext.manifest.contributes as Record<string, unknown> | undefined) ?? {};
              const tags: string[] = [];
              const s = ext.summary;
              const tCount = s?.themes ?? (Array.isArray(contribs.themes) ? contribs.themes.length : 0);
              const iCount = s?.iconThemes ?? (Array.isArray(contribs.iconThemes) ? contribs.iconThemes.length : 0);
              const gCount = s?.grammars ?? (Array.isArray(contribs.grammars) ? contribs.grammars.length : 0);
              const lCount = s?.languages ?? (Array.isArray(contribs.languages) ? contribs.languages.length : 0);
              const cCount = s?.commands ?? (Array.isArray(contribs.commands) ? contribs.commands.length : 0);
              const dCount = s?.debuggers ?? (Array.isArray(contribs.debuggers) ? contribs.debuggers.length : 0);
              const vCount = s?.views ?? 0;
              if (tCount > 0) tags.push(`${tCount} ${tCount === 1 ? "theme" : "themes"}`);
              if (iCount > 0) tags.push(`${iCount} icons`);
              if (gCount > 0) tags.push(`${gCount} ${gCount === 1 ? "grammar" : "grammars"}`);
              if (lCount > 0) tags.push(`${lCount} langs`);
              if (cCount > 0) tags.push(`${cCount} cmds`);
              if (dCount > 0) tags.push(`${dCount} debug`);
              if (vCount > 0) tags.push(`${vCount} views`);
              if (ext.hasCode || typeof ext.manifest.main === "string") {
                tags.push(isActive ? "active" : isEnabled ? "lazy JS" : "disabled");
              } else {
                tags.push("declarative");
              }
              return (
                <div
                  key={ext.id}
                  className="extension-row flex items-center justify-between gap-2"
                  style={{
                    opacity: isEnabled ? 1 : 0.55,
                  }}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Package className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} style={{ color: isActive ? "var(--sem-positive)" : "var(--accent)" }} />
                      <span className="text-[12px] font-medium truncate">{displayName}</span>
                    </div>
                    <div className="text-[11px] mono-font truncate tabular-nums" style={{ color: "var(--text-muted)" }}>
                      {ext.id} · v{version} · {tags.join(" · ")}
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    {onToggleEnabled && (
                      <button
                        type="button"
                        onClick={() => onToggleEnabled(ext.id, !isEnabled)}
                        title={isEnabled ? "Disable extension" : "Enable extension"}
                        className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--hover)] transition-colors cursor-pointer"
                        style={{ color: isEnabled ? "var(--sem-positive)" : "var(--text-muted)" }}
                      >
                        <Power className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onUninstall(ext.id)}
                      title="Uninstall"
                      className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--hover)] transition-colors cursor-pointer"
                      style={{ color: "var(--text-muted)" }}
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </section>

        )}
        {page === "Store" && (
        <section className="space-y-1">
          <div className="px-1 text-[12px] font-medium" style={{ color: "var(--text-muted)" }}>
            {searching ? "Searching Plugin Store…" : query ? "Search results" : "Discover extensions"}
          </div>
          {!searching && !error && visibleSearchResults.length === 0 && <p className="text-xs p-2">No extensions found. Try a different search.</p>}
          {visibleSearchResults.map((item) => {
            const isInstalled = installedIds.has(item.id);
            const isInstalling = installingId === item.id;
            const pct = isInstalling ? installProgress ?? 0 : 0;
            return (
              <div
                key={item.id}
                className="extension-row space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold truncate" title={item.displayName}>{item.displayName}</div>
                    <div className="text-[11px] mono-font truncate tabular-nums" style={{ color: "var(--text-muted)" }}>
                      {item.namespace} · {formatDownloads(item.downloadCount)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isInstalled || isInstalling}
                    onClick={() => onInstallUrl(item)}
                    className="h-6 px-2.5 rounded-full text-[11.5px] font-semibold border flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-75 shrink-0 tabular-nums"
                    style={{
                      borderColor: isInstalled ? "var(--line)" : "var(--accent-border)",
                      background: isInstalled ? "transparent" : "var(--accent-soft)",
                      color: isInstalled ? "var(--text-secondary)" : "var(--accent)",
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
                      className="h-full transition-[width] duration-150"
                      style={{ width: `${Math.max(4, pct)}%`, background: "var(--accent)" }}
                    />
                  </div>
                )}
                {item.description && (
                  <p className="text-[12px] line-clamp-2 leading-[17px]" style={{ color: "var(--text-secondary)" }}>
                    {item.description}
                  </p>
                )}
              </div>
            );
          })}
        </section>
        )}
      </div>
    </div>
  );
}
