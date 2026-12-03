import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { AlertTriangle, Wand2, X } from "lucide-react";
import { buildTerminalErrorPrompt } from "../lib/aiContext";
import { useAiStore } from "../store/useAiStore";
import { useIdeStore } from "../store/useIdeStore";
import {
  isTauriRuntime,
  listenPtyError,
  listenPtyOutput,
  resizePty,
  spawnPty,
  writePty,
} from "../types/tauri";
import type { PtyErrorEvent } from "../types/workspace";

interface TerminalTabProps {
  tabId: string;
  cwd: string;
  active: boolean;
  isLightTheme: boolean;
  accentColor: string;
  queuedCommand?: string | null;
  onConsumeQueuedCommand?: () => void;
  onPtySpawned: (tabId: string, ptyId: string) => void;
}

export function TerminalTab({
  tabId,
  cwd,
  active,
  isLightTheme,
  accentColor,
  queuedCommand,
  onConsumeQueuedCommand,
  onPtySpawned,
}: TerminalTabProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const ptyIdRef = useRef<string | null>(null);
  const [terminalError, setTerminalError] = useState<PtyErrorEvent | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new Terminal({
      cursorBlink: true,
      allowTransparency: false,
      scrollback: 1500,
      fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
      fontSize: 13,
      theme: {
        background: isLightTheme ? "#fafafa" : "#0d1017",
        foreground: isLightTheme ? "#0f172a" : "#f1f5f9",
        cursor: accentColor,
        selectionBackground: "rgba(56, 189, 248, 0.25)",
      },
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(el);
    fitAddon.fit();

    termRef.current = term;
    fitRef.current = fitAddon;

    if (!isTauriRuntime()) {
      term.writeln("\x1b[36mMCode PTY Preview\x1b[0m — Run via `pnpm tauri dev` for live shell PTY.");
      return () => {
        term.dispose();
      };
    }

    let unlistenOut: (() => void) | null = null;
    let unlistenErr: (() => void) | null = null;
    let disposed = false;

    const init = async () => {
      unlistenOut = await listenPtyOutput(({ id, data }) => {
        if (id === ptyIdRef.current) {
          term.write(data);
          // Detect localhost / 127.0.0.1 / 0.0.0.0 dev server URLs (with or without http://)
          const clean = data.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
          const match = clean.match(
            /(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})(?:\/[^\s"'<>)\]]*)?/i
          );
          if (match) {
            let normalized = match[0]
              .replace("://0.0.0.0:", "://localhost:")
              .replace("://[::1]:", "://localhost:");
            if (!/^https?:\/\//i.test(normalized)) {
              normalized = `http://${normalized.replace(/^0\.0\.0\.0:/, "localhost:")}`;
            }
            const cur = useIdeStore.getState().detectedPreviewUrl;
            if (cur !== normalized) {
              useIdeStore.getState().setDetectedPreviewUrl(normalized);
            }
          }
        }
      });

      unlistenErr = await listenPtyError((payload) => {
        if (payload.id === ptyIdRef.current) {
          setTerminalError(payload);
        }
      });

      const id = await spawnPty(cwd, undefined, term.cols || 100, term.rows || 24);
      if (disposed) return;
      ptyIdRef.current = id;
      onPtySpawned(tabId, id);

      term.onData((data) => {
        if (ptyIdRef.current) {
          void writePty(ptyIdRef.current, data);
        }
      });
    };

    void init();

    const observer = new ResizeObserver(() => {
      fitAddon.fit();
      if (ptyIdRef.current) {
        void resizePty(ptyIdRef.current, term.cols, term.rows);
      }
    });
    observer.observe(el);

    return () => {
      disposed = true;
      observer.disconnect();
      if (unlistenOut) unlistenOut();
      if (unlistenErr) unlistenErr();
      term.dispose();
    };
  }, [cwd]);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = {
        background: isLightTheme ? "#fafafa" : "#0d1017",
        foreground: isLightTheme ? "#0f172a" : "#f1f5f9",
        cursor: accentColor,
        selectionBackground: "rgba(56, 189, 248, 0.25)",
      };
    }
  }, [isLightTheme, accentColor]);

  useEffect(() => {
    if (active && fitRef.current) {
      fitRef.current.fit();
      if (ptyIdRef.current && termRef.current) {
        void resizePty(ptyIdRef.current, termRef.current.cols, termRef.current.rows);
      }
    }
  }, [active]);

  useEffect(() => {
    if (active && queuedCommand && ptyIdRef.current) {
      void writePty(ptyIdRef.current, queuedCommand);
      onConsumeQueuedCommand?.();
    }
  }, [active, queuedCommand, onConsumeQueuedCommand]);

  return (
    <div
      className="w-full h-full relative"
      style={{ display: active ? "block" : "none" }}
    >
      <div ref={containerRef} className="w-full h-full select-text" />

      {terminalError && (
        <div
          className="absolute bottom-2 right-3 z-20 flex items-center gap-2 px-2.5 py-1.5 rounded-md border text-[12px] max-w-md"
          style={{
            background: "var(--surface-card)",
            borderColor: "var(--line)",
          }}
        >
          <AlertTriangle
            className="w-3.5 h-3.5 shrink-0"
            strokeWidth={1.5}
            style={{ color: "var(--sem-warning)" }}
          />
          <span className="truncate mono-font text-[11px]" style={{ color: "var(--text-secondary)" }}>
            {terminalError.errorLine}
          </span>
          <button
            type="button"
            onClick={() => {
              const prompt = buildTerminalErrorPrompt({
                errorLine: terminalError.errorLine,
                exitCode: terminalError.exitCode,
                recentLines: terminalError.recentLines,
              });
              useAiStore.getState().triggerAskAi(prompt);
              setTerminalError(null);
            }}
            className="h-6 px-2 rounded flex items-center gap-1 text-[11px] font-medium shrink-0 cursor-pointer"
            style={{
              background: "var(--accent-soft)",
              color: "var(--accent)",
              border: "1px solid var(--accent-border)",
            }}
          >
            <Wand2 className="w-3 h-3" strokeWidth={1.5} />
            <span>Ask AI</span>
          </button>
          <button
            type="button"
            onClick={() => setTerminalError(null)}
            className="p-0.5 rounded hover:bg-[var(--hover)] cursor-pointer shrink-0"
            style={{ color: "var(--text-muted)" }}
            title="Dismiss"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
        </div>
      )}
    </div>
  );
}
