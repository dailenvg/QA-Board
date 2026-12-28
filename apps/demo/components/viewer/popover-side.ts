/** Space kept between the popover and the stage's edges, in px. */
const MARGIN = 8;
/** The pin button's width: the popover starts just past it on the right. */
const PIN_WIDTH = 44;
/** How far above the pin's point its marker's top sits. */
const PIN_HEAD = 36;

/** A box's edges in window px, as `getBoundingClientRect` gives them. */
export interface Edges {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PopoverSide {
  horizontal: "right" | "left";
  vertical: "down" | "up";
  /** Px slid sideways to stay inside the stage when neither side has the popover's width. */
  shift: number;
  /**
   * The most height the popover has on its side, in px (null until measured): past it, its
   * body scrolls, so the header (Copy link, Close) and the reply box stay in view.
   */
  room: number | null;
}

/**
 * Where the popover may go: what every box that clips the pins (the stage's scroller, a
 * website's frame) and the window all show, less a margin.
 */
export function visibleBounds(
  clips: readonly Edges[],
  viewport: { width: number; height: number },
): Edges {
  const onScreen = { top: 0, right: viewport.width, bottom: viewport.height, left: 0 };
  const shown = clips.reduce<Edges>(
    (bounds, clip) => ({
      top: Math.max(bounds.top, clip.top),
      right: Math.min(bounds.right, clip.right),
      bottom: Math.min(bounds.bottom, clip.bottom),
      left: Math.max(bounds.left, clip.left),
    }),
    onScreen,
  );
  return {
    top: shown.top + MARGIN,
    right: shown.right - MARGIN,
    bottom: shown.bottom - MARGIN,
    left: shown.left + MARGIN,
  };
}

/**
 * The side of the pin (at `anchor`, in window px) with room for the popover's `size` inside
 * `bounds`, else the side with more room, slid sideways as far as it takes to keep it inside,
 * with its height capped to the room there so its top never runs out of view.
 */
export function popoverSide(
  bounds: Edges,
  anchor: { x: number; y: number },
  size: { width: number; height: number },
): PopoverSide {
  const roomRight = bounds.right - (anchor.x + PIN_WIDTH);
  const roomLeft = anchor.x - MARGIN - bounds.left;
  const roomDown = bounds.bottom - (anchor.y - PIN_HEAD);
  const roomUp = anchor.y + MARGIN - bounds.top;
  const horizontal = roomRight >= size.width || roomRight >= roomLeft ? "right" : "left";
  const start = horizontal === "right" ? anchor.x + PIN_WIDTH : anchor.x - MARGIN - size.width;
  // The left edge wins: on a stage narrower than the popover, its start stays in view.
  const clamped = Math.max(bounds.left, Math.min(start, bounds.right - size.width));
  const vertical = roomDown >= size.height || roomDown >= roomUp ? "down" : "up";
  const room = vertical === "down" ? roomDown : roomUp;
  return {
    horizontal,
    vertical,
    shift: Math.round(clamped - start),
    room: Math.max(0, Math.floor(room)),
  };
}

/**
 * The side of the screen away from a pin whose point is at `pinX`, in window px: its marker is in
 * one half of the screen, and what docks to the other is less than half as wide.
 */
export function dockSide(pinX: number, screenWidth: number): PopoverSide["horizontal"] {
  return pinX + PIN_WIDTH / 2 < screenWidth / 2 ? "right" : "left";
}

/**
 * Every box that clips the pins' layer, nearest first: those marked `data-pin-bounds` (the
 * stage's scroller, below the page strip; a website's frame, which can be narrower).
 */
export function clipsOf(node: HTMLElement): DOMRect[] {
  const clips: DOMRect[] = [];
  let clip = node.closest("[data-pin-bounds]");
  while (clip) {
    clips.push(clip.getBoundingClientRect());
    clip = clip.parentElement?.closest("[data-pin-bounds]") ?? null;
  }
  return clips;
}

/** Where the draft's composer goes: its top left corner from its pin's point, in px. */
export interface ComposerOffset {
  x: number;
  y: number;
  /** The most height it has from its top down, in px. */
  room: number;
  /** Taller than `room`: it's capped to it and scrolls, so Post stays in view. */
  capped: boolean;
}

/**
 * The draft's composer beside its pin (at `anchor`, in window px), inside `bounds`. Sideways as
 * `popoverSide` puts a popover. Level with the pin's head where it fits below that, else slid up
 * as far as it takes to keep its bottom (Post) in view, but never so far its bottom leaves the
 * pin: it stays beside the spot being commented on. Its top wins: on a stage shorter than the
 * composer (the live site doesn't scroll), it's capped to the room there and scrolls.
 */
export function composerOffset(
  bounds: Edges,
  anchor: { x: number; y: number },
  size: { width: number; height: number },
): ComposerOffset {
  const { horizontal, shift } = popoverSide(bounds, anchor, size);
  const start = horizontal === "right" ? anchor.x + PIN_WIDTH : anchor.x - MARGIN - size.width;
  const level = anchor.y - PIN_HEAD;
  const lowest = anchor.y + MARGIN - size.height;
  const top = Math.max(bounds.top, lowest, Math.min(level, bounds.bottom - size.height));
  const room = Math.max(0, Math.floor(bounds.bottom - top));
  return {
    x: Math.round(start + shift - anchor.x),
    y: Math.round(top - anchor.y),
    room,
    capped: size.height > room,
  };
}
