import { describe, expect, it } from "vitest";
import { reduce, type Action } from "../store/reducer";
import type { Comment, Project, Reply, SquintData } from "../store/types";
import {
  HAS_CLIENT_REPLIES,
  LIVE_OFF,
  NOT_A_MEMBER,
  passwordRefusal,
  refusalMessage,
  SAVE_FAILED,
  writesFor,
} from "./mutations";

const project = (id: string, folderId: string): Project => ({
  id,
  folderId,
  name: id,
  source: { kind: "url", url: "https://acme.example/" },
  createdAt: 1,
  updatedAt: 1,
});

const comment: Comment = {
  id: "c1",
  projectId: "p1",
  x: 10,
  y: 20,
  body: "Fix",
  author: "Ana",
  status: "active",
  createdAt: 5,
  updatedAt: 5,
};

const DATA: SquintData = {
  version: 3,
  folders: [
    { id: "f1", name: "Work", createdAt: 0, parentId: null },
    { id: "f2", name: "Inner", createdAt: 1, parentId: "f1" },
    { id: "f3", name: "Other", createdAt: 2, parentId: null },
  ],
  projects: [
    project("p1", "f1"),
    project("p2", "f2"),
    {
      ...project("p3", "f3"),
      share: {
        id: "s1",
        token: "t",
        ownerKey: "k",
        createdAt: 1,
        cursor: 2,
        reviewWindowHours: 72,
        reviewEndsAt: 1 + 72 * 3_600_000,
      },
    },
  ],
  comments: [comment],
  snapshots: [],
  replies: [],
  authorName: null,
};

const writes = (action: Action) => writesFor(action, DATA, reduce(DATA, action));

const CONTEXT = { ownerName: "Dailen", workspaceName: "Acme" };

describe("writesFor", () => {
  it("trashes every project in a folder's subtree before deleting the folder", () => {
    expect(writes({ type: "folder/delete", id: "f1", at: 9 })).toEqual([
      { method: "DELETE", path: "/projects/p1", body: {}, tolerate: [404] },
      { method: "DELETE", path: "/projects/p2", body: {}, tolerate: [404] },
      { method: "DELETE", path: "/folders/f1", body: {}, tolerate: [404] },
    ]);
  });

  it("takes back a page project whose upload failed with abandon, never the trash", () => {
    const action: Action = { type: "project/abandon", id: "p1" };
    expect(writes(action)).toEqual([{ method: "POST", path: "/projects/p1/abandon", body: {} }]);
    expect(reduce(DATA, action).projects.map((entry) => entry.id)).not.toContain("p1");
    expect(reduce(DATA, action).comments.filter((entry) => entry.projectId === "p1")).toEqual([]);
  });

  it("sends who sees a comment or reply on its own, and says why a client's reply refuses it", () => {
    const hide: Action = { type: "comment/set-team-only", id: "c1", teamOnly: true, at: 9 };
    expect(writes(hide)).toEqual([
      { method: "PATCH", path: "/projects/p1/comments/c1", body: { teamOnly: true } },
    ]);
    const hidden = reduce(DATA, hide);
    const show: Action = { type: "comment/set-team-only", id: "c1", teamOnly: false, at: 10 };
    expect(writesFor(show, hidden, reduce(hidden, show))).toEqual([
      { method: "PATCH", path: "/projects/p1/comments/c1", body: { teamOnly: false } },
    ]);
    // Already as asked: the store changes nothing, so nothing is sent.
    expect(reduce(DATA, { ...hide, teamOnly: false })).toBe(DATA);
    expect(refusalMessage(hide, 409, { error: "has-client-replies" }, CONTEXT)).toBe(
      HAS_CLIENT_REPLIES,
    );
    const reply: Reply = {
      id: "r1",
      projectId: "p1",
      commentId: "c1",
      body: "Hi",
      author: "A",
      createdAt: 6,
    };
    const withReply = { ...DATA, replies: [reply] };
    const hideReply: Action = { type: "reply/set-team-only", id: "r1", teamOnly: true };
    expect(writesFor(hideReply, withReply, reduce(withReply, hideReply))).toEqual([
      { method: "PATCH", path: "/projects/p1/comments/c1/replies/r1", body: { teamOnly: true } },
    ]);
  });

  it("carries a new or restored comment's and reply's team-only flag", () => {
    const hidden: Comment = { ...comment, id: "c9", teamOnly: true };
    const [added] = writes({ type: "comment/add", comment: hidden });
    expect(added?.body).toMatchObject({ id: "c9", teamOnly: true });
    const [restored] = writes({ type: "comment/restore", comment: hidden });
    expect(restored?.body).toMatchObject({ id: "c9", teamOnly: true });
    const reply: Reply = {
      id: "r9",
      projectId: "p1",
      commentId: "c1",
      body: "Hi",
      author: "A",
      createdAt: 6,
      teamOnly: true,
    };
    expect(writes({ type: "reply/add", reply })[0]?.body).toMatchObject({ teamOnly: true });
    expect(writes({ type: "reply/restore", reply })[0]?.body).toMatchObject({ teamOnly: true });
  });

  it("finds a comment's project for its edits, and sends nothing for one it doesn't know", () => {
    expect(writes({ type: "comment/edit", id: "c1", body: "Done", at: 9 })).toEqual([
      { method: "PATCH", path: "/projects/p1/comments/c1", body: { body: "Done" } },
    ]);
    expect(writes({ type: "comment/edit", id: "nope", body: "Done", at: 9 })).toEqual([]);
  });

  it("sends who an edit mentions only when the edit says it changed", () => {
    const edit = { type: "comment/edit" as const, id: "c1", body: "@Ben", at: 9 };
    expect(writes({ ...edit, mentions: ["k-ben"] })[0]?.body).toEqual({
      body: "@Ben",
      mentions: ["k-ben"],
    });
    expect(writes({ ...edit, mentions: [] })[0]?.body).toEqual({ body: "@Ben", mentions: [] });
    expect(writes(edit)[0]?.body).toEqual({ body: "@Ben" });
  });

  it("posts a new or restored comment's mentions, but never a client's", () => {
    const mentioning: Comment = { ...comment, id: "c2", mentions: ["k-ben"] };
    expect(writes({ type: "comment/add", comment: mentioning })[0]?.body).toMatchObject({
      mentions: ["k-ben"],
    });
    expect(writes({ type: "comment/restore", comment: mentioning })[0]?.body).toMatchObject({
      mentions: ["k-ben"],
    });
    const client = { ...mentioning, fromClient: true as const };
    expect(writes({ type: "comment/restore", comment: client })[0]?.body).not.toHaveProperty(
      "mentions",
    );
  });

  it("sends a priority, or none as null, to the comment, and nothing when it's unchanged", () => {
    expect(writes({ type: "comment/set-priority", id: "c1", priority: "must", at: 9 })).toEqual([
      { method: "PATCH", path: "/projects/p1/comments/c1", body: { priority: "must" } },
    ]);
    const marked: Action = { type: "comment/set-priority", id: "c1", priority: "should", at: 9 };
    const before = reduce(DATA, marked);
    const clear: Action = { type: "comment/set-priority", id: "c1", priority: null, at: 10 };
    expect(writesFor(clear, before, reduce(before, clear))).toEqual([
      { method: "PATCH", path: "/projects/p1/comments/c1", body: { priority: null } },
    ]);
    expect(writes({ type: "comment/set-priority", id: "nope", priority: "nit", at: 9 })).toEqual(
      [],
    );
    expect(refusalMessage(marked, 404, null, CONTEXT)).toBe(
      "This comment is no longer here. It may have been deleted in another tab.",
    );
  });

  it("sends an assignee, or nobody as null, on its own, and says why one was refused", () => {
    const ben = "BBBBBBBBBBBBBBBBBBBBBB";
    const assign: Action = { type: "comment/set-assignee", id: "c1", assignee: ben };
    expect(writes(assign)).toEqual([
      { method: "PATCH", path: "/projects/p1/comments/c1", body: { assignee: ben } },
    ]);
    const assigned = reduce(DATA, assign);
    const clear: Action = { type: "comment/set-assignee", id: "c1", assignee: null };
    expect(writesFor(clear, assigned, reduce(assigned, clear))).toEqual([
      { method: "PATCH", path: "/projects/p1/comments/c1", body: { assignee: null } },
    ]);
    expect(reduce(assigned, assign), "the store sends nothing for no change").toBe(assigned);
    const undo: Action = { type: "comment/set-assignee", id: "c1", assignee: ben, restore: true };
    expect(writes(undo)[0]?.body, "an Undo emails nobody (D34)").toEqual({
      assignee: ben,
      restore: true,
    });
    expect(writes({ type: "comment/set-assignee", id: "nope", assignee: ben })).toEqual([]);
    expect(refusalMessage(assign, 422, { error: "not-a-member" }, CONTEXT)).toBe(NOT_A_MEMBER);
    expect(refusalMessage(assign, 404, null, CONTEXT)).toBe(
      "This comment is no longer here. It may have been deleted in another tab.",
    );
    expect(refusalMessage(assign, 500, null, CONTEXT)).toBe(SAVE_FAILED);
  });

  it("restores an assigned comment, then its assignee, on its own, an ex-member's 422 tolerated", () => {
    const ben = "BBBBBBBBBBBBBBBBBBBBBB";
    for (const restored of [
      { ...comment, id: "c2", assignee: ben, mine: true as const },
      { ...comment, id: "c2", assignee: ben, fromClient: true as const },
    ]) {
      const [post, assign, ...rest] = writes({ type: "comment/restore", comment: restored });
      expect(post?.body).not.toHaveProperty("assignee");
      expect(assign).toEqual({
        method: "PATCH",
        path: "/projects/p1/comments/c2",
        body: { assignee: ben, restore: true },
        tolerate: [422],
      });
      expect(rest).toEqual([]);
    }
    expect(writes({ type: "comment/restore", comment: { ...comment, id: "c2" } })).toHaveLength(1);
  });

  it("sends a moved pin with where it was, and an Undo as another move (D44)", () => {
    const rect = { x: 0, y: 0, width: 800, height: 600 };
    const onPage: Comment = { ...comment, pageId: "page-1", crop: { blobKey: "crop:c1", rect } };
    const data: SquintData = { ...DATA, comments: [onPage] };
    const moved: Action = {
      type: "comment/move",
      id: "c1",
      x: 40,
      y: 50,
      cropPin: { x: 80, y: 120 },
      at: 9,
    };
    const after = reduce(data, moved);
    expect(writesFor(moved, data, after)).toEqual([
      {
        method: "PATCH",
        path: "/projects/p1/comments/c1",
        body: { position: { x: 40, y: 50 }, cropPin: { x: 80, y: 120 } },
      },
    ]);
    const undo: Action = { type: "comment/move", id: "c1", x: 10, y: 20, at: 10 };
    expect(writesFor(undo, after, reduce(after, undo))).toEqual([
      { method: "PATCH", path: "/projects/p1/comments/c1", body: { position: { x: 10, y: 20 } } },
    ]);
    expect(refusalMessage(moved, 404, null, CONTEXT)).toBe(
      "This comment is no longer here. It may have been deleted in another tab.",
    );
    expect(refusalMessage(moved, 500, null, CONTEXT)).toBe(SAVE_FAILED);
  });

  it("restores a deleted comment with its priority, the member's own and a client's", () => {
    for (const restored of [
      { ...comment, id: "c2", priority: "must" as const, mine: true as const },
      { ...comment, id: "c2", priority: "nit" as const, fromClient: true as const },
    ]) {
      const [write] = writes({ type: "comment/restore", comment: restored });
      expect(write?.body).toMatchObject({ id: "c2", priority: restored.priority });
    }
  });

  it("posts a comment placed on the live site with where it is, and says why live-off refused it", () => {
    const live: Comment["live"] = {
      route: "/pricing",
      anchor: { selector: "#cta", xPct: 10, yPct: 50, viewportXPct: 20, viewportYPct: 30 },
      viewport: { width: 1440, height: 900 },
      breakpoint: "desktop",
    };
    const add: Action = { type: "comment/add", comment: { ...comment, id: "c-live", live } };
    const [write] = writes(add);
    expect(write?.body).toMatchObject({ id: "c-live", live });
    expect(refusalMessage(add, 422, { error: "live-off" }, CONTEXT)).toBe(LIVE_OFF);
    expect(refusalMessage(add, 422, { error: "unknown-surface" }, CONTEXT)).not.toBe(LIVE_OFF);
    // An Undo putting it back while they're off is refused as any other save (CD).
    const restore: Action = {
      type: "comment/restore",
      comment: { ...comment, id: "c-live", live },
    };
    expect(refusalMessage(restore, 422, { error: "live-off" }, CONTEXT)).toBe(SAVE_FAILED);
  });

  it("places a live pin again with its new place alone (W47b)", () => {
    const live: Comment["live"] = {
      route: "/pricing",
      anchor: { selector: "#plans", xPct: 10, yPct: 50, viewportXPct: 20, viewportYPct: 30 },
      viewport: { width: 1440, height: 900 },
      breakpoint: "desktop",
    };
    expect(writes({ type: "comment/place-again", id: "c1", live, at: 9 })).toEqual([
      { method: "PATCH", path: "/projects/p1/comments/c1", body: { live } },
    ]);
    expect(writes({ type: "comment/place-again", id: "gone", live, at: 9 })).toEqual([]);
  });

  it("sends a comment without its project id, and accepts a re-added one as done", () => {
    const [write] = writes({ type: "comment/restore", comment: { ...comment, id: "c2" } });
    expect(write).toEqual({
      method: "POST",
      path: "/projects/p1/comments",
      body: { ...comment, id: "c2", projectId: undefined, restore: true },
      tolerate: [409],
    });
    expect(write?.body).not.toHaveProperty("projectId");
  });

  it("restores a client's comment only as a client's: never re-posted as the member's", () => {
    const restored = writes({ type: "comment/restore", comment: { ...comment, fromClient: true } });
    const body = { ...comment, projectId: undefined };
    // A 404 (the review link no longer has it) refuses the Undo.
    expect(restored).toEqual([
      {
        method: "POST",
        path: "/projects/p1/comments",
        body: { ...body, fromShare: true },
        tolerate: [409],
      },
    ]);
    expect(restored[0]?.body).not.toHaveProperty("fromClient");
    const action: Action = { type: "comment/restore", comment: { ...comment, fromClient: true } };
    expect(refusalMessage(action, 404, null, CONTEXT)).toBe(
      "Couldn't bring the comment back, because it's no longer on the review link.",
    );
  });

  it("restores the member's own edited comment with when it was edited, and never says whose", () => {
    const own: Comment = { ...comment, id: "c2", editedAt: 7, mine: true };
    const [write] = writes({ type: "comment/restore", comment: own });
    expect(write?.body).toMatchObject({ id: "c2", editedAt: 7 });
    expect(write?.body).not.toHaveProperty("mine");
  });

  it("never sends whose a new comment is, nor the photo and team only the server says", () => {
    const stamped: Comment = {
      ...comment,
      id: "c3",
      mine: true,
      team: true,
      authorAvatar: "/api/w/w1/people/AAAAAAAAAAAAAAAAAAAAAA/avatar?v=1",
    };
    for (const action of [
      { type: "comment/add", comment: stamped },
      { type: "comment/restore", comment: stamped },
    ] satisfies Action[]) {
      const [write] = writes(action);
      for (const field of ["mine", "team", "authorAvatar"]) {
        expect(write?.body).not.toHaveProperty(field);
      }
    }
  });

  it("leaves a new comment's user agent to the server, and an Undo sends back the one recorded", () => {
    const clientInfo = { userAgent: "Posted from here", viewport: { width: 1440, height: 900 } };
    const own: Comment = { ...comment, id: "c4", mine: true, clientInfo };
    const [added] = writes({ type: "comment/add", comment: own });
    expect(added?.body).toMatchObject({ clientInfo: { viewport: clientInfo.viewport } });
    expect(added?.body).not.toHaveProperty("clientInfo.userAgent");
    // Deleted, then Undo: the details it was posted with, not re-read from this browser.
    const [restored] = writes({ type: "comment/restore", comment: own });
    expect(restored?.body).toMatchObject({ clientInfo });
  });

  it("never sends a client's browser details: the server reads them from the review link", () => {
    const clientInfo = { userAgent: "The guest's", dpr: 3 };
    const guest: Comment = { ...comment, fromClient: true, clientInfo };
    const [restored] = writes({ type: "comment/restore", comment: guest });
    expect(restored?.body).not.toHaveProperty("clientInfo");
  });

  it("sends nothing to take out a comment the server already deleted", () => {
    expect(writes({ type: "comment/removed", id: "c1" })).toEqual([]);
    expect(reduce(DATA, { type: "comment/removed", id: "c1" }).comments).toEqual([]);
  });

  it("saves a pull's snapshots before its comments, then the new pull position", () => {
    const snapshot = {
      id: "snap",
      projectId: "p3",
      width: 800,
      height: 600,
      createdAt: 7,
      blobKey: "snapshot:snap",
      sourceUrl: "https://acme.example/",
    };
    const pulled = { ...comment, id: "guest", projectId: "p3", snapshotId: "snap" };
    const result = writes({
      type: "share/merge",
      id: "p3",
      comments: [pulled],
      snapshots: [snapshot],
      cursor: 5,
      at: 11,
    });
    expect(result.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "POST /projects/p3/snapshots",
      "POST /projects/p3/comments",
      "PATCH /projects/p3/share-link",
    ]);
    expect(result[2]?.body).toEqual({ cursor: 5, lastSyncedAt: 11 });
  });

  it("saves a guest's comment with the priority they picked", () => {
    const pulled: Comment = { ...comment, id: "guest", projectId: "p3", fromClient: true };
    const [write] = writes({
      type: "share/merge",
      id: "p3",
      comments: [{ ...pulled, priority: "must" }],
      snapshots: [],
      cursor: 5,
      at: 11,
    });
    expect(write?.body).toMatchObject({ id: "guest", priority: "must", fromShare: true });
  });

  it("saves a pull's guest replies after the comments they answer, sending nothing but their id", () => {
    const pulled: Comment = { ...comment, id: "guest", projectId: "p3", fromClient: true };
    const reply = (id: string, commentId: string): Reply => ({
      id,
      projectId: "p3",
      commentId,
      body: "Thanks!",
      author: "Cleo",
      createdAt: 8,
      fromClient: true,
      clientInfo: { userAgent: "The guest's", dpr: 3 },
    });
    const result = writes({
      type: "share/merge",
      id: "p3",
      comments: [pulled],
      replies: [reply("k-1", "guest")],
      snapshots: [],
      cursor: 5,
      at: 11,
    });
    expect(result.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "POST /projects/p3/comments",
      "POST /projects/p3/comments/guest/replies",
      "PATCH /projects/p3/share-link",
    ]);
    expect(result[1]).toMatchObject({
      body: { id: "k-1", body: "Thanks!", author: "Cleo", createdAt: 8, fromShare: true },
      tolerate: [404, 409],
    });
    expect(result[1]?.body).not.toHaveProperty("clientInfo");
  });

  it("copies a pulled client edit from the link, sending no words, and only for a comment still here", () => {
    const guest: Comment = { ...comment, id: "guest", projectId: "p3", fromClient: true };
    const before = { ...DATA, comments: [...DATA.comments, guest] };
    const edit = { id: "guest", body: "Planted?", editedAt: 9 };
    const merge = {
      type: "share/merge" as const,
      id: "p3",
      comments: [],
      snapshots: [],
      edits: [edit],
      cursor: 6,
      at: 12,
    };
    const result = writesFor(merge, before, reduce(before, merge));
    expect(result).toEqual([
      {
        method: "POST",
        path: "/projects/p3/comments/guest/client-edit",
        body: {},
        tolerate: [404],
      },
      { method: "PATCH", path: "/projects/p3/share-link", body: { cursor: 6, lastSyncedAt: 12 } },
    ]);
    // Deleted here before the edit arrived: nothing to copy it onto.
    expect(writesFor(merge, DATA, reduce(DATA, merge)).map((write) => write.path)).toEqual([
      "/projects/p3/share-link",
    ]);
  });

  it("attaches a new link with its secrets and window, and revoking one already gone counts as done", () => {
    const share = {
      id: "s9",
      token: "tok",
      ownerKey: "key",
      createdAt: 3,
      cursor: 0,
      reviewWindowHours: 24,
      reviewEndsAt: 3 + 24 * 3_600_000,
    };
    expect(writes({ type: "project/share", id: "p1", share })).toEqual([
      {
        method: "PUT",
        path: "/projects/p1/share-link",
        body: { shareId: "s9", token: "tok", ownerKey: "key", reviewWindow: "24h" },
      },
    ]);
    expect(writes({ type: "project/unshare", id: "p3" })).toEqual([
      { method: "DELETE", path: "/projects/p3/share-link", body: {}, tolerate: [404] },
    ]);
  });
});

describe("reply writes", () => {
  const reply: Reply = {
    id: "r1",
    projectId: "p1",
    commentId: "c1",
    body: "On it",
    author: "Ana",
    createdAt: 6,
    mine: true,
  };
  const threaded: SquintData = { ...DATA, replies: [reply] };
  const replyWrites = (action: Action, data = threaded) =>
    writesFor(action, data, reduce(data, action));
  const PATH = "/projects/p1/comments/c1/replies";

  it("posts a new reply under its comment, never saying whose it is nor its user agent", () => {
    const clientInfo = { userAgent: "Posted from here", dpr: 2 };
    const stamped: Reply = {
      ...reply,
      id: "r2",
      team: true,
      authorAvatar: "/api/w/w1/people/AAAAAAAAAAAAAAAAAAAAAA/avatar?v=1",
      clientInfo,
    };
    expect(replyWrites({ type: "reply/add", reply: stamped })).toEqual([
      {
        method: "POST",
        path: PATH,
        body: { id: "r2", body: "On it", author: "Ana", createdAt: 6, clientInfo: { dpr: 2 } },
      },
    ]);
  });

  it("sends an edit or a delete to where the reply is, and nothing for one it doesn't know", () => {
    expect(replyWrites({ type: "reply/edit", id: "r1", body: "Done", at: 9 })).toEqual([
      { method: "PATCH", path: `${PATH}/r1`, body: { body: "Done" } },
    ]);
    expect(replyWrites({ type: "reply/delete", id: "r1" })).toEqual([
      { method: "DELETE", path: `${PATH}/r1`, body: {}, tolerate: [404] },
    ]);
    expect(replyWrites({ type: "reply/edit", id: "nope", body: "Done", at: 9 })).toEqual([]);
    expect(
      replyWrites({ type: "reply/edit", id: "r1", body: "Done", mentions: ["k-ben"], at: 9 }),
    ).toEqual([
      { method: "PATCH", path: `${PATH}/r1`, body: { body: "Done", mentions: ["k-ben"] } },
    ]);
    expect(replyWrites({ type: "reply/delete", id: "nope" })).toEqual([]);
    expect(replyWrites({ type: "reply/removed", id: "r1" })).toEqual([]);
  });

  it("undoes the delete of one's own reply with its times and recorded browser details", () => {
    const clientInfo = { userAgent: "Posted from here", dpr: 2 };
    const own: Reply = { ...reply, editedAt: 8, clientInfo };
    expect(replyWrites({ type: "reply/restore", reply: own }, DATA)).toEqual([
      {
        method: "POST",
        path: PATH,
        body: {
          id: "r1",
          body: "On it",
          author: "Ana",
          createdAt: 6,
          editedAt: 8,
          clientInfo,
          restore: true,
        },
        tolerate: [409],
      },
    ]);
  });

  it("undoes a comment's delete with the comment first, then its replies (D25)", () => {
    const deleted = reduce(threaded, { type: "comment/delete", id: "c1" });
    expect(deleted.replies).toEqual([]);
    const second: Reply = { ...reply, id: "r2", createdAt: 7 };
    const action: Action = { type: "comment/restore", comment, replies: [reply, second] };
    const result = writesFor(action, deleted, reduce(deleted, action));
    expect(
      result.map(({ method, path, body }) => `${method} ${path} ${(body as Reply).id}`),
    ).toEqual(["POST /projects/p1/comments c1", `POST ${PATH} r1`, `POST ${PATH} r2`]);
    expect(result.every((write) => write.tolerate?.includes(409))).toBe(true);
  });

  it("says the comment is gone when a reply can't be posted under it, and the reply when it can't change", () => {
    const add: Action = { type: "reply/add", reply };
    expect(refusalMessage(add, 404, null, CONTEXT)).toMatch(/This comment is no longer here/);
    expect(refusalMessage({ type: "reply/restore", reply }, 404, null, CONTEXT)).toMatch(
      /This comment is no longer here/,
    );
    const edit: Action = { type: "reply/edit", id: "r1", body: "Done", at: 9 };
    expect(refusalMessage(edit, 404, null, CONTEXT)).toBe(
      "This reply is no longer here. It may have been deleted in another tab.",
    );
    expect(refusalMessage(edit, 500, null, CONTEXT)).toBe(SAVE_FAILED);
  });
});

describe("review window writes", () => {
  it("sends the window by name to the link's settings, no limit as none", () => {
    expect(writes({ type: "share/window", id: "p3", hours: 168 })).toEqual([
      { method: "PATCH", path: "/projects/p3/share-link/settings", body: { reviewWindow: "7d" } },
    ]);
    expect(writes({ type: "share/window", id: "p3", hours: null })).toEqual([
      { method: "PATCH", path: "/projects/p3/share-link/settings", body: { reviewWindow: "none" } },
    ]);
  });

  it("sends nothing to put back a window the server already has", () => {
    expect(writes({ type: "share/window-restore", id: "p3", hours: 24 })).toEqual([]);
    const review = { id: "p3", hours: 24, extendedUntil: 9, commentsPausedAt: 8, signOff: null };
    expect(writes({ type: "share/review", ...review })).toEqual([]);
  });

  it("says the link is gone when the server no longer has it", () => {
    expect(
      refusalMessage({ type: "share/window", id: "p3", hours: 24 }, 404, null, CONTEXT),
    ).toMatch(/share link is no longer here/);
  });
});

describe("link password", () => {
  it("never sends anything for the store's copy: the password went to the server by itself", () => {
    expect(writes({ type: "share/password", id: "p3", passwordSetAt: 9 })).toEqual([]);
    expect(writes({ type: "share/password", id: "p3", passwordSetAt: null })).toEqual([]);
  });

  it("says why a change didn't happen", () => {
    expect(passwordRefusal(404, false, null, CONTEXT)).toMatch(/share link is no longer here/);
    expect(passwordRefusal(400, false, null, CONTEXT)).toBe("Use 8 to 128 characters.");
    expect(passwordRefusal(0, false, null, CONTEXT)).toMatch(/didn't save/);
    expect(passwordRefusal(500, true, null, CONTEXT)).toMatch(/wasn't removed/);
  });
});

describe("archive and label writes", () => {
  it("archives and unarchives through the archive route", () => {
    expect(writes({ type: "project/archive", id: "p1", archived: true, at: 9 })).toEqual([
      { method: "PUT", path: "/projects/p1/archive", body: { archived: true } },
    ]);
    expect(writes({ type: "project/archive", id: "p1", archived: false, at: 9 })).toEqual([
      { method: "PUT", path: "/projects/p1/archive", body: { archived: false } },
    ]);
  });

  it("sets and clears a label through the label route", () => {
    expect(writes({ type: "project/label", id: "p2", label: "Urgent" })).toEqual([
      { method: "PUT", path: "/projects/p2/label", body: { label: "Urgent" } },
    ]);
    expect(writes({ type: "project/label", id: "p2", label: null })).toEqual([
      { method: "PUT", path: "/projects/p2/label", body: { label: null } },
    ]);
  });
});

describe("stage writes", () => {
  it("sets and clears a stage through the stage route", () => {
    expect(writes({ type: "project/stage", id: "p2", stage: "on-hold", at: 9 })).toEqual([
      { method: "PUT", path: "/projects/p2/stage", body: { stage: "on-hold" } },
    ]);
    expect(writes({ type: "project/stage", id: "p2", stage: null, at: 9 })).toEqual([
      { method: "PUT", path: "/projects/p2/stage", body: { stage: null } },
    ]);
  });
});

describe("refusalMessage", () => {
  it("says a thing was deleted elsewhere for a 404, and asks to retry otherwise", () => {
    const rename: Action = { type: "project/rename", id: "p1", name: "X", at: 2 };
    expect(refusalMessage(rename, 404, null, CONTEXT)).toMatch(/deleted in another tab/);
    expect(
      refusalMessage({ type: "folder/rename", id: "f1", name: "X" }, 404, null, CONTEXT),
    ).toMatch(/This folder is no longer here/);
    expect(refusalMessage(rename, 0, null, CONTEXT)).toBe(SAVE_FAILED);
    expect(refusalMessage(rename, 500, null, CONTEXT)).toBe(SAVE_FAILED);
  });
});

describe("refusals from a switch turned off since the page loaded", () => {
  const off = (permission: string) => ({ error: "not-allowed", permission });

  it("names the switch and who to ask, wherever the action was", () => {
    const trash: Action = { type: "project/delete", id: "p1", at: 2 };
    expect(refusalMessage(trash, 403, off("projects.trash"), CONTEXT)).toBe(
      "You can no longer move projects to trash or restore them. Ask Dailen if you need to.",
    );
    const window: Action = { type: "share/window", id: "p3", hours: 24 };
    expect(refusalMessage(window, 403, off("links.manage"), CONTEXT)).toBe(
      "You can no longer change this link. Ask Dailen if you need to.",
    );
    expect(passwordRefusal(403, false, off("links.manage"), CONTEXT)).toBe(
      "You can no longer change this link. Ask Dailen if you need to.",
    );
  });

  it("says why Undo can't bring a trashed project back, without asking anyone", () => {
    const restore: Action = {
      type: "project/restore",
      project: project("p9", "f1"),
      replies: [],
      comments: [],
      snapshots: [],
    };
    expect(refusalMessage(restore, 403, off("projects.trash"), CONTEXT)).toBe(
      "Couldn't bring back p9, because you can no longer restore projects.",
    );
  });

  it("asks the workspace's owner when they have no name", () => {
    const trash: Action = { type: "project/delete", id: "p1", at: 2 };
    expect(
      refusalMessage(trash, 403, off("projects.trash"), { ownerName: null, workspaceName: "Acme" }),
    ).toMatch(/Ask the workspace's owner if you need to\.$/);
  });
});

describe("reaction writes", () => {
  const ben = { key: "k-ben", name: "Ben", team: true as const };
  const reply: Reply = {
    id: "r1",
    projectId: "p1",
    commentId: "c1",
    body: "Hi",
    author: "A",
    createdAt: 6,
  };
  const withReply = { ...DATA, replies: [reply] };
  const set = (on: boolean, replyId?: string): Action => ({
    type: "reaction/set",
    commentId: "c1",
    ...(replyId ? { replyId } : {}),
    reaction: "good",
    on,
    actor: ben,
  });

  it("puts a reaction on a comment or a reply with PUT and takes it off with DELETE, a 404 meaning gone", () => {
    expect(writes(set(true))).toEqual([
      { method: "PUT", path: "/projects/p1/comments/c1/reactions/good", body: {}, tolerate: [404] },
    ]);
    const on = reduce(withReply, set(true, "r1"));
    expect(writesFor(set(true, "r1"), withReply, on)).toEqual([
      {
        method: "PUT",
        path: "/projects/p1/comments/c1/replies/r1/reactions/good",
        body: {},
        tolerate: [404],
      },
    ]);
    expect(writesFor(set(false, "r1"), on, reduce(on, set(false, "r1")))[0]).toMatchObject({
      method: "DELETE",
      path: "/projects/p1/comments/c1/replies/r1/reactions/good",
    });
  });

  it("never sends reactions in a comment's or a reply's body: the server keeps them", () => {
    const reacted = reduce(withReply, set(true));
    const comment = reacted.comments.find((entry) => entry.id === "c1");
    if (!comment) throw new Error("no comment");
    const restore: Action = { type: "comment/restore", comment, replies: [] };
    const without = { ...reacted, comments: reacted.comments.filter((entry) => entry !== comment) };
    const [post] = writesFor(restore, without, reduce(without, restore));
    expect(post?.body).not.toHaveProperty("reactions");
  });

  it("words a refusal as the toast to show: no answer or a 5xx by direction, else unavailable", () => {
    expect(refusalMessage(set(true), 0, null, CONTEXT)).toBe("Couldn't add your reaction.");
    expect(refusalMessage(set(false), 503, null, CONTEXT)).toBe("Couldn't remove your reaction.");
    expect(refusalMessage(set(true), 403, null, CONTEXT)).toBe(
      "Your reaction didn't save. Reload the page and try again.",
    );
  });
});
