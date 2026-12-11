import { REACTION_UNSAID } from "../reactions/reaction-errors";
import { reactionKey } from "../reactions/reaction-key";
import type { ReactionId } from "../reactions/reaction-set";
import type { ReactionTarget } from "../store/actions";
import type { Result } from "../store/store";
import type { ReactionIntent } from "./client-store";

/**
 * How one request for a guest's reaction ended: the server took it (and now holds what was
 * sent), or refused it. `closesLink`: a refusal that closes the whole link here (a closed window,
 * a pause, a finished review) or asks for its password; one comment's refusal (resolved meanwhile)
 * never does.
 */
export type ReactionSent = { ok: true } | { ok: false; error: string; closesLink: boolean };

interface ReactionQueueOptions {
  /** Whether the guest holds the reaction, as the link last said. */
  held: (target: ReactionTarget, reaction: ReactionId) => boolean;
  /** Shows the latest intent at once, over whatever the link says meanwhile. */
  intend: (intent: ReactionIntent) => void;
  /** Done with it: the server holds `held`, which shows from now on (a rollback included). */
  settle: (target: ReactionTarget, reaction: ReactionId, held: boolean) => void;
  /** Whether the link still takes reactions, as far as this browser knows. */
  open: () => boolean;
  send: (target: ReactionTarget, reaction: ReactionId, on: boolean) => Promise<ReactionSent>;
  /** A run left the server holding other than it did before (`held` now): Squiggy plays it. */
  changed: (reaction: ReactionId, held: boolean) => void;
}

/** The toggles of one reaction on one target while a request for it is out. */
interface Run {
  /** What the guest last asked for. */
  latest: boolean;
  done: Promise<Result>;
}

const OK: Result = { ok: true, value: undefined };

/**
 * A guest's reaction toggles, one request at a time per (target, reaction) (§4.4). A toggle shows
 * at once; while a request is out, more toggles only move the latest intent, and once it settles
 * one more request goes only if that intent differs from what the server holds. So the server
 * ends where the last tap left the chip, whatever order answers come in.
 *
 * Every toggle of a run resolves with how the run ended: refused only when the latest intent
 * didn't stick (tap on, tap off, the "on" failing: nothing to say, U13). A refusal ends the run,
 * rolling back to the server's state. Once the link stops taking reactions nothing more is sent
 * for any reaction: a waiting intent, or a toggle (a Retry included), is dropped with the words of
 * the refusal that closed it (`closesLink`), or none when a read of the link closed it.
 * A run that changed what the server holds says so once (`changed`), however many toggles and
 * requests it took: a tap on and off again before the first answer says nothing.
 */
export function createReactionQueue(options: ReactionQueueOptions) {
  const runs = new Map<string, Run>();
  /** The words of the refusal that closed the link here; nothing for a refresh's closing. */
  let stoppedWith: string | null = null;

  async function drive(target: ReactionTarget, reaction: ReactionId, run: Run): Promise<Result> {
    const before = options.held(target, reaction);
    let held = before;
    let outcome = OK;
    let sent = 0;
    try {
      while (run.latest !== held) {
        if (sent > 0 && !options.open()) {
          outcome = { ok: false, error: stoppedWith ?? REACTION_UNSAID };
          break;
        }
        sent += 1;
        const want = run.latest;
        const answer = await options.send(target, reaction, want);
        if (answer.ok) {
          held = want;
          continue;
        }
        if (answer.closesLink) stoppedWith = answer.error;
        if (run.latest !== held) outcome = { ok: false, error: answer.error };
        break;
      }
    } finally {
      runs.delete(reactionKey(target, reaction));
      options.settle(target, reaction, held);
    }
    if (held !== before) options.changed(reaction, held);
    return outcome;
  }

  return {
    toggle: (target: ReactionTarget, reaction: ReactionId, on: boolean): Promise<Result> => {
      // Closed here meanwhile (a Retry pressed after it): the chip stays, nothing is sent.
      if (!options.open())
        return Promise.resolve({ ok: false, error: stoppedWith ?? REACTION_UNSAID });
      options.intend({ target, reaction, on });
      const key = reactionKey(target, reaction);
      const running = runs.get(key);
      if (running) {
        running.latest = on;
        return running.done;
      }
      // A toggle only starts a run while the link takes reactions: any earlier closing is over.
      stoppedWith = null;
      const run: Run = { latest: on, done: Promise.resolve(OK) };
      runs.set(key, run);
      run.done = drive(target, reaction, run);
      return run.done;
    },
  };
}
