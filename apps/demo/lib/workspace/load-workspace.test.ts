import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addFolder,
  memberSeat,
  NOW,
  PAGES_PROJECT,
  PNG,
  TEST_AUTH_SECRET,
  twoWorkspaces,
  URL_PROJECT,
} from "@/test/workspace-fixture";
import { findMembership } from "../auth/memberships";
import { iconVersionOf } from "../share/brand";
import { addComment } from "./comments";
import { authorName, loadWorkspace, setAuthorName } from "./load-workspace";
import { createProject, trashProject } from "./projects";
import { addReply } from "./replies";
import { addSnapshot } from "./snapshots";
import { storeInline } from "./uploads";

const team = (userId: string) => ({ kind: "team" as const, userId });

// Each member's person key (`people`) is an HMAC keyed from it.
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
});

describe("loadWorkspace", () => {
  it("reads the whole workspace, without trashed projects or anything of another workspace", async () => {
    const { db, a, b } = await twoWorkspaces();
    for (const seat of [a, b]) await addFolder(db, seat.workspaceId);
    await createProject(db, a.workspaceId, PAGES_PROJECT("deck"), NOW);
    await createProject(db, a.workspaceId, URL_PROJECT("web"), NOW);
    await createProject(db, a.workspaceId, URL_PROJECT("old"), NOW);
    await createProject(db, b.workspaceId, URL_PROJECT("theirs"), NOW);
    await addSnapshot(db, a.workspaceId, "web", {
      id: "s1",
      width: 1,
      height: 1,
      createdAt: NOW,
      blobKey: "snapshot:s1",
      sourceUrl: "https://acme.example/",
    });
    await addComment(
      db,
      a.workspaceId,
      "deck",
      { id: "c1", x: 1, y: 1, body: "Hi", author: "Ana", status: "active", pageId: "page-2" },
      a.userId,
      NOW,
    );
    await addComment(
      db,
      a.workspaceId,
      "old",
      { id: "c2", x: 1, y: 1, body: "Gone", author: "Ana", status: "active" },
      a.userId,
      NOW,
    );
    for (const [projectId, commentId] of [
      ["deck", "c1"],
      ["old", "c2"],
    ] as const) {
      const reply = { id: `${commentId}-r`, body: "On it", author: "Ana" };
      await addReply(db, a.workspaceId, projectId, commentId, reply, team(a.userId), NOW);
    }
    await storeInline(db, a.workspaceId, { projectId: "web", key: "snapshot:s1" }, PNG);
    await trashProject(db, a.workspaceId, "old", NOW);
    await setAuthorName(db, a.userId, "Ana");

    const membership = await findMembership(db, a.userId, a.workspaceId);
    if (!membership) throw new Error("no membership");
    const data = await loadWorkspace(db, membership, a.userId);
    expect(data.workspace).toEqual({
      id: a.workspaceId,
      slug: "acme",
      name: "acme",
      fromEmailName: null,
      brandColor: null,
      hasLogo: false,
      iconVersion: iconVersionOf({ name: "acme", color: null, logoKey: null }),
      role: "owner",
      permissions: ["review_links", "trash", "import"],
      ownerName: "Ana",
      avatarSrc: null,
      liveProxy: false,
      siteAccess: false,
      captureUsesSiteAccess: false,
      siteAccessLocalOrigin: null,
    });
    expect(data.folders.map((folder) => folder.id)).toEqual(["f1"]);
    expect(data.projects.map((project) => project.id).sort()).toEqual(["deck", "web"]);
    expect(data.snapshots.map((snapshot) => snapshot.id)).toEqual(["s1"]);
    expect(data.comments.map((comment) => [comment.id, comment.mine])).toEqual([["c1", true]]);
    expect(data.replies.map((reply) => [reply.id, reply.commentId, reply.mine])).toEqual([
      ["c1-r", "c1", true],
    ]);
    expect(data.clientActivity).toEqual([]);
    expect(data.storage).toEqual({ bytes: PNG.length, blobCount: 1, quotaBytes: 5 * 1024 ** 3 });
    expect(data.authorName).toBe("Ana");
    // Storage paths and user ids stay on the server.
    const wire = JSON.stringify(data);
    expect(wire).not.toContain("ws/");
    expect(wire).not.toContain(a.userId);
    expect(await authorName(db, b.userId)).toBeNull();
  });

  it("tells a member what they may do, and the owner's name, but not whose comments are whose", async () => {
    const { db, a } = await twoWorkspaces();
    await setAuthorName(db, a.userId, "Dailen");
    await addFolder(db, a.workspaceId);
    await createProject(db, a.workspaceId, URL_PROJECT("web"), NOW);
    await addComment(
      db,
      a.workspaceId,
      "web",
      { id: "c1", x: 1, y: 1, body: "Hi", author: "Dailen", status: "active" },
      a.userId,
      NOW,
    );
    const ben = await memberSeat(db, a.workspaceId, ["import"], "Ben");
    const membership = await findMembership(db, ben.userId, a.workspaceId);
    if (!membership) throw new Error("no membership");
    const data = await loadWorkspace(db, membership, ben.userId);
    expect(data.workspace).toMatchObject({
      role: "member",
      permissions: ["import"],
      ownerName: "Dailen",
    });
    expect(data.comments[0]).not.toHaveProperty("mine");
  });

  it("says whether live websites are on for the workspace, and only for that one", async () => {
    const { db, a, b } = await twoWorkspaces();
    await db.query("UPDATE workspaces SET live_proxy_enabled = true WHERE id = $1", [
      a.workspaceId,
    ]);
    const load = async (seat: typeof a) => {
      const membership = await findMembership(db, seat.userId, seat.workspaceId);
      if (!membership) throw new Error("no membership");
      return (await loadWorkspace(db, membership, seat.userId)).workspace.liveProxy;
    };
    expect(await load(a)).toBe(true);
    expect(await load(b)).toBe(false);
  });
});
