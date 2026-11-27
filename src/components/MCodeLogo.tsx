import React from "react";

interface MCodeLogoProps {
  size?: number;
  className?: string;
}

export const MCodeLogo: React.FC<MCodeLogoProps> = ({ size = 16, className = "" }) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="100" height="100" rx="22" fill="#041634" />
      <circle cx="18" cy="67" r="10" fill="#7db9ff" />
      <line
        x1="27"
        y1="32.5"
        x2="46.5"
        y2="67"
        stroke="#0277eb"
        strokeWidth="20"
        strokeLinecap="round"
      />
      <line
        x1="55.5"
        y1="32.5"
        x2="75"
        y2="67"
        stroke="#0a429b"
        strokeWidth="20"
        strokeLinecap="round"
      />
      <circle cx="84" cy="32.5" r="10" fill="#7db9ff" />
    </svg>
  );
};
