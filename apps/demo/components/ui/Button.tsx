"use client";

import { motion, useReducedMotion, type HTMLMotionProps } from "motion/react";
import type { ReactNode } from "react";
import { press } from "@/lib/motion";
import { buttonClass, type ButtonSize, type ButtonVariant } from "./button-styles";

export interface ButtonProps extends Omit<HTMLMotionProps<"button">, "children"> {
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /**
   * Working, its label saying so ("Retrying…"): unavailable like `aria-disabled`, but at full
   * strength, so the progress label stays readable (as a busy menu item is).
   */
  busy?: boolean;
}

/** Overrides the dimming `aria-disabled` brings, for a busy button. */
const BUSY = "aria-disabled:cursor-wait! aria-disabled:opacity-100!";

/**
 * Button with spring hover and press feedback (plain fades with reduced motion).
 * For busy states prefer `aria-disabled` over `disabled`: the button keeps
 * keyboard focus instead of dropping it to the page. Use `busy` instead when
 * its label shows the progress and has to stay at full strength.
 */
export function Button({
  children,
  variant = "primary",
  size = "md",
  className = "",
  type = "button",
  disabled,
  busy = false,
  ...rest
}: ButtonProps) {
  const reduce = useReducedMotion();
  // A caller's own aria-disabled and aria-busy pass through (`false` included); `busy` only adds.
  const ariaDisabled = busy ? true : rest["aria-disabled"];
  const ariaBusy = busy ? true : rest["aria-busy"];
  const inactive = disabled || ariaDisabled === true || ariaDisabled === "true";
  return (
    <motion.button
      type={type}
      disabled={disabled}
      className={`${buttonClass(variant, size)} ${busy ? BUSY : ""} ${className}`}
      {...(reduce || inactive ? {} : press)}
      {...rest}
      aria-disabled={ariaDisabled}
      aria-busy={ariaBusy}
    >
      {children}
    </motion.button>
  );
}
