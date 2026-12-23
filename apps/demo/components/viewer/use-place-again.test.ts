// @vitest-environment happy-dom
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommentLive } from "@/lib/live/comment-live";
import type { Result } from "@/lib/store/store";
import type { Comment } from "@/lib/store/types";
import { LIVE } from "@/test/live-fixture";
import type { ToastInput } from "../ui/ToastProvider";
import type { LiveRelay } from "./use-live-frame";
import {
  placeAgainSelector,
  placesAgain,
  usePlaceAgain,
  type PlaceAgain,
  type PlacingAgain,
} from "./use-place-again";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const COMMENT: Comment = {
  id: "c-live",
  projectId: "p1",
  x: 30,
  y: 40,
  body: "Pro plan price",
  author: "Ana",
  status: "active",
  createdAt: 1,
  updatedAt: 1,
  mine: true,
  live: LIVE,
};

/** Where the pin is placed again: another element on the same page. */
const AGAIN: CommentLive = {
  ...LIVE,
  route: "/pricing?plan=pro&utm_source=mail#faq",
  anchor: { ...LIVE.anchor, selector: "#plans > li:nth-child(3)" },
};

let container: HTMLDivElement;
let root: Root;
let hook: PlaceAgain;
let toasts: ToastInput[];
let relay: ((relay: LiveRelay) => void) | null;
let answer: Result;
const placeCommentAgain = vi.fn((_id: string, _live: CommentLive) => Promise.resolve(answer));
const overlayRef = createRef<HTMLDivElement>();

function Harness({ onHook }: { onHook: (next: PlaceAgain) => void }) {
  onHook(
    usePlaceAgain({
      backend: { placeCommentAgain },
      toast: (toast) => toasts.push(toast),
      numberOf: () => "4",
      frame: {
        listen: (listener) => {
          relay = listener;
          return () => {
            relay = null;
          };
        },
      },
      overlayRef,
    }),
  );
  return createElement("div", { ref: overlayRef, tabIndex: 0, "data-testid": "layer" });
}

const onHook = (next: PlaceAgain) => {
  hook = next;
};

/** Lets the answer's toast, and the frame that takes the crosshair layer away, land. */
async function settle() {
  await act(async () => {
    await vi.runAllTimersAsync();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  toasts = [];
  relay = null;
  answer = { ok: true, value: undefined };
  placeCommentAgain.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(Harness, { onHook })));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("placesAgain", () => {
  const placing: PlacingAgain = { id: "c-live", number: "4", route: LIVE.route };

  it("takes a pin placed on the comment's own page, however its route is written", () => {
    expect(placesAgain(placing, AGAIN)).toBe(true);
  });

  it("never takes one with nothing being placed again, or on another page", () => {
    expect(placesAgain(null, AGAIN)).toBe(false);
    expect(placesAgain(placing, { ...AGAIN, route: "/checkout" })).toBe(false);
  });
});

describe("usePlaceAgain", () => {
  it("starts from the button, puts focus on the crosshair, and saves the first placement", async () => {
    act(() => hook.start(COMMENT));
    expect(hook.placing).toEqual({ id: "c-live", number: "4", route: LIVE.route });
    await settle();
    expect(document.activeElement).toBe(overlayRef.current);

    act(() => hook.place(AGAIN));
    expect(hook.placing).toBeNull();
    // The layer stays one more frame, so the popover that's back can take focus from it.
    expect(hook.keepsLayer).toBe(true);
    expect(placeCommentAgain).toHaveBeenCalledWith("c-live", AGAIN);
    await settle();
    expect(hook.keepsLayer).toBe(false);
    expect(toasts).toEqual([{ message: "Pin 4 placed again" }]);

    // Placing is over: another pin from the page moves nothing.
    act(() => hook.place(AGAIN));
    expect(placeCommentAgain).toHaveBeenCalledTimes(1);
  });

  it("says it couldn't, without Undo, when the server refuses", async () => {
    answer = { ok: false, error: "That change didn't save and was undone." };
    act(() => hook.start(COMMENT));
    act(() => hook.place(AGAIN));
    await settle();
    expect(toasts).toEqual([{ tone: "error", message: "Couldn't place the pin again." }]);
  });

  it("never moves a pin for a placement made without the button, or on another page", () => {
    act(() => hook.place(AGAIN));
    act(() => hook.start(COMMENT));
    act(() => hook.place({ ...AGAIN, route: "/checkout" }));
    expect(placeCommentAgain).not.toHaveBeenCalled();
    expect(hook.placing).not.toBeNull();
  });

  it("never starts for a comment that isn't on the live site", () => {
    const { live: _live, ...onPage } = COMMENT;
    act(() => hook.start({ ...onPage, pageId: "page-1" }));
    expect(hook.placing).toBeNull();
  });

  it("cancels on Escape, giving focus straight from the layer to the Place again button", async () => {
    const button = document.createElement("button");
    button.setAttribute("data-place-again", "c-live");
    document.body.append(button);
    act(() => hook.start(COMMENT));
    await settle();
    expect(hook.keepsLayer).toBe(true);
    expect(document.activeElement).toBe(overlayRef.current);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(hook.placing).toBeNull();
    // Focus moves while the layer is still there, so its leaving hands it nowhere else.
    expect(document.activeElement).toBe(button);
    expect(hook.keepsLayer).toBe(true);
    await settle();
    expect(hook.keepsLayer).toBe(false);
    expect(document.activeElement).toBe(button);
    expect(document.querySelector(placeAgainSelector("c-live"))).toBe(button);
    expect(placeCommentAgain).not.toHaveBeenCalled();
    button.remove();
  });

  it("cancels on Escape pressed inside the site", () => {
    act(() => hook.start(COMMENT));
    act(() => relay?.({ type: "key", key: "Escape" }));
    expect(hook.placing).toBeNull();
    // Heard only while placing.
    expect(relay).toBeNull();
  });

  it("lets go quietly when the pin leaves the stage", async () => {
    act(() => hook.start(COMMENT));
    act(() => hook.release());
    expect(hook.placing).toBeNull();
    await settle();
    expect(hook.keepsLayer).toBe(false);
    await settle();
    expect(toasts).toEqual([]);
  });
});
