import { describe, expect, it } from "vitest";
import type { DraftStorage, StoredDraft } from "@/lib/share-client/draft-storage";
import { LIVE } from "@/test/live-fixture";
import { liveKey } from "./live-pins";
import { restoreDraft } from "./use-viewer-draft";

const ON_LIVE: StoredDraft = {
  x: 30,
  y: 40,
  body: "Bigger button.",
  surfaceKey: liveKey(LIVE.route),
  snapshotId: null,
  pageId: null,
  commentId: "c-1",
  live: LIVE,
};

const kept = (draft: StoredDraft): DraftStorage => ({ load: () => draft, save: () => {} });

describe("a draft restored after a reload", () => {
  it("keeps its place on the live site, on a live page's surface", () => {
    expect(restoreDraft(kept(ON_LIVE))).toMatchObject({
      live: LIVE,
      surfaceKey: liveKey(LIVE.route),
      sending: false,
      crop: null,
    });
  });

  it("drops a place on the live site kept with a snapshot's draft, so it never posts as both", () => {
    const onSnapshot = { ...ON_LIVE, surfaceKey: "snapshot:s1", snapshotId: "s1" };
    const restored = restoreDraft(kept(onSnapshot));
    expect(restored).toMatchObject({ surfaceKey: "snapshot:s1", snapshotId: "s1" });
    expect(restored).not.toHaveProperty("live");
  });

  it("is nothing without a kept draft", () => {
    expect(restoreDraft(undefined)).toBeNull();
  });
});
