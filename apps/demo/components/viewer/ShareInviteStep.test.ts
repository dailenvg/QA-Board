import { createElement } from "react";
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

function render(quietBlockers?: boolean) {
  return renderToStaticMarkup(
    createElement(ShareInviteStep, {
      step: 1,
      clientName: { value: "", onChange: () => {}, onCommit: () => {}, status: "", error: null },
      invites: INVITES,
      blocked: { message: CLOSED, focus: "extend" },
      onOpenSettings: () => {},
      quietBlockers,
      message: "Hi",
      url: "https://squint.test/s/token",
      invitedCount: 0,
    }),
  );
}

const errorTag = (html: string) => /<[^>]*data-testid="invite-error"[^>]*>/.exec(html)?.[0] ?? "";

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
    expect(errorTag(render(true))).not.toContain('role="alert"');
  });
});
