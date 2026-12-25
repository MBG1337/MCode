import { useEffect, useState } from "react";
import {
  Braces,
  File,
  FileCode2,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileText,
  FileType,
  Folder,
  FolderOpen,
  Settings,
  Terminal,
} from "lucide-react";
import { resolveIconDataUrl, type LoadedIconTheme } from "../../vscode/cmPluginBridge";

interface FileIconProps {
  name: string;
  isDir?: boolean;
  isOpen?: boolean;
  iconTheme?: LoadedIconTheme | null;
  size?: number;
  className?: string;
}

function getExtensionBadge(name: string): { label?: string; color: string; kind: "code" | "json" | "text" | "image" | "config" | "shell" | "data" | "css" | "plain" } {
  const lower = name.toLowerCase();
  if (lower === "package.json" || lower === "tsconfig.json" || lower === "cargo.toml" || lower.endsWith(".config.ts") || lower.endsWith(".config.js") || lower.endsWith(".config.mjs")) {
    return { color: "#cbcb41", kind: "config" };
  }
  if (lower === "dockerfile" || lower.startsWith("dockerfile.") || lower === ".env" || lower.startsWith(".env.")) {
    return { color: "#519aba", kind: "config" };
  }
  if (lower.endsWith(".tsx")) return { color: "#3178c6", kind: "code" };
  if (lower.endsWith(".ts") || lower.endsWith(".mts") || lower.endsWith(".cts")) return { color: "#3178c6", kind: "code" };
  if (lower.endsWith(".jsx")) return { color: "#61dafb", kind: "code" };
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) return { color: "#f1e05a", kind: "code" };
  if (lower.endsWith(".rs")) return { color: "#dea584", kind: "code" };
  if (lower.endsWith(".py") || lower.endsWith(".pyw")) return { color: "#3776ab", kind: "code" };
  if (lower.endsWith(".go")) return { color: "#00add8", kind: "code" };
  if (lower.endsWith(".html") || lower.endsWith(".htm") || lower.endsWith(".astro")) return { color: "#e34c26", kind: "code" };
  if (lower.endsWith(".css")) return { color: "#563d7c", kind: "css" };
  if (lower.endsWith(".scss") || lower.endsWith(".sass")) return { color: "#c6538c", kind: "css" };
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return { color: "#cbcb41", kind: "json" };
  if (lower.endsWith(".md") || lower.endsWith(".mdx")) return { color: "#519aba", kind: "text" };
  if (lower.endsWith(".yml") || lower.endsWith(".yaml") || lower.endsWith(".toml")) return { color: "#cb171e", kind: "config" };
  if (lower.endsWith(".sh") || lower.endsWith(".ps1") || lower.endsWith(".bat") || lower.endsWith(".cmd")) return { color: "#89e051", kind: "shell" };
  if (lower.endsWith(".svg") || lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".webp") || lower.endsWith(".gif") || lower.endsWith(".ico")) {
    return { color: "#a074c4", kind: "image" };
  }
  if (lower.endsWith(".sql") || lower.endsWith(".csv")) return { color: "#e38c00", kind: "data" };
  if (lower.endsWith(".java")) return { color: "#b07219", kind: "code" };
  if (lower.endsWith(".cpp") || lower.endsWith(".cc") || lower.endsWith(".c") || lower.endsWith(".h") || lower.endsWith(".hpp")) {
    return { color: "#519aba", kind: "code" };
  }
  if (lower.endsWith(".php")) return { color: "#8892bf", kind: "code" };
  if (lower.endsWith(".xml")) return { color: "#e37933", kind: "code" };
  if (lower.endsWith(".txt") || lower.endsWith(".log") || lower === "license") return { color: "#8b949e", kind: "text" };
  if (lower.startsWith(".git")) return { color: "#f14c4c", kind: "config" };
  return { color: "var(--text-muted)", kind: "plain" };
}

export function FileIcon({
  name,
  isDir = false,
  isOpen = false,
  iconTheme = null,
  size = 15,
  className = "",
}: FileIconProps) {
  const [iconUrl, setIconUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!iconTheme) {
      setIconUrl(null);
      return;
    }
    void resolveIconDataUrl(iconTheme, name, isDir, isOpen).then((url) => {
      if (!cancelled) setIconUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [iconTheme, name, isDir, isOpen]);

  if (iconUrl) {
    return (
      <img
        src={iconUrl}
        alt=""
        style={{ width: size, height: size }}
        className={`object-contain shrink-0 ${className}`}
      />
    );
  }

  if (isDir) {
    const FolderComp = isOpen ? FolderOpen : Folder;
    return (
      <FolderComp
        style={{ width: size, height: size, color: isOpen ? "#dcb67a" : "#c09553" }}
        strokeWidth={1.6}
        className={`shrink-0 ${className}`}
      />
    );
  }

  const meta = getExtensionBadge(name);
  const style = { width: size, height: size, color: meta.color };

  switch (meta.kind) {
    case "json":
      return <FileJson style={style} strokeWidth={1.6} className={`shrink-0 ${className}`} />;
    case "image":
      return <FileImage style={style} strokeWidth={1.6} className={`shrink-0 ${className}`} />;
    case "config":
      return <Settings style={style} strokeWidth={1.6} className={`shrink-0 ${className}`} />;
    case "shell":
      return <Terminal style={style} strokeWidth={1.6} className={`shrink-0 ${className}`} />;
    case "data":
      return <FileSpreadsheet style={style} strokeWidth={1.6} className={`shrink-0 ${className}`} />;
    case "css":
      return <Braces style={style} strokeWidth={1.6} className={`shrink-0 ${className}`} />;
    case "text":
      return <FileText style={style} strokeWidth={1.6} className={`shrink-0 ${className}`} />;
    case "code":
      return <FileCode2 style={style} strokeWidth={1.6} className={`shrink-0 ${className}`} />;
    default:
      if (name.endsWith(".lock")) {
        return <FileType style={style} strokeWidth={1.6} className={`shrink-0 ${className}`} />;
      }
      return <File style={style} strokeWidth={1.6} className={`shrink-0 ${className}`} />;
  }
}
