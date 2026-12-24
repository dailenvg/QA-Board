import { afterEach, describe, expect, it, vi } from "vitest";
import { LIVE } from "@/test/live-fixture";
import { COMMENT, namesInMemory, REPLY, VIEW } from "@/test/share-fixture";
import { captureFailed } from "../capture/messages";
import { REACTION_ERROR, REACTION_UNSAID } from "../reactions/reaction-errors";
import { CROP_ATTEMPTS, CROP_BACKOFF_MS } from "../crop/crop-retry";
import { OWNER_ONLY } from "../viewer-backend/backend";
import { createClientBackend, reactingWhile } from "./client-backend";
import { createClientStore } from "./client-store";
import { linkEditKeys } from "./edit-keys";
import { createServerBlobs } from "./server-blobs";

const TOKEN = "t".repeat(43);
const GONE = "This link no longer works. Ask the project owner for a new one.";
const input = {
  id: "draft-1",
  projectId: "shared",
  x: 1,
  y: 2,
  body: "Please fix",
  author: "Cleo",
};

function setup(answers: Array<() => Response>, comments = VIEW.comments.slice(0, 0)) {
  const calls: string[] = [];
  const sent: RequestInit[] = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
    calls.push(url);
    sent.push(init);
    const answer = answers.shift();
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError("offline"));
  });
  const kept = new Map<string, string>();
  const editKeys = linkEditKeys(TOKEN, () => ({
    getItem: (name) => kept.get(name) ?? null,
    setItem: (name, value) => void kept.set(name, value),
  }));
  const store = createClientStore(
    { ...VIEW, comments },
    { authorName: null, names: namesInMemory(), editKeys },
  );
  const backend = createClientBackend({ token: TOKEN, store, blobs: createServerBlobs(TOKEN) });
  return { store, backend, calls, sent, editKeys };
}

const accepted = () =>
  Response.json({ ...input, status: "active", createdAt: 5, updatedAt: 5 }, { status: 201 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const crop = {
  blob: new Blob(["jpeg"], { type: "image/jpeg" }),
  rect: { x: 0, y: 0, width: 4, height: 3 },
};
const withCrop = () =>
  Response.json(
    { ...input, crop: { rect: crop.rect }, status: "active", createdAt: 5, updatedAt: 5 },
    { status: 201 },
  );
const failure =
  (status: number, error = "failed") =>
  () =>
    Response.json({ error }, { status });
/** Whether each comment request carried the screenshot. */
const cropsSent = (sent: RequestInit[]) =>
  sent
    .filter((init) => init.body instanceof FormData)
    .map((init) => (init.body as FormData).has("crop"));

describe("a guest's reply", () => {
  const reply = {
    id: "r1",
    projectId: "shared",
    commentId: "c1",
    body: "  Thanks!  ",
    author: "  Cleo ",
    clientInfo: { userAgent: "Mozilla/5.0", viewport: { width: 390, height: 844 }, dpr: 3 },
  };
  const posted = { id: "r1", commentId: "c1", body: "Thanks!", author: "Cleo", createdAt: 7 };
  const sentReply = () => Response.json(posted, { status: 201 });
  const view =
    (replies: unknown[] = []) =>
    () =>
      Response.json({ ...VIEW, replies });

  it("posts its words and name trimmed, its browser without the user agent, and shows once accepted", async () => {
    const { store, backend, calls, sent } = setup([sentReply]);
    const result = await backend.addReply(reply);
    expect(result).toEqual({ ok: true, value: { ...posted, projectId: "shared" } });
    expect(calls).toEqual([`/api/s/${TOKEN}/comments/c1/replies`]);
    expect(JSON.parse(sent[0]?.body as string)).toEqual({
      id: "r1",
      body: "Thanks!",
      author: "Cleo",
      clientInfo: { viewport: { width: 390, height: 844 }, dpr: 3 },
    });
    expect(store.getSnapshot().view.replies).toEqual([posted]);
  });

  it("counts 'already exists' as sent (an earlier try got through), as the link shows it", async () => {
    const { store, backend } = setup([failure(409, "exists"), view([posted])]);
    expect(await backend.addReply(reply)).toEqual({
      ok: true,
      value: { ...posted, projectId: "shared" },
    });
    expect(store.getSnapshot().view.replies).toEqual([posted]);
  });

  it.each([
    [
      "the window closed",
      failure(403, "review-closed"),
      "Your reply wasn't sent: the review window has closed. Copy your text to keep it.",
    ],
    [
      "comments are paused",
      failure(403, "comments-paused"),
      "Your reply wasn't sent: comments are paused. Copy your text to keep it.",
    ],
    [
      "the review is finished",
      failure(403, "signed-off"),
      "Your reply wasn't sent: this review is finished. Copy your text to keep it.",
    ],
    [
      "the team resolved it",
      failure(409, "locked"),
      "Your reply wasn't sent: the team resolved this comment. Copy your text to keep it.",
    ],
    [
      "the link is out of space",
      failure(413, "share-full"),
      "Your reply wasn't sent: this review is out of space for replies. Ask the project owner to make room, then retry.",
    ],
    ["the server failed", failure(500), "Your reply wasn't sent. Retry in a moment."],
    [
      "too many were sent",
      failure(429, "rate-limited"),
      "Your reply wasn't sent: too many replies in a short time. Wait a moment, then retry.",
    ],
  ])("says why when %s, adding nothing", async (_case, answer, error) => {
    const { store, backend } = setup([answer]);
    expect(await backend.addReply(reply)).toEqual({ ok: false, error });
    expect(store.getSnapshot().view.replies).toEqual([]);
  });

  it("says it couldn't reach the server when there's no answer", async () => {
    const { backend } = setup([]);
    expect(await backend.addReply(reply)).toEqual({
      ok: false,
      error:
        "Your reply wasn't sent: Squint couldn't reach the server. Check your connection, then retry.",
    });
  });

  it("closes the review here once the window has closed, whatever this clock says", async () => {
    const { store, backend } = setup([failure(403, "review-closed")]);
    await backend.addReply(reply);
    expect(store.getSnapshot().reviewClosed).toBe(true);
  });

  it("says the comment was deleted, keeping it in view for the words to be copied", async () => {
    // The link answers, without the comment: it isn't read into the review until the next refresh.
    const withoutIt = () => Response.json({ ...VIEW, comments: [] });
    const { store, backend, calls } = setup([failure(404, "not-found"), withoutIt], VIEW.comments);
    expect(await backend.addReply(reply)).toEqual({
      ok: false,
      error: "Your reply wasn't sent: this comment was deleted. Copy your text to keep it.",
    });
    expect(calls).toEqual([`/api/s/${TOKEN}/comments/c1/replies`, `/api/s/${TOKEN}`]);
    expect(store.getSnapshot().gone).toBe(false);
    expect(store.getSnapshot().view.comments).toEqual(VIEW.comments);
  });

  it("marks the link gone when it was revoked or paused, not the comment", async () => {
    const revoked = setup([failure(404, "not-found"), failure(404, "not-found")]);
    expect(await revoked.backend.addReply(reply)).toEqual({ ok: false, error: GONE });
    expect(revoked.store.getSnapshot()).toMatchObject({ gone: true, paused: false });
    const paused = setup([failure(404, "paused")]);
    expect(await paused.backend.addReply(reply)).toEqual({ ok: false, error: GONE });
    expect(paused.store.getSnapshot()).toMatchObject({ gone: true, paused: true });
    expect(paused.calls).toHaveLength(1);
  });

  it("locks the link when it asks for its password again", async () => {
    const { store, backend } = setup([failure(401, "password-required")]);
    expect(await backend.addReply(reply)).toEqual({
      ok: false,
      error: "Your reply wasn't sent: this link needs its password again. Your text is kept.",
    });
    expect(store.getSnapshot().locked).toBe(true);
  });

  it("never moves a pin, not even the guest's own (D41), sending nothing", async () => {
    const { backend, calls } = setup([]);
    expect(await backend.moveComment("c1", { x: 1, y: 2 })).toEqual({
      ok: false,
      error: OWNER_ONLY,
    });
    expect(calls).toEqual([]);
  });

  it("can't change or delete a reply (D2), sending nothing", () => {
    const { backend, calls } = setup([]);
    expect(backend.editReply("r1", "Hi")).toEqual({ ok: false, error: OWNER_ONLY });
    expect(backend.deleteReply("r1")).toEqual({ ok: false, error: OWNER_ONLY });
    expect(backend.restoreReply({ ...posted, projectId: "shared" })).toEqual({
      ok: false,
      error: OWNER_ONLY,
    });
    expect(calls).toEqual([]);
  });
});

describe("a comment's browser details", () => {
  it("go with the comment without the user agent, which the server reads from the request", async () => {
    const { store, backend, sent } = setup([accepted]);
    const clientInfo = { userAgent: "Mozilla/5.0", viewport: { width: 390, height: 844 }, dpr: 3 };
    await backend.addComment({ ...input, clientInfo }, null);
    const form = sent.find((init) => init.body instanceof FormData)?.body as FormData;
    const json = form.get("comment");
    const comment = JSON.parse(typeof json === "string" ? json : "{}") as Record<string, unknown>;
    expect(comment.clientInfo).toEqual({ viewport: { width: 390, height: 844 }, dpr: 3 });
    expect(store.getSnapshot().view.comments[0]).not.toHaveProperty("clientInfo");
  });
});

describe("a comment's priority", () => {
  it("goes with the guest's comment when they picked one, and shows with it", async () => {
    const { store, backend, sent } = setup([
      () =>
        Response.json(
          { ...input, priority: "should", status: "active", createdAt: 5, updatedAt: 5 },
          { status: 201 },
        ),
    ]);
    const result = await backend.addComment({ ...input, priority: "should" }, null);
    const form = sent.find((init) => init.body instanceof FormData)?.body as FormData;
    const json = form.get("comment");
    const comment = JSON.parse(typeof json === "string" ? json : "{}") as Record<string, unknown>;
    expect(comment.priority).toBe("should");
    expect(result).toMatchObject({ ok: true, value: { priority: "should" } });
    expect(store.getSnapshot().view.comments[0]).toMatchObject({ priority: "should" });
  });

  it("is left out without one, and only the team changes it afterwards", async () => {
    const { backend, sent } = setup([accepted]);
    await backend.addComment(input, null);
    const form = sent.find((init) => init.body instanceof FormData)?.body as FormData;
    const json = form.get("comment");
    expect(JSON.parse(typeof json === "string" ? json : "{}")).not.toHaveProperty("priority");
    expect(backend.setCommentPriority("draft-1", "must")).toMatchObject({ ok: false });
    expect(sent).toHaveLength(1);
  });
});

describe("a comment's screenshot", () => {
  it("goes with the comment and shows at once", async () => {
    const { store, backend, sent } = setup([withCrop]);
    const result = await backend.addComment(input, crop);
    expect(result).toMatchObject({ ok: true, value: { crop: { blobKey: "crop:draft-1" } } });
    expect(cropsSent(sent)).toEqual([true]);
    expect(store.getSnapshot().view.comments[0]).not.toHaveProperty("screenshotPending");
  });

  it("is retried after a temporary failure, with a short backoff, and then goes through", async () => {
    vi.useFakeTimers();
    const { backend, sent } = setup([failure(503), failure(500), withCrop]);
    const sending = backend.addComment(input, crop);
    await vi.advanceTimersByTimeAsync(0);
    expect(cropsSent(sent)).toEqual([true]);
    await vi.advanceTimersByTimeAsync(CROP_BACKOFF_MS[0]);
    expect(cropsSent(sent)).toEqual([true, true]);
    await vi.advanceTimersByTimeAsync(CROP_BACKOFF_MS[1]);
    expect(await sending).toMatchObject({ ok: true, value: { crop: { rect: crop.rect } } });
    expect(cropsSent(sent)).toEqual([true, true, true]);
  });

  it("after CROP_ATTEMPTS failed uploads, the comment posts without it, marked pending", async () => {
    vi.useFakeTimers();
    const failures = Array.from({ length: CROP_ATTEMPTS }, () => failure(502));
    const { store, backend, sent } = setup([...failures, accepted]);
    const sending = backend.addComment(input, crop);
    await vi.runAllTimersAsync();
    const result = await sending;
    expect(result).toMatchObject({ ok: true, value: { screenshotPending: true } });
    expect(result.ok && result.value).not.toHaveProperty("crop");
    expect(cropsSent(sent)).toEqual([...failures.map(() => true), false]);
    expect(store.getSnapshot().view.comments[0]).toMatchObject({ screenshotPending: true });
  });

  it("refused for its own sake (too large) isn't sent again: the comment goes without it", async () => {
    const { backend, sent } = setup([failure(413, "too-large"), accepted]);
    const result = await backend.addComment(input, crop);
    expect(result).toMatchObject({ ok: true, value: { screenshotPending: true } });
    expect(cropsSent(sent)).toEqual([true, false]);
  });

  it("isn't retried or dropped when the refusal is about the comment", async () => {
    const { backend, sent } = setup([failure(403, "review-closed")]);
    const result = await backend.addComment(input, crop);
    expect(!result.ok && result.error).toContain("review window has closed");
    expect(cropsSent(sent)).toEqual([true]);
  });

  it("marks a comment sent without one (every render failed) as pending, never silently", async () => {
    const { store, backend, sent } = setup([accepted]);
    const result = await backend.addComment(input, null);
    expect(result).toMatchObject({ ok: true, value: { screenshotPending: true } });
    expect(cropsSent(sent)).toEqual([false]);
    expect(store.getSnapshot().view.comments[0]).toMatchObject({ screenshotPending: true });
  });

  it("posted without it but answered 'already exists': the link's copy says whether it had one", async () => {
    vi.useFakeTimers();
    const failures = Array.from({ length: CROP_ATTEMPTS }, () => failure(502));
    const stored = { ...input, status: "active" as const, createdAt: 5, updatedAt: 5 };
    const exists = failure(409, "exists");
    for (const [onLink, expected] of [
      [{ ...stored, crop: { rect: crop.rect } }, { crop: { rect: crop.rect } }],
      [{ ...stored, screenshotPending: true as const }, { screenshotPending: true }],
    ] as const) {
      const { backend } = setup([
        ...failures,
        exists,
        () => Response.json({ ...VIEW, comments: [onLink] }),
      ]);
      const sending = backend.addComment(input, crop);
      await vi.runAllTimersAsync();
      const result = await sending;
      expect(result).toMatchObject({ ok: true, value: expected });
      expect(result.ok && result.value).not.toHaveProperty(
        "crop" in expected ? "screenshotPending" : "crop",
      );
    }
  });

  it("sent with it but answered 'already exists': the link's copy says, even without one", async () => {
    const stored = { ...input, status: "active" as const, createdAt: 5, updatedAt: 5 };
    for (const [onLink, expected, absent] of [
      [
        { ...stored, crop: { rect: crop.rect } },
        { crop: { rect: crop.rect } },
        "screenshotPending",
      ],
      // The try that got through was an earlier one without the picture.
      [{ ...stored, screenshotPending: true as const }, { screenshotPending: true }, "crop"],
    ] as const) {
      const { backend, sent } = setup([
        failure(409, "exists"),
        () => Response.json({ ...VIEW, comments: [onLink] }),
      ]);
      const result = await backend.addComment(input, crop);
      expect(cropsSent(sent)).toEqual([true]);
      expect(result).toMatchObject({ ok: true, value: expected });
      expect(result.ok && result.value).not.toHaveProperty(absent);
    }
  });

  it("gives every post a deadline, so a stalled connection can't leave it posting", async () => {
    const { backend, sent } = setup([accepted]);
    await backend.addComment(input, null);
    expect(sent[0]?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("client comments", () => {
  it("reports a failed send without adding anything, so the draft keeps its text", async () => {
    const { store, backend } = setup([]);
    const result = await backend.addComment(input, null);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain("wasn't sent");
    expect(store.getSnapshot().view.comments).toEqual([]);
  });

  it("sends again with the same id, and shows the comment once it's accepted", async () => {
    const { store, backend, calls } = setup([() => new Response("{}", { status: 500 }), accepted]);
    expect((await backend.addComment(input, null)).ok).toBe(false);
    expect((await backend.addComment(input, null)).ok).toBe(true);
    expect(store.getSnapshot().view.comments.map((c) => c.id)).toEqual(["draft-1"]);
    expect(calls.filter((url) => url.endsWith("/comments"))).toHaveLength(2);
  });

  it("treats 'already exists' as delivered (an earlier try got through)", async () => {
    const view = {
      ...VIEW,
      comments: [{ ...input, status: "active", createdAt: 5, updatedAt: 5 }],
    };
    const { store, backend } = setup([
      () => Response.json({ error: "exists" }, { status: 409 }),
      () => Response.json(view),
    ]);
    expect((await backend.addComment(input, null)).ok).toBe(true);
    expect(store.getSnapshot().view.comments.map((c) => c.id)).toEqual(["draft-1"]);
  });

  it("says why when the review is out of space", async () => {
    const { backend } = setup([() => Response.json({ error: "share-full" }, { status: 413 })]);
    const result = await backend.addComment(input, null);
    expect(!result.ok && result.error).toContain("out of space");
  });

  it("doesn't count a post still in progress as sent: the draft stays", async () => {
    const { store, backend } = setup([() => Response.json({ error: "pending" }, { status: 409 })]);
    const result = await backend.addComment(input, null);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain("still being saved");
    expect(store.getSnapshot().view.comments).toEqual([]);
  });

  it("says the review window closed, and closes it here too, whatever this clock says", async () => {
    const { store, backend } = setup([
      () => Response.json({ error: "review-closed" }, { status: 403 }),
    ]);
    const result = await backend.addComment(input, null);
    expect(!result.ok && result.error).toContain("review window has closed");
    expect(store.getSnapshot().reviewClosed).toBe(true);
    expect(store.getSnapshot().view.comments).toEqual([]);
  });

  it("says comments are paused, and closes them here too until the link says otherwise", async () => {
    const { store, backend } = setup([
      () => Response.json({ error: "comments-paused" }, { status: 403 }),
    ]);
    expect(await backend.addComment(input, null)).toEqual({
      ok: false,
      error: "Your comment wasn't sent: comments are paused. Copy your text to keep it.",
    });
    expect(store.getSnapshot()).toMatchObject({ commentsPaused: true, reviewClosed: false });
    expect(store.getSnapshot().view.comments).toEqual([]);
  });

  it("says the review is finished, and closes it here until the link says who finished", async () => {
    const { store, backend, calls } = setup([
      () => Response.json({ error: "signed-off" }, { status: 403 }),
      () =>
        Response.json({ ...VIEW, signOff: { name: "Ana", at: 9, commentCount: 0, openCount: 0 } }),
    ]);
    expect(await backend.addComment(input, null)).toEqual({
      ok: false,
      error: "Your comment wasn't sent: this review is finished. Copy your text to keep it.",
    });
    expect(store.getSnapshot().signedOff).toBe(true);
    await vi.waitFor(() => expect(store.getSnapshot().view.signOff?.name).toBe("Ana"));
    expect(store.getSnapshot().signedOff).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it("holds Finish while a comment is on its way", async () => {
    let answer = (_response: Response) => {};
    vi.stubGlobal("fetch", () => new Promise<Response>((done) => (answer = done)));
    const store = createClientStore(VIEW, { authorName: null, names: namesInMemory() });
    const backend = createClientBackend({ token: TOKEN, store, blobs: createServerBlobs(TOKEN) });
    const posting = backend.addComment(input, null);
    await vi.waitFor(() => expect(store.getSnapshot().posting).toBe(1));
    answer(accepted());
    await posting;
    expect(store.getSnapshot().posting).toBe(0);
  });

  it("marks the link gone when the share was revoked", async () => {
    const { store, backend } = setup([
      () => Response.json({ error: "not-found" }, { status: 404 }),
    ]);
    expect((await backend.addComment(input, null)).ok).toBe(false);
    expect(store.getSnapshot().gone).toBe(true);
  });

  it("locks the link when it asks for its password again, keeping the draft unsent", async () => {
    const { store, backend } = setup([
      () => Response.json({ error: "password-required" }, { status: 401 }),
    ]);
    const result = await backend.addComment(input, null);
    expect(!result.ok && result.error).toContain("needs its password again");
    expect(store.getSnapshot().locked).toBe(true);
    expect(store.getSnapshot().view.comments).toEqual([]);
  });
});

describe("a guest's comment on the live site", () => {
  const onLive = { ...input, live: LIVE };
  const LIVE_OFF =
    "Your comment wasn't sent: the live site isn't available right now. Copy your text to keep it.";

  it("goes with its place on the live site", async () => {
    const { backend, sent } = setup([
      () =>
        Response.json({ ...onLive, status: "active", createdAt: 5, updatedAt: 5 }, { status: 201 }),
    ]);
    const result = await backend.addComment(onLive, null);
    expect(result.ok && result.value.live).toEqual(LIVE);
    const form = sent[0]?.body as FormData;
    expect(JSON.parse(form.get("comment") as string)).toMatchObject({ live: LIVE });
  });

  it("refused with live-off, keeps the draft with the guest's words (W20) and reads the link again", async () => {
    const { backend, calls, store } = setup([
      failure(422, "live-off"),
      () => Response.json({ ...VIEW, live: false }),
    ]);
    expect(await backend.addComment(onLive, null)).toEqual({
      ok: false,
      error: LIVE_OFF,
      liveOff: true,
    });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toBe(`/api/s/${TOKEN}`);
    expect(store.getSnapshot().view.comments).toEqual([]);
  });
});

describe("a guest's live website session", () => {
  const signal = () => new AbortController().signal;

  it("asks the link's own route, whatever project the viewer names", async () => {
    const answer = { src: "https://tabc.live.example/", expiresAt: 9 };
    const { backend, calls, sent } = setup([() => Response.json(answer)]);
    expect(await backend.liveTicket("shared", signal())).toEqual({ kind: "ticket", ...answer });
    expect(calls).toEqual([`/api/s/${TOKEN}/live`]);
    expect(sent[0]?.method).toBe("POST");
  });

  it("passes on 'retry'", async () => {
    const { backend, calls } = setup([() => Response.json({ reason: "retry" })]);
    expect(await backend.liveTicket("shared", signal())).toEqual({
      kind: "refused",
      reason: "retry",
    });
    expect(calls).toHaveLength(1);
  });

  it("passes on 'unavailable' while the link still offers the live site", async () => {
    const { backend, calls } = setup([
      () => Response.json({ reason: "unavailable" }),
      () => Response.json({ ...VIEW, live: true }),
    ]);
    expect(await backend.liveTicket("shared", signal())).toEqual({
      kind: "refused",
      reason: "unavailable",
    });
    expect(calls).toEqual([`/api/s/${TOKEN}/live`, `/api/s/${TOKEN}`]);
  });

  it("says 'off' for 'unavailable' once the link no longer offers the live site (F8)", async () => {
    const { backend, store } = setup([
      () => Response.json({ reason: "unavailable" }),
      () => Response.json({ ...VIEW, live: false }),
    ]);
    store.setView({ ...VIEW, live: true });
    expect(await backend.liveTicket("shared", signal())).toEqual({
      kind: "refused",
      reason: "off",
    });
    expect(store.getSnapshot().view.live).toBe(false);
  });

  it("says when Squint couldn't be reached, or was asked too often", async () => {
    const { backend } = setup([failure(429)]);
    expect(await backend.liveTicket("shared", signal())).toEqual({
      kind: "failed",
      failure: "rate-limited",
    });
    expect(await backend.liveTicket("shared", signal())).toEqual({
      kind: "failed",
      failure: "offline",
    });
  });

  it("marks the link gone or locked, as every guest call does", async () => {
    const gone = setup([failure(404, "paused")]);
    expect(await gone.backend.liveTicket("shared", signal())).toEqual({
      kind: "refused",
      reason: "unavailable",
    });
    expect(gone.store.getSnapshot()).toMatchObject({ gone: true, paused: true });
    const locked = setup([failure(401, "password-required")]);
    await locked.backend.liveTicket("shared", signal());
    expect(locked.store.getSnapshot().locked).toBe(true);
  });

  it("answers nothing once aborted", async () => {
    const controller = new AbortController();
    const { backend } = setup([
      () => {
        controller.abort();
        return Response.json({ reason: "retry" });
      },
    ]);
    expect(await backend.liveTicket("shared", controller.signal)).toBeNull();
  });
});

describe("client snapshots", () => {
  it("lock the link when it asks for its password again", async () => {
    const { store, backend } = setup([
      () => Response.json({ error: "password-required" }, { status: 401 }),
    ]);
    const outcome = await backend.captureSnapshot("shared", "", 1280, new AbortController().signal);
    expect(outcome?.ok).toBe(false);
    expect(outcome && !outcome.ok && outcome.message).toContain("password");
    expect(store.getSnapshot().locked).toBe(true);
  });

  it("passes a login page's code on, so the viewer can say why", async () => {
    const { store, backend } = setup([
      () => Response.json({ error: "login-page" }, { status: 422 }),
    ]);
    const outcome = await backend.captureSnapshot("shared", "", 1280, new AbortController().signal);
    expect(outcome).toEqual(captureFailed("login-page"));
    expect(store.getSnapshot().view.snapshots).toEqual(VIEW.snapshots);
  });

  it("say comments are paused, and pause them here", async () => {
    const { store, backend } = setup([
      () => Response.json({ error: "comments-paused" }, { status: 403 }),
    ]);
    const outcome = await backend.captureSnapshot("shared", "", 1280, new AbortController().signal);
    expect(outcome).toEqual({
      ok: false,
      message: "Comments are paused, so new snapshots can't be taken.",
    });
    expect(store.getSnapshot().commentsPaused).toBe(true);
  });

  it("say the review is finished, and close it here", async () => {
    const { store, backend } = setup([
      () => Response.json({ error: "signed-off" }, { status: 403 }),
    ]);
    const outcome = await backend.captureSnapshot("shared", "", 1280, new AbortController().signal);
    expect(outcome).toEqual({
      ok: false,
      message: "This review is finished, so new snapshots can't be taken.",
    });
    expect(store.getSnapshot().signedOff).toBe(true);
  });

  it("says a partial capture is partial, without keeping that on the snapshot", async () => {
    const shared = {
      id: "s-new",
      width: 1280,
      height: 900,
      createdAt: 9,
      sourceUrl: "https://a.example/",
    };
    const { store, backend } = setup([
      () => Response.json({ ...shared, partial: true }, { status: 201 }),
    ]);
    const outcome = await backend.captureSnapshot("shared", "", 1280, new AbortController().signal);
    expect(outcome).toMatchObject({ ok: true, partial: true, snapshot: { id: "s-new" } });
    expect(outcome?.ok && outcome.snapshot).not.toHaveProperty("partial");
    expect(store.getSnapshot().view.snapshots.at(-1)).toEqual(shared);
  });
});

describe("a client's edit of their own comment (4.12)", () => {
  const KEY = "k".repeat(43);
  const mine = { ...input, status: "active" as const, createdAt: 5, updatedAt: 5 };

  /** The guest posted `mine` from this browser, so it holds its key. */
  async function posted(answers: Array<() => Response>) {
    const created = () => Response.json({ ...mine, editKey: KEY }, { status: 201 });
    const context = setup([created, ...answers]);
    await context.backend.addComment(input, null);
    return context;
  }

  it("keeps the key from the post in this browser only, not in the view", async () => {
    const { store, editKeys } = await posted([]);
    expect(editKeys.keyOf("draft-1")).toBe(KEY);
    expect(store.getSnapshot().ownComments).toEqual(new Set(["draft-1"]));
    expect(JSON.stringify(store.getSnapshot().view)).not.toContain(KEY);
  });

  it("sends the key in its header, and shows the saved words", async () => {
    const saved = { ...mine, body: "Bigger logo", editedAt: 9, updatedAt: 9 };
    const { store, backend, calls, sent } = await posted([() => Response.json(saved)]);
    expect(await backend.editOwnComment?.("draft-1", "  Bigger logo ")).toEqual({ ok: true });
    expect(calls.at(-1)).toBe(`/api/s/${TOKEN}/comments/draft-1`);
    const request = sent.at(-1);
    expect(request?.method).toBe("PATCH");
    expect(new Headers(request?.headers).get("x-squint-edit-key")).toBe(KEY);
    expect(request?.body).toBe(JSON.stringify({ body: "Bigger logo" }));
    expect(store.getSnapshot().view.comments[0]).toMatchObject({
      body: "Bigger logo",
      editedAt: 9,
    });
  });

  it("sends nothing for the same words", async () => {
    const { backend, calls } = await posted([]);
    const before = calls.length;
    expect(await backend.editOwnComment?.("draft-1", "Please fix")).toEqual({
      ok: true,
      unchanged: true,
    });
    expect(calls).toHaveLength(before);
  });

  it("can't edit a comment this browser holds no key for", async () => {
    const { backend, calls } = setup([], [mine]);
    expect(await backend.editOwnComment?.("draft-1", "Mine?")).toEqual({
      ok: false,
      error: "This comment can't be edited any more.",
      final: true,
    });
    expect(calls).toEqual([]);
  });

  it.each([
    [409, { error: "locked" }, "The team resolved this comment while you were editing", true],
    [403, { error: "review-closed" }, "The review window has closed", true],
    [403, { error: "comments-paused" }, "Comments are paused, so you can't edit yours now", true],
    [403, { error: "signed-off" }, "This review is finished, so you can't edit comments now", true],
    [404, { error: "not-found" }, "This comment can't be edited any more.", true],
    [429, { error: "rate-limited" }, "You've made a lot of edits", false],
    [500, { error: "storage" }, "Couldn't save your edit.", false],
  ])("explains a %i in the editor, final: %s", async (status, body, words, final) => {
    const { backend } = await posted([
      () => Response.json(body, { status }),
      () => Response.json({ ...VIEW, comments: [{ ...mine, status: "resolved" }] }),
    ]);
    const outcome = await backend.editOwnComment?.("draft-1", "Bigger logo");
    expect(outcome).toMatchObject({ ok: false, final });
    expect(outcome?.ok === false && outcome.error).toContain(words);
  });

  it("says when it couldn't reach Squint, and lets Save try again", async () => {
    const { backend } = await posted([]);
    expect(await backend.editOwnComment?.("draft-1", "Bigger logo")).toEqual({
      ok: false,
      error: "Couldn't reach Squint. Check your connection and try again.",
      final: false,
    });
  });

  it("reads the link again after a resolve, and closes the review after the window", async () => {
    const resolved = { ...VIEW, comments: [{ ...mine, status: "resolved" }] };
    const locked = await posted([
      () => Response.json({ error: "locked" }, { status: 409 }),
      () => Response.json(resolved),
    ]);
    await locked.backend.editOwnComment?.("draft-1", "Bigger logo");
    await vi.waitFor(() =>
      expect(locked.store.getSnapshot().view.comments[0]?.status).toBe("resolved"),
    );
    const closed = await posted([() => Response.json({ error: "review-closed" }, { status: 403 })]);
    await closed.backend.editOwnComment?.("draft-1", "Bigger logo");
    expect(closed.store.getSnapshot().reviewClosed).toBe(true);
  });
});

describe("a guest's reaction (§4.4)", () => {
  const guest1 = { name: "Guest 1", you: true as const };
  const loved = { love: { count: 1, actors: [guest1], mine: true } };
  const reactingOn = (answers: Array<() => Response>) => {
    const reacting = setup(answers, [COMMENT]);
    reacting.store.setView({ ...VIEW, comments: [COMMENT], replies: [REPLY] });
    return reacting;
  };
  const refusal =
    (status: number, error = "failed") =>
    () =>
      Response.json({ error }, { status });

  it("reacts while the link takes comments, and puts it on under the guest's name", async () => {
    const { backend, store, calls, sent } = reactingOn([() => Response.json({ reactions: loved })]);
    expect(backend.canReact).toBe(true);
    store.setAuthorName("Cleo");
    expect(await backend.setReaction({ commentId: "c-1" }, "love", true)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(calls).toEqual([`/api/s/${TOKEN}/comments/c-1/reactions/love`]);
    expect(sent[0]).toMatchObject({ method: "PUT", body: JSON.stringify({ name: "Cleo" }) });
    expect(store.getSnapshot().view.comments[0]?.reactions).toEqual(loved);
    expect(store.getSnapshot().reactionIntents.size).toBe(0);
  });

  it("takes it off a reply, unnamed, and counts a 204 (no cookie, nothing of theirs) as off", async () => {
    const { backend, store, calls, sent } = reactingOn([
      () =>
        Response.json({
          reactions: { hmm: { count: 1, actors: [guest1], mine: true } },
        }),
      () => new Response(null, { status: 204 }),
    ]);
    const reply = { commentId: "c-1", replyId: "r-1" };
    expect((await backend.setReaction(reply, "hmm", true)).ok).toBe(true);
    expect(sent[0]?.body).toBe("{}");
    expect((await backend.setReaction(reply, "hmm", false)).ok).toBe(true);
    expect(calls[1]).toBe(`/api/s/${TOKEN}/comments/c-1/replies/r-1/reactions/hmm`);
    expect(sent[1]).toMatchObject({ method: "DELETE", body: "{}" });
    expect(store.getSnapshot().view.replies[0]).not.toHaveProperty("reactions");
  });

  it.each([
    [refusal(403, "review-closed"), REACTION_ERROR.closed, { reviewClosed: true }],
    [refusal(403, "comments-paused"), REACTION_ERROR.paused, { commentsPaused: true }],
    [refusal(403, "signed-off"), REACTION_ERROR.signedOff, { signedOff: true }],
  ])(
    "rolls back a closure with its words and closes the link here (%#)",
    async (answer, error, mark) => {
      const { backend, store } = reactingOn([answer]);
      expect(await backend.setReaction({ commentId: "c-1" }, "love", true)).toEqual({
        ok: false,
        error,
      });
      expect(store.getSnapshot()).toMatchObject(mark);
      expect(store.getSnapshot().view.comments[0]).not.toHaveProperty("reactions");
    },
  );

  it.each([
    [refusal(409, "locked"), "love", REACTION_ERROR.locked],
    [refusal(404, "not-found"), "love", REACTION_ERROR.missing(false)],
    [refusal(413, "share-full"), "love", REACTION_ERROR.full],
    [refusal(429, "too-many-requests"), "love", REACTION_ERROR.rateLimited],
    [refusal(500), "love", REACTION_ERROR.network(true)],
    [refusal(403, "cross-site"), "love", REACTION_ERROR.unavailable],
  ] as const)("says why a refused toggle didn't stick (%#)", async (answer, reaction, error) => {
    const { backend } = reactingOn([answer, () => Response.json(VIEW)]);
    expect(await backend.setReaction({ commentId: "c-1" }, reaction, true)).toEqual({
      ok: false,
      error,
    });
  });

  it("says a reply is gone in its own words, and reads the link again", async () => {
    const { backend, calls } = reactingOn([refusal(404, "not-found"), () => Response.json(VIEW)]);
    const reply = { commentId: "c-1", replyId: "r-1" };
    expect(await backend.setReaction(reply, "agree", true)).toEqual({
      ok: false,
      error: REACTION_ERROR.missing(true),
    });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toBe(`/api/s/${TOKEN}`);
  });

  it("reads the link again after a resolve, so the bar turns read-only (U6)", async () => {
    const resolved = { ...VIEW, comments: [{ ...COMMENT, status: "resolved" as const }] };
    const { backend, store } = reactingOn([refusal(409, "locked"), () => Response.json(resolved)]);
    await backend.setReaction({ commentId: "c-1" }, "love", true);
    await vi.waitFor(() => expect(store.getSnapshot().view.comments[0]?.status).toBe("resolved"));
  });

  it("words a failure with no answer by what the toggle tried (W10)", async () => {
    const { backend, store } = reactingOn([]);
    store.setReactions({ commentId: "c-1" }, loved);
    expect(await backend.setReaction({ commentId: "c-1" }, "love", false)).toEqual({
      ok: false,
      error: REACTION_ERROR.network(false),
    });
    expect(store.getSnapshot().view.comments[0]?.reactions).toEqual(loved);
  });

  it("says nothing when the link asks for its password again, and locks it (W20)", async () => {
    const { backend, store } = reactingOn([refusal(401, "password-required")]);
    expect(await backend.setReaction({ commentId: "c-1" }, "love", true)).toEqual({
      ok: false,
      error: REACTION_UNSAID,
    });
    expect(store.getSnapshot().locked).toBe(true);
  });

  it("says nothing when the link was paused with its workspace, which shows the paused page", async () => {
    const { backend, store } = reactingOn([refusal(404, "paused")]);
    expect(await backend.setReaction({ commentId: "c-1" }, "love", true)).toEqual({
      ok: false,
      error: REACTION_UNSAID,
    });
    expect(store.getSnapshot()).toMatchObject({ gone: true, paused: true });
  });

  it("is read-only once the link stops taking comments (reactingWhile)", () => {
    const { backend } = reactingOn([]);
    const closed = reactingWhile(backend, false);
    expect(closed.canReact).toBe(false);
    expect(reactingWhile(closed, false)).toBe(closed);
    expect(reactingWhile(backend, true)).toBe(backend);
  });
});
