import type { ExportInput } from "@/lib/export/build-document";
import type { Comment, Project, Reply, Snapshot } from "@/lib/store/types";
import { LIVE } from "./live-fixture";

const T0 = Date.UTC(2026, 9, 24, 9, 0, 0);

export const EXPORTED_AT = Date.UTC(2026, 9, 24, 12, 30, 0);

export const URL_PROJECT: Project = {
  id: "proj-1",
  folderId: "default",
  name: "Acme *launch* [v2]",
  source: { kind: "url", url: "https://acme.example/pricing?plan=pro" },
  createdAt: T0,
  updatedAt: T0 + 50_000,
};

export const OLD_SNAPSHOT: Snapshot = {
  id: "snap-old",
  projectId: "proj-1",
  width: 1280,
  height: 4000,
  createdAt: T0 + 1_000,
  blobKey: "snapshot:snap-old",
  sourceUrl: "https://acme.example/pricing?plan=pro",
};

export const NEW_SNAPSHOT: Snapshot = {
  ...OLD_SNAPSHOT,
  id: "snap-new",
  createdAt: T0 + 30_000,
  blobKey: "snapshot:snap-new",
};

const base = { projectId: "proj-1", status: "active" as const };

/** In pin order: a legacy frame pin, one on the old snapshot (resolved), one on the new. */
export const URL_COMMENTS: Comment[] = [
  {
    ...base,
    id: "aaaa1111-legacy",
    x: 10,
    y: 20,
    body: "Logo looks blurry.",
    author: "Ana",
    createdAt: T0 + 500,
    updatedAt: T0 + 500,
  },
  {
    ...base,
    id: "bbbb2222-old",
    x: 50,
    y: 25,
    body: "Hero headline should say *Pricing*.",
    author: "Leo",
    status: "resolved",
    createdAt: T0 + 2_000,
    updatedAt: T0 + 2_000,
    resolvedAt: T0 + 40_000,
    priority: "nit",
    snapshotId: "snap-old",
    crop: { blobKey: "crop:bbbb2222-old", rect: { x: 0, y: 600, width: 1280, height: 800 } },
  },
  {
    ...base,
    id: "cccc3333-new",
    x: 33.33,
    y: 75.5,
    // Hostile text: headings, fences, links, HTML. It must stay one comment's request.
    body: "# Not a heading\n```\n## Not a section\n```\n[click](javascript:alert(1)) <img src=x onerror=alert(1)>",
    author: "Mia **[admin]**",
    createdAt: T0 + 31_000,
    updatedAt: T0 + 45_000,
    priority: "must",
    snapshotId: "snap-new",
    crop: { blobKey: "crop:cccc3333-new", rect: { x: 0, y: 2600, width: 1280, height: 800 } },
  },
];

/**
 * A thread on the hostile comment (a team reply, edited, then a client's with
 * markup of its own, posted first in the list but later in time) and one on
 * the resolved comment.
 */
export const URL_REPLIES: Reply[] = [
  {
    id: "r-client",
    projectId: "proj-1",
    commentId: "cccc3333-new",
    body: "Still broken on mobile.\n\n```\n## Not a heading either\n```",
    author: "Cleo [client]",
    createdAt: T0 + 48_000,
    fromClient: true,
  },
  {
    id: "r-team",
    projectId: "proj-1",
    commentId: "cccc3333-new",
    body: "Escaped it in the next build.",
    author: "Leo",
    createdAt: T0 + 46_000,
    editedAt: T0 + 47_000,
  },
  {
    id: "r-resolved",
    projectId: "proj-1",
    commentId: "bbbb2222-old",
    body: "Done.",
    author: "Ana",
    createdAt: T0 + 39_000,
  },
];

/** The ZIP case: every crop and snapshot stored, and the old snapshot too big to include. */
export const URL_EXPORT: ExportInput = {
  project: URL_PROJECT,
  comments: URL_COMMENTS,
  replies: URL_REPLIES,
  snapshots: [NEW_SNAPSHOT, OLD_SNAPSHOT],
  assets: {
    crops: new Map([
      ["bbbb2222-old", "image/png"],
      ["cccc3333-new", "image/jpeg"],
    ]),
    snapshots: new Map([
      ["snap-new", { file: "snapshots/snap-new.jpg" }],
      ["snap-old", { omitted: "too-large" as const }],
    ]),
    pages: new Map(),
  },
  exportedAt: EXPORTED_AT,
};

/** `comment` placed on the live site instead, at `route`, on an element labelled `label`. */
function onLive({ snapshotId: _snapshot, ...comment }: Comment, route: string, label?: string) {
  const { label: _label, ...anchor } = LIVE.anchor;
  return { ...comment, live: { ...LIVE, route, anchor: label ? { ...anchor, label } : anchor } };
}

/**
 * `URL_EXPORT` with its two oldest comments placed on the live site (W19): one on an element
 * whose label has Markdown in it, one on an element without a label.
 */
export const LIVE_EXPORT: ExportInput = {
  ...URL_EXPORT,
  comments: URL_COMMENTS.map((comment) =>
    comment.id === "aaaa1111-legacy"
      ? onLive(comment, "/pricing?plan=pro#faq", "Pro *plan*")
      : comment.id === "bbbb2222-old"
        ? onLive(comment, "/")
        : comment,
  ),
};

/**
 * `URL_EXPORT` with its newest comment assigned to Ben Ito and mentioning him and a member
 * without a name, and its oldest assigned to someone no longer in the workspace.
 */
export const ASSIGNED_EXPORT: ExportInput = {
  ...URL_EXPORT,
  comments: URL_COMMENTS.map((comment) =>
    comment.id === "cccc3333-new"
      ? { ...comment, assignee: "k-ben", mentions: ["k-ben", "k-nameless"] }
      : comment.id === "aaaa1111-legacy"
        ? { ...comment, assignee: "k-gone" }
        : comment,
  ),
  people: [
    { key: "k-ben", name: "Ben *Ito*" },
    { key: "k-nameless", name: null },
  ],
};

/**
 * `URL_EXPORT` with reactions on its newest comment (Love it by two members, then a guest, and a
 * Hmm by another guest, stored out of set order, with the viewer's keys, "you" and times the
 * export must drop) and on one of its replies, and an unnamed member's on its oldest comment.
 */
export const REACTIONS_EXPORT: ExportInput = {
  ...URL_EXPORT,
  comments: URL_COMMENTS.map((comment) => {
    if (comment.id === "aaaa1111-legacy") {
      const member = { name: "", key: "k-x", team: true as const, at: 1 };
      return { ...comment, reactions: { wow: { count: 1, actors: [member], mine: false } } };
    }
    if (comment.id !== "cccc3333-new") return comment;
    const ana = { name: "Ana", key: "k-ana", team: true as const, at: 1 };
    const luis = { name: "Luis *L*", key: "k-luis", team: true as const, at: 2 };
    const guest = { name: "Guest 2", key: "g-2", at: 3 };
    const dana = { name: "Dana", key: "g-3", you: true as const, at: 4 };
    return {
      ...comment,
      reactions: {
        love: { count: 3, actors: [ana, luis, guest], mine: false },
        hmm: { count: 1, actors: [dana], mine: true },
      },
    };
  }),
  replies: URL_REPLIES.map((reply) =>
    reply.id === "r-client"
      ? {
          ...reply,
          reactions: {
            agree: {
              count: 1,
              actors: [{ name: "Ana", key: "k-ana", team: true as const }],
              mine: false,
            },
          },
        }
      : reply,
  ),
};

/** An image project migrated from version 2: one page, its size read from the image. */
export const IMAGE_EXPORT: ExportInput = {
  project: {
    id: "proj-2",
    folderId: "default",
    name: "Checkout mockup",
    source: {
      kind: "pages",
      origin: "image",
      pages: [{ id: "page-1", blobKey: "image:proj-2", name: "checkout.png" }],
      fileName: "checkout.png",
    },
    createdAt: T0,
    updatedAt: T0,
  },
  comments: [
    {
      id: "dddd4444",
      projectId: "proj-2",
      x: 25,
      y: 50,
      body: "Bigger button.",
      author: "Leo",
      status: "active",
      createdAt: T0 + 100,
      updatedAt: T0 + 100,
      pageId: "page-1",
    },
  ],
  replies: [],
  snapshots: [],
  assets: {
    crops: new Map(),
    snapshots: new Map(),
    pages: new Map([["page-1", { width: 1200, height: 900, file: "pages/01.png", omitted: null }]]),
  },
  exportedAt: EXPORTED_AT,
};

const pageComment = (id: string, pageId: string, createdAt: number): Comment => ({
  id,
  projectId: "proj-3",
  x: 50,
  y: 10,
  body: `On ${pageId}.`,
  author: "Ana",
  status: "active",
  createdAt,
  updatedAt: createdAt,
  pageId,
  crop: { blobKey: `crop:${id}`, rect: { x: 0, y: 0, width: 600, height: 400 } },
});

/** A three-page PDF: comments on pages 3 and 2, page 1's image left out of the ZIP. */
export const PAGES_EXPORT: ExportInput = {
  project: {
    id: "proj-3",
    folderId: "default",
    name: "Pitch deck",
    source: {
      kind: "pages",
      origin: "pdf",
      pages: [
        { id: "a1", blobKey: "page:a1", name: "Page 1", width: 1600, height: 900 },
        { id: "b2", blobKey: "page:b2", name: "Page 2", width: 1600, height: 900 },
        { id: "c3", blobKey: "page:c3", name: "Page 3", width: 1600, height: 900 },
      ],
      fileName: "deck.pdf",
    },
    createdAt: T0,
    updatedAt: T0,
  },
  comments: [pageComment("eeee5555", "c3", T0 + 100), pageComment("ffff6666", "b2", T0 + 200)],
  replies: [],
  snapshots: [],
  assets: {
    crops: new Map([
      ["eeee5555", "image/jpeg"],
      ["ffff6666", "image/jpeg"],
    ]),
    snapshots: new Map(),
    pages: new Map([
      ["a1", { width: null, height: null, file: null, omitted: "too-large" as const }],
      ["b2", { width: null, height: null, file: "pages/02.webp", omitted: null }],
      ["c3", { width: null, height: null, file: "pages/03.webp", omitted: null }],
    ]),
  },
  exportedAt: EXPORTED_AT,
};
