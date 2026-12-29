import {
  isSafeRoute,
  LIMITS,
  type LiveAnchor,
  type MarkerLook,
  type ParentMessage,
  type PinRequest,
} from "./protocol";

/**
 * The parent's messages, checked by hand (no schema library in the bundle).
 * Only a trusted message from `window.parent` on the app's origin is read at all
 * (`acceptsFrom`); then anything with the wrong shape, an unknown type or a
 * field past its cap is dropped (`parseParentMessage` answers null).
 */

type Fields = Record<string, unknown>;

/**
 * Whether `event` came from the frame's own parent, on the app's origin, and
 * from the browser: a page can dispatch its own MessageEvent with any source
 * and origin, but not a trusted one.
 */
export function acceptsFrom(event: MessageEvent, parent: Window, appOrigin: string): boolean {
  return event.isTrusted && event.source === parent && event.origin === appOrigin;
}

function isRecord(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && isFinite(value);
}

function isPercent(value: unknown): value is number {
  return isNumber(value) && value >= 0 && value <= 100;
}

function isText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function isAnchor(value: unknown): value is LiveAnchor {
  if (!isRecord(value)) return false;
  const label = value.label;
  return (
    isText(value.selector, LIMITS.selectorLength) &&
    isPercent(value.xPct) &&
    isPercent(value.yPct) &&
    isPercent(value.viewportXPct) &&
    isPercent(value.viewportYPct) &&
    (label === undefined || (typeof label === "string" && label.length <= LIMITS.labelLength))
  );
}

function isPinRequest(value: unknown): value is PinRequest {
  return isRecord(value) && isText(value.id, LIMITS.idLength) && isAnchor(value.anchor);
}

const HEX = /^#[0-9a-f]{6}$/i;

function isColor(value: unknown): value is string {
  return typeof value === "string" && HEX.test(value);
}

function isMarker(value: unknown): value is MarkerLook {
  return (
    isRecord(value) &&
    isText(value.id, LIMITS.idLength) &&
    isText(value.number, LIMITS.numberLength) &&
    isText(value.label, LIMITS.markerLabelLength) &&
    isColor(value.fill) &&
    isColor(value.ink) &&
    (value.line === undefined || isColor(value.line)) &&
    (value.dot === undefined || isColor(value.dot)) &&
    (value.lock === undefined || value.lock === true)
  );
}

function isIdOrNull(value: unknown): value is string | null {
  return value === null || isText(value, LIMITS.idLength);
}

/** Only the fields a marker has, so nothing else the message carried goes any further. */
function markerOf({ id, number, label, fill, ink, line, dot, lock }: MarkerLook): MarkerLook {
  return {
    id,
    number,
    label,
    fill,
    ink,
    ...(line ? { line } : {}),
    ...(dot ? { dot } : {}),
    ...(lock ? { lock } : {}),
  };
}

/** A height the parent covers at the frame's bottom, in CSS px: never negative, never absurd. */
function isInset(value: unknown): value is number {
  return isNumber(value) && value >= 0 && value <= LIMITS.maxInset;
}

function point(data: Fields): { x: number; y: number } | null {
  return isNumber(data.x) && isNumber(data.y) ? { x: data.x, y: data.y } : null;
}

function navigate(data: Fields): ParentMessage | null {
  if (typeof data.route === "string") {
    return isSafeRoute(data.route) ? { type: "navigate", route: data.route } : null;
  }
  const step = data.step;
  return step === "back" || step === "forward" || step === "reload"
    ? { type: "navigate", step }
    : null;
}

const PARSERS: Record<string, (data: Fields) => ParentMessage | null> = {
  mode: ({ mode }) => (mode === "browse" || mode === "comment" ? { type: "mode", mode } : null),
  scale: ({ scale }) =>
    isNumber(scale) && scale > 0 && scale <= LIMITS.maxScale ? { type: "scale", scale } : null,
  pins: ({ pins }) =>
    Array.isArray(pins) && pins.length <= LIMITS.pins && pins.every(isPinRequest)
      ? { type: "pins", pins }
      : null,
  markers: ({ markers, selected, expanded, hidden }) =>
    Array.isArray(markers) &&
    markers.length <= LIMITS.pins &&
    markers.every(isMarker) &&
    isIdOrNull(selected) &&
    isIdOrNull(expanded) &&
    typeof hidden === "boolean"
      ? { type: "markers", markers: markers.map(markerOf), selected, expanded, hidden }
      : null,
  "probe-at": (data) => {
    const at = point(data);
    return at && { type: "probe-at", ...at };
  },
  "place-at": (data) => {
    const at = point(data);
    return at && { type: "place-at", ...at };
  },
  scroll: ({ unit, direction }) =>
    (unit === "page" || unit === "home" || unit === "end") && (direction === 1 || direction === -1)
      ? { type: "scroll", unit, direction }
      : null,
  "probe-clear": () => ({ type: "probe-clear" }),
  reveal: ({ id, bottomInset }) => {
    if (!isText(id, LIMITS.idLength)) return null;
    if (bottomInset === undefined) return { type: "reveal", id };
    return isInset(bottomInset) ? { type: "reveal", id, bottomInset } : null;
  },
  "focus-pin": ({ id }) => (isText(id, LIMITS.idLength) ? { type: "focus-pin", id } : null),
  navigate,
  capture: ({ id }) => ({ type: "capture", ...(isNumber(id) ? { id } : {}) }),
};

/** The message, or null when it isn't one the overlay takes. */
export function parseParentMessage(data: unknown): ParentMessage | null {
  if (!isRecord(data) || typeof data.type !== "string") return null;
  const parse = Object.prototype.hasOwnProperty.call(PARSERS, data.type)
    ? PARSERS[data.type]
    : undefined;
  return parse ? parse(data) : null;
}
