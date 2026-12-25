import React, { useId } from "react";

interface MCodeLogoProps {
  size?: number;
  className?: string;
}

export const MCodeLogo: React.FC<MCodeLogoProps> = ({ size = 16, className = "" }) => {
  const uid = useId().replace(/:/g, "");
  const bgId = `mcode-bg-${uid}`;
  const leftBarId = `mcode-lb-${uid}`;
  const rightBarId = `mcode-rb-${uid}`;
  const dotId = `mcode-dot-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={bgId} x1="0" y1="0" x2="100" y2="100" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#041b3d" />
          <stop offset="100%" stopColor="#021029" />
        </linearGradient>
        <linearGradient id={leftBarId} x1="27" y1="24" x2="46.5" y2="76" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1b96ff" />
          <stop offset="100%" stopColor="#066ed8" />
        </linearGradient>
        <linearGradient id={rightBarId} x1="55.5" y1="24" x2="75" y2="76" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1f63d6" />
          <stop offset="100%" stopColor="#0d3d9a" />
        </linearGradient>
        <linearGradient id={dotId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#a9d6ff" />
          <stop offset="100%" stopColor="#72b4ff" />
        </linearGradient>
      </defs>

      <rect width="100" height="100" rx="22" fill={`url(#${bgId})`} />
      <rect
        x="1"
        y="1"
        width="98"
        height="98"
        rx="21"
        stroke="rgba(141, 198, 255, 0.2)"
        strokeWidth="2"
      />
      <circle cx="18" cy="67" r="10.5" fill={`url(#${dotId})`} />
      <line
        x1="27"
        y1="32.5"
        x2="46.5"
        y2="67"
        stroke={`url(#${leftBarId})`}
        strokeWidth="20"
        strokeLinecap="round"
      />
      <line
        x1="55.5"
        y1="32.5"
        x2="75"
        y2="67"
        stroke={`url(#${rightBarId})`}
        strokeWidth="20"
        strokeLinecap="round"
      />
      <circle cx="84" cy="32.5" r="10.5" fill={`url(#${dotId})`} />
    </svg>
  );
};
