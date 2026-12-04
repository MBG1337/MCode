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
import { spring } from "../lib/motion";
import { useIdeStore } from "../store/useIdeStore";
import { MCodeLogo } from "./MCodeLogo";
import { Card } from "./ui/card";
import { Button } from "./ui/button";

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.06, delayChildren: 0.02 },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 14, filter: "blur(6px)" },
  visible: {
    opacity: 1,
    y: 0,
    filter: "blur(0px)",
    transition: spring.smooth,
  },
};

export function WelcomeScreen() {
  const projects = useIdeStore((s) => s.projects);
  const activeProjectId = useIdeStore((s) => s.activeProjectId);
  const recentProjects = useIdeStore((s) => s.recentProjects);
  const githubProfile = useIdeStore((s) => s.githubProfile);
  const keybindings = useIdeStore((s) => s.keybindings);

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
    <div className="h-full w-full relative overflow-y-auto flex items-center justify-center p-8 select-none">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(46% 44% at 50% 22%, rgba(var(--accent-rgb), 0.12), transparent 72%)",
        }}
      />

      <motion.div
        variants={containerVariants}
        initial="hidden"
        animate="visible"
        className="relative z-10 w-full max-w-[680px] space-y-6"
      >
        <motion.div variants={itemVariants} className="text-center space-y-3">
          <div className="flex justify-center pb-1">
            <div
              className="w-14 h-14 rounded-2xl flex items-center justify-center border"
              style={{
                background: "var(--surface-card)",
                borderColor: "var(--line)",
                boxShadow: "var(--shadow-raised)",
              }}
            >
              <MCodeLogo size={30} />
            </div>
          </div>
          <h1
            className="font-display text-[27px] font-semibold leading-tight"
            style={{ color: "var(--text-primary)" }}
          >
            {headline}
          </h1>
          <p className="text-[13px] max-w-md mx-auto leading-6" style={{ color: "var(--text-muted)" }}>
            {activeProject
              ? `Working in ${activeProject.name} — pick a file from the sidebar or press ${keybindings.commandPalette}.`
              : "Open a project folder to get started."}
          </p>
        </motion.div>

        <motion.div variants={itemVariants}>
          <Card className="relative overflow-hidden p-6 sm:p-7 space-y-6">
            <span
              aria-hidden
              className="absolute inset-x-6 top-0 h-px"
              style={{
                background:
                  "linear-gradient(90deg, transparent, color-mix(in srgb, var(--accent) 55%, transparent), transparent)",
              }}
            />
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
                <div
                  className="flex items-center gap-2 px-3 h-9 rounded-lg border shrink-0"
                  style={{ borderColor: "var(--line)", background: "var(--hover)" }}
                >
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
                    className="pressable p-1 rounded-md hover:bg-[var(--pressed)] cursor-pointer"
                    style={{ color: "var(--text-muted)" }}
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
                transition={spring.smooth}
                className="pt-4 border-t space-y-2.5 overflow-hidden"
                style={{ borderColor: "var(--line)" }}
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
                    className="flex-1 h-8 px-2.5 rounded-lg text-[12px] mono-font border outline-none select-text focus:border-[var(--accent-border)]"
                    style={{
                      borderColor: "var(--line)",
                      background: "var(--region-recessed)",
                      color: "var(--text-primary)",
                    }}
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

            {!activeProject && recentProjects.length > 0 && (
              <div className="pt-4 border-t space-y-2" style={{ borderColor: "var(--line)" }}>
                <div className="text-[11.5px] font-medium" style={{ color: "var(--text-muted)" }}>
                  Recent workspaces
                </div>
                <div className="grid grid-cols-1 gap-0.5">
                  {recentProjects.slice(0, 4).map((rp) => (
                    <motion.button
                      key={rp.path}
                      whileHover={{ x: 2 }}
                      whileTap={{ scale: 0.995 }}
                      transition={spring.snappy}
                      type="button"
                      onClick={() => void openWorkspaceFolder(rp.path)}
                      className="w-full h-9 px-2.5 rounded-lg flex items-center justify-between gap-2 text-[12px] hover:bg-[var(--hover)] cursor-pointer text-left"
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

        <motion.div
          variants={itemVariants}
          className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[12px]"
          style={{ color: "var(--text-muted)" }}
        >
          {[
            {
              label: "Palette",
              keycap: keybindings.commandPalette,
              icon: <Sparkle size={14} weight="duotone" className="shrink-0" style={{ color: "var(--accent)" }} />,
              onClick: () => setPaletteOpen(true),
            },
            {
              label: "AI Panel",
              keycap: keybindings.toggleAi,
              icon: <Sparkle size={14} weight="duotone" className="shrink-0" style={{ color: "var(--accent)" }} />,
              onClick: () => setRightAiOpen(true),
            },
            {
              label: "Terminal",
              keycap: keybindings.toggleTerminal,
              icon: <TerminalWindow size={14} weight="duotone" className="shrink-0" />,
              onClick: () => setBottomOpen(true),
            },
          ].map((item) => (
            <motion.button
              key={item.label}
              type="button"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.985 }}
              transition={spring.snappy}
              onClick={item.onClick}
              className="t3-card h-11 px-3 flex items-center justify-between gap-2 cursor-pointer whitespace-nowrap"
            >
              <span className="flex items-center gap-1.5">
                {item.icon}
                <span>{item.label}</span>
              </span>
              <kbd className="keycap shrink-0">{item.keycap}</kbd>
            </motion.button>
          ))}
        </motion.div>
      </motion.div>
    </div>
  );
}
