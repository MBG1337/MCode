import type { Transition, Variants } from "framer-motion";

export const EASE_OUT = [0.16, 1, 0.3, 1] as const;
export const EASE_IN_OUT = [0.65, 0, 0.35, 1] as const;

/**
 * Shared spring vocabulary.
 * snappy  — press, selection, tab indicators.
 * smooth  — panels, drawers, menus.
 * gentle  — large surfaces and layout changes.
 */
export const spring = {
  snappy: { type: "spring", stiffness: 520, damping: 42, mass: 0.7 } as Transition,
  smooth: { type: "spring", stiffness: 320, damping: 34, mass: 0.9 } as Transition,
  gentle: { type: "spring", stiffness: 210, damping: 28, mass: 1 } as Transition,
  sheet: { type: "spring", stiffness: 380, damping: 40, mass: 0.9 } as Transition,
};

export const fade: Transition = { duration: 0.18, ease: EASE_OUT };

export const panelVariants: Variants = {
  hidden: { opacity: 0, x: -18 },
  visible: { opacity: 1, x: 0, transition: spring.smooth },
  exit: { opacity: 0, x: -18, transition: spring.snappy },
};

export const sheetVariants: Variants = {
  hidden: { opacity: 0, y: 16 },
  visible: { opacity: 1, y: 0, transition: spring.sheet },
  exit: { opacity: 0, y: 16, transition: spring.snappy },
};

export const popVariants: Variants = {
  hidden: { opacity: 0, scale: 0.96, y: -6, filter: "blur(6px)" },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    filter: "blur(0px)",
    transition: spring.smooth,
  },
  exit: {
    opacity: 0,
    scale: 0.98,
    y: -4,
    filter: "blur(4px)",
    transition: { duration: 0.12, ease: EASE_OUT },
  },
};

export const toastVariants: Variants = {
  hidden: { opacity: 0, y: 14, scale: 0.96, filter: "blur(8px)" },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    filter: "blur(0px)",
    transition: spring.smooth,
  },
  exit: {
    opacity: 0,
    y: 8,
    scale: 0.98,
    filter: "blur(6px)",
    transition: { duration: 0.14, ease: EASE_OUT },
  },
};
