import { memo, type CSSProperties, type ReactNode } from "react";
import { CORAL_RED, MINT_GREEN } from "@/lib/brand-palette";
import type { ReactionId } from "@/lib/reactions/reaction-set";
import {
  BODY_PATH,
  BRAND,
  BROW_LEFT_PATH,
  BROW_RIGHT_PATH,
  EYE_CENTERS,
  EYE_LEFT_PATH,
  EYE_RIGHT_PATH,
} from "./paths";
import {
  CHECK_PATH,
  CHECK_WIDTH,
  CLOUD_CIRCLES,
  CLOUD_DOT,
  CLOUD_GAP_WIDTH,
  CLOUD_OUTLINE_WIDTH,
  CLOUD_TRANSFORM,
  EYES_BESIDE_THUMB_DOWN,
  EYES_BESIDE_THUMB_UP,
  FACE_BESIDE_HAND_SCALE,
  HAND_CUFF_PATH,
  HAND_GAP_WIDTH,
  HAND_OUTLINE_WIDTH,
  HAND_PATH,
  HAND_SCALE,
  HEART_PATH,
  STAR_PATH,
  STAR_SOFTEN_WIDTH,
  STICKER_BROW_WIDTH,
  STICKER_EDGE_WIDTH,
  STICKER_VIEWBOX,
  STICKER_WHITE,
  STICKER_YELLOW,
  THUMB_DOWN_TRANSFORM,
  THUMB_UP_TRANSFORM,
} from "./stickers-paths";

export interface SquiggyStickerProps {
  reaction: ReactionId;
  /** Rendered width and height in px. */
  size: 20 | 32;
  className?: string;
}

type Eyes = "open" | "glance" | "hearts" | "stars" | "checks" | "worried";
type Prop = "thumb-up" | "thumb-down" | "cloud";

interface StickerSpec {
  /** Squint blue, or the theme's danger red for Dislike. */
  body: string;
  /**
   * Eyes, the cloud and the gap round a hand: white on the blue, and `--card` on the red, where
   * white fails 3:1 in dark.
   */
  mark: string;
  eyes: Eyes;
  prop?: Prop;
}

const BLUE = { body: BRAND.body, mark: STICKER_WHITE };

/** Each reaction's art: Squiggy's body with emoji-style eyes and, on three, a white hand or a cloud. */
export const STICKERS: Record<ReactionId, StickerSpec> = {
  love: { ...BLUE, eyes: "hearts" },
  agree: { ...BLUE, eyes: "open", prop: "thumb-up" },
  hmm: { ...BLUE, eyes: "glance", prop: "cloud" },
  wow: { ...BLUE, eyes: "stars" },
  good: { ...BLUE, eyes: "checks" },
  dislike: { body: "var(--danger)", mark: "var(--card)", eyes: "worried", prop: "thumb-down" },
};

/** Where emoji eyes sit: a little wider apart than Squiggy's own, so two big shapes never touch. */
const EYE_SPOTS = [
  { x: EYE_CENTERS.left.x - 8, y: EYE_CENTERS.left.y - 8 },
  { x: EYE_CENTERS.right.x + 8, y: EYE_CENTERS.right.y - 8 },
] as const;
const HEART_SCALE = 1.15;
const STAR_SCALE = 1.05;
const CHECK_SCALE = 1.1;
/** The white keyline round the red hearts (about 0.7px at 20px): bare red reads 1.5:1 on the blue. */
const HEART_KEYLINE_WIDTH = 36;
/** The middle of Squiggy's eyes, which the face shrinks about. */
const EYES_MIDDLE = {
  x: (EYE_CENTERS.left.x + EYE_CENTERS.right.x) / 2,
  y: EYE_CENTERS.left.y,
};
/** A scale about the middle of the eyes. */
const aboutEyes = (scale: number) =>
  `translate(${EYES_MIDDLE.x} ${EYES_MIDDLE.y}) scale(${scale}) translate(${-EYES_MIDDLE.x} ${-EYES_MIDDLE.y})`;
/** Dislike's worried eyes, a little smaller and lower under the brows (the Stressed pose). */
const WORRIED_EYES = `translate(0 10) ${aboutEyes(0.86)}`;

const at = ({ x, y }: { x: number; y: number }, scale: number) =>
  `translate(${x} ${y}) scale(${scale})`;

/**
 * A comment reaction's sticker: Squiggy's body as a die-cut sticker (a white edge round the whole
 * shape), with emoji-style eyes in brand colors and, on three, a hand or a thought cloud. Flat and
 * still. Decorative: whatever shows it carries the name.
 */
function SquiggyStickerBase({ reaction, size, className }: SquiggyStickerProps) {
  const spec = STICKERS[reaction];
  const detailed = size >= 32;
  return (
    <svg
      viewBox={STICKER_VIEWBOX}
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className={className}
      data-reaction={reaction}
      style={{ color: spec.body }}
    >
      <g
        data-part="edge"
        fill={STICKER_WHITE}
        stroke={STICKER_WHITE}
        strokeWidth={STICKER_EDGE_WIDTH}
        strokeLinejoin="round"
      >
        <path d={BODY_PATH} />
        {spec.prop && <PropShape prop={spec.prop} detailed={detailed} />}
      </g>
      <path data-part="body" d={BODY_PATH} fill="currentColor" fillRule="evenodd" />
      <StickerEyes eyes={spec.eyes} mark={spec.mark} shift={eyeShift(spec.prop)} />
      {spec.prop === "cloud" && <CloudArt mark={spec.mark} detailed={detailed} />}
      {(spec.prop === "thumb-up" || spec.prop === "thumb-down") && (
        <HandArt prop={spec.prop} mark={spec.mark} />
      )}
    </svg>
  );
}

function StickerEyes({
  eyes,
  mark,
  shift,
}: {
  eyes: Eyes;
  mark: string;
  /** A move out of a hand's way, if any, for the eyes and brows together. */
  shift?: string;
}) {
  const markFill: CSSProperties = { fill: mark };
  switch (eyes) {
    case "hearts":
      return (
        <g data-part="heart-eyes" fill={CORAL_RED} stroke={STICKER_WHITE} paintOrder="stroke">
          {EYE_SPOTS.map((spot) => (
            <path
              key={spot.x}
              d={HEART_PATH}
              transform={at(spot, HEART_SCALE)}
              strokeWidth={HEART_KEYLINE_WIDTH / HEART_SCALE}
              strokeLinejoin="round"
            />
          ))}
        </g>
      );
    case "stars":
      return (
        <g
          data-part="star-eyes"
          fill={STICKER_YELLOW}
          stroke={STICKER_YELLOW}
          strokeLinejoin="round"
        >
          {EYE_SPOTS.map((spot) => (
            <path
              key={spot.x}
              d={STAR_PATH}
              transform={at(spot, STAR_SCALE)}
              strokeWidth={STAR_SOFTEN_WIDTH / STAR_SCALE}
            />
          ))}
        </g>
      );
    case "checks":
      return (
        <g
          data-part="check-eyes"
          fill="none"
          stroke={MINT_GREEN}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {EYE_SPOTS.map((spot) => (
            <path
              key={spot.x}
              d={CHECK_PATH}
              transform={at(spot, CHECK_SCALE)}
              strokeWidth={CHECK_WIDTH / CHECK_SCALE}
            />
          ))}
        </g>
      );
    case "worried":
      return (
        <g data-part="worried-eyes" style={markFill}>
          <g transform={`${shift ?? ""} ${WORRIED_EYES}`}>
            <path d={EYE_LEFT_PATH} />
            <path d={EYE_RIGHT_PATH} />
          </g>
          <g
            fill="none"
            transform={shift}
            style={{ stroke: mark }}
            strokeWidth={STICKER_BROW_WIDTH}
            strokeLinecap="round"
          >
            <path d={BROW_LEFT_PATH} />
            <path d={BROW_RIGHT_PATH} />
          </g>
        </g>
      );
    default:
      // Squiggy's own eyes; Hmm's glance up toward its cloud.
      return (
        <g
          data-part={eyes === "glance" ? "glance-eyes" : "open-eyes"}
          style={markFill}
          transform={eyes === "glance" ? "translate(12 -16)" : shift}
        >
          <path d={EYE_LEFT_PATH} />
          <path d={EYE_RIGHT_PATH} />
        </g>
      );
  }
}

/** How the face shrinks and moves to stay clear of the sticker's hand. */
function eyeShift(prop: Prop | undefined): string | undefined {
  if (prop === "thumb-up") return `${EYES_BESIDE_THUMB_UP} ${aboutEyes(FACE_BESIDE_HAND_SCALE)}`;
  if (prop === "thumb-down") {
    return `${EYES_BESIDE_THUMB_DOWN} ${aboutEyes(FACE_BESIDE_HAND_SCALE)}`;
  }
  return undefined;
}

type Hand = Exclude<Prop, "cloud">;

const HAND_TRANSFORMS: Record<Hand, string> = {
  "thumb-up": THUMB_UP_TRANSFORM,
  "thumb-down": THUMB_DOWN_TRANSFORM,
};

/**
 * A prop's silhouette, for the die-cut edge. A hand's edge clears its gap too: on Dislike in dark
 * that gap is `--card`, which would otherwise cover the white edge where the hand leaves the body.
 */
function PropShape({ prop, detailed }: { prop: Prop; detailed: boolean }) {
  if (prop === "cloud") {
    return <g transform={CLOUD_TRANSFORM}>{cloudShapes(detailed)}</g>;
  }
  return (
    <g
      transform={HAND_TRANSFORMS[prop]}
      strokeWidth={(STICKER_EDGE_WIDTH + HAND_GAP_WIDTH) / HAND_SCALE}
    >
      {handShapes()}
    </g>
  );
}

/** The cloud's puffs, and its trailing dot at 32px (at 20px it'd be a speck). */
function cloudShapes(detailed: boolean) {
  return [...CLOUD_CIRCLES, ...(detailed ? [CLOUD_DOT] : [])].map((circle) => (
    <circle key={`${circle.cx},${circle.cy}`} {...circle} />
  ));
}

/** The hand and its cuff, with a gap between them that shows as a line of the outline. */
function handShapes() {
  return [HAND_PATH, HAND_CUFF_PATH].map((d) => <path key={d} d={d} />);
}

/**
 * A shape cut out of the body: a gap in the mark color, a body-colored outline inside it, then
 * the fill. Gap and outline go under every part first, so overlapping parts read as one shape,
 * and parts closer than the outline (the hand and its cuff) show a line of it between them.
 */
function CutOut({
  shapes,
  gap,
  fill,
  gapWidth,
  outlineWidth,
}: {
  shapes: ReactNode;
  gap: string;
  fill: string;
  gapWidth: number;
  outlineWidth: number;
}) {
  return (
    <>
      <g style={{ fill: gap, stroke: gap }} strokeWidth={gapWidth}>
        {shapes}
      </g>
      <g fill="currentColor" stroke="currentColor" strokeWidth={outlineWidth}>
        {shapes}
      </g>
      <g style={{ fill }}>{shapes}</g>
    </>
  );
}

/** The cloud, all in the mark color with the body-colored outline. */
function CloudArt({ mark, detailed }: { mark: string; detailed: boolean }) {
  return (
    <g data-part="cloud" transform={CLOUD_TRANSFORM}>
      <CutOut
        shapes={cloudShapes(detailed)}
        gap={mark}
        fill={mark}
        gapWidth={CLOUD_GAP_WIDTH}
        outlineWidth={CLOUD_OUTLINE_WIDTH}
      />
    </g>
  );
}

/**
 * A flat white hand, cut out like the cloud: its gap in the mark color, its outline in the body's.
 * The fill stays white on Dislike too, where the `--card` gap sets it apart from the red in dark.
 */
function HandArt({ prop, mark }: { prop: Hand; mark: string }) {
  return (
    <g data-part={prop} transform={HAND_TRANSFORMS[prop]} strokeLinejoin="round">
      <CutOut
        shapes={handShapes()}
        gap={mark}
        fill={STICKER_WHITE}
        gapWidth={HAND_GAP_WIDTH / HAND_SCALE}
        outlineWidth={HAND_OUTLINE_WIDTH / HAND_SCALE}
      />
    </g>
  );
}

/** Memoized: a card can show many stickers, and their props rarely change. */
export const SquiggySticker = memo(SquiggyStickerBase);
