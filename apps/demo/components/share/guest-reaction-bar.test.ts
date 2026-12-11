// @vitest-environment happy-dom
import { act, createElement, useMemo, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClientBackend, reactingWhile } from "@/lib/share-client/client-backend";
import {
  createClientStore,
  linkTakesReactions,
  toViewerData,
} from "@/lib/share-client/client-store";
import { createServerBlobs } from "@/lib/share-client/server-blobs";
import { REACTION_ERROR } from "@/lib/reactions/reaction-errors";
import type { ReactionActor, Reactions } from "@/lib/reactions/reaction-set";
import type { ClientView } from "@/lib/share/types";
import { reduce } from "@/lib/store/reducer";
import type { SquintData } from "@/lib/store/types";
import { COMMENT, namesInMemory, VIEW } from "@/test/share-fixture";
import type { ToastInput } from "../ui/ToastProvider";
import { CommentPeopleContext } from "../viewer/comment-people";
import { ReactionContext } from "../viewer/reaction-context";
import { chipName, chipTitle } from "../viewer/reaction-copy";
import { ReactionBar } from "../viewer/ReactionBar";
import { useReactionActions } from "../viewer/use-reaction-actions";

/*
 * A guest's reaction bar as the review link wires it (PR 4b): the link's store and backend, the
 * viewer's toggles and toasts, and the bar, read-only once the link stops taking comments (U6).
 */

// happy-dom's Web Animations cancel with an unhandled AbortError on unmount: motion falls back
// to its own frame loop without them.
Reflect.deleteProperty(Element.prototype, "animate");

const TOKEN = "t".repeat(43);
const COMPANY = "Acme Studio";
const memberAna: ReactionActor = { name: "Ana", team: true };
const guestAna: ReactionActor = { name: "Ana" };
const loved: Reactions = { love: { count: 1, actors: [memberAna], mine: false } };

/** The link's answers, each held until the test gives it. */
let answers: Array<(response: Response) => void>;
let container: HTMLElement;
let root: Root;
let toasts: ToastInput[];

beforeEach(() => {
  answers = [];
  toasts = [];
  vi.stubGlobal(
    "fetch",
    () => new Promise<Response>((resolve) => answers.push((response) => resolve(response))),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

/** Gives the oldest unanswered request its answer, and lets everything after it run. */
async function answer(response: Response) {
  await act(async () => {
    answers.shift()?.(response);
    for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
  });
}

/**
 * Comment c-1's bar on a link showing `view`, as the guest's review renders it; `windowClosed`
 * stands for the page's clock (`useReviewWindow`).
 */
function renderLink(view: ClientView, windowClosed = false) {
  const store = createClientStore(view, { authorName: null, names: namesInMemory() });
  const linkBackend = createClientBackend({ token: TOKEN, store, blobs: createServerBlobs(TOKEN) });
  const toast = (input: ToastInput) => toasts.push(input);
  const announce = () => {};
  function GuestBar() {
    const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const open = linkTakesReactions(state, windowClosed);
    const backend = useMemo(() => reactingWhile(linkBackend, open), [open]);
    const actions = useReactionActions({ backend, toast, announce });
    const comment = toViewerData(state).data.comments[0];
    if (!comment) return null;
    return createElement(
      CommentPeopleContext,
      { value: { badge: null, teamCompany: COMPANY, isTeam: (post) => post.team === true } },
      createElement(
        ReactionContext,
        { value: actions },
        createElement(
          "div",
          { "data-comment-id": comment.id },
          createElement("button", { type: "button", "data-card-select": true }, "Comment 1"),
          createElement(ReactionBar, {
            target: { commentId: comment.id },
            reactions: comment.reactions,
            comment,
            subject: { kind: "comment", number: "1" },
          }),
        ),
      ),
    );
  }
  act(() => root.render(createElement(GuestBar)));
  return { store };
}

const withComment = (change: Partial<ClientView["comments"][number]>): ClientView => ({
  ...VIEW,
  comments: [{ ...COMMENT, ...change }],
});
const chip = () =>
  container.querySelector<HTMLElement>('[data-testid="reaction-chip"][data-reaction="love"]');
const cardButton = () => container.querySelector<HTMLElement>("[data-card-select]");

describe("a guest's reaction bar on a review link", () => {
  it("toggles at once and keeps the server's answer", async () => {
    renderLink(withComment({ reactions: loved }));
    expect(container.querySelector('[role="toolbar"]')).not.toBeNull();
    act(() => chip()?.click());
    expect(chip()?.getAttribute("aria-pressed")).toBe("true");
    const mine = { count: 2, actors: [memberAna, { name: "Guest 1", you: true }], mine: true };
    await answer(Response.json({ reactions: { love: mine } }));
    expect(chip()?.getAttribute("aria-pressed")).toBe("true");
    expect(chip()?.getAttribute("aria-label")).toBe(
      `Love it, 2, from you and Ana (${COMPANY} team)`,
    );
    expect(toasts).toEqual([]);
  });

  it("turns read-only on a closure mid-toggle, moving focus to the card, never the page (U6)", async () => {
    const { store } = renderLink(withComment({ reactions: loved }));
    act(() => chip()?.focus());
    act(() => chip()?.click());
    await answer(Response.json({ error: "comments-paused" }, { status: 403 }));
    // The paused link is read again: the review then says so itself.
    await answer(Response.json({ ...withComment({ reactions: loved }), commentsPaused: true }));
    expect(store.getSnapshot().view.commentsPaused).toBe(true);
    expect(container.querySelector('[role="toolbar"]')).toBeNull();
    expect(document.activeElement).toBe(cardButton());
    // Add pops out (U6), then the group holds plain chips only.
    await vi.waitFor(() =>
      expect(container.querySelector('[data-testid="add-reaction"]')).toBeNull(),
    );
    const group = container.querySelector('[role="group"][aria-label="Reactions"]');
    expect(group?.querySelector("button")).toBeNull();
    expect(toasts).toEqual([expect.objectContaining({ message: REACTION_ERROR.paused })]);
    expect(toasts[0]?.action).toBeUndefined();
  });

  it("is read-only from the first render on a resolved comment, with no Add (canReactOn)", () => {
    renderLink(withComment({ status: "resolved", reactions: loved }));
    expect(container.querySelector('[role="toolbar"]')).toBeNull();
    expect(container.querySelector('[data-testid="add-reaction"]')).toBeNull();
    const readOnly = container.querySelector('[data-testid="reaction-bar-read-only"]');
    expect(readOnly?.textContent).toContain(`Love it, 1, from Ana (${COMPANY} team)`);
    expect(answers).toHaveLength(0);
  });

  it("shows W18 without Retry on a 429, rolling the chip back", async () => {
    renderLink(withComment({ reactions: loved }));
    act(() => chip()?.click());
    await answer(Response.json({ error: "too-many-requests" }, { status: 429 }));
    expect(chip()?.getAttribute("aria-pressed")).toBe("false");
    expect(toasts).toEqual([
      expect.objectContaining({ tone: "error", message: REACTION_ERROR.rateLimited }),
    ]);
    expect(toasts[0]?.action).toBeUndefined();
  });

  it("offers Retry on a network failure, which puts the intended state back and sends it", async () => {
    renderLink(withComment({ reactions: loved }));
    act(() => chip()?.click());
    await answer(new Response(null, { status: 503 }));
    expect(chip()?.getAttribute("aria-pressed")).toBe("false");
    expect(toasts[0]).toMatchObject({
      message: REACTION_ERROR.network(true),
      action: { label: "Retry" },
    });
    act(() => toasts[0]?.action?.onAction());
    expect(chip()?.getAttribute("aria-pressed")).toBe("true");
    expect(answers).toHaveLength(1);
  });

  it("takes Retry away once the link closes, keeps the closure's toast, and sends nothing", async () => {
    const wowed = { ...loved, wow: { count: 1, actors: [memberAna], mine: false } };
    renderLink(withComment({ reactions: wowed }));
    act(() => chip()?.click());
    await answer(new Response(null, { status: 503 }));
    const wow = container.querySelector<HTMLElement>('[data-reaction="wow"]');
    act(() => wow?.click());
    await answer(Response.json({ error: "comments-paused" }, { status: 403 }));
    expect(toasts.map(({ message, signal }) => [message, signal?.aborted])).toEqual([
      [REACTION_ERROR.network(true), true],
      [REACTION_ERROR.paused, false],
    ]);
    // A Retry pressed anyway, before its toast left: the chip stays, nothing goes out.
    act(() => toasts[0]?.action?.onAction());
    await answer(Response.json({ ...withComment({ reactions: wowed }), commentsPaused: true }));
    expect(answers).toHaveLength(0);
    const readOnly = container.querySelector('[data-testid="reaction-bar-read-only"]');
    expect(readOnly?.textContent).toContain(`Love it, 1, from Ana (${COMPANY} team)`);
  });

  it("turns read-only once this guest finishes the review", () => {
    const { store } = renderLink(withComment({ reactions: loved }));
    expect(container.querySelector('[role="toolbar"]')).not.toBeNull();
    act(() => store.finishReview({ name: "Guest 1", at: 5, commentCount: 1, openCount: 1 }));
    expect(container.querySelector('[role="toolbar"]')).toBeNull();
    expect(container.querySelector('[data-testid="reaction-bar-read-only"]')).not.toBeNull();
  });

  it("is read-only once the page's clock closes the review window", () => {
    renderLink(withComment({ reactions: loved }), true);
    expect(container.querySelector('[role="toolbar"]')).toBeNull();
    expect(container.querySelector('[data-testid="reaction-bar-read-only"]')).not.toBeNull();
  });

  it("shows no toast on a 401 and gives the review to its password screen (W20)", async () => {
    const { store } = renderLink(withComment({ reactions: loved }));
    act(() => chip()?.click());
    await answer(Response.json({ error: "password-required" }, { status: 401 }));
    expect(store.getSnapshot().locked).toBe(true);
    expect(toasts).toEqual([]);
  });
});

describe("a guest named like a member (U22)", () => {
  const marker = (audience: "team" | "client") => ({ audience, teamCompany: COMPANY });

  it("on the link: the member carries the team marker, the guest none", () => {
    renderLink(
      withComment({
        reactions: { love: { count: 2, actors: [memberAna, guestAna], mine: false } },
      }),
    );
    expect(chip()?.getAttribute("aria-label")).toBe(
      `Love it, 2, from Ana (${COMPANY} team) and Ana`,
    );
    expect(chip()?.getAttribute("title")).toBe(`Love it: Ana (${COMPANY} team), Ana`);
  });

  it("in the workspace, once pulled: the guest carries the client marker, the member none", () => {
    const member = { name: "Ana", key: "k-ana", team: true as const };
    const data: SquintData = {
      version: 3,
      folders: [],
      projects: [
        {
          id: "p1",
          folderId: "f1",
          name: "Acme",
          source: { kind: "url", url: "https://acme.example/" },
          createdAt: 0,
          updatedAt: 0,
          share: {
            id: "s1",
            token: TOKEN,
            ownerKey: "k",
            createdAt: 0,
            cursor: 0,
            reviewWindowHours: null,
            reviewEndsAt: null,
          },
        },
      ],
      comments: [
        {
          ...COMMENT,
          crop: undefined,
          projectId: "p1",
          reactions: { love: { count: 1, actors: [member], mine: false } },
        },
      ],
      snapshots: [],
      replies: [],
      authorName: null,
    };
    const merged = reduce(data, {
      type: "share/merge",
      id: "p1",
      comments: [],
      snapshots: [],
      reactions: [
        {
          commentId: COMMENT.id,
          replyId: null,
          reaction: "love",
          key: "g-ana",
          name: "Ana",
          removed: false,
          at: 5,
        },
      ],
      cursor: 1,
      at: 9,
    });
    const summary = merged.comments[0]?.reactions?.love;
    if (!summary) throw new Error("the pulled reaction didn't land");
    expect(chipName("love", summary, marker("team"))).toBe("Love it, 2, from Ana and Ana (Client)");
    expect(chipTitle("love", summary, marker("team"))).toBe("Love it: Ana, Ana (Client)");
  });
});
