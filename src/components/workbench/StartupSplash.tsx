import { useCallback, useEffect, useRef, useState } from "react";
import { MCodeLogo } from "../MCodeLogo";

interface StartupSplashProps {
  onDockStart: () => void;
  onComplete: () => void;
}

const START_LOGO_SIZE = 112;
const FALLBACK_TARGET_SIZE = 16;
const INTRO_MS = 700;
const DOCK_MS = 500;

export function StartupSplash({ onDockStart, onComplete }: StartupSplashProps) {
  const [stage, setStage] = useState<"enter" | "docking">("enter");
  const [dockTransform, setDockTransform] = useState<string>(
    "translate3d(0px, -18px, 0px) scale(1)"
  );
  const logoAnchorRef = useRef<HTMLDivElement | null>(null);
  const finishedRef = useRef(false);

  const finishImmediately = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onComplete();
  }, [onComplete]);

  useEffect(() => {
    const startDock = () => {
      if (finishedRef.current) return;
      const anchor = logoAnchorRef.current;
      const target = document.querySelector("[data-mcode-nav-logo]");

      if (anchor && target) {
        const originRect = anchor.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const originCx = originRect.left + originRect.width / 2;
        const originCy = originRect.top + originRect.height / 2;
        const targetCx = targetRect.left + targetRect.width / 2;
        const targetCy = targetRect.top + targetRect.height / 2;
        const targetSize =
          targetRect.width > 0 ? targetRect.width : FALLBACK_TARGET_SIZE;
        const dx = targetCx - originCx;
        const dy = targetCy - originCy;
        const scale = targetSize / START_LOGO_SIZE;
        setDockTransform(
          `translate3d(${dx}px, ${dy}px, 0px) scale(${scale.toFixed(5)})`
        );
      } else {
        setDockTransform("translate3d(-44vw, -46vh, 0px) scale(0.14286)");
      }

      setStage("docking");
      onDockStart();

    };

    // Count from the first paint opportunity, not from application boot.
    let timer: number | undefined;
    const frame = window.requestAnimationFrame(() => {
      timer = window.setTimeout(startDock, INTRO_MS);
    });

    const onKeyDown = () => finishImmediately();
    window.addEventListener("keydown", onKeyDown, { once: true });

    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [finishImmediately, onDockStart]);

  const isDocking = stage === "docking";
  useEffect(() => {
    if (!isDocking) return;
    // Guard against a cancelled transition, e.g. when minimizing mid-flight.
    const fallback = window.setTimeout(finishImmediately, DOCK_MS + 150);
    return () => window.clearTimeout(fallback);
  }, [isDocking, finishImmediately]);

  return (
    <div
      aria-hidden
      onClick={finishImmediately}
      className={[
        "fixed inset-0 z-[200] flex items-center justify-center overflow-hidden select-none",
        isDocking ? "pointer-events-none" : "cursor-pointer",
      ].join(" ")}
    >
      {/* Obsidian-indigo canvas backdrop that clears as the logo takes off */}
      <div
        className="absolute inset-0"
        style={{
          backgroundColor: "#060912",
          opacity: isDocking ? 0 : 1,
          transition: "opacity 400ms ease-in-out",
        }}
      />

      {/* Centered halo + flying logo */}
      <div
        ref={logoAnchorRef}
        className="relative flex flex-col items-center justify-center"
        style={{
          width: START_LOGO_SIZE,
          height: START_LOGO_SIZE,
        }}
      >
        {/* Outer wrapper controls exit opacity so CSS keyframe fill-mode cannot override it */}
        <div
          className="absolute -inset-7 pointer-events-none"
          style={{
            opacity: isDocking ? 0 : 1,
            transition: "opacity 180ms ease-out",
          }}
        >
          <div
            className="wb-splash-ring w-full h-full rounded-[36px]"
            style={{
              background:
                "radial-gradient(circle, rgba(27, 150, 255, 0.30) 0%, rgba(15, 80, 181, 0.14) 48%, transparent 72%)",
            }}
          />
        </div>

        {/* Colored MCode logo that shrinks and docks into the top nav bar */}
        <div
          onTransitionEnd={(event) => {
            if (isDocking && event.target === event.currentTarget && event.propertyName === "transform") {
              finishImmediately();
            }
          }}
          style={{
            width: START_LOGO_SIZE,
            height: START_LOGO_SIZE,
            transformOrigin: "center center",
            transform: isDocking
              ? dockTransform
              : "translate3d(0px, -18px, 0px) scale(1)",
            transition: isDocking
              ? `transform ${DOCK_MS}ms ease-in-out`
              : "none",
          }}
        >
          <div className="wb-splash-logo-enter w-full h-full">
            <MCodeLogo size={START_LOGO_SIZE} />
          </div>
        </div>

        {/* Outer wrapper fades out immediately on takeoff (before logo moves far) */}
        <div
          className="absolute top-[106px] whitespace-nowrap text-center pointer-events-none"
          style={{
            opacity: isDocking ? 0 : 1,
            transform: isDocking ? "translateY(-4px)" : "translateY(0)",
            transition: "opacity 150ms ease-out, transform 180ms ease-out",
          }}
        >
          <div
            className="wb-splash-wordmark text-[22px] font-semibold tracking-[-0.02em]"
            style={{ color: "#e8eefc" }}
          >
            MCode
          </div>
        </div>
      </div>
    </div>
  );
}
