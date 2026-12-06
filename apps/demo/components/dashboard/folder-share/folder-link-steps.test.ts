import { beforeEach, describe, expect, it, vi } from "vitest";
import { runLinking, type RowState } from "@/lib/share-client/folder-link-runner";
import type { PushOutcome } from "@/lib/share-client/owner-sync";
import type { Project, ProjectShare } from "@/lib/store/types";
import { folderLinkSteps } from "./folder-link-steps";

/**
 * The folder link's steps against the server (4b-4 §5.3): an Add waits for the project's push
 * and upload to finish, and a project another tab linked first is added with that tab's share.
 */

const mocks = vi.hoisted(() => ({
  project: null as Project | null,
  pushNow: vi.fn<(projectId: string) => Promise<PushOutcome>>(),
  requestDirect: vi.fn(),
  makeShareLink: vi.fn(),
  rereadShare: vi.fn<(projectId: string) => Promise<ProjectShare | null>>(),
}));

vi.mock("@/lib/store/store", () => ({
  getSnapshot: () => ({
    status: "ready",
    data: {
      version: 3,
      folders: [],
      projects: mocks.project ? [mocks.project] : [],
      comments: [],
      replies: [],
      snapshots: [],
      authorName: null,
    },
  }),
  requestDirect: mocks.requestDirect,
}));
vi.mock("@/lib/share-client/owner-sync", () => ({ pushNow: mocks.pushNow }));
vi.mock("@/lib/share-client/linked-share", () => ({ rereadShare: mocks.rereadShare }));
vi.mock("@/lib/share-client/share-size", () => ({
  shareImages: () => Promise.resolve([]),
  shareSizeProblem: () => null,
}));
vi.mock("../../viewer/make-share-link", () => ({ makeShareLink: mocks.makeShareLink }));
vi.mock("../../viewer/project-link-steps", () => ({ projectLinkSteps: () => ({}) }));

const SHARE: ProjectShare = {
  id: "s-winner",
  token: "token",
  ownerKey: "key",
  createdAt: 0,
  cursor: 0,
  reviewWindowHours: 72,
  reviewEndsAt: null,
};

const project = (share?: ProjectShare): Project => ({
  id: "p1",
  folderId: "f1",
  name: "Acme",
  source: { kind: "url", url: "https://acme.example/" },
  createdAt: 0,
  updatedAt: 0,
  ...(share ? { share } : {}),
});

const added = (projectId: string) => ({
  ok: true,
  value: { results: [{ projectId, outcome: "added" }] },
});

const steps = () => folderLinkSteps("f1", 72, () => Promise.resolve(null));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  mocks.project = project(SHARE);
  mocks.pushNow.mockReset();
  mocks.requestDirect.mockReset().mockResolvedValue(added("p1"));
  mocks.makeShareLink.mockReset();
  mocks.rereadShare.mockReset();
});

describe("the folder link's steps", () => {
  it("send the Add only once the project's push and upload are done", async () => {
    let finishPush: (outcome: PushOutcome) => void = () => {};
    mocks.pushNow.mockReturnValue(new Promise((resolve) => (finishPush = resolve)));
    const rows = new Map<string, RowState>();
    const running = runLinking([{ projectId: "p1", step: "sync", shareId: "s-winner" }], steps(), {
      onRow: (projectId, state) => rows.set(projectId, state),
      stopped: () => false,
    });
    await settle();
    expect(mocks.pushNow).toHaveBeenCalledWith("p1");
    expect(mocks.requestDirect).not.toHaveBeenCalled();

    finishPush("done");
    await running;
    expect(mocks.requestDirect).toHaveBeenCalledTimes(1);
    expect(rows.get("p1")).toEqual({ kind: "added" });
  });

  it("add a project another tab linked first with that tab's share, read again", async () => {
    mocks.project = project();
    mocks.makeShareLink.mockResolvedValue({ ok: true, alreadyLinked: true });
    mocks.rereadShare.mockResolvedValue(SHARE);
    mocks.pushNow.mockResolvedValue("done");
    await runLinking([{ projectId: "p1", step: "link" }], steps(), {
      onRow: () => {},
      stopped: () => false,
    });
    expect(mocks.rereadShare).toHaveBeenCalledWith("p1");
    expect(mocks.requestDirect).toHaveBeenCalledWith("PUT", "/folders/f1/share-link/entries", {
      entries: [{ projectId: "p1", shareId: "s-winner" }],
    });
  });

  it("call a project whose winning link never shows unlinked, and add nothing", async () => {
    mocks.project = project();
    mocks.makeShareLink.mockResolvedValue({ ok: true, alreadyLinked: true });
    mocks.rereadShare.mockResolvedValue(null);
    const rows = new Map<string, RowState>();
    await runLinking([{ projectId: "p1", step: "link" }], steps(), {
      onRow: (projectId, state) => rows.set(projectId, state),
      stopped: () => false,
    });
    expect(rows.get("p1")).toMatchObject({ kind: "failed", reason: "unlinked" });
    expect(mocks.requestDirect).not.toHaveBeenCalled();
  });
});
