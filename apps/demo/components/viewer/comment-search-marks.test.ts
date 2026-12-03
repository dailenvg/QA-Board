import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { foldQuery } from "@/lib/store/search";
import type { Comment, Reply } from "@/lib/store/types";
import { CommentMatchesContext } from "./comment-matches";
import type { CommentViewer } from "./comment-rights";
import { searchComments } from "./comment-search";
import { CommentThreadsContext, type CommentThreads } from "./comment-threads";
import { CommentCard } from "./CommentCard";
import { PinPopover } from "./PinPopover";

const MINUTE = 60_000;
const NOW = 10 * MINUTE;
const COMMENT: Comment = {
  id: "c-1",
  projectId: "p-1",
  x: 10,
  y: 20,
  body: "The logo is blurry. Swap the logo.",
  author: "Ana Lógan",
  status: "active",
  createdAt: MINUTE,
  updatedAt: MINUTE,
};
const REPLIES: Reply[] = [
  { id: "r-1", projectId: "p-1", commentId: "c-1", body: "On it.", author: "Ben", createdAt: NOW },
  {
    id: "r-2",
    projectId: "p-1",
    commentId: "c-1",
    body: "Hero copy too.",
    author: "Cleo",
    createdAt: NOW,
  },
];

const noop = () => {};
const member: CommentViewer = { team: true, moderator: false };
const MARK = '<mark class="rounded-kbd bg-highlight text-on-highlight">';

const threads: CommentThreads = {
  repliesOf: (id) => (id === COMMENT.id ? REPLIES : []),
  viewer: member,
  authorName: "Ben",
  draftOf: () => "",
  keepDraft: noop,
  picksOf: () => [],
  keepPicks: noop,
  send: () => Promise.resolve({ ok: false, error: "unused" }),
  edit: noop,
  remove: noop,
  getInfo: noop,
  setTeamOnly: noop,
  keepsBox: () => false,
};

/** `element` with the threads and the matches for `query` (none for an empty one). */
function render(element: ReactElement, query: string, comment: Comment = COMMENT): string {
  const matches = searchComments([comment], threads.repliesOf, foldQuery(query));
  return renderToStaticMarkup(
    createElement(
      CommentThreadsContext,
      { value: threads },
      createElement(CommentMatchesContext, { value: matches }, element),
    ),
  );
}

function card(query: string, selected = false, comment: Comment = COMMENT): string {
  return render(
    createElement(CommentCard, {
      comment,
      number: "1",
      placement: null,
      pageNumber: null,
      breakpoint: null,
      cropPin: null,
      canModerate: true,
      canEdit: false,
      canDelete: false,
      resolvedNote: false,
      selected,
      now: NOW,
      onSelect: noop,
      onEdit: noop,
      onResolve: noop,
      onReopen: noop,
      onDelete: noop,
    }),
    query,
    comment,
  );
}

const marks = (html: string) => [...html.matchAll(/<mark[^>]*>([^<]*)<\/mark>/g)].map((m) => m[1]);

describe("search marks (U7)", () => {
  it("marks every match in the card's words and its author", () => {
    const html = card("LOGO");
    expect(marks(html)).toEqual(["logo", "logo"]);
    expect(html).toContain(`The ${MARK}logo</mark> is blurry. Swap the ${MARK}logo</mark>.`);
    expect(card("logan")).toContain(`${MARK}Lógan</mark>`);
  });

  it("marks nothing without a search", () => {
    expect(card("")).not.toContain("<mark");
  });

  it("marks the pin's popover, its author and its open thread too", () => {
    const popover = (query: string) =>
      render(
        createElement(PinPopover, {
          id: "popover",
          comment: COMMENT,
          number: "1",
          placement: null,
          now: NOW,
          canModerate: true,
          onResolve: noop,
          onReopen: noop,
          onCopyLink: () => Promise.resolve(true),
          onClose: noop,
        }),
        query,
      );
    expect(marks(popover("logo"))).toEqual(["logo", "logo"]);
    expect(popover("ana")).toContain(`${MARK}Ana</mark> Lógan`);
    expect(popover("cleo")).toContain(`${MARK}Cleo</mark>`);
  });

  it("says how many replies match on a collapsed card that matched only there (U8)", () => {
    const html = card("hero");
    expect(html).toContain('data-testid="reply-summary-matching"');
    expect(html).toContain("1 matching</span>");
    expect(html).toContain("2 replies, 1 matching your search");
    // The match comes before the author, so truncating cuts the time first.
    expect(html.indexOf("1 matching")).toBeLessThan(html.indexOf("Cleo, "));
    expect(card("logo")).not.toContain("reply-summary-matching");
  });

  it("marks the replies once the thread is open, and drops the matching count", () => {
    const html = card("hero", true);
    expect(html).not.toContain("reply-summary-matching");
    expect(html).toContain(`${MARK}Hero</mark> copy too.`);
    expect(card("ben", true)).toContain(`${MARK}Ben</mark>`);
  });
});
