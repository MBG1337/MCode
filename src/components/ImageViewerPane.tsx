import { useEffect, useState } from "react";
import {
  Grid,
  Image as ImageIcon,
  Maximize2,
  RefreshCw,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { readBinaryFile } from "../types/tauri";

interface ImageViewerPaneProps {
  filePath: string;
  fileName: string;
}

function getImageMime(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".ico")) return "image/x-icon";
  if (lower.endsWith(".bmp")) return "image/bmp";
  if (lower.endsWith(".avif")) return "image/avif";
  if (lower.endsWith(".tif") || lower.endsWith(".tiff")) return "image/tiff";
  return "application/octet-stream";
}

export function ImageViewerPane({ filePath, fileName }: ImageViewerPaneProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [bytes, setBytes] = useState(0);
  const [dimensions, setDimensions] = useState<{ w: number; h: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [rotation, setRotation] = useState(0);
  const [checkerboard, setCheckerboard] = useState(true);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;

    setLoading(true);
    setError(null);
    setDimensions(null);

    void readBinaryFile(filePath)
      .then((data) => {
        if (cancelled) return;
        const blob = new Blob(
          [data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer],
          { type: getImageMime(fileName) }
        );
        const reader = new FileReader();
        reader.onload = () => {
          if (cancelled) return;
          if (typeof reader.result === "string") {
            setBytes(data.byteLength);
            setObjectUrl(reader.result);
            setLoading(false);
          }
        };
        reader.onerror = () => {
          if (cancelled) return;
          createdUrl = URL.createObjectURL(blob);
          setBytes(data.byteLength);
          setObjectUrl(createdUrl);
          setLoading(false);
        };
        reader.readAsDataURL(blob);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [filePath, fileName, reloadNonce]);

  const zoomPercent = zoom === "fit" ? "Fit" : `${Math.round(zoom * 100)}%`;

  const stepZoom = (delta: number) => {
    setZoom((prev) => {
      const base = prev === "fit" ? 1 : prev;
      return Math.min(8, Math.max(0.1, Number((base + delta).toFixed(2))));
    });
  };

  return (
    <div className="h-full w-full flex flex-col overflow-hidden">
      {/* Toolbar */}
      <div
        className="h-10 px-3 border-b flex items-center justify-between gap-2 shrink-0 text-[12px]"
        style={{ borderColor: "var(--line)" }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <ImageIcon className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
          <span className="font-medium truncate" style={{ color: "var(--text-primary)" }}>
            {fileName}
          </span>
          {(dimensions || bytes > 0) && (
            <span className="hidden sm:inline mono-font text-[11px]" style={{ color: "var(--text-muted)" }}>
              {dimensions ? `· ${dimensions.w} × ${dimensions.h}` : ""}
              {bytes > 0 ? ` · ${(bytes / 1024).toFixed(1)} KB` : ""}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => stepZoom(-0.25)}
            title="Zoom out"
            className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
            style={{ borderColor: "var(--line)", color: "var(--text-muted)" }}
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(zoom === "fit" ? 1 : "fit")}
            title="Toggle Fit / 100%"
            className="h-7 px-2 rounded-md border mono-font text-[11px] hover:bg-[var(--hover)] cursor-pointer"
            style={{ borderColor: "var(--line)", color: "var(--text-primary)" }}
          >
            {zoomPercent}
          </button>
          <button
            type="button"
            onClick={() => stepZoom(0.25)}
            title="Zoom in"
            className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
            style={{ borderColor: "var(--line)", color: "var(--text-muted)" }}
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom("fit")}
            title="Fit to view"
            className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
            style={{
              borderColor: zoom === "fit" ? "var(--accent-border)" : "var(--line)",
              color: zoom === "fit" ? "var(--accent)" : "var(--text-muted)",
            }}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            title="Rotate 90°"
            className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
            style={{ borderColor: "var(--line)", color: "var(--text-muted)" }}
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setCheckerboard((v) => !v)}
            title="Toggle transparency grid"
            className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
            style={{
              borderColor: checkerboard ? "var(--accent-border)" : "var(--line)",
              color: checkerboard ? "var(--accent)" : "var(--text-muted)",
            }}
          >
            <Grid className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            title="Reload image"
            className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
            style={{ borderColor: "var(--line)", color: "var(--text-muted)" }}
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Viewport */}
      <div
        onWheel={(e) => {
          if (e.ctrlKey || zoom !== "fit") {
            e.preventDefault();
            stepZoom(e.deltaY < 0 ? 0.15 : -0.15);
          }
        }}
        className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-6"
        style={
          checkerboard
            ? {
                backgroundImage:
                  "linear-gradient(45deg, rgba(255,255,255,0.035) 25%, transparent 25%), linear-gradient(-45deg, rgba(255,255,255,0.035) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(255,255,255,0.035) 75%), linear-gradient(-45deg, transparent 75%, rgba(255,255,255,0.035) 75%)",
                backgroundSize: "20px 20px",
                backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0px",
              }
            : undefined
        }
      >
        {loading && (
          <div className="text-[12px]" style={{ color: "var(--text-muted)" }}>
            Loading image…
          </div>
        )}
        {error && (
          <div
            className="max-w-md p-4 rounded-xl border text-[12px]"
            style={{
              borderColor: "var(--line)",
              background: "var(--surface-card)",
              color: "#f87171",
            }}
          >
            {error}
          </div>
        )}
        {!loading && !error && objectUrl && (
          <img
            src={objectUrl}
            alt={fileName}
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth || img.naturalHeight) {
                setDimensions({ w: img.naturalWidth, h: img.naturalHeight });
              }
            }}
            style={{
              maxWidth: zoom === "fit" ? "100%" : "none",
              maxHeight: zoom === "fit" ? "100%" : "none",
              width: zoom === "fit" ? "auto" : dimensions ? `${dimensions.w * zoom}px` : "auto",
              height: zoom === "fit" ? "auto" : dimensions ? `${dimensions.h * zoom}px` : "auto",
              transform: `rotate(${rotation}deg)`,
              transition: "transform 150ms ease",
              borderRadius: "6px",
              boxShadow: "0 16px 48px rgba(0, 0, 0, 0.45)",
            }}
          />
        )}
      </div>
    </div>
  );
}
