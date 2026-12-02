"use client";

import { motion, useReducedMotion, type Variants } from "motion/react";
import { fadeOnly, instant } from "@/lib/motion";
import type { PinPoint } from "./types";

/** `fadeOnly`, at once under reduced motion (U15). */
const AT_ONCE: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: instant },
  exit: { opacity: 0, transition: instant },
};

/**
 * Where a lifted pin came from (U12): the teardrop as a dashed outline at its place, with the
 * pin's halo so it reads on any page. It shows where Escape, Cancel or a failure puts it back.
 * Decorative: the layer and the live region say what's happening.
 *
 * The dashes are `pin-band`, the pins' own dark that stays the same in both themes, not
 * `ink-2`: dark mode lightens ink-2 to #d4d4d8, 1.4:1 against the white halo and a white page,
 * so the ghost all but vanished there. pin-band is 17:1 on the halo (WCAG 1.4.11).
 */
export function PinGhost({ at }: { at: PinPoint }) {
  const reduce = useReducedMotion();
  return (
    <motion.span
      aria-hidden="true"
      data-testid="pin-ghost"
      variants={reduce ? AT_ONCE : fadeOnly}
      initial="hidden"
      animate="visible"
      exit="exit"
      style={{ left: `${at.x}%`, top: `${at.y}%`, translate: "0 -100%" }}
      className="pin-marker pointer-events-none absolute z-10 size-8 rounded-pin border-2 border-dashed border-pin-band"
    />
  );
}
