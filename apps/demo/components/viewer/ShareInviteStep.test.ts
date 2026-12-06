import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShareInviteStep } from "./ShareInviteStep";
import type { ShareInvites } from "./use-share-invites";

/**
 * The invite step's closed box as the project Share dialog has it (no `quietBlockers`): an alert
 * with Go to settings, and Copy link alone. Share folder's quiet blockers are in
 * `folder-invites.test.ts`.
 */

const INVITES: ShareInvites = {
  chips: [],
  setChips: () => {},
  sending: false,
  error: null,
  failure: null,
  waitSeconds: 0,
  ready: false,
  send: () => Promise.resolve(),
};

const CLOSED = "The review window has closed.";

/** The step on a closed link, unless `props` say otherwise. */
function render(props: Partial<ComponentProps<typeof ShareInviteStep>> = {}) {
  return renderToStaticMarkup(
    createElement(ShareInviteStep, {
      step: 1,
      clientName: { value: "", onChange: () => {}, onCommit: () => {}, status: "", error: null },
      invites: INVITES,
      blocked: { message: CLOSED, focus: "extend" },
      onOpenSettings: () => {},
      message: "Hi",
      url: "https://squint.test/s/token",
      invitedCount: 0,
      ...props,
    }),
  );
}

/** The element whose `data-testid` is `testId`, as markup up to its first tag's end. */
const tagOf = (html: string, testId: string) =>
  new RegExp(`<[^>]*data-testid="${testId}"[^>]*>`).exec(html)?.[0] ?? "";
const errorTag = (html: string) => tagOf(html, "invite-error");
const attr = (tag: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1] ?? "";

describe("ShareInviteStep's closed box", () => {
  it("is an alert in the project dialog, with Go to settings and Copy link alone", () => {
    const html = render();
    expect(errorTag(html)).toContain('role="alert"');
    expect(html).toContain(CLOSED);
    expect(html).toContain("Go to settings");
    expect(html).not.toContain('data-testid="share-via-messages"');
    expect(html).not.toContain("invite-error-action");
  });

  it("is read with Send alone where blockers are quiet", () => {
    expect(errorTag(render({ quietBlockers: true }))).not.toContain('role="alert"');
  });
});

describe("ShareInviteStep's notice and error boxes", () => {
  it("have ids of their own, and Send is described by the one shown", () => {
    const noticed = render({ blocked: null, notice: "Clients can only view." });
    const notice = attr(tagOf(noticed, "invite-notice"), "id");
    expect(notice).not.toBe("");
    expect(noticed).not.toContain('data-testid="invite-error"');
    expect(attr(tagOf(noticed, "send-invites"), "aria-describedby").split(" ")).toContain(notice);

    const closed = render({ notice: "Clients can only view." });
    const error = attr(errorTag(closed), "id");
    expect(error).not.toBe("");
    expect(closed).not.toContain('data-testid="invite-notice"');
    // A box on its way out keeps its id: the one coming in can't share it.
    expect(error).not.toBe(notice);
    const describedBy = attr(tagOf(closed, "send-invites"), "aria-describedby").split(" ");
    expect(describedBy).toContain(error);
    expect(describedBy).not.toContain(notice);
  });
});
