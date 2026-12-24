// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE } from "@/test/live-fixture";
import { LIVE_COMMENT_COPY } from "./live-comment-copy";
import { liveKey } from "./live-pins";
import type { Draft } from "./types";
import { useRestoredLiveDraft } from "./use-restored-live-draft";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RESTORED = "This comment wasn't sent before the page closed. Retry to post it, or cancel it.";

const ON_LIVE: Draft = {
  x: 30,
  y: 40,
  body: "Bigger button.",
  surfaceKey: liveKey(LIVE.route),
  snapshotId: null,
  pageId: null,
  live: LIVE,
  commentId: "c-1",
  sending: false,
  error: RESTORED,
  crop: null,
};

let container: HTMLDivElement;
let root: Root;
let shown: Draft | null;
const live = { showForNow: vi.fn(), showRoute: vi.fn() };
const setBreakpoint = vi.fn();

/** Hands each render's draft to the test. */
function Harness({
  restored,
  liveApplies,
  owner,
  onDraft,
}: {
  restored: Draft | null;
  liveApplies: boolean;
  owner: boolean;
  onDraft: (draft: Draft | null) => void;
}) {
  const [draft, setDraft] = useState(restored);
  useRestoredLiveDraft({ draft, setDraft, liveApplies, live, setBreakpoint, owner });
  onDraft(draft);
  return null;
}

function render(restored: Draft | null, liveApplies = true, owner = false) {
  act(() =>
    root.render(
      createElement(Harness, {
        restored,
        liveApplies,
        owner,
        onDraft: (draft: Draft | null) => {
          shown = draft;
        },
      }),
    ),
  );
}

beforeEach(() => {
  live.showForNow.mockClear();
  live.showRoute.mockClear();
  setBreakpoint.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("a live draft restored after a reload", () => {
  it("takes the live site to its page and breakpoint, for now, and stays unsent to retry", () => {
    render(ON_LIVE);
    expect(setBreakpoint).toHaveBeenCalledExactlyOnceWith("tablet");
    expect(live.showForNow).toHaveBeenCalledExactlyOnceWith("live");
    expect(live.showRoute).toHaveBeenCalledExactlyOnceWith(LIVE.route);
    expect(shown).toEqual(ON_LIVE);
    render(ON_LIVE);
    expect(live.showRoute).toHaveBeenCalledOnce();
  });

  it("is kept to copy, with the guest's note, when there's no live site to go to (W54)", () => {
    render(ON_LIVE, false);
    expect(live.showRoute).not.toHaveBeenCalled();
    expect(shown).toEqual({
      ...ON_LIVE,
      liveOff: true,
      error: LIVE_COMMENT_COPY.keptNoteGuest,
    });
  });

  it("is kept to copy when its place wasn't kept, so it's never posted without a pin", () => {
    const { live: _live, ...placeless } = ON_LIVE;
    render(placeless);
    expect(live.showRoute).not.toHaveBeenCalled();
    expect(shown).toMatchObject({ liveOff: true, error: LIVE_COMMENT_COPY.keptNoteGuest });
    expect(shown?.live).toBeUndefined();
  });

  it("leaves a draft on a snapshot or page alone", () => {
    const onSnapshot: Draft = { ...ON_LIVE, surfaceKey: "snapshot:s1", snapshotId: "s1" };
    delete onSnapshot.live;
    render(onSnapshot, false);
    expect(shown).toEqual(onSnapshot);
    expect(live.showForNow).not.toHaveBeenCalled();
  });
});

describe("a live draft once the live site goes", () => {
  it("is kept to copy, with the member's note in the team's viewer", () => {
    render({ ...ON_LIVE, error: null }, true, true);
    expect(shown?.liveOff).toBeUndefined();
    render({ ...ON_LIVE, error: null }, false, true);
    expect(shown).toMatchObject({ liveOff: true, error: LIVE_COMMENT_COPY.keptNote });
  });

  it("waits while it's being sent", () => {
    render({ ...ON_LIVE, sending: "posting", error: null }, false);
    expect(shown?.liveOff).toBeUndefined();
  });
});
