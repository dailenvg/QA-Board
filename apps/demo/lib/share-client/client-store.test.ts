import { describe, expect, it } from "vitest";
import { COMMENT, namesInMemory, REPLY, STATE, VIEW } from "@/test/share-fixture";
import { createClientStore, SHARED_PROJECT_ID, takesReactions, toViewerData } from "./client-store";
import { linkSignOffs } from "./own-sign-off";

const anonymous = () => ({ authorName: null, names: namesInMemory() });

describe("client store", () => {
  it("shows the shared project in the viewer's shape", () => {
    const store = createClientStore(VIEW, anonymous());
    const { data, project } = toViewerData(store.getServerSnapshot());
    expect(project).toMatchObject({
      id: SHARED_PROJECT_ID,
      name: "Acme",
      source: STATE.project.source,
    });
    expect(data.comments[0]).toMatchObject({
      id: "c-1",
      projectId: SHARED_PROJECT_ID,
      crop: { blobKey: "crop:c-1" },
    });
    expect(data.snapshots[0]).toMatchObject({ id: "snap-1", blobKey: "snapshot:snap-1" });
    expect(data.folders).toEqual([]);
  });

  it("reads each shared page's picture through its share key, and keeps comments' pages", () => {
    const view = {
      project: {
        name: "Mockups",
        source: {
          kind: "pages" as const,
          origin: "image" as const,
          fileName: "home.png",
          pages: [
            { id: "p1", name: "home.png", width: 1200, height: 900 },
            { id: "p2", name: "about.png" },
          ],
        },
      },
      snapshots: [],
      comments: [{ ...COMMENT, id: "k", snapshotId: undefined, pageId: "p2" }],
      replies: [],
      brand: VIEW.brand,
      clientName: null,
      reviewEndsAt: VIEW.reviewEndsAt,
      reviewWindowHours: VIEW.reviewWindowHours,
      reviewExtended: false,
      commentsPaused: false,
      signOff: null,
      expiresAt: VIEW.expiresAt,
      folder: null,
      live: false,
    };
    const { data, project } = toViewerData(
      createClientStore(view, anonymous()).getServerSnapshot(),
    );
    expect(project.source).toEqual({
      ...view.project.source,
      pages: [
        { id: "p1", name: "home.png", width: 1200, height: 900, blobKey: "page:p1" },
        { id: "p2", name: "about.png", blobKey: "page:p2" },
      ],
    });
    expect(data.version).toBe(3);
    expect(data.comments[0]).toMatchObject({ id: "k", pageId: "p2" });
  });

  it("gives the viewer every reply, under the shared project, as the server marked it", () => {
    const team = {
      id: "r-1",
      commentId: COMMENT.id,
      body: "On it.",
      author: "Ana",
      createdAt: 3,
      team: true as const,
      authorAvatar: "/api/s/t/people/AAAAAAAAAAAAAAAAAAAAAA/avatar?v=1",
    };
    const client = {
      id: "r-2",
      commentId: COMMENT.id,
      body: "Thanks",
      author: "Cleo",
      createdAt: 4,
    };
    const store = createClientStore({ ...VIEW, replies: [team, client] }, anonymous());
    expect(toViewerData(store.getServerSnapshot()).data.replies).toEqual([
      { ...team, projectId: SHARED_PROJECT_ID },
      { ...client, projectId: SHARED_PROJECT_ID },
    ]);
  });

  it("adds an accepted comment once, even if a refresh brought it first", () => {
    const store = createClientStore({ ...VIEW, comments: [] }, anonymous());
    const accepted = {
      id: "k",
      x: 1,
      y: 1,
      body: "Hi",
      author: "Cleo",
      status: "active" as const,
      createdAt: 1,
      updatedAt: 1,
    };
    store.setView({ ...VIEW, comments: [accepted] });
    store.addComment(accepted);
    expect(toViewerData(store.getSnapshot()).data.comments.map((c) => c.id)).toEqual(["k"]);
  });

  it("carries the view's reactions to the guest's viewer, on comments and replies", () => {
    const reactions = {
      love: { count: 1, actors: [{ name: "Ana", team: true as const }], mine: false },
    };
    const reply = { id: "r-1", commentId: COMMENT.id, body: "On it", author: "Ben", createdAt: 3 };
    const store = createClientStore(
      { ...VIEW, comments: [{ ...COMMENT, reactions }], replies: [{ ...reply, reactions }] },
      anonymous(),
    );
    const { data } = toViewerData(store.getServerSnapshot());
    expect(data.comments[0]?.reactions).toEqual(reactions);
    expect(data.replies).toEqual([{ ...reply, reactions, projectId: SHARED_PROJECT_ID }]);
    store.setView({ ...VIEW, comments: [COMMENT] });
    expect(toViewerData(store.getSnapshot()).data.comments[0]).not.toHaveProperty("reactions");
  });

  it("adds an accepted reply once, even if a refresh brought it first", () => {
    const store = createClientStore(VIEW, anonymous());
    const accepted = { id: "k-r", commentId: "c-1", body: "Thanks!", author: "Cleo", createdAt: 9 };
    store.addReply(accepted);
    expect(toViewerData(store.getSnapshot()).data.replies).toEqual([
      { ...accepted, projectId: SHARED_PROJECT_ID },
    ]);
    store.setView({ ...VIEW, replies: [accepted] });
    store.addReply(accepted);
    expect(toViewerData(store.getSnapshot()).data.replies.map((r) => r.id)).toEqual(["k-r"]);
  });
});

describe("the review window", () => {
  it("stays closed once the server said so, until a refresh brings a new deadline", () => {
    const store = createClientStore(VIEW, anonymous());
    store.markReviewClosed();
    store.setView({ ...VIEW, comments: [] });
    expect(store.getSnapshot().reviewClosed).toBe(true);
    // The owner chose a longer window, or no limit: the server's new deadline reopens it.
    store.setView({ ...VIEW, reviewEndsAt: null, reviewWindowHours: null });
    expect(store.getSnapshot().reviewClosed).toBe(false);
  });

  it("lets the next view say whether comments are paused, and a pause or resume reopens a closed refusal", () => {
    const store = createClientStore(VIEW, anonymous());
    store.markCommentsPaused();
    expect(store.getSnapshot().commentsPaused).toBe(true);
    // Resumed before this tab ever saw the pause: the view says comments are taken.
    store.setView({ ...VIEW, comments: [] });
    expect(store.getSnapshot().commentsPaused).toBe(false);

    store.markReviewClosed();
    store.setView({ ...VIEW, comments: [] });
    expect(store.getSnapshot().reviewClosed).toBe(true);
    // Paused, deadline unchanged: the view decides again.
    store.setView({ ...VIEW, commentsPaused: true });
    expect(store.getSnapshot()).toMatchObject({ reviewClosed: false, commentsPaused: false });
    expect(store.getSnapshot().view.commentsPaused).toBe(true);
    store.markReviewClosed();
    // Resumed, deadline unchanged: the tab takes comments again without a reload (A13).
    store.setView({ ...VIEW, commentsPaused: false });
    expect(store.getSnapshot().reviewClosed).toBe(false);
  });

  it("stays finished after a refusal until the next view, which says who finished (W17)", () => {
    const store = createClientStore(VIEW, anonymous());
    store.markSignedOff();
    expect(store.getSnapshot().signedOff).toBe(true);
    const signOff = { name: "Ana", at: 9, commentCount: 1, openCount: 1 };
    store.setView({ ...VIEW, signOff });
    expect(store.getSnapshot()).toMatchObject({ signedOff: false, view: { signOff } });
    // Reopened with the same deadline: a closed refusal clears, so the tab takes comments again.
    store.markReviewClosed();
    store.setView({ ...VIEW, signOff: null });
    expect(store.getSnapshot().reviewClosed).toBe(false);
  });

  it("says this browser finished, from storage after the first render, and only for its own", () => {
    const kept = new Map<string, string>();
    const signOffs = linkSignOffs("t", () => ({
      getItem: (name) => kept.get(name) ?? null,
      setItem: (name, value) => void kept.set(name, value),
    }));
    const store = createClientStore(VIEW, { ...anonymous(), signOffs });
    const mine = { name: "Ana", at: 9, commentCount: 0, openCount: 0 };
    store.finishReview(mine);
    expect(store.getSnapshot()).toMatchObject({ ownSignOffAt: 9, view: { signOff: mine } });
    const again = createClientStore({ ...VIEW, signOff: mine }, { ...anonymous(), signOffs });
    expect(again.getServerSnapshot().ownSignOffAt).toBeNull();
    again.loadOwnSignOff();
    expect(again.getSnapshot().ownSignOffAt).toBe(9);
    // Someone else's after a Reopen: not this browser's.
    again.showSignOff({ ...mine, name: "Ben", at: 20 });
    expect(again.getSnapshot()).toMatchObject({ ownSignOffAt: 9, view: { signOff: { at: 20 } } });
  });

  it("counts posts on their way, also when one fails", async () => {
    const store = createClientStore(VIEW, anonymous());
    let finish = () => {};
    const posting = store.trackPost(new Promise<void>((done) => (finish = done)));
    expect(store.getSnapshot().posting).toBe(1);
    finish();
    await posting;
    await expect(store.trackPost(Promise.reject(new Error("offline")))).rejects.toThrow();
    expect(store.getSnapshot().posting).toBe(0);
  });
});

describe("the password", () => {
  it("locks the review when the link asks for it again, and only then", () => {
    const store = createClientStore(VIEW, anonymous());
    expect(store.getServerSnapshot().locked).toBe(false);
    let told = 0;
    store.subscribe(() => (told += 1));
    store.markLocked();
    expect(store.getSnapshot().locked).toBe(true);
    expect(told).toBe(1);
  });
});

describe("the reviewer's name", () => {
  it("is in the state the server renders with, so the name isn't asked for again", () => {
    const store = createClientStore(VIEW, { authorName: "Cleo", names: namesInMemory() });
    expect(store.getServerSnapshot().authorName).toBe("Cleo");
    expect(store.getSnapshot()).toBe(store.getServerSnapshot());
    expect(toViewerData(store.getServerSnapshot()).data.authorName).toBe("Cleo");
  });

  it("is remembered for the link when set", () => {
    const names = namesInMemory();
    const store = createClientStore(VIEW, { authorName: null, names });
    store.setAuthorName("Cleo");
    expect(names.saved).toEqual(["Cleo"]);
    expect(store.getSnapshot().authorName).toBe("Cleo");
  });

  it("carries the browser's old name over once, when the link has none", () => {
    const names = namesInMemory("Ana");
    const store = createClientStore(VIEW, { authorName: null, names });
    let changes = 0;
    store.subscribe(() => (changes += 1));
    store.carryOverAuthorName();
    store.carryOverAuthorName();
    expect(store.getSnapshot().authorName).toBe("Ana");
    expect(names.saved).toEqual(["Ana"]);
    expect(changes).toBe(1);
  });

  it("keeps the link's own name over the old one", () => {
    const names = namesInMemory("Ana");
    const store = createClientStore(VIEW, { authorName: "Cleo", names });
    store.carryOverAuthorName();
    expect(store.getSnapshot().authorName).toBe("Cleo");
    expect(names.saved).toEqual([]);
  });
});

describe("this browser's own comments (4.12)", () => {
  const KEY = "k".repeat(43);

  /** Edit keys kept in a list, as one link's storage would hold them. */
  function keysInMemory(held: Record<string, string> = {}) {
    const keys = new Map(Object.entries(held));
    return {
      ids: () => [...keys.keys()],
      keyOf: (id: string) => keys.get(id) ?? null,
      save: (id: string, key: string) => void keys.set(id, key),
    };
  }

  it("knows none on the server's render, then reads them from storage", () => {
    const store = createClientStore(VIEW, {
      authorName: null,
      names: namesInMemory(),
      editKeys: keysInMemory({ [COMMENT.id]: KEY }),
    });
    expect(toViewerData(store.getServerSnapshot()).data.comments[0]).not.toHaveProperty("mine");
    store.loadOwnComments();
    expect(toViewerData(store.getSnapshot()).data.comments[0]).toMatchObject({ mine: true });
    expect(store.editKeyOf(COMMENT.id)).toBe(KEY);
  });

  it("makes a comment it posts its own, keeping the key out of the view", () => {
    const editKeys = keysInMemory();
    const store = createClientStore(
      { ...VIEW, comments: [] },
      { authorName: null, names: namesInMemory(), editKeys },
    );
    store.addComment({ ...COMMENT, id: "k" }, KEY);
    expect(editKeys.keyOf("k")).toBe(KEY);
    expect(toViewerData(store.getSnapshot()).data.comments).toEqual([
      expect.objectContaining({ id: "k", mine: true }),
    ]);
    expect(JSON.stringify(store.getSnapshot().view)).not.toContain(KEY);
  });

  it("keeps a comment read-only when its key couldn't be stored (storage blocked)", () => {
    const blocked = { ids: () => [], keyOf: () => null, save: () => {} };
    const store = createClientStore(
      { ...VIEW, comments: [] },
      { authorName: null, names: namesInMemory(), editKeys: blocked },
    );
    store.addComment({ ...COMMENT, id: "k" }, KEY);
    expect(store.getSnapshot().ownComments.size).toBe(0);
    expect(toViewerData(store.getSnapshot()).data.comments[0]).not.toHaveProperty("mine");
  });

  it("says whether a link that stopped working is gone or only paused", () => {
    const gone = createClientStore(VIEW, anonymous());
    gone.markGone();
    expect(gone.getSnapshot()).toMatchObject({ gone: true, paused: false });
    const paused = createClientStore(VIEW, anonymous());
    paused.markGone(true);
    expect(paused.getSnapshot()).toMatchObject({ gone: true, paused: true });
    expect(paused.getServerSnapshot()).toMatchObject({ gone: false, paused: false });
  });

  it("replaces a comment's words in place, and ignores one that's gone", () => {
    const store = createClientStore(VIEW, { authorName: null, names: namesInMemory() });
    store.replaceComment({ ...COMMENT, body: "New words", editedAt: 9 });
    store.replaceComment({ ...COMMENT, id: "gone", body: "Nope" });
    expect(store.getSnapshot().view.comments).toEqual([
      { ...COMMENT, body: "New words", editedAt: 9 },
    ]);
  });
});

describe("a guest's reactions in the client store", () => {
  const ana = { name: "Ana", team: true as const };
  const reacted = {
    ...VIEW,
    comments: [{ ...COMMENT, reactions: { love: { count: 1, actors: [ana], mine: false } } }],
    replies: [REPLY],
  };
  const shown = (store: ReturnType<typeof createClientStore>) =>
    toViewerData(store.getSnapshot()).data;

  it("shows a pending toggle over the view at once, and over a stale refresh until settled (R6)", () => {
    const store = createClientStore(reacted, anonymous());
    store.intendReaction({ target: { commentId: "c-1" }, reaction: "love", on: true });
    store.intendReaction({
      target: { commentId: "c-1", replyId: "r-1" },
      reaction: "hmm",
      on: true,
    });
    const love = { count: 2, actors: [ana, { name: "", you: true }], mine: true };
    expect(shown(store).comments[0]?.reactions?.love).toEqual(love);
    expect(shown(store).replies[0]?.reactions?.hmm).toMatchObject({ count: 1, mine: true });
    // A refresh read before the request landed still says "not yours": the chip stays on.
    store.setView(reacted);
    expect(shown(store).comments[0]?.reactions?.love).toEqual(love);
    // What the server held stays the view's alone: the queue compares intents with it.
    expect(store.reactionHeld({ commentId: "c-1" }, "love")).toBe(false);
    // Refused: rolled back to what the server holds, so the chip goes back.
    store.settleReaction({ commentId: "c-1" }, "love", false);
    expect(store.getSnapshot().reactionIntents.size).toBe(1);
    expect(shown(store).comments[0]?.reactions?.love).toEqual({
      count: 1,
      actors: [ana],
      mine: false,
    });
  });

  it("keeps a settled reaction over a view read before it settled, until a newer read (R6)", () => {
    const store = createClientStore(reacted, anonymous());
    const target = { commentId: "c-1" };
    const loved = () => shown(store).comments[0]?.reactions?.love;
    // A refresh begins while the tap is on its way: its view won't know about the tap.
    const stale = store.beginViewRead();
    store.intendReaction({ target, reaction: "love", on: true });
    const answer = { count: 2, actors: [ana, { name: "Guest 1", you: true as const }], mine: true };
    store.setReactions(target, { love: answer });
    store.settleReaction(target, "love", true);
    expect(store.getSnapshot().reactionIntents.size).toBe(0);

    // The stale view lands after the answer, without the guest's reaction: the chip stays on.
    store.setView(reacted, stale);
    expect(loved()).toMatchObject({ count: 2, mine: true });
    expect(store.reactionHeld(target, "love")).toBe(true);
    expect(store.getSnapshot().settledReactions.size).toBe(1);

    // A read begun after the settle says it itself: the entry goes, and the server's view is used.
    const fresh = store.beginViewRead();
    const withMine = {
      ...reacted,
      comments: [
        {
          ...COMMENT,
          reactions: { love: { ...answer, actors: [ana, { name: "Cleo", you: true as const }] } },
        },
      ],
    };
    store.setView(withMine, fresh);
    expect(store.getSnapshot().settledReactions.size).toBe(0);
    expect(loved()?.actors.at(-1)).toEqual({ name: "Cleo", you: true });
    // And a later view without it (taken back in another tab) is believed.
    store.setView(reacted);
    expect(loved()).toEqual({ count: 1, actors: [ana], mine: false });
  });

  it("takes the server's answer for a target, and a take-back with nothing to answer", () => {
    const store = createClientStore(reacted, anonymous());
    const mine = { count: 2, actors: [ana, { name: "Guest 1", you: true as const }], mine: true };
    store.setReactions({ commentId: "c-1" }, { love: mine });
    expect(store.reactionHeld({ commentId: "c-1" }, "love")).toBe(true);
    expect(shown(store).comments[0]?.reactions).toEqual({ love: mine });
    store.dropOwnReaction({ commentId: "c-1" }, "love");
    expect(shown(store).comments[0]?.reactions).toEqual({
      love: { count: 1, actors: [ana], mine: false },
    });
    // A reply's answer goes on that reply only, and none at all drops the field.
    store.setReactions({ commentId: "c-1", replyId: "r-1" }, { wow: mine });
    expect(shown(store).replies[0]?.reactions).toEqual({ wow: mine });
    store.setReactions({ commentId: "c-1", replyId: "r-1" }, {});
    expect(shown(store).replies[0]).not.toHaveProperty("reactions");
    // A target the view doesn't have is left be.
    const before = store.getSnapshot();
    store.setReactions({ commentId: "gone" }, { love: mine });
    store.setReactions({ commentId: "other", replyId: "r-1" }, { love: mine });
    expect(store.getSnapshot()).toBe(before);
  });

  it("takes reactions until a refusal, a pause, a sign-off or the password screen says otherwise", () => {
    const open = createClientStore(VIEW, anonymous());
    expect(takesReactions(open.getSnapshot())).toBe(true);
    const marks = [
      "markReviewClosed",
      "markCommentsPaused",
      "markSignedOff",
      "markLocked",
    ] as const;
    for (const mark of marks) {
      const store = createClientStore(VIEW, anonymous());
      store[mark]();
      expect({ mark, open: takesReactions(store.getSnapshot()) }).toEqual({ mark, open: false });
    }
    const paused = createClientStore({ ...VIEW, commentsPaused: true }, anonymous());
    expect(takesReactions(paused.getSnapshot())).toBe(false);
  });
});
