import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as StoreModule from "@/lib/store/store";
import { sentMessage } from "@/lib/share-client/invites";
import type { FolderLinkEntry, FolderShareLink } from "@/lib/workspace/types";
import type * as InvitesModule from "../../viewer/use-share-invites";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";
import { listedEntries, onLinkCount, type ListedEntry } from "./folder-share-entries";
import { FolderShareSettings } from "./FolderShareSettings";
import type { FolderShareController } from "./use-folder-share-dialog";
import { useFolderInvites, type FolderInvites } from "./use-folder-invites";

/**
 * Share folder's invite step (4b-4 PR 8, Qanto rev 3): the shipped step with the folder's words,
 * a notice that never blocks (D6), and a send that speaks through the dialog's own status and
 * takes the link's new count, never a toast (U26): a spy on `useToast` stays uncalled.
 */

type InviteOptions = Parameters<typeof InvitesModule.useShareInvites>[0];

/** What the step's invites say beyond the hook's own (a refusal it had). */
type InvitesOverride = Partial<InvitesModule.ShareInvites>;

const mocks = vi.hoisted(() => {
  const invites: InvitesOverride = {};
  return {
    requestDirect: vi.fn(),
    toast: vi.fn(),
    useToast: vi.fn(),
    options: [] as unknown[],
    invites,
  };
});

vi.mock("@/lib/store/store", async (importOriginal) => ({
  ...(await importOriginal<typeof StoreModule>()),
  requestDirect: mocks.requestDirect,
}));

vi.mock("../../ui/ToastProvider", () => ({ useToast: mocks.useToast }));

vi.mock("../../viewer/use-share-invites", async (importOriginal) => {
  const actual = await importOriginal<typeof InvitesModule>();
  return {
    ...actual,
    useShareInvites: (options: InviteOptions) => {
      mocks.options.push(options);
      return { ...actual.useShareInvites(options), ...mocks.invites };
    },
  };
});

const URL = "https://squint.test/s/folder-token";
const CONTEXT = { ownerName: "Dana", workspaceName: "Acme" };

const LINK: FolderShareLink = {
  id: "l1",
  token: "folder-token",
  createdAt: 0,
  clientName: "Bravo Co",
  passwordSetAt: null,
  invitedCount: 3,
  entries: [],
  pending: [],
};

function entry(projectId: string, change: Partial<FolderLinkEntry> = {}): FolderLinkEntry {
  return {
    projectId,
    shareId: `s-${projectId}`,
    closure: "open",
    reviewEndsAt: null,
    hasPassword: false,
    signOff: null,
    ...change,
  };
}

const listedOf = (...entries: FolderLinkEntry[]) => listedEntries(entries, new Map(), (id) => id);

/**
 * The step as View 3 renders it for a member who can manage links, its invites from the hook,
 * with `waiting` projects not on the link yet.
 */
function render(listed: ListedEntry[], sent: string | null = null, waiting = 1) {
  const onSaved = vi.fn();
  const onEmpty = vi.fn();
  const say = vi.fn();
  function Step() {
    const invites = useFolderInvites({
      folderId: "f1",
      linkId: LINK.id,
      projects: onLinkCount(listed),
      context: CONTEXT,
      onSaved,
      onGone: () => {},
      onEmpty,
      onSent: say,
    });
    const ctrl = {
      askContext: CONTEXT,
      company: "Acme",
      listed,
      invites: sent ? { ...invites, sent } : invites,
      revoking: false,
      patchLink: () => {},
      fetchLink: () => Promise.resolve("failed"),
      openAdd: () => Promise.resolve(),
    } as unknown as FolderShareController;
    return createElement(FolderShareSettings, {
      ctrl,
      folderId: "f1",
      folderName: "Spring launch",
      link: LINK,
      url: URL,
      waiting,
    });
  }
  const html = renderToStaticMarkup(createElement(Step));
  return { html, onSaved, onEmpty, say, options: mocks.options.at(-1) as InviteOptions };
}

beforeEach(() => {
  mocks.requestDirect.mockReset();
  mocks.useToast.mockReset().mockReturnValue(mocks.toast);
  mocks.toast.mockReset();
  mocks.options.length = 0;
  mocks.invites = {};
});

/** The step's element whose `data-testid` is `testId`, as markup up to its first tag's end. */
const tagOf = (html: string, testId: string) =>
  new RegExp(`<[^>]*data-testid="${testId}"[^>]*>`).exec(html)?.[0] ?? "";
const attr = (tag: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1] ?? "";

describe("Share folder's invite step", () => {
  it("is the shipped step under Client name, with the link's count and the folder's message", () => {
    const { html } = render(listedOf(entry("p1"), entry("p2")));
    expect(html).toContain("Who&#x27;s reviewing?");
    expect(html.indexOf("Client name")).toBeLessThan(html.indexOf('data-testid="send-invites"'));
    expect(html).toContain("Sent to 3 people so far");
    const message = decodeURIComponent(/href="(sms:[^"]+)"/.exec(html)?.[1] ?? "");
    expect(message).toContain("Hi Bravo Co,");
    expect(message).toContain("Acme has invited you to review Spring launch:");
    expect(message).toContain(URL);
    expect(message).toContain("The link has 2 projects to review.");
  });

  it("notes when no project on the link takes comments, and Send stays on for it (D6)", () => {
    const closed = listedOf(
      entry("p1", { closure: "comments-paused" }),
      entry("p2", { closure: "closed" }),
    );
    const { html } = render(closed);
    expect(html).toContain('data-testid="invite-notice"');
    expect(html).toContain(
      "No project on this link takes comments right now, so clients can only view. You can still send it.",
    );
    // Not an alert, and no Go to settings: there's nothing to change.
    expect(html).not.toMatch(/role="alert"[^>]*data-testid="invite-notice"/);
    expect(html).not.toContain("Go to settings");
    // Messages stays, as on an open link.
    expect(html).toContain('data-testid="share-via-messages"');
    // Send is described by the notice's own id, which isn't an error's.
    const notice = attr(tagOf(html, "invite-notice"), "id");
    expect(notice).not.toBe("");
    expect(attr(tagOf(html, "send-invites"), "aria-describedby").split(" ")).toContain(notice);
    expect(render(listedOf(entry("p1"), entry("p2", { closure: "closed" }))).html).not.toContain(
      "invite-notice",
    );
  });

  it("stops Send while no project is on the link, says why with it, offers Add, and keeps Copy link alone", () => {
    const { html } = render([]);
    const send = tagOf(html, "send-invites");
    expect(attr(send, "aria-disabled")).toBe("true");
    const error = tagOf(html, "invite-error");
    // There from the start and read with Send: not an alert.
    expect(error).not.toContain('role="alert"');
    expect(html).toContain("This link has no projects yet. Add one to send it.");
    // Read with Send once, from the box alone: not twice, nor "Add at least one email address".
    expect(attr(send, "aria-describedby")).toBe(attr(error, "id"));
    expect(html).not.toMatch(/<span id="[^"]+" class="sr-only">This link has no projects yet\./);
    // Nothing in Settings adds a project: the box's button is "Not on the link yet"'s Add.
    expect(html).not.toContain("Go to settings");
    expect(html).toMatch(
      new RegExp(`data-testid="invite-error-action"[^>]*>.*${COPY.addAside}</button>`),
    );
    // Nothing to invite anyone to: Messages goes, and Copy link takes the row.
    expect(html).not.toContain('data-testid="share-via-messages"');
    expect(attr(tagOf(html, "copy-share-link"), "class")).toContain("col-span-2");
    // A removed row's project isn't on the link either.
    const removed = listedEntries(
      [entry("p1")],
      new Map([["p1", { entry: entry("p1"), state: { kind: "removed", shareId: "s-p1" } }]]),
      (id) => id,
    );
    expect(attr(tagOf(render(removed).html, "send-invites"), "aria-disabled")).toBe("true");
    expect(render(listedOf(entry("p1"))).html).not.toContain(COPY.inviteEmpty);
  });

  it("says the folder has none when nothing waits to go on the link, with no Add", () => {
    const { html } = render([], null, 0);
    expect(html).toContain(
      "This folder has no projects to share yet. Once there&#x27;s one, add it to the link to send it.",
    );
    expect(html).not.toContain(COPY.inviteEmpty);
    expect(html).not.toContain("invite-error-action");
    expect(tagOf(html, "invite-error")).not.toContain('role="alert"');
    expect(attr(tagOf(html, "send-invites"), "aria-disabled")).toBe("true");
  });

  it("makes a send's answer an alert", () => {
    mocks.invites = { failure: "failed", error: "Invites didn't send." };
    const failed = tagOf(render(listedOf(entry("p1"))).html, "invite-error");
    expect(failed).toContain('role="alert"');
    // The server's empty, once the read finds the link empty: the box answers the Send.
    mocks.invites = { failure: "empty", error: COPY.inviteEmpty };
    expect(tagOf(render([]).html, "invite-error")).toContain('role="alert"');
  });

  it("says the server's empty in the same words, reads the link again, and drops it once a project is on", async () => {
    const { onEmpty, options } = render(listedOf(entry("p1")));
    mocks.requestDirect.mockResolvedValue({ ok: false, status: 409, error: "empty" });
    expect(await options.onSend(["ana@bravo.test"])).toEqual({
      ok: false,
      reason: "empty",
      message: COPY.inviteEmpty,
    });
    expect(onEmpty).toHaveBeenCalledOnce();

    mocks.invites = { failure: "empty", error: COPY.inviteEmpty };
    expect(render([]).html).toContain(COPY.inviteEmpty);
    // A project on the link answers it: the refusal goes, and Send is on again.
    const { html } = render(listedOf(entry("p1")));
    expect(html).not.toContain(COPY.inviteEmpty);
    expect(html).not.toContain('data-testid="invite-error"');
  });

  it("sends to the folder link's route, takes the new count and says so in the dialog, never a toast", async () => {
    const { onSaved, say, options } = render(listedOf(entry("p1")));
    mocks.requestDirect.mockResolvedValue({ ok: true, value: { sent: 1, invitedCount: 4 } });
    expect(await options.onSend(["ana@bravo.test"])).toEqual({
      ok: true,
      sent: 1,
      invitedCount: 4,
    });
    expect(mocks.requestDirect).toHaveBeenCalledWith("POST", "/folders/f1/share-link/invites", {
      addresses: ["ana@bravo.test"],
    });
    expect(onSaved).toHaveBeenCalledWith({ invitedCount: 4 });
    options.onSent(sentMessage(1));
    expect(say).toHaveBeenCalledWith("Invite sent to 1 person.");
    expect(mocks.useToast).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("shows the send's words under Send, outside any live region", () => {
    const { html } = render(listedOf(entry("p1")), sentMessage(2));
    const line = tagOf(html, "invite-sent-line");
    expect(line).toMatch(/^<p /);
    expect(line).not.toMatch(/role=|aria-live/);
    expect(html).toMatch(/data-testid="invite-sent-line"[^>]*>.*Invites sent to 2 people\.<\/p>/);
    // Under the Send row, before the other ways.
    expect(html.indexOf('data-testid="send-invites"')).toBeLessThan(html.indexOf(line));
    expect(html.indexOf(line)).toBeLessThan(html.indexOf('data-testid="share-other-ways"'));
    expect(render(listedOf(entry("p1"))).html).not.toContain("invite-sent-line");
  });
});

/**
 * The hook across three renders of one component, as render-phase updates drive it (there's no
 * DOM here): the first says a send went, the second does `change` to what the hook returned, and
 * each render's `sent` is kept.
 */
function sentAcross(change: (invites: FolderInvites, setLinkId: (id: string) => void) => void) {
  const seen: (string | null)[] = [];
  function Step() {
    const [pass, setPass] = useState(0);
    const [linkId, setLinkId] = useState(LINK.id);
    const invites = useFolderInvites({
      folderId: "f1",
      linkId,
      projects: 1,
      context: CONTEXT,
      onSaved: () => {},
      onGone: () => {},
      onEmpty: () => {},
      onSent: () => {},
    });
    seen.push(invites.sent);
    if (pass === 0) (mocks.options.at(-1) as InviteOptions).onSent(sentMessage(1));
    if (pass === 1) change(invites, setLinkId);
    if (pass < 2) setPass(pass + 1);
    return null;
  }
  renderToStaticMarkup(createElement(Step));
  return seen;
}

describe("Share folder's sent line", () => {
  it("goes once the chips change", () => {
    const seen = sentAcross((invites) =>
      invites.setChips([{ address: "ben@bravo.test", problem: null }]),
    );
    expect(seen).toEqual([null, "Invite sent to 1 person.", null]);
  });

  it("goes with the link it was sent on", () => {
    const seen = sentAcross((_, setLinkId) => setLinkId("l2"));
    expect(seen).toEqual([null, "Invite sent to 1 person.", null]);
  });
});
