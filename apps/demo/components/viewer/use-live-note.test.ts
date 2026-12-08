// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Result } from "@/lib/store/store";
import { priorityChangeNote } from "./priority-view";
import { LIVE_NOTE_GAP_MS, liveNoteAnnouncer, useLiveNote } from "./use-live-note";
import { newReactionMemory, reactionActions } from "./use-reaction-actions";

describe("liveNoteAnnouncer", () => {
  function setUp() {
    const lines: string[] = [];
    const waiting = new Map<number, () => void>();
    let next = 0;
    const announcer = liveNoteAnnouncer((line) => lines.push(line), {
      set: (run) => {
        next += 1;
        waiting.set(next, run);
        return next;
      },
      clear: (id) => waiting.delete(id),
    });
    const flush = () => {
      const runs = [...waiting.values()];
      waiting.clear();
      runs.forEach((run) => run());
    };
    return { announcer, lines, flush, waiting };
  }

  it("empties the region before every line, so the same line twice is two changes", () => {
    const { announcer, lines, flush } = setUp();
    announcer.announce("Comment 3 marked Must fix.");
    flush();
    announcer.announce("Comment 3 marked Must fix.");
    flush();
    expect(lines).toEqual(["", "Comment 3 marked Must fix.", "", "Comment 3 marked Must fix."]);
  });

  it("says only the newest of lines that come within the gap", () => {
    const { announcer, lines, flush } = setUp();
    announcer.announce("Love it added to comment 3.");
    announcer.announce("Wow added to comment 3.");
    flush();
    expect(lines).toEqual(["", "", "Wow added to comment 3."]);
  });

  it("drops a waiting line on stop", () => {
    const { announcer, lines, waiting } = setUp();
    announcer.announce("Comment 3 has no priority now.");
    announcer.stop();
    expect(waiting.size).toBe(0);
    expect(lines).toEqual([""]);
  });
});

describe("the viewer's change region (useLiveNote)", () => {
  let container: HTMLElement;
  let root: Root;
  let announce: (note: string) => void = () => {};

  function Region() {
    const [note, say] = useLiveNote();
    announce = say;
    return createElement("p", { role: "status" }, note);
  }

  const region = () => container.querySelector('[role="status"]')?.textContent;

  /** Announces through the hook, and records what the region holds before and after the gap. */
  function heard(run: () => void): [string | undefined, string | undefined] {
    act(run);
    const during = region();
    act(() => {
      vi.advanceTimersByTime(LIVE_NOTE_GAP_MS);
    });
    return [during, region()];
  }

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root.render(createElement(Region)));
  });
  afterEach(() => {
    act(() => root.render(null));
    container.remove();
    vi.useRealTimers();
  });

  it("says the same priority change again, emptied in between", () => {
    const note = priorityChangeNote("3", "must");
    expect(heard(() => announce(note))).toEqual(["", note]);
    expect(heard(() => announce(note))).toEqual(["", note]);
  });

  it("says each Love it, taken back on its chip and picked again, the same line twice too", () => {
    const answers: Array<(result: Result) => void> = [];
    const actions = reactionActions(
      {
        backend: {
          setReaction: () => new Promise<Result>((resolve) => answers.push(resolve)),
          role: "owner",
          canReact: true,
        },
        toast: () => {},
        announce: (note) => announce(note),
      },
      newReactionMemory(),
    );
    const comment = { kind: "comment", number: "3" } as const;
    const target = { commentId: "c-1" };
    const added = "Love it added to comment 3.";
    const removed = "Love it removed from comment 3.";
    const pick = () => actions.set(target, "love", true, comment, "pick");
    expect(heard(pick)).toEqual(["", added]);
    // The only Love it, taken back on its chip: the chip goes, so it's said (U12).
    expect(heard(() => actions.set(target, "love", false, comment, "last-chip"))).toEqual([
      "",
      removed,
    ]);
    expect(heard(pick)).toEqual(["", added]);
    // A chip that stays says nothing: its aria-pressed does.
    expect(heard(() => actions.set(target, "wow", true, comment, "chip"))).toEqual([added, added]);
    // Picked once more (as after a quiet rollback): the very line the region holds, heard again.
    answers.forEach((answer) => answer({ ok: true, value: undefined }));
    expect(heard(pick)).toEqual(["", added]);
  });

  it("drops a waiting line when the region goes", () => {
    act(() => announce("Comment 3 marked Must fix."));
    act(() => root.render(null));
    expect(vi.getTimerCount()).toBe(0);
  });
});
