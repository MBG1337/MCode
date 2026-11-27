import { motion } from "framer-motion";
import {
  Files,
  GearSix,
  GitBranch,
  Globe,
  MagnifyingGlass,
  Palette,
  Sparkle,
  TerminalWindow,
} from "@phosphor-icons/react";
import { useIdeStore } from "../store/useIdeStore";

export type LeftSidebarTab = "explorer" | "search" | "git" | "extensions";

export function ActivityBar() {
  const leftBarOpen = useIdeStore((s) => s.leftBarOpen);
  const leftBarTab = useIdeStore((s) => s.leftBarTab);
  const rightAiOpen = useIdeStore((s) => s.rightAiOpen);
  const previewOpen = useIdeStore(
    (s) => s.previewTabOpen && s.activeCenterTarget === "special:preview"
  );
  const bottomOpen = useIdeStore((s) => s.bottomOpen);
  const changedCount = useIdeStore((s) => s.gitOverview.changedFiles.length);
  const installedExtCount = useIdeStore((s) => s.installedExtensions.length);
  const lintCount = useIdeStore((s) => s.diagnostics.length);

  const selectLeftTab = useIdeStore((s) => s.selectLeftTab);
  const setRightAiOpen = useIdeStore((s) => s.setRightAiOpen);
  const openPreviewInCenter = useIdeStore((s) => s.openPreviewInCenter);
  const setBottomOpen = useIdeStore((s) => s.setBottomOpen);
  const setAppearanceOpen = useIdeStore((s) => s.setAppearanceOpen);

  return (
    <nav
      aria-label="Activity Bar"
      className="w-12 shrink-0 h-full border-r flex flex-col items-center justify-between py-2"
      style={{
        background: "var(--surface-shell)",
        borderColor: "var(--glass-border)",
      }}
    >
      <div className="flex flex-col items-center gap-1 w-full">
        <RailBtn
          active={leftBarOpen && leftBarTab === "explorer"}
          onClick={() => selectLeftTab("explorer")}
          title="Explorer (Ctrl+B)"
          railId="left-rail"
        >
          <Files size={18} weight={leftBarOpen && leftBarTab === "explorer" ? "duotone" : "regular"} />
        </RailBtn>

        <RailBtn
          active={leftBarOpen && leftBarTab === "search"}
          onClick={() => selectLeftTab("search")}
          title="Search workspace (Ctrl+Shift+F)"
          railId="left-rail"
        >
          <MagnifyingGlass size={18} weight={leftBarOpen && leftBarTab === "search" ? "duotone" : "regular"} />
        </RailBtn>

        <RailBtn
          active={leftBarOpen && leftBarTab === "git"}
          onClick={() => selectLeftTab("git")}
          title="Source Control & Git"
          badge={changedCount > 0 ? changedCount : undefined}
          railId="left-rail"
        >
          <GitBranch size={18} weight={leftBarOpen && leftBarTab === "git" ? "duotone" : "regular"} />
        </RailBtn>

        <RailBtn
          active={leftBarOpen && leftBarTab === "extensions"}
          onClick={() => selectLeftTab("extensions")}
          title="VS Code Themes (Open VSX)"
          badge={installedExtCount > 0 ? installedExtCount : undefined}
          railId="left-rail"
        >
          <Palette size={18} weight={leftBarOpen && leftBarTab === "extensions" ? "duotone" : "regular"} />
        </RailBtn>

        <RailBtn
          active={previewOpen}
          onClick={openPreviewInCenter}
          title="App Preview"
        >
          <Globe size={18} weight={previewOpen ? "duotone" : "regular"} />
        </RailBtn>

        <RailBtn
          active={bottomOpen}
          onClick={() => setBottomOpen(!bottomOpen)}
          title="Terminal & ESLint (Ctrl+`)"
          badge={lintCount > 0 ? lintCount : undefined}
          dotColor={lintCount > 0 && !bottomOpen ? "var(--sem-warning)" : undefined}
        >
          <TerminalWindow size={18} weight={bottomOpen ? "duotone" : "regular"} />
        </RailBtn>

        <RailBtn
          active={rightAiOpen}
          onClick={() => setRightAiOpen(!rightAiOpen)}
          title="AI Agent Panel (Ctrl+L)"
        >
          <Sparkle size={18} weight={rightAiOpen ? "duotone" : "regular"} />
        </RailBtn>
      </div>

      <div className="flex flex-col items-center gap-1 w-full">
        <RailBtn
          active={false}
          onClick={() => setAppearanceOpen(true)}
          title="Settings (Ctrl+Alt+A)"
        >
          <GearSix size={18} weight="regular" />
        </RailBtn>
      </div>
    </nav>
  );
}

function RailBtn({
  active,
  onClick,
  title,
  badge,
  dotColor,
  railId,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  badge?: number;
  dotColor?: string;
  railId?: string;
  children: React.ReactNode;
}) {
  return (
    <motion.button
      type="button"
      whileHover={{ scale: 1.06 }}
      whileTap={{ scale: 0.92 }}
      onClick={onClick}
      title={title}
      className="relative w-full h-10 flex items-center justify-center transition-colors cursor-pointer hover:bg-white/4"
      style={{
        color: active ? "var(--text-primary)" : "var(--text-muted)",
      }}
    >
      {active && (
        <motion.span
          layoutId={railId ? `indicator-${railId}` : undefined}
          transition={{ type: "spring", stiffness: 520, damping: 36 }}
          className="absolute left-0 top-2 bottom-2 w-0.5 rounded-r"
          style={{ background: "var(--accent)" }}
        />
      )}
      {children}
      {dotColor && (
        <span
          className="absolute top-2 right-3 w-1.5 h-1.5 rounded-full"
          style={{ background: dotColor }}
        />
      )}
      {badge !== undefined && (
        <span
          className="absolute bottom-1 right-2 px-1 rounded text-[10px] leading-4 mono-font tabular-nums"
          style={{
            background: "var(--surface-elevated)",
            border: "1px solid var(--glass-border)",
            color: "var(--text-primary)",
          }}
        >
          {badge}
        </span>
      )}
    </motion.button>
  );
}
