// @vitest-environment happy-dom
import { MotionGlobalConfig } from "motion/react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { ViewerRole } from "@/lib/viewer-backend/backend";
import { inViewer } from "@/test/viewer-people";
import { Composer } from "./Composer";
import { LIVE_COMMENT_COPY } from "./live-comment-copy";
import type { Draft, SendStep } from "./types";

const DRAFT: Draft = {
  x: 10,
  y: 20,
  body: "Tighten the hero.",
  surfaceKey: "page:p1",
  snapshotId: null,
  pageId: "p1",
  commentId: "c-1",
  sending: false,
  error: null,
  crop: null,
};

const noop = () => {};

function composer(
  sending: SendStep,
  error: string | null = null,
  draft: Partial<Draft> = {},
  role: ViewerRole = "owner",
): string {
  return renderToStaticMarkup(
    inViewer(
      createElement(Composer, {
        draft: { ...DRAFT, ...draft, sending, error },
        authorName: null,
        textareaRef: { current: null },
        onChange: noop,
        onAuthorChange: noop,
        onPriorityChange: noop,
        onSubmit: noop,
        onCancel: noop,
      }),
      role,
    ),
  );
}

/** What the composer's live status says to screen readers. */
function status(html: string): string {
  return /data-testid="composer-status"[^>]*>([^<]*)</.exec(html)?.[1] ?? "missing";
}

describe("the composer's send status", () => {
  it("says each step of a send, and nothing between sends", () => {
    expect(status(composer(false))).toBe("");
    expect(status(composer("posting"))).toBe("Posting…");
    expect(status(composer("screenshot"))).toBe("Adding screenshot…");
    expect(status(composer(false, "Your comment wasn't sent."))).toBe("");
  });

  it("keeps the name and words read-only while sending, and editable otherwise", () => {
    const readOnly = (html: string) => html.match(/<(?:input|textarea)[^>]*readOnly=""/g) ?? [];
    expect(readOnly(composer("posting"))).toHaveLength(2);
    expect(readOnly(composer(false, "Your comment wasn't sent."))).toHaveLength(0);
  });

  it("starts without the slow-send line: it only comes after a long wait", () => {
    expect(composer("posting")).not.toContain('data-testid="composer-slow"');
  });
});

describe("the composer's priority", () => {
  /** Each radio's label and whether it's checked, in order. */
  function radios(html: string): Array<[string, boolean]> {
    const group = /role="radiogroup" aria-label="Priority"[^>]*>(.*?)<\/div>/.exec(html)?.[1] ?? "";
    return [...group.matchAll(/role="radio" aria-checked="(true|false)".*?<\/button>/g)].map(
      (match) => [match[0].replace(/^[^>]*>/, "").replace(/<[^>]+>/g, ""), match[1] === "true"],
    );
  }

  it("offers None, Must fix, Should fix and Nit, with None picked for a new comment (D9)", () => {
    expect(radios(composer(false))).toEqual([
      ["None", true],
      ["Must fix", false],
      ["Should fix", false],
      ["Nit", false],
    ]);
  });

  it("shows the draft's own pick, kept with it", () => {
    expect(radios(composer(false, null, { priority: "should" }))).toEqual([
      ["None", false],
      ["Must fix", false],
      ["Should fix", true],
      ["Nit", false],
    ]);
  });
});

let unmount: (() => void) | null = null;

afterEach(() => {
  unmount?.();
  unmount = null;
});

/** The composer in the page (a wide one: not docked), and its comment field. */
function mounted(draft: Partial<Draft> = {}): HTMLTextAreaElement {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // happy-dom cancels motion's animations with a rejection: none are run here.
  MotionGlobalConfig.skipAnimations = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      createElement(Composer, {
        draft: { ...DRAFT, sending: false, ...draft },
        authorName: "Ada",
        textareaRef: { current: null },
        onChange: noop,
        onAuthorChange: noop,
        onPriorityChange: noop,
        onSubmit: noop,
        onCancel: noop,
      }),
    ),
  );
  unmount = () => {
    act(() => root.unmount());
    container.remove();
    MotionGlobalConfig.skipAnimations = false;
  };
  return container.querySelector("textarea")!;
}

describe("the comment field's keys", () => {
  it("reads the Enter to post line with the field, with no change to what's shown", () => {
    const field = mounted();
    const described = field.getAttribute("aria-describedby")!.split(" ");
    const lines = described.map((id) => document.getElementById(id)?.textContent);
    expect(lines).toContain("Enter to post · Shift+Enter for a new line");
  });
});

describe("a draft kept because live websites are off (W54, D43, F5)", () => {
  const kept = composer(false, LIVE_COMMENT_COPY.keptNote, { liveOff: true });

  it("says to copy its text, and offers Copy text in place of Post or Retry", () => {
    expect(kept).toContain('data-testid="composer-kept-note"');
    expect(kept).toContain(
      "This comment wasn&#x27;t sent because live websites are off. Copy your text, then add it on the snapshot.",
    );
    expect(kept).toContain('data-testid="copy-draft-text"');
    expect(kept).toContain(">Copy text<");
    expect(kept).not.toMatch(/type="submit"/);
    expect(kept).not.toContain('data-testid="composer-send-error"');
  });

  it("says a guest's note without a reason (D41), whatever the draft's error says", () => {
    const guests = composer(false, LIVE_COMMENT_COPY.keptNote, { liveOff: true }, "client");
    expect(guests).toContain(
      "This comment wasn&#x27;t sent. The live site isn&#x27;t available now, so copy your text and add it on the snapshot.",
    );
    expect(guests).not.toContain("live websites are off");
  });

  it("reads its note with the words, where focus lands", () => {
    const field = mounted({ liveOff: true, error: "Kept." });
    const described = field.getAttribute("aria-describedby")!.split(" ");
    const lines = described.map((id) => document.getElementById(id)?.textContent);
    expect(lines).toContain(LIVE_COMMENT_COPY.keptNoteGuest);
    expect(lines).not.toContain("Enter to post · Shift+Enter for a new line");
  });

  it("keeps its words editable to select and copy", () => {
    expect(kept.match(/<textarea[^>]*readOnly=""/g) ?? []).toHaveLength(0);
  });

  it("takes Enter in its words to Copy text, since there's nothing to post", () => {
    const field = mounted({ liveOff: true, error: "Kept." });
    act(() => field.focus());
    act(() => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(document.activeElement?.getAttribute("data-testid")).toBe("copy-draft-text");
  });
});
