import { describe, expect, it } from "vitest";
import { REACTION_ERROR, REACTION_UNSAID } from "../reactions/reaction-errors";
import type { ReactionId } from "../reactions/reaction-set";
import type { ReactionTarget } from "../store/actions";
import type { Result } from "../store/store";
import type { ReactionIntent } from "./client-store";
import { createReactionQueue, type ReactionSent } from "./reaction-queue";

const COMMENT: ReactionTarget = { commentId: "c-1" };

/**
 * A queue over a link the test answers: each request waits for `answer`, in the order sent.
 * `held` is what the server holds, moved by each answer the test gives; `open` the link's state.
 */
function setUp(initiallyHeld = false) {
  const requests: Array<{
    reaction: ReactionId;
    on: boolean;
    answer: (sent: ReactionSent) => void;
  }> = [];
  const link = { held: new Map<ReactionId, boolean>(), open: true };
  if (initiallyHeld) link.held.set("love", true);
  /** What the guest sees: the server's state with their pending intent over it. */
  const shown = new Map<ReactionId, boolean>();
  const intents = new Map<ReactionId, boolean>();
  /** What each settle said the server holds, in order. */
  const settled: boolean[] = [];
  /** Each run that changed what the server holds, as Squiggy hears of it. */
  const changes: Array<[ReactionId, boolean]> = [];
  const seen = (reaction: ReactionId) => intents.get(reaction) ?? link.held.get(reaction) ?? false;
  const queue = createReactionQueue({
    held: (_target, reaction) => link.held.get(reaction) ?? false,
    intend: ({ reaction, on }: ReactionIntent) => {
      intents.set(reaction, on);
      shown.set(reaction, seen(reaction));
    },
    settle: (_target, reaction, held) => {
      settled.push(held);
      intents.delete(reaction);
      shown.set(reaction, seen(reaction));
    },
    open: () => link.open,
    changed: (reaction, held) => changes.push([reaction, held]),
    send: (_target, reaction, on) =>
      new Promise((resolve) =>
        requests.push({
          reaction,
          on,
          answer: (sent) => {
            if (sent.ok) link.held.set(reaction, on);
            resolve(sent);
          },
        }),
      ),
  });
  /** Answers request `index`, then lets the queue act on it. */
  const answer = async (index: number, sent: ReactionSent) => {
    requests[index]?.answer(sent);
    for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
  };
  /** What each toggle's promise resolved with, by toggle order. */
  const outcomes: Array<Result | undefined> = [];
  const toggle = (on: boolean, reaction: ReactionId = "love") => {
    const index = outcomes.push(undefined) - 1;
    void queue.toggle(COMMENT, reaction, on).then((result) => (outcomes[index] = result));
  };
  return { requests, link, shown, toggle, answer, outcomes, settled, changes };
}

const refused = (error: string, closesLink = false): ReactionSent => ({
  ok: false,
  error,
  closesLink,
});

describe("Squiggy hears of a guest's own toggles once per run that changed something", () => {
  it("says an add, then a removal, each once it sticks", async () => {
    const { toggle, answer, changes } = setUp();
    toggle(true, "wow");
    expect(changes).toEqual([]);
    await answer(0, { ok: true });
    expect(changes).toEqual([["wow", true]]);
    toggle(false, "wow");
    await answer(1, { ok: true });
    expect(changes).toEqual([
      ["wow", true],
      ["wow", false],
    ]);
  });

  it("says nothing for a tap on and off that ends where it began, or a refusal", async () => {
    const { toggle, answer, changes } = setUp();
    toggle(true);
    toggle(false);
    await answer(0, { ok: true });
    await answer(1, { ok: true });
    toggle(true);
    await answer(2, refused(REACTION_ERROR.rateLimited));
    expect(changes).toEqual([]);
  });

  it("says the removal of one the guest already held, once, however many taps", async () => {
    const { toggle, answer, changes } = setUp(true);
    toggle(false);
    toggle(true);
    toggle(false);
    await answer(0, { ok: true });
    expect(changes).toEqual([["love", false]]);
  });
});

describe("a guest's reaction toggles, one request at a time (§4.4)", () => {
  it("ends on the last intent when two fast toggles meet a slow first answer", async () => {
    const { requests, toggle, answer, shown, link, outcomes, settled } = setUp();
    toggle(true);
    toggle(false);
    // The chip flipped twice at once; only the first request is out.
    expect(shown.get("love")).toBe(false);
    expect(requests.map(({ on }) => on)).toEqual([true]);
    await answer(0, { ok: true });
    // The server holds "on", the last tap said "off": one more request.
    expect(requests.map(({ on }) => on)).toEqual([true, false]);
    expect(shown.get("love")).toBe(false);
    await answer(1, { ok: true });
    expect(link.held.get("love")).toBe(false);
    expect(settled).toEqual([false]);
    expect(outcomes).toEqual([
      { ok: true, value: undefined },
      { ok: true, value: undefined },
    ]);
  });

  it("sends no more when the answer already matches the last intent (on, off, on)", async () => {
    const { requests, toggle, answer, shown } = setUp();
    toggle(true);
    toggle(false);
    toggle(true);
    await answer(0, { ok: true });
    expect(requests).toHaveLength(1);
    expect(shown.get("love")).toBe(true);
  });

  it("says nothing, and never flickers, when the first 'on' fails after the 'off' tap (U13)", async () => {
    const { requests, toggle, answer, shown, outcomes } = setUp();
    toggle(true);
    toggle(false);
    const flips: boolean[] = [];
    flips.push(shown.get("love") ?? false);
    await answer(0, refused(REACTION_ERROR.network(true)));
    flips.push(shown.get("love") ?? false);
    expect(flips).toEqual([false, false]);
    expect(requests).toHaveLength(1);
    expect(outcomes.every((outcome) => outcome?.ok)).toBe(true);
  });

  it("rolls back to the server's state and says why when the last intent didn't stick", async () => {
    const { toggle, answer, shown, outcomes, settled } = setUp();
    toggle(true);
    expect(shown.get("love")).toBe(true);
    await answer(0, refused(REACTION_ERROR.rateLimited));
    expect(shown.get("love")).toBe(false);
    expect(settled).toEqual([false]);
    expect(outcomes).toEqual([{ ok: false, error: REACTION_ERROR.rateLimited }]);
  });

  it("drops the waiting intent after a closure and sends nothing more", async () => {
    const { requests, toggle, answer, shown, outcomes, settled } = setUp();
    toggle(true);
    toggle(false);
    toggle(true);
    await answer(0, refused(REACTION_ERROR.paused, true));
    expect(requests).toHaveLength(1);
    expect(settled).toEqual([false]);
    expect(shown.get("love")).toBe(false);
    expect(outcomes.at(-1)).toEqual({ ok: false, error: REACTION_ERROR.paused });
  });

  it("drops the waiting intent after a 401 and says nothing (W20)", async () => {
    const { requests, toggle, answer, outcomes, settled } = setUp();
    toggle(true);
    toggle(false);
    toggle(true);
    await answer(0, refused(REACTION_UNSAID, true));
    expect(settled).toEqual([false]);
    expect(requests).toHaveLength(1);
    expect(outcomes.at(-1)).toEqual({ ok: false, error: REACTION_UNSAID });
  });

  it("sends nothing more for any reaction once a closure answered another", async () => {
    const { requests, toggle, answer, link, outcomes } = setUp();
    toggle(true, "love");
    toggle(true, "wow");
    toggle(false, "wow");
    expect(requests.map(({ reaction }) => reaction)).toEqual(["love", "wow"]);
    // Love is refused for the pause, and the link here closes with it.
    link.open = false;
    await answer(0, refused(REACTION_ERROR.paused, true));
    // Wow got in first, but its waiting "off" isn't sent: it says the closure too.
    await answer(1, { ok: true });
    expect(requests).toHaveLength(2);
    expect(outcomes.at(-1)).toEqual({ ok: false, error: REACTION_ERROR.paused });
  });

  it("never remembers one comment's refusal as the link's closure (409 locked)", async () => {
    const { requests, toggle, answer, link, outcomes } = setUp();
    toggle(true, "love");
    await answer(0, refused(REACTION_ERROR.locked));
    expect(outcomes[0]).toEqual({ ok: false, error: REACTION_ERROR.locked });
    toggle(true, "wow");
    toggle(false, "wow");
    // A read of the link closes it while wow's first request is out: no words of its own.
    link.open = false;
    await answer(1, { ok: true });
    expect(requests).toHaveLength(2);
    expect(outcomes.at(-1)).toEqual({ ok: false, error: REACTION_UNSAID });
  });

  it("sends nothing, and never flips the chip, for a toggle after the link closed (a Retry)", async () => {
    const { requests, toggle, answer, link, shown, outcomes } = setUp();
    toggle(true);
    await answer(0, refused(REACTION_ERROR.network(true)));
    link.open = false;
    toggle(true);
    await answer(1, { ok: true });
    expect(requests).toHaveLength(1);
    expect(shown.get("love")).toBe(false);
    expect(outcomes.at(-1)).toEqual({ ok: false, error: REACTION_UNSAID });
  });

  it("answers a toggle after a closing refusal with that refusal's words", async () => {
    const { requests, toggle, answer, link, outcomes } = setUp();
    toggle(true, "love");
    link.open = false;
    await answer(0, refused(REACTION_ERROR.signedOff, true));
    toggle(true, "wow");
    await answer(1, { ok: true });
    expect(requests).toHaveLength(1);
    expect(outcomes.at(-1)).toEqual({ ok: false, error: REACTION_ERROR.signedOff });
  });

  it("runs each reaction on its own: another's toggle never waits", () => {
    const { requests, toggle } = setUp();
    toggle(true, "love");
    toggle(true, "hmm");
    expect(requests.map(({ reaction, on }) => [reaction, on])).toEqual([
      ["love", true],
      ["hmm", true],
    ]);
  });

  it("sends nothing for an intent the server already holds", () => {
    const { requests, toggle, outcomes, shown } = setUp(true);
    toggle(true);
    expect(requests).toHaveLength(0);
    expect(shown.get("love")).toBe(true);
    expect(outcomes).toHaveLength(1);
  });
});
