import { useEffect, useState } from "react";
import { ExternalLink, FileCode2, Laptop, RefreshCw, Smartphone, Tablet } from "lucide-react";
import { isHtmlPreviewFile, useIdeStore } from "../store/useIdeStore";
import { ensurePreviewProxy, readTextFile } from "../types/tauri";

type ViewportSize = "desktop" | "tablet" | "mobile";

const QUICK_PORTS = [3000, 5173, 1420, 4321, 8080];

function resolveRelativeAssetPath(baseFilePath: string, relRef: string): string | null {
  const cleanRef = relRef.split("?")[0]?.split("#")[0]?.trim() ?? "";
  if (!cleanRef || /^(https?:|data:|blob:|\/\/)/i.test(cleanRef)) return null;
  const useBackslash = baseFilePath.includes("\\");
  const baseParts = baseFilePath.replace(/\\/g, "/").split("/");
  baseParts.pop(); // remove filename
  const relParts = cleanRef.replace(/\\/g, "/").replace(/^\/+/, "").split("/");
  for (const seg of relParts) {
    if (!seg || seg === ".") continue;
    if (seg === "..") baseParts.pop();
    else baseParts.push(seg);
  }
  const joined = baseParts.join("/");
  return useBackslash ? joined.replace(/\//g, "\\") : joined;
}

export function PreviewPane() {
  const detectedPreviewUrl = useIdeStore((s) => s.detectedPreviewUrl);
  const activeCenterTarget = useIdeStore((s) => s.activeCenterTarget);
  const openTabs = useIdeStore((s) => s.openTabs);
  const drafts = useIdeStore((s) => s.drafts);

  const activeHtmlTab =
    openTabs.find((t) => t.path === activeCenterTarget && isHtmlPreviewFile(t.name)) ??
    openTabs.find((t) => isHtmlPreviewFile(t.name)) ??
    null;
  const htmlContent = activeHtmlTab
    ? drafts[activeHtmlTab.path] ?? activeHtmlTab.savedContent
    : null;

  const activeIsHtml = openTabs.some(
    (t) => t.path === activeCenterTarget && isHtmlPreviewFile(t.name)
  );
  const initialUrl = detectedPreviewUrl ?? "http://localhost:5173";
  const [mode, setMode] = useState<"url" | "html">(
    activeHtmlTab && (activeIsHtml || !detectedPreviewUrl) ? "html" : "url"
  );
  const [urlInput, setUrlInput] = useState(
    detectedPreviewUrl ?? (activeHtmlTab ? "" : "http://localhost:5173")
  );
  const [activeUrl, setActiveUrl] = useState(initialUrl);
  const [proxiedUrl, setProxiedUrl] = useState(initialUrl);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [viewport, setViewport] = useState<ViewportSize>("desktop");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [inlinedHtml, setInlinedHtml] = useState<string | null>(htmlContent);

  useEffect(() => {
    if (mode !== "html" || htmlContent === null || !activeHtmlTab) {
      setInlinedHtml(htmlContent);
      return;
    }
    let cancelled = false;

    const loadAssetText = async (relRef: string): Promise<string | null> => {
      const targetPath = resolveRelativeAssetPath(activeHtmlTab.path, relRef);
      if (!targetPath) return null;
      if (drafts[targetPath] !== undefined) return drafts[targetPath];
      try {
        const res = await readTextFile(targetPath);
        return res.content;
      } catch {
        return null;
      }
    };

    const inlineAssets = async () => {
      let out = htmlContent;
      const linkMatches = [...out.matchAll(/<link\b[^>]*rel=["']?stylesheet["']?[^>]*>/gi)];
      for (const m of linkMatches) {
        const tag = m[0];
        const hrefMatch = tag.match(/href=["']([^"']+)["']/i);
        if (!hrefMatch) continue;
        const css = await loadAssetText(hrefMatch[1]);
        if (css !== null) {
          out = out.replace(tag, `<style data-href="${hrefMatch[1]}">\n${css}\n</style>`);
        }
      }

      const scriptMatches = [...out.matchAll(/<script\b[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi)];
      for (const m of scriptMatches) {
        const tag = m[0];
        const js = await loadAssetText(m[1]);
        if (js !== null) {
          out = out.replace(tag, `<script data-src="${m[1]}">\n${js}\n</script>`);
        }
      }

      if (!cancelled) {
        setInlinedHtml(out);
      }
    };

    void inlineAssets();
    return () => {
      cancelled = true;
    };
  }, [mode, htmlContent, activeHtmlTab?.path, drafts, reloadNonce]);

  useEffect(() => {
    if (detectedPreviewUrl) {
      setUrlInput(detectedPreviewUrl);
      setActiveUrl(detectedPreviewUrl);
      setMode("url");
    }
  }, [detectedPreviewUrl]);

  useEffect(() => {
    if (activeIsHtml && activeHtmlTab) {
      setMode("html");
    } else if (!detectedPreviewUrl && activeHtmlTab) {
      setMode("html");
    }
  }, [activeIsHtml, activeHtmlTab?.path, detectedPreviewUrl]);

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
      setMode("url");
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
        style={{ borderColor: "var(--line)" }}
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
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--hover)] transition-colors cursor-pointer"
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
              borderColor: "var(--line)",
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
          {activeHtmlTab && (
            <button
              type="button"
              onClick={() => setMode(mode === "html" ? "url" : "html")}
              title={`Live preview ${activeHtmlTab.name}`}
              className="h-6 px-2 rounded text-[12px] mono-font border flex items-center gap-1 transition-colors cursor-pointer"
              style={{
                borderColor: mode === "html" ? "var(--accent-border)" : "var(--line)",
                color: mode === "html" ? "var(--accent)" : "var(--text-muted)",
              }}
            >
              <FileCode2 className="w-3 h-3" strokeWidth={1.5} />
              <span>{activeHtmlTab.name}</span>
            </button>
          )}
          {QUICK_PORTS.map((port) => {
            const active = activeUrl === `http://localhost:${port}`;
            return (
              <button
                key={port}
                type="button"
                onClick={() => navigate(`http://localhost:${port}`)}
                className="h-6 px-2 rounded text-[12px] mono-font border transition-colors cursor-pointer"
                style={{
                  borderColor: active ? "var(--accent-border)" : "var(--line)",
                  color: active ? "var(--accent)" : "var(--text-muted)",
                }}
              >
                :{port}
              </button>
            );
          })}

          <div className="w-px h-4 mx-1" style={{ background: "var(--line)" }} />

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
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--hover)] transition-colors"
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
            borderColor: "var(--line)",
          }}
        >
          {mode === "html" && inlinedHtml !== null ? (
            <iframe
              key={`html-${activeHtmlTab?.path}-${reloadNonce}`}
              srcDoc={inlinedHtml}
              title="MCode HTML preview"
              sandbox="allow-scripts allow-forms allow-modals"
              className="w-full h-full border-0"
            />
          ) : (
            <iframe
              key={`${proxiedUrl}-${reloadNonce}`}
              src={proxiedUrl}
              title="MCode preview"
              sandbox="allow-scripts allow-forms allow-same-origin allow-modals"
              className="w-full h-full border-0"
            />
          )}
        </div>
      </div>
    </div>
  );
}
