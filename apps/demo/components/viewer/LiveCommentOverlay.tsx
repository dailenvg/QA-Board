"use client";

import type { ScrollUnit } from "@pinpoint/live-overlay/protocol";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { lastInputWasKeyboard } from "@/lib/last-input";
import { LIVE_COPY } from "@/lib/live/live-outcome";
import { LIVE_COMMENT_COPY } from "./live-comment-copy";
import { useLiveFit } from "./live-fit";
import type { FrameViewport } from "./live-pins";
import { steppedPoint } from "./pin-cursor";
import type { PinPoint } from "./types";
import type { LiveFrame } from "./use-live-frame";

/** How long the crosshair rests before the page is asked what's under it, in ms. */
export const PROBE_DELAY_MS = 150;

/** Where the crosshair starts: the middle of the frame. */
const MIDDLE: PinPoint = { x: 50, y: 50 };

/** The keys that scroll the site under the crosshair: how far, and which way. */
const SCROLL_KEYS: Record<string, { unit: ScrollUnit; direction: 1 | -1 }> = {
  PageDown: { unit: "page", direction: 1 },
  PageUp: { unit: "page", direction: -1 },
  Home: { unit: "home", direction: -1 },
  End: { unit: "end", direction: 1 },
};

/**
 * The readout's next words: the same words again get a no-break space added or taken off, so a
 * screen reader says them again.
 */
function sayAgain(current: string, next: string): string {
  if (current.trimEnd() !== next) return next;
  return current === next ? `${next}\u00a0` : next;
}

/** A point in % of the frame, in its CSS px, as the page measures it. */
function inPage(point: PinPoint, viewport: FrameViewport) {
  return { x: (point.x / 100) * viewport.width, y: (point.y / 100) * viewport.height };
}

interface LiveCommentOverlayProps {
  frame: Pick<LiveFrame, "post" | "listenPlacing" | "frameOf">;
  /**
   * The page has no overlay to answer (W60): the crosshair still moves, and entering or Enter
   * says why nothing can be placed.
   */
  pinless: boolean;
  /**
   * A live pin is being placed again (W47b): Escape cancels that rather than leaving Comment
   * mode, so W45, which says otherwise, isn't given. The placing line (`PlaceAgainBar`) says it.
   */
  placingAgain?: boolean;
  onExit: () => void;
  /**
   * Where focus goes when the layer leaves while it has it (Escape, C, a relayed C), rather than
   * the page's body: the StageBar (`focusBar`). Keep it stable: a new one counts as leaving.
   */
  focusAfter?: () => void;
  /** Lets the viewer put focus here: entering Comment mode, or after the composer closes. */
  ref: RefObject<HTMLDivElement | null>;
}

/**
 * The live site's keyboard crosshair in Comment mode (M3, D34): a layer over
 * the frame that takes focus while the frame stays out of the Tab order. The
 * arrow keys move the crosshair (Shift for bigger steps), and once it rests
 * the page is asked what's under it (`probe-at`), which is outlined there and
 * read out politely. Enter places a pin on that element (`place-at`), Page
 * Up/Down, Home and End scroll the site, Escape leaves Comment mode. Pointers
 * pass through to the page, which places a pin where it's clicked or tapped;
 * focus that goes into the frame with them comes back here. The outline goes
 * with the crosshair (`probe-clear`) when the layer loses focus or leaves. On
 * a page with no overlay (`pinless`, W60), nothing is asked or placed, and
 * the readout says why instead.
 */
export function LiveCommentOverlay({
  frame,
  pinless,
  placingAgain = false,
  onExit,
  focusAfter,
  ref,
}: LiveCommentOverlayProps) {
  const { viewport } = useLiveFit();
  const [cursor, setCursor] = useState<PinPoint | null>(null);
  const [readout, setReadout] = useState("");
  /** Bumped by a scroll, so what's under the resting crosshair is asked again. */
  const [scrolled, setScrolled] = useState(0);
  const asked = useRef(false);
  const helpId = useId();
  const { post, listenPlacing, frameOf } = frame;

  // Leaving with focus (Escape, C): before the layer is taken out, so focus never drops to the body.
  useLayoutEffect(() => {
    const node = ref.current;
    return () => {
      if (node?.contains(document.activeElement)) focusAfter?.();
    };
  }, [ref, focusAfter]);
  // Leaving takes the crosshair's outline in the page with it.
  useEffect(() => () => void post({ type: "probe-clear" }), [post]);

  /** Says why nothing can be placed here (W60), again if it's asked again. */
  const sayPinless = () => setReadout((current) => sayAgain(current, LIVE_COPY.pinless));

  useEffect(
    () =>
      listenPlacing((message) => {
        // Only an answer to a probe sent: the page shares the overlay's origin and can post one.
        if (message.type !== "probe-result" || !asked.current) return;
        asked.current = false;
        setReadout("label" in message ? message.label : LIVE_COMMENT_COPY.nothingHere);
      }),
    [listenPlacing],
  );

  // A click or tap in the page takes focus into the frame: it comes back here (M3, D34).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onBlur = () => {
      timer = setTimeout(() => {
        const target = frameOf();
        if (target && document.activeElement === target) {
          ref.current?.focus({ preventScroll: true });
        }
      });
    };
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("blur", onBlur);
      clearTimeout(timer);
    };
  }, [frameOf, ref]);

  useEffect(() => {
    if (!cursor || pinless || viewport.width <= 0 || viewport.height <= 0) return;
    const timer = setTimeout(() => {
      asked.current = true;
      post({ type: "probe-at", ...inPage(cursor, viewport) });
    }, PROBE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [cursor, scrolled, viewport, pinless, post]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = cursor ?? MIDDLE;
    const move = steppedPoint(current, event.key, event.shiftKey);
    const scroll = SCROLL_KEYS[event.key];
    if (move) {
      setCursor(move);
    } else if (scroll) {
      post({ type: "scroll", ...scroll });
      setScrolled((count) => count + 1);
    } else if (event.key === "Enter") {
      if (pinless) sayPinless();
      else post({ type: "place-at", ...inPage(current, viewport) });
    } else if (event.key === "Escape") {
      onExit();
    } else {
      return;
    }
    event.preventDefault();
  };

  return (
    <div
      ref={ref}
      role="application"
      tabIndex={0}
      aria-label={LIVE_COMMENT_COPY.canvas}
      aria-describedby={placingAgain ? undefined : helpId}
      data-testid="live-comment-overlay"
      onKeyDown={onKeyDown}
      onFocus={() => {
        // The crosshair is for the keyboard: focus back from a click or a post shows none.
        if (lastInputWasKeyboard()) setCursor((value) => value ?? MIDDLE);
        if (pinless) sayPinless();
      }}
      onBlur={() => {
        setCursor(null);
        setReadout("");
        asked.current = false;
        post({ type: "probe-clear" });
      }}
      // Its ring follows the frame's rounded corners (`LiveStage`).
      className="pointer-events-none absolute inset-0 rounded-[inherit] focus-visible:outline-none"
    >
      {placingAgain ? null : (
        <span id={helpId} className="sr-only">
          {LIVE_COMMENT_COPY.help}
        </span>
      )}
      <span
        aria-hidden="true"
        className="absolute inset-0 rounded-[inherit] ring-2 ring-brand/60 ring-inset"
      />
      <p role="status" className="sr-only" data-testid="live-probe-readout">
        {readout}
      </p>
      {cursor ? (
        <span
          aria-hidden="true"
          data-testid="crosshair"
          style={{ left: `${cursor.x}%`, top: `${cursor.y}%` }}
          // The white halo keeps the crosshair visible on dark and cobalt content too.
          className="absolute size-8 -translate-x-1/2 -translate-y-1/2 rounded-pill border-2 border-pin-focus bg-brand-soft ring-2 ring-pin-halo"
        >
          <span className="absolute top-1/2 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-pill bg-pin-focus ring-2 ring-pin-halo" />
        </span>
      ) : null}
    </div>
  );
}
