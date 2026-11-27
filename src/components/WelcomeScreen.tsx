import { useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowRight,
  FolderOpen,
  GithubLogo,
  SignOut,
  SlidersHorizontal,
  Sparkle,
  TerminalWindow,
} from "@phosphor-icons/react";
import { useIdeStore } from "../store/useIdeStore";
import { MCodeLogo } from "./MCodeLogo";
import { Card } from "./ui/card";
import { Button } from "./ui/button";

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.06, delayChildren: 0.04 },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 10 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] as const },
  },
};

export function WelcomeScreen() {
  const projects = useIdeStore((s) => s.projects);
  const activeProjectId = useIdeStore((s) => s.activeProjectId);
  const recentProjects = useIdeStore((s) => s.recentProjects);
  const githubProfile = useIdeStore((s) => s.githubProfile);

  const addProject = useIdeStore((s) => s.addProject);
  const openWorkspaceFolder = useIdeStore((s) => s.openWorkspaceFolder);
  const setSetupOpen = useIdeStore((s) => s.setSetupOpen);
  const setPaletteOpen = useIdeStore((s) => s.setPaletteOpen);
  const setBottomOpen = useIdeStore((s) => s.setBottomOpen);
  const setRightAiOpen = useIdeStore((s) => s.setRightAiOpen);
  const loadGithubProfile = useIdeStore((s) => s.loadGithubProfile);
  const signInGithubToken = useIdeStore((s) => s.signInGithubToken);
  const signOutGithub = useIdeStore((s) => s.signOutGithub);

  const [ghOpen, setGhOpen] = useState(false);
  const [ghToken, setGhToken] = useState("");
  const [ghBusy, setGhBusy] = useState(false);
  const [ghError, setGhError] = useState<string | null>(null);

  const activeProject =
    projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;

  const hour = new Date().getHours();
  const timeGreeting =
    hour >= 5 && hour < 12
      ? "Good morning"
      : hour >= 12 && hour < 17
      ? "Good afternoon"
      : hour >= 17 && hour < 22
      ? "Good evening"
      : "Welcome back";
  const githubDisplay = githubProfile
    ? githubProfile.name?.split(" ")[0] || githubProfile.login
    : null;
  const headline = githubDisplay ? `${timeGreeting}, ${githubDisplay}.` : `${timeGreeting}.`;

  const handleTokenLogin = async () => {
    if (!ghToken.trim()) return;
    setGhBusy(true);
    setGhError(null);
    try {
      await signInGithubToken(ghToken);
      setGhToken("");
      setGhOpen(false);
    } catch (err) {
      setGhError(err instanceof Error ? err.message : String(err));
    } finally {
      setGhBusy(false);
    }
  };

  const handleDetectCli = async () => {
    setGhBusy(true);
    setGhError(null);
    try {
      await loadGithubProfile();
      if (!useIdeStore.getState().githubProfile) {
        setGhError("No active `gh` CLI session found — paste a GitHub token below.");
      } else {
        setGhOpen(false);
      }
    } finally {
      setGhBusy(false);
    }
  };

  return (
    <div className="h-full w-full relative overflow-y-auto flex items-center justify-center p-6 select-none">
      <motion.div
        variants={containerVariants}
        initial="hidden"
        animate="visible"
        className="relative z-10 w-full max-w-2xl space-y-5"
      >
        {/* Minimalist Developer Mark & Title */}
        <motion.div variants={itemVariants} className="text-center space-y-2">
          <div className="flex justify-center pb-1">
            <MCodeLogo size={34} />
          </div>
          <h1
            className="text-[22px] font-semibold tracking-tight"
            style={{ color: "var(--text-primary)" }}
          >
            {headline}
          </h1>
          <p className="text-[13px] max-w-md mx-auto" style={{ color: "var(--text-muted)" }}>
            {activeProject
              ? `Working in ${activeProject.name} — pick a file from the sidebar or press Ctrl+P.`
              : "Open a project folder to get started."}
          </p>
        </motion.div>

        {/* Primary Action Card */}
        <motion.div variants={itemVariants}>
          <Card className="p-6 space-y-5">
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <Button size="lg" className="whitespace-nowrap shrink-0" onClick={() => void addProject()}>
                  <FolderOpen size={16} weight="duotone" className="shrink-0" />
                  <span>Open Folder</span>
                </Button>
                <Button variant="secondary" size="lg" className="whitespace-nowrap shrink-0" onClick={() => setSetupOpen(true)}>
                  <SlidersHorizontal size={16} weight="regular" className="shrink-0" />
                  <span>Setup &amp; VS Code Import</span>
                </Button>
              </div>

              {githubProfile ? (
                <div className="flex items-center gap-2 px-3 h-9 rounded-lg border border-[var(--glass-border)] bg-[var(--surface-base)] shrink-0">
                  {githubProfile.avatarUrl && (
                    <img
                      src={githubProfile.avatarUrl}
                      alt={githubProfile.login}
                      className="w-5 h-5 rounded-full"
                    />
                  )}
                  <span className="text-[12px] font-medium whitespace-nowrap">@{githubProfile.login}</span>
                  <button
                    type="button"
                    onClick={() => void signOutGithub()}
                    title="Sign out of GitHub"
                    className="p-1 rounded hover:bg-white/10 text-[var(--text-muted)] cursor-pointer"
                  >
                    <SignOut size={14} weight="regular" />
                  </button>
                </div>
              ) : (
                <Button
                  variant="secondary"
                  size="lg"
                  className="whitespace-nowrap shrink-0"
                  onClick={() => {
                    setGhOpen((v) => !v);
                    setGhError(null);
                  }}
                >
                  <GithubLogo size={16} weight="duotone" className="shrink-0" />
                  <span>Sign in with GitHub</span>
                </Button>
              )}
            </div>

            {ghOpen && !githubProfile && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                className="pt-3 border-t border-[var(--glass-border)] space-y-2.5 overflow-hidden"
              >
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span style={{ color: "var(--text-muted)" }}>
                    Use your `gh` CLI login or paste a personal access token.
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleDetectCli()}
                    disabled={ghBusy}
                  >
                    Detect `gh` CLI
                  </Button>
                </div>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={ghToken}
                    onChange={(e) => setGhToken(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleTokenLogin();
                    }}
                    placeholder="ghp_... (GitHub Personal Access Token)"
                    className="flex-1 h-8 px-2.5 rounded-md text-[12px] mono-font border border-[var(--glass-border)] bg-[var(--surface-base)] outline-none select-text"
                    style={{ color: "var(--text-primary)" }}
                  />
                  <Button onClick={() => void handleTokenLogin()} disabled={ghBusy || !ghToken.trim()}>
                    {ghBusy ? "Verifying…" : "Connect"}
                  </Button>
                </div>
                {ghError && (
                  <div className="text-[12px]" style={{ color: "var(--sem-warning)" }}>
                    {ghError}
                  </div>
                )}
              </motion.div>
            )}

            {/* Recent Workspaces */}
            {!activeProject && recentProjects.length > 0 && (
              <div className="pt-3 border-t border-[var(--glass-border)] space-y-1.5">
                <div className="text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>
                  Recent workspaces
                </div>
                <div className="grid grid-cols-1 gap-1">
                  {recentProjects.slice(0, 4).map((rp) => (
                    <motion.button
                      key={rp.path}
                      whileHover={{ x: 2 }}
                      whileTap={{ scale: 0.99 }}
                      type="button"
                      onClick={() => void openWorkspaceFolder(rp.path)}
                      className="w-full h-8 px-2.5 rounded-md flex items-center justify-between gap-2 text-[12px] hover:bg-white/6 cursor-pointer text-left transition-colors"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <FolderOpen size={14} weight="duotone" className="shrink-0" style={{ color: "var(--text-muted)" }} />
                        <span className="truncate font-medium" style={{ color: "var(--text-primary)" }}>
                          {rp.name}
                        </span>
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        <span className="mono-font text-[11px] truncate max-w-48" style={{ color: "var(--text-muted)" }}>
                          {rp.path}
                        </span>
                        <ArrowRight size={12} weight="bold" style={{ color: "var(--text-muted)" }} />
                      </span>
                    </motion.button>
                  ))}
                </div>
              </div>
            )}
          </Card>
        </motion.div>

        {/* Quick Shortcuts Row */}
        <motion.div
          variants={itemVariants}
          className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[12px]"
          style={{ color: "var(--text-muted)" }}
        >
          <motion.button
            type="button"
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setPaletteOpen(true)}
            className="t3-card h-10 px-3 flex items-center justify-between gap-2 hover:bg-white/5 cursor-pointer whitespace-nowrap"
          >
            <span>Palette</span>
            <kbd className="keycap shrink-0">Ctrl+P</kbd>
          </motion.button>
          <motion.button
            type="button"
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setRightAiOpen(true)}
            className="t3-card h-10 px-3 flex items-center justify-between gap-2 hover:bg-white/5 cursor-pointer whitespace-nowrap"
          >
            <span className="flex items-center gap-1.5">
              <Sparkle size={14} weight="duotone" className="shrink-0" />
              <span>AI Panel</span>
            </span>
            <kbd className="keycap shrink-0">Ctrl+L</kbd>
          </motion.button>
          <motion.button
            type="button"
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setBottomOpen(true)}
            className="t3-card h-10 px-3 flex items-center justify-between gap-2 hover:bg-white/5 cursor-pointer whitespace-nowrap"
          >
            <span className="flex items-center gap-1.5">
              <TerminalWindow size={14} weight="duotone" className="shrink-0" />
              <span>Terminal</span>
            </span>
            <kbd className="keycap shrink-0">Ctrl+`</kbd>
          </motion.button>
        </motion.div>
      </motion.div>
    </div>
  );
}
