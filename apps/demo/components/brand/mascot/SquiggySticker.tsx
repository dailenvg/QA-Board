import { memo } from "react";
import type { ReactionId } from "@/lib/reactions/reaction-set";
import { BODY_PATH } from "./paths";
import { eyeShift, StickerEdge, StickerEyeShapes, StickerPropArt, STICKERS } from "./sticker-art";
import { STICKER_VIEWBOX } from "./stickers-paths";

export interface SquiggyStickerProps {
  reaction: ReactionId;
  /** Rendered width and height in px. */
  size: 20 | 32;
  className?: string;
}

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
      <StickerEdge prop={spec.prop} detailed={detailed} />
      <path data-part="body" d={BODY_PATH} fill="currentColor" fillRule="evenodd" />
      <StickerEyeShapes eyes={spec.eyes} mark={spec.mark} shift={eyeShift(spec.prop)} />
      {spec.prop && <StickerPropArt prop={spec.prop} mark={spec.mark} detailed={detailed} />}
    </svg>
  );
}

/** Memoized: a card can show many stickers, and their props rarely change. */
export const SquiggySticker = memo(SquiggyStickerBase);
