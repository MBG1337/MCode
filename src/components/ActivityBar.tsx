import { motion } from "framer-motion";
import {
  Files,
  GearSix,
  GitBranch,
  Globe,
  MagnifyingGlass,
  PuzzlePiece,
  Sparkle,
  TerminalWindow,
} from "@phosphor-icons/react";
import { spring } from "../lib/motion";
import { isHtmlPreviewFile, useIdeStore } from "../store/useIdeStore";

export type LeftSidebarTab = "explorer" | "search" | "git" | "extensions";

export function ActivityBar() {
  const leftBarOpen = useIdeStore((s) => s.leftBarOpen);
  const leftBarTab = useIdeStore((s) => s.leftBarTab);
  const rightAiOpen = useIdeStore((s) => s.rightAiOpen);
  const previewOpen = useIdeStore(
    (s) => s.previewTabOpen && s.activeCenterTarget === "special:preview"
  );
  const previewTabOpen = useIdeStore((s) => s.previewTabOpen);
  const detectedPreviewUrl = useIdeStore((s) => s.detectedPreviewUrl);
  const activeCenterTarget = useIdeStore((s) => s.activeCenterTarget);
  const showPreviewBtn =
    previewTabOpen ||
    Boolean(detectedPreviewUrl) ||
    isHtmlPreviewFile(activeCenterTarget);
  const bottomOpen = useIdeStore((s) => s.bottomOpen);
  const changedCount = useIdeStore((s) => s.gitOverview.changedFiles.length);
  const installedExtCount = useIdeStore((s) => s.installedExtensions.length);
  const lintCount = useIdeStore((s) => s.diagnostics.length);
  const keybindings = useIdeStore((s) => s.keybindings);

  const selectLeftTab = useIdeStore((s) => s.selectLeftTab);
  const setRightAiOpen = useIdeStore((s) => s.setRightAiOpen);
  const openPreviewInCenter = useIdeStore((s) => s.openPreviewInCenter);
  const setBottomOpen = useIdeStore((s) => s.setBottomOpen);
  const setAppearanceOpen = useIdeStore((s) => s.setAppearanceOpen);

  return (
    <nav
      aria-label="Activity Bar"
      data-tour="activity"
      className="w-[52px] shrink-0 h-full mcode-region-recessed border-r flex flex-col items-center justify-between py-2.5"
      style={{ borderColor: "var(--line)" }}
    >
      <div className="flex flex-col items-center gap-0.5 w-full px-2">
        <RailBtn
          active={leftBarOpen && leftBarTab === "explorer"}
          onClick={() => selectLeftTab("explorer")}
          title={`Explorer (${keybindings.toggleExplorer})`}
          railId="left-rail"
          tourId="explorer-rail"
        >
          <Files size={18} weight={leftBarOpen && leftBarTab === "explorer" ? "duotone" : "regular"} />
        </RailBtn>

        <RailBtn
          active={leftBarOpen && leftBarTab === "search"}
          onClick={() => selectLeftTab("search")}
          title={`Search workspace (${keybindings.searchWorkspace})`}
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
          title="Plugin Store (Open VSX)"
          badge={installedExtCount > 0 ? installedExtCount : undefined}
          railId="left-rail"
        >
          <PuzzlePiece size={18} weight={leftBarOpen && leftBarTab === "extensions" ? "duotone" : "regular"} />
        </RailBtn>

        {showPreviewBtn && (
          <RailBtn
            active={previewOpen}
            onClick={openPreviewInCenter}
            title="App Preview"
          >
            <Globe size={18} weight={previewOpen ? "duotone" : "regular"} />
          </RailBtn>
        )}

        <RailBtn
          active={bottomOpen}
          onClick={() => setBottomOpen(!bottomOpen)}
          title={`Terminal & ESLint (${keybindings.toggleTerminal})`}
          tourId="terminal-rail"
          badge={lintCount > 0 ? lintCount : undefined}
          dotColor={lintCount > 0 && !bottomOpen ? "var(--sem-warning)" : undefined}
        >
          <TerminalWindow size={18} weight={bottomOpen ? "duotone" : "regular"} />
        </RailBtn>

        <RailBtn
          active={rightAiOpen}
          onClick={() => setRightAiOpen(!rightAiOpen)}
          title={`AI Agent Panel (${keybindings.toggleAi})`}
          tourId="ai-rail"
        >
          <Sparkle size={18} weight={rightAiOpen ? "duotone" : "regular"} />
        </RailBtn>
      </div>

      <div className="flex flex-col items-center gap-0.5 w-full px-2">
        <div className="h-px w-6 mb-1" style={{ background: "var(--line)" }} />
        <RailBtn
          active={false}
          onClick={() => setAppearanceOpen(true)}
          title={`Settings (${keybindings.openSettings})`}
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
  tourId,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  badge?: number;
  dotColor?: string;
  railId?: string;
  tourId?: string;
  children: React.ReactNode;
}) {
  return (
    <motion.button
      type="button"
      data-tour={tourId}
      whileTap={{ scale: 0.92 }}
      onClick={onClick}
      title={title}
      aria-label={title}
      className="pressable relative w-9 h-9 rounded-[10px] flex items-center justify-center cursor-pointer hover:bg-[var(--hover)]"
      style={{
        color: active ? "var(--accent)" : "var(--text-muted)",
      }}
    >
      {active && (
        <motion.span
          layoutId={railId ? `indicator-${railId}` : undefined}
          transition={spring.snappy}
          className="absolute inset-0 rounded-[10px]"
          style={{
            background: "var(--accent-soft)",
            boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--accent) 28%, transparent)",
          }}
        />
      )}
      <span className="relative z-10 flex items-center justify-center">{children}</span>
      {dotColor && (
        <span
          className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full"
          style={{ background: dotColor, boxShadow: "0 0 0 2px var(--region-recessed)" }}
        />
      )}
      {badge !== undefined && (
        <span
          className="absolute -bottom-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] leading-[15px] text-center mono-font tabular-nums"
          style={{
            background: "var(--surface-elevated)",
            boxShadow: "inset 0 0 0 1px var(--line), 0 1px 2px rgba(0,0,0,.3)",
            color: "var(--text-secondary)",
          }}
        >
          {badge}
        </span>
      )}
    </motion.button>
  );
}
