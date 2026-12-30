import { useEffect, useRef, type RefObject } from "react";
import { SIDEWAYS_PHONE_QUERY } from "@/lib/app-layout";
import { useMediaQuery } from "@/lib/use-media-query";

/** How long a turned phone's layout may take to come to rest, in ms. */
const SETTLE_MS = 1_000;

/**
 * Scrolls the draft's pin (in `layer`, over an image or a snapshot) back into sight when the
 * phone is turned, since the design is then another size and the stage another height: at the top
 * where the composer docked to the bottom would cover it, else no further than it takes. Again as
 * the layout settles, until the person touches the stage. The live site does its own (`LiveDraft`).
 */
export function useDraftInView(
  layer: RefObject<HTMLElement | null>,
  composer: RefObject<HTMLElement | null>,
  draftId: string | null,
): void {
  const sideways = useMediaQuery(SIDEWAYS_PHONE_QUERY);
  const was = useRef(sideways);
  useEffect(() => {
    if (was.current === sideways) return;
    was.current = sideways;
    const pins = layer.current;
    const stage = pins?.closest("main");
    if (!draftId || !pins || !stage) return;
    const reveal = () => {
      const pin = pins.querySelector('[data-status="draft"], [data-status="unsent"]');
      const panel = composer.current?.closest('[role="dialog"]');
      if (!pin) return;
      const covered =
        !sideways &&
        panel &&
        pin.getBoundingClientRect().bottom > panel.getBoundingClientRect().top;
      pin.scrollIntoView({ block: covered ? "start" : "nearest", inline: "nearest" });
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(stage);
    observer.observe(pins);
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      stage.removeEventListener("pointerdown", stop);
    };
    const timer = window.setTimeout(stop, SETTLE_MS);
    stage.addEventListener("pointerdown", stop);
    return stop;
  }, [sideways, draftId, layer, composer]);
}
