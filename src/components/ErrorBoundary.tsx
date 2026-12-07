import { Component, type ReactNode } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      const { fallback, onReset } = this.props;
      if (fallback) return fallback;

      return (
        <div
          className="h-full w-full flex items-center justify-center p-8"
          style={{ background: "var(--surface-shell)" }}
        >
          <div
            className="mcode-glass-palette rounded-xl border overflow-hidden shadow-2xl flex flex-col items-center gap-4 p-8 text-center max-w-md"
            style={{
              borderColor: "var(--line)",
              background: "var(--surface-card)",
            }}
          >
            <AlertCircle className="w-10 h-10 animate-pulse" strokeWidth={2} style={{ color: "var(--sem-negative)" }} />
            <h3 className="text-lg font-semibold" style={{ color: "var(--text-primary)" }}>
              Something went wrong
            </h3>
            <p className="text-sm text-muted truncate max-w-xs">
              {this.state.error?.message ?? "An unexpected error occurred."}
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, error: null });
                  onReset?.();
                }}
                className="h-9 px-3 rounded-lg text-[12px] font-medium hover:bg-[var(--hover)] cursor-pointer"
                style={{ borderColor: "var(--line)", color: "var(--text-primary)" }}
              >
                <RefreshCw className="w-4 h-4" strokeWidth={1.6} />
                <span>Try again</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
