import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { useIdeStore } from "../../store/useIdeStore";

export function NotificationToasts() {
  const toasts = useIdeStore((s) => s.toasts);
  const dismissToast = useIdeStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-[30px] right-3 z-[80] flex flex-col gap-1.5 w-[340px] max-w-[calc(100vw-24px)] pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const icon =
          toast.kind === "warning" ? (
            <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: "var(--sem-warning)" }} />
          ) : toast.kind === "success" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: "var(--sem-positive)" }} />
          ) : (
            <Info className="w-4 h-4 shrink-0" style={{ color: "var(--sem-info)" }} />
          );

        return (
          <div
            key={toast.id}
            role="status"
            className="glass-overlay vscode-toast-enter pointer-events-auto rounded-[6px] px-3 py-2 flex items-start gap-2.5 select-text"
          >
            <div className="mt-0.5">{icon}</div>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-medium leading-4 truncate" style={{ color: "var(--text-primary)" }}>
                {toast.title}
              </div>
              {toast.message && (
                <div className="text-[11.5px] leading-4 mt-0.5 break-words" style={{ color: "var(--text-secondary)" }}>
                  {toast.message}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="w-5 h-5 rounded-[3px] flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
              style={{ color: "var(--text-muted)" }}
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.7} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
