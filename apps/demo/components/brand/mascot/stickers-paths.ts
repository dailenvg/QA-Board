import { CONFETTI_COLORS } from "./paths";

// Vector data for the reaction stickers (SquiggySticker), in the mark's coordinates (paths.ts).
// Each shape is drawn about 0,0 and placed with a transform, so its size can be tuned in one spot.

/**
 * The sticker's square box: the mark plus its white die-cut edge, with room for the hand at the
 * lower right and the thought cloud at the upper right. Every sticker shares it, so each draws
 * its body at one size (80% of the box).
 */
export const STICKER_VIEWBOX = "56 236 500 500";
/** Units per px at 20 px. */
const UNIT_20 = 500 / 20;

/** Brand yellow, from the Resolved confetti: Wow's stars. */
export const STICKER_YELLOW = CONFETTI_COLORS[2];

/** Stickers' own white: the die-cut edge, the hands, and the eyes and cloud on the blue body. Never `--card`. */
export const STICKER_WHITE = "#FFFFFF";
/** The die-cut edge, 1px at 20px outside every shape, drawn as a stroke twice as wide. */
export const STICKER_EDGE_WIDTH = 2 * UNIT_20;
/** The cloud's body-colored outline, about 0.65px at 20px inside its fill's edge. */
export const CLOUD_OUTLINE_WIDTH = 32;
/** The mark-colored gap that cuts the cloud out of the body, about 0.55px outside its outline. */
export const CLOUD_GAP_WIDTH = CLOUD_OUTLINE_WIDTH + 2 * 14;

/** A heart, about 108 wide and 90 tall. */
export const HEART_PATH =
  "M0 44C-14 32-56 6-56-18C-56-36-42-46-28-46C-15-46-6-38 0-29C6-38 15-46 28-46C42-46 56-36 56-18C56 6 14 32 0 44Z";

/** A five-point star, about 110 wide; drawn with a round-joined stroke of its own color to soften the points. */
export const STAR_PATH =
  "M0 -54L15.9 -17.8L55.2 -13.9L25.7 12.3L34.1 50.9L0 31L-34.1 50.9L-25.7 12.3L-55.2 -13.9L-15.9 -17.8Z";
export const STAR_SOFTEN_WIDTH = 14;

/** A check mark, about 92 wide, stroked. */
export const CHECK_PATH = "M-44 2L-13 33L46 -30";
export const CHECK_WIDTH = 30;

/** Worried brows (paths.ts BROW_*), thicker than the live mascot's so they read at 20px. */
export const STICKER_BROW_WIDTH = 30;

/**
 * A thumbs-up about 0,0, after the classic flat "like" icon, about 210 wide and 245 tall: one
 * silhouette with a tall thumb rising at the top left and four finger lobes down the right edge,
 * each a half-round a little smaller than the one above, and a separate cuff bar to its left.
 */
export const HAND_PATH =
  "M-56 -10C-56 -50 -44 -90 -36 -120C-28 -150 12 -154 16 -122C20 -96 12 -56 12 -28H92A17 17 0 0 1 92 6H88A16 16 0 0 1 88 38H82A15 15 0 0 1 82 68H74A13 13 0 0 1 74 94H-40A16 16 0 0 1 -56 78Z";
export const HAND_CUFF_PATH =
  "M-92 -10H-84A12 12 0 0 1 -72 2V82A12 12 0 0 1 -84 94H-92A12 12 0 0 1 -104 82V2A12 12 0 0 1 -92 -10Z";
/** The hands are drawn like the cloud, so they share its outline and gap. */
export const HAND_OUTLINE_WIDTH = CLOUD_OUTLINE_WIDTH;
export const HAND_GAP_WIDTH = CLOUD_GAP_WIDTH;
export const HAND_SCALE = 0.8;

/**
 * Thumbs up over the body's lower-right corner, tilted back 8 degrees, its palm covering the
 * tail. Thumbs down is the same hand flipped top to bottom and tilted the other way: cuff still at
 * the left, thumb hanging past the body's bottom edge, clear of the tail.
 */
export const THUMB_UP_TRANSFORM = `translate(412 590) rotate(-8) scale(${HAND_SCALE})`;
export const THUMB_DOWN_TRANSFORM = `translate(415 555) rotate(8) scale(${HAND_SCALE} ${-HAND_SCALE})`;

/**
 * The face on a sticker with a hand shrinks a little and moves up and left, so the eyes keep
 * about 1px of body between them and the hand's gap at 20px, and about 1px from the body's edge.
 */
export const FACE_BESIDE_HAND_SCALE = 0.8;
export const EYES_BESIDE_THUMB_UP = "translate(-70 -60)";
/** Dislike's sits a touch lower and further right, so the left brow's end clears the body's edge. */
export const EYES_BESIDE_THUMB_DOWN = "translate(-80 -62)";

/** A thought cloud at the upper right: three puffs, and at 32px a trailing dot toward the head. */
export const CLOUD_CIRCLES = [
  { cx: 0, cy: 0, r: 55 },
  { cx: -57, cy: 20, r: 37 },
  { cx: 57, cy: 20, r: 37 },
] as const;
export const CLOUD_DOT = { cx: -102, cy: 78, r: 13 } as const;
export const CLOUD_TRANSFORM = "translate(428 322)";
