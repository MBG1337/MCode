import { useEffect, useRef, useState } from "react";
import {
  Blocks,
  Files,
  GitBranch,
  PlayCircle,
  Search,
  Settings,
  UserCircle2,
} from "lucide-react";
import { commandRegistry } from "../../core/commands";
import { keybindingService } from "../../core/keybindings";
import { useLayoutStore, type PrimarySideBarView } from "../../core/layoutStore";
import { useIdeStore } from "../../store/useIdeStore";
import { MenuEntryList, type ContextMenuEntry } from "./ContextMenu";

export function ActivityBar() {
  const open = useLayoutStore((s) => s.primarySideBarOpen);
  const view = useLayoutStore((s) => s.primarySideBarView);
  const selectPrimaryView = useLayoutStore((s) => s.selectPrimaryView);
  const zenMode = useLayoutStore((s) => s.zenMode);
  const ecoMode = useIdeStore((s) => s.ecoMode);

  const changedCount = useIdeStore((s) => s.gitOverview.changedFiles.length);
  const installedExtCount = useIdeStore((s) => s.installedExtensions.length);
  const githubProfile = useIdeStore((s) => s.githubProfile);
  const signOutGithub = useIdeStore((s) => s.signOutGithub);

  const [menuOpen, setMenuOpen] = useState<"accounts" | "manage" | null>(null);
  const [, setKbTick] = useState(0);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => keybindingService.subscribe(() => setKbTick((t) => t + 1)), []);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (bottomRef.current && !bottomRef.current.contains(e.target as Node)) {
        setMenuOpen(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(null);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const kb = (id: string) => keybindingService.getDisplayBinding(id) || undefined;
  const run = (id: string) => () => commandRegistry.execute(id);

  const topItems: Array<{
    id: PrimarySideBarView;
    label: string;
    shortcut?: string;
    icon: typeof Files;
    badge?: number;
    tour?: string;
  }> = [
    { id: "explorer", label: "Explorer", shortcut: kb("workbench.view.explorer"), icon: Files, tour: "explorer-rail" },
    { id: "search", label: "Search", shortcut: kb("workbench.view.search"), icon: Search },
    { id: "scm", label: "Source Control", shortcut: kb("workbench.view.scm"), icon: GitBranch, badge: changedCount > 0 ? changedCount : undefined },
    { id: "debug", label: "Run and Debug", shortcut: kb("workbench.view.debug"), icon: PlayCircle },
    { id: "extensions", label: "Extensions", shortcut: kb("workbench.view.extensions"), icon: Blocks, badge: installedExtCount > 0 ? installedExtCount : undefined },
  ];

  const manageItems: ContextMenuEntry[] = [
    { kind: "item", label: "Command Palette…", shortcut: kb("workbench.action.showCommands"), onClick: run("workbench.action.showCommands") },
    { kind: "sep" },
    { kind: "item", label: "Settings", shortcut: kb("workbench.action.openSettings"), onClick: run("workbench.action.openSettings") },
    { kind: "item", label: "Keyboard Shortcuts", shortcut: kb("workbench.action.openGlobalKeybindings"), onClick: run("workbench.action.openGlobalKeybindings") },
    { kind: "item", label: "Extensions", shortcut: kb("workbench.view.extensions"), onClick: run("workbench.view.extensions") },
    { kind: "sep" },
    { kind: "item", label: "Color Theme", onClick: run("workbench.action.selectTheme") },
    { kind: "item", label: "Zen Mode", shortcut: kb("workbench.action.toggleZenMode"), checked: zenMode, onClick: run("workbench.action.toggleZenMode") },
    { kind: "item", label: "Power Saving Mode", checked: ecoMode, onClick: run("workbench.action.toggleEcoMode") },
    { kind: "sep" },
    { kind: "item", label: "Setup & VS Code Import", onClick: run("workbench.action.openSetup") },
    { kind: "item", label: "Check for Updates…", onClick: run("workbench.action.checkUpdates") },
  ];

  const accountsItems: ContextMenuEntry[] = githubProfile
    ? [
        { kind: "item", label: `Signed in as @${githubProfile.login}`, disabled: true },
        { kind: "sep" },
        { kind: "item", label: "GitHub Settings", onClick: () => { useLayoutStore.getState().setSettingsCategory("github"); commandRegistry.execute("workbench.action.openSettings"); } },
        { kind: "item", label: "Sign Out", danger: true, onClick: () => void signOutGithub() },
      ]
    : [
        { kind: "item", label: "Not signed in to GitHub", disabled: true },
        { kind: "sep" },
        { kind: "item", label: "Sign in with GitHub…", onClick: () => { useLayoutStore.getState().setSettingsCategory("github"); commandRegistry.execute("workbench.action.openSettings"); } },
      ];

  return (
    <nav
      aria-label="Activity Bar"
      data-tour="activity"
      className="glass-activitybar w-[48px] shrink-0 h-full border-r flex flex-col items-center justify-between select-none z-20"
    >
      {/* Top primary view icons */}
      <div className="flex flex-col items-center w-full gap-1 pt-2">
        {topItems.map((item) => {
          const Icon = item.icon;
          const active = open && view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-tour={item.tour}
              onClick={() => {
                selectPrimaryView(item.id);
                useIdeStore.getState().setLeftBarOpen(useLayoutStore.getState().primarySideBarOpen);
                useIdeStore.getState().setLeftBarTab(
                  item.id === "scm" ? "git" : item.id === "debug" ? "explorer" : item.id
                );
              }}
              title={item.shortcut ? `${item.label} (${item.shortcut})` : item.label}
              aria-label={item.label}
              aria-pressed={active}
              className="relative w-[36px] h-[36px] rounded-[10px] flex items-center justify-center cursor-pointer transition-colors hover:text-[var(--text-primary)]"
              style={{
                color: active ? "var(--accent)" : "var(--text-secondary)",
                backgroundColor: active ? "var(--accent-soft)" : undefined,
              }}
            >
              <Icon className="w-[20px] h-[20px]" strokeWidth={1.7} />
              {item.badge !== undefined && (
                <span
                  className="absolute bottom-0 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full text-[9.5px] font-semibold leading-[16px] text-center tabular-nums"
                  style={{
                    background: "var(--accent)",
                    color: "var(--accent-fg)",
                  }}
                >
                  {item.badge > 99 ? "99+" : item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Bottom Accounts & Manage (Gear) */}
      <div ref={bottomRef} className="relative flex flex-col items-center w-full pb-1">
        <button
          type="button"
          onClick={() => setMenuOpen(menuOpen === "accounts" ? null : "accounts")}
          title={githubProfile ? `Accounts (@${githubProfile.login})` : "Accounts"}
          aria-label="Accounts"
          className="relative w-[36px] h-[36px] rounded-[10px] flex items-center justify-center cursor-pointer transition-colors hover:text-[var(--text-primary)]"
          style={{
            color: menuOpen === "accounts" ? "var(--text-primary)" : "var(--text-muted)",
          }}
        >
          {githubProfile?.avatarUrl ? (
            <img
              src={githubProfile.avatarUrl}
              alt={githubProfile.login}
              className="w-[20px] h-[20px] rounded-full border"
              style={{ borderColor: "var(--border-strong)" }}
            />
          ) : (
            <UserCircle2 className="w-[20px] h-[20px]" strokeWidth={1.7} />
          )}
        </button>

        <button
          type="button"
          onClick={() => setMenuOpen(menuOpen === "manage" ? null : "manage")}
          title={`Manage (${kb("workbench.action.openSettings") ?? "Ctrl+,"})`}
          aria-label="Manage"
          className="relative w-[36px] h-[36px] rounded-[10px] flex items-center justify-center cursor-pointer transition-colors hover:text-[var(--text-primary)]"
          style={{
            color: menuOpen === "manage" ? "var(--text-primary)" : "var(--text-muted)",
          }}
        >
          <Settings className="w-[20px] h-[20px]" strokeWidth={1.7} />
        </button>

        {menuOpen && (
          <div
            className="glass-overlay vscode-menu-enter fixed left-[50px] bottom-[8px] min-w-[235px] rounded-[6px] py-1 z-[90]"
          >
            <MenuEntryList
              items={menuOpen === "accounts" ? accountsItems : manageItems}
              onClose={() => setMenuOpen(null)}
            />
          </div>
        )}
      </div>
    </nav>
  );
}
