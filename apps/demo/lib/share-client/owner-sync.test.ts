import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../store/types";
import type { PushOutcome } from "./owner-sync";

/**
 * How a second push joins one on its way (4b-4 §5.3): the folder link adds a project only once
 * its link has everything, so a caller that joins must wait for the push in flight and the push
 * again it asked for, never resolve before both.
 */

const PROJECT: Project = {
  id: "p1",
  folderId: "f1",
  name: "Acme",
  source: { kind: "url", url: "https://acme.example/" },
  createdAt: 0,
  updatedAt: 0,
  share: {
    id: "s1",
    token: "token",
    ownerKey: "key",
    createdAt: 0,
    cursor: 0,
    reviewWindowHours: 72,
    reviewEndsAt: null,
  },
};

const manifests: Array<() => void> = [];

vi.mock("../store/store", () => ({
  getSnapshot: () => ({
    status: "ready",
    data: {
      version: 3,
      folders: [],
      projects: [PROJECT],
      comments: [],
      replies: [],
      snapshots: [],
      authorName: null,
    },
  }),
  dispatch: () => {},
}));

vi.mock("../workspace-client/workspace-store", () => ({
  whenSaved: () => Promise.resolve(),
  workspaceBlobs: () => null,
}));

vi.mock("../workspace-client/blob-upload", () => ({ storeWorkspaceBlob: vi.fn() }));

vi.mock("./diff", () => ({ diffState: () => ({}), batchChange: () => [] }));

// Each manifest read waits until the test lets it through, then finds nothing missing.
vi.mock("./api", () => ({
  ownerApi: {
    manifest: () =>
      new Promise((resolve) =>
        manifests.push(() => resolve({ ok: true, value: { missingBlobs: [] } })),
      ),
  },
}));

const { pushNow } = await import("./owner-sync");

/** Lets pending promise callbacks run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  manifests.length = 0;
});

describe("a push joined while one is on its way", () => {
  it("resolves only once the push in flight and the push again it asked for are done", async () => {
    let first: PushOutcome | null = null;
    let joined: PushOutcome | null = null;
    void pushNow("p1").then((outcome) => (first = outcome));
    await settle();
    expect(manifests).toHaveLength(1);

    void pushNow("p1").then((outcome) => (joined = outcome));
    await settle();
    // Joined, not a second push alongside the first.
    expect(manifests).toHaveLength(1);

    manifests[0]?.();
    await settle();
    // The first push is done, and the push again has started: neither caller hears yet.
    expect(manifests).toHaveLength(2);
    expect(first).toBeNull();
    expect(joined).toBeNull();

    manifests[1]?.();
    await settle();
    expect(joined).toBe("done");
    expect(first).toBe("done");
  });
});
