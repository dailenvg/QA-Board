/** What the screen's edges take, in px: the status bar or notch, the home indicator, the corners. */
export interface SafeInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** The `--safe-*` tokens (globals.css), for positions worked out in JS; CSS reads them itself. */
export function safeInsets(): SafeInsets {
  const root = getComputedStyle(document.documentElement);
  const inset = (side: keyof SafeInsets) =>
    parseFloat(root.getPropertyValue(`--safe-${side}`)) || 0;
  return {
    top: inset("top"),
    right: inset("right"),
    bottom: inset("bottom"),
    left: inset("left"),
  };
}
