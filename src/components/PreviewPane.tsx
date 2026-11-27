import { useEffect, useState } from "react";
import { ExternalLink, Laptop, RefreshCw, Smartphone, Tablet } from "lucide-react";
import { ensurePreviewProxy } from "../types/tauri";

type ViewportSize = "desktop" | "tablet" | "mobile";

const QUICK_PORTS = [3000, 5173, 1420, 4321, 8080];

export function PreviewPane() {
  const [urlInput, setUrlInput] = useState("http://localhost:5173");
  const [activeUrl, setActiveUrl] = useState("http://localhost:5173");
  const [proxiedUrl, setProxiedUrl] = useState("http://localhost:5173");
  const [urlError, setUrlError] = useState<string | null>(null);
  const [viewport, setViewport] = useState<ViewportSize>("desktop");
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const parsed = new URL(activeUrl);
        const targetPort = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
        if (parsed.protocol === "http:" && targetPort > 0) {
          const proxyPort = await ensurePreviewProxy(targetPort);
          if (!cancelled && proxyPort) {
            setProxiedUrl(
              `http://127.0.0.1:${proxyPort}${parsed.pathname}${parsed.search}${parsed.hash}`
            );
            return;
          }
        }
      } catch {
        // Fallback to activeUrl below.
      }
      if (!cancelled) {
        setProxiedUrl(activeUrl);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeUrl]);

  const navigate = (nextUrl: string) => {
    const normalized =
      nextUrl.startsWith("http://") || nextUrl.startsWith("https://")
        ? nextUrl
        : `http://${nextUrl}`;
    try {
      const parsed = new URL(normalized);
      const isLocal =
        parsed.hostname === "localhost" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "::1";
      if (!isLocal || !["http:", "https:"].includes(parsed.protocol)) {
        setUrlError("Preview is restricted to localhost / 127.0.0.1.");
        return;
      }
      setUrlError(null);
      setUrlInput(parsed.toString());
      setActiveUrl(parsed.toString());
      setReloadNonce((n) => n + 1);
    } catch {
      setUrlError("Enter a valid localhost URL.");
    }
  };

  const frameWidth =
    viewport === "mobile" ? "390px" : viewport === "tablet" ? "768px" : "100%";

  return (
    <div className="h-full flex flex-col">
      <div
        className="px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2"
        style={{ borderColor: "var(--glass-border)" }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            navigate(urlInput);
          }}
          className="flex items-center gap-2 flex-1 min-w-52"
        >
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-white/8 transition-colors cursor-pointer"
            title="Reload preview"
            style={{ color: "var(--text-muted)" }}
          >
            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
          <input
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="http://localhost:5173"
            className="flex-1 h-7 px-2 rounded-md text-[12px] mono-font border outline-none select-text"
            style={{
              borderColor: "var(--glass-border)",
              background: "var(--surface-card)",
              color: "var(--text-primary)",
            }}
          />
          <button
            type="submit"
            className="h-7 px-3 rounded-md text-[12px] font-medium transition-colors cursor-pointer"
            style={{ background: "var(--surface-elevated)", color: "var(--text-primary)" }}
          >
            Open
          </button>
        </form>

        <div className="flex items-center gap-1 flex-wrap">
          {QUICK_PORTS.map((port) => {
            const active = activeUrl === `http://localhost:${port}`;
            return (
              <button
                key={port}
                type="button"
                onClick={() => navigate(`http://localhost:${port}`)}
                className="h-6 px-2 rounded text-[12px] mono-font border transition-colors cursor-pointer"
                style={{
                  borderColor: active ? "var(--accent-border)" : "var(--glass-border)",
                  color: active ? "var(--accent)" : "var(--text-muted)",
                }}
              >
                :{port}
              </button>
            );
          })}

          <div className="w-px h-4 mx-1" style={{ background: "var(--glass-border)" }} />

          <button
            type="button"
            onClick={() => setViewport("desktop")}
            title="Desktop"
            className="w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer"
            style={{ color: viewport === "desktop" ? "var(--accent)" : "var(--text-muted)" }}
          >
            <Laptop className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={() => setViewport("tablet")}
            title="Tablet"
            className="w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer"
            style={{ color: viewport === "tablet" ? "var(--accent)" : "var(--text-muted)" }}
          >
            <Tablet className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={() => setViewport("mobile")}
            title="Mobile"
            className="w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer"
            style={{ color: viewport === "mobile" ? "var(--accent)" : "var(--text-muted)" }}
          >
            <Smartphone className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
          <a
            href={activeUrl}
            target="_blank"
            rel="noreferrer"
            title="Open in browser"
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-white/8 transition-colors"
            style={{ color: "var(--text-muted)" }}
          >
            <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
          </a>
        </div>
      </div>

      <div className="flex-1 min-h-0 p-3 flex flex-col items-center justify-center overflow-auto gap-2">
        {urlError && (
          <div className="text-[12px]" style={{ color: "var(--sem-warning)" }}>
            {urlError}
          </div>
        )}
        <div
          className="h-full rounded-lg overflow-hidden border bg-white"
          style={{
            width: frameWidth,
            maxWidth: "100%",
            borderColor: "var(--glass-border)",
          }}
        >
          <iframe
            key={`${proxiedUrl}-${reloadNonce}`}
            src={proxiedUrl}
            title="MCode preview"
            sandbox="allow-scripts allow-forms allow-same-origin allow-modals"
            className="w-full h-full border-0"
          />
        </div>
      </div>
    </div>
  );
}
