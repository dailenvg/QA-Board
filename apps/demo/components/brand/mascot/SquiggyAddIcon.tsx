import { BODY_PATH } from "./paths";

/** Drawn on Phosphor's 256 grid, so the stroke matches its regular weight: 1/16 of the box. */
const BOX = 256;
const STROKE = BOX / 16;
/** The mark at this scale sits in the box's lower left, a stroke's width clear of the plus. */
const BODY_SCALE = 0.38;
/** The mark's bottom-left corner (its left edge, its tail's foot), moved to the box's lower left. */
const BODY_FIT = `translate(16 232) scale(${BODY_SCALE}) translate(-87 -691)`;
/** The plus at the top right: 80 across, as big as Phosphor's own badge pluses. */
const PLUS_PATH = "M200 16V96M160 56H240";

interface SquiggyAddIconProps {
  /** Width and height in px. */
  size?: number;
  className?: string;
}

/**
 * Add reaction's icon: Squiggy's outline with a small plus, in `currentColor`. Sits beside
 * Phosphor icons, so it's drawn at their regular weight. Decorative: its button has the name.
 */
export function SquiggyAddIcon({ size = 16, className }: SquiggyAddIconProps) {
  return (
    <svg
      viewBox={`0 0 ${BOX} ${BOX}`}
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d={BODY_PATH} transform={BODY_FIT} strokeWidth={STROKE / BODY_SCALE} />
      <path d={PLUS_PATH} strokeWidth={STROKE} />
    </svg>
  );
}
