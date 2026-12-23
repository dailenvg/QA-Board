import { z } from "zod";
import { clientInfoSchema } from "../client-info/schema";
import { commentLiveSchema, liveOnItsOwn } from "../live/comment-live";
import { SETTABLE_CHOICES, TEAM_CHOICES } from "../notify/choices";
import { CLIENT_NAME_MAX, storedClientName } from "../share/client-name";
import { MAX_INVITES_PER_SEND } from "../share/invite-addresses";
import { SHARE_LIMITS } from "../share/limits";
import { EXTENSIONS, REVIEW_WINDOWS } from "../share/review-window";
import { isSecretShape } from "../share/tokens";
import { REACTION_IDS } from "../reactions/reaction-set";
import { COMMENT_PRIORITIES } from "../store/priority";
import { PROJECT_STAGES } from "../store/stage";
import { BLOB_CONTENT_TYPES, WORKSPACE_LIMITS as LIMITS } from "./limits";

/**
 * Every field the workspace API accepts. Ids come from the browser (random
 * UUIDs, `page-1`, the legacy folder `default`), so they're limited to what's
 * safe in a URL segment and a blob path.
 */

export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const time = z.number().int().nonnegative();
const percent = z.number().finite().min(0).max(100);
const text = (max: number) => z.string().trim().min(1).max(max);
const httpUrl = z
  .string()
  .max(LIMITS.url)
  .refine((value) => {
    try {
      const { protocol } = new URL(value);
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }, "Only http and https addresses");
const secret = z.string().refine(isSecretShape, "invalid secret");

/** A file's key as the browser store names it: `page:<id>`, `image:<projectId>`, `snapshot:<id>`, `crop:<commentId>`. */
export const blobKeySchema = z.string().regex(/^(page|image|snapshot|crop):[A-Za-z0-9_-]{1,64}$/);

const rect = z.object({
  x: z.number().finite().nonnegative(),
  y: z.number().finite().nonnegative(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
});

const edge = z.number().int().min(1).max(LIMITS.pageEdge);

export const pageSchema = z
  .object({
    id: idSchema,
    blobKey: blobKeySchema,
    name: text(LIMITS.fileName),
    width: edge.optional(),
    height: edge.optional(),
    rev: z.number().int().min(1).max(999_999_999).optional(),
  })
  .refine((page) => (page.width === undefined) === (page.height === undefined), {
    message: "Width and height come together",
  });

export const pagesSchema = z
  .array(pageSchema)
  .min(1)
  .max(LIMITS.pages)
  .refine((pages) => new Set(pages.map((page) => page.id)).size === pages.length, {
    message: "Page ids are unique",
  });

export const sourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("url"), url: httpUrl }),
  z.object({
    kind: z.literal("pages"),
    origin: z.enum(["image", "pdf"]),
    fileName: text(LIMITS.fileName),
    referenceUrl: httpUrl.optional(),
    pages: pagesSchema,
  }),
]);

export const folderCreateSchema = z.object({
  id: idSchema,
  name: text(LIMITS.folderName),
  parentId: idSchema.nullable().default(null),
  createdAt: time.optional(),
});

export const folderPatchSchema = z
  .object({ name: text(LIMITS.folderName).optional(), parentId: idSchema.nullable().optional() })
  .refine((patch) => patch.name !== undefined || patch.parentId !== undefined, {
    message: "Nothing to change",
  });

export const projectCreateSchema = z.object({
  id: idSchema,
  folderId: idSchema,
  name: text(LIMITS.projectName),
  source: sourceSchema,
  createdAt: time.optional(),
});

export const projectPatchSchema = z
  .object({
    name: text(LIMITS.projectName).optional(),
    folderId: idSchema.optional(),
    source: sourceSchema.optional(),
  })
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), {
    message: "Nothing to change",
  });

export const archiveSchema = z.object({ archived: z.boolean() });

export const labelSchema = z.object({ label: text(LIMITS.label).nullable() });

/** One of the four stages, or null for none. */
export const stageSchema = z.object({ stage: z.enum(PROJECT_STAGES).nullable() });

export const pagesBodySchema = z.object({ pages: pagesSchema });

export const snapshotSchema = z.object({
  id: idSchema,
  width: z.number().int().min(1).max(2560),
  height: z.number().int().min(1).max(16_000),
  createdAt: time,
  blobKey: blobKeySchema,
  sourceUrl: httpUrl,
  scale: z.number().positive().max(1).optional(),
});

/** A point in surface px (a snapshot's page px, a page's natural px), as a crop's `rect` is. */
const surfacePoint = z.object({
  x: z.number().finite().nonnegative(),
  y: z.number().finite().nonnegative(),
});

/**
 * `pin`: where the crop's marker is drawn, set when the pin first moves (D43), so its
 * thumbnail stays centred on the marker. An Undo of a delete sends it back.
 */
const cropSchema = z.object({ blobKey: blobKeySchema, rect, pin: surfacePoint.optional() });

/**
 * A member's person key in the workspace (`PERSON_KEY` in members/person-key.ts, which this file
 * can't import: the browser loads it).
 */
const personKeySchema = z.string().regex(/^[A-Za-z0-9_-]{22}$/);

/**
 * The members a comment's or a reply's words mention (D22), by their person key. The whole set,
 * replacing the stored one; the server keeps active members other than the author, at most 20,
 * and drops the rest without a word (W24). Never on a guest's (`fromShare`).
 */
const mentionsSchema = z.array(personKeySchema).max(100);

/** One of the six comment reactions, as a route names it (`…/reactions/love`). */
export const reactionIdSchema = z.enum(REACTION_IDS);

/** Must fix, Should fix or Nit; null for none. */
const prioritySchema = z.enum(COMMENT_PRIORITIES).nullable();

export const commentCreateSchema = z
  .object({
    id: idSchema,
    x: percent,
    y: percent,
    body: text(LIMITS.body),
    author: text(LIMITS.author),
    status: z.enum(["active", "resolved"]).default("active"),
    createdAt: time.optional(),
    updatedAt: time.optional(),
    resolvedAt: time.optional(),
    /**
     * When its words last changed: only an Undo of the member's own comment
     * sends it, and it's kept between `createdAt` and now. Ignored on a guest's.
     */
    editedAt: time.optional(),
    snapshotId: idSchema.optional(),
    pageId: idSchema.optional(),
    /** Placed on the live site (069): never with `snapshotId` or `pageId`. */
    live: commentLiveSchema.optional(),
    crop: cropSchema.optional(),
    /**
     * How much it matters, picked when posting; missing or null for none. A
     * guest's (`fromShare`) comes as the owner's browser pulled it from the link.
     */
    priority: prioritySchema.optional(),
    /**
     * The browser it's posted from. A new comment leaves out `userAgent`: the
     * server records the request's. An Undo of the member's own comment sends
     * back what was recorded, `userAgent` included. Ignored on a guest's,
     * whose details come from the review link.
     */
    clientInfo: clientInfoSchema.partial({ userAgent: true }).optional(),
    /**
     * A guest's comment, pulled from the project's review link: saved without
     * an author account. Only accepted for a comment a guest posted on that link.
     */
    fromShare: z.literal(true).optional(),
    /**
     * Kept off review links (057): only the team's own, so never with
     * `fromShare`. An Undo of a team-only comment sends it back.
     */
    teamOnly: z.boolean().optional(),
    /** Who its words mention (`mentionsSchema`): sent only when someone is. An Undo sends them back. */
    mentions: mentionsSchema.optional(),
    /**
     * An Undo bringing the comment back (a deleted one's restore): its mentions are written, and
     * nobody is emailed about them again (D34).
     */
    restore: z.literal(true).optional(),
  })
  .refine((comment) => !(comment.fromShare && comment.teamOnly), {
    message: "A client's comment is never team only",
  })
  .refine((comment) => !(comment.fromShare && comment.mentions), {
    message: "A client's comment mentions nobody",
  })
  .refine(liveOnItsOwn, { message: "A live comment is on no snapshot or page" });

export const commentPatchSchema = z
  .object({
    body: text(LIMITS.body).optional(),
    status: z.enum(["active", "resolved"]).optional(),
    crop: cropSchema.optional(),
    /** Any member sets or clears it (null), on anyone's comment, as they resolve. */
    priority: prioritySchema.optional(),
    /**
     * Whether review links leave it out (057): its author or the owner changes
     * it, both ways, and always on its own (`setCommentTeamOnly`).
     */
    teamOnly: z.boolean().optional(),
    /**
     * Where its pin goes on the same surface (D42): its team author or the owner moves it,
     * always on its own but for `cropPin` (`moveComment`).
     */
    position: z.object({ x: percent, y: percent }).optional(),
    /**
     * Where the pin was before the move, in surface px: kept as the crop's `pin` on the first
     * move only (D43). Never without `position`.
     */
    cropPin: surfacePoint.optional(),
    /**
     * Where a live pin goes when it's placed again (W47b, D18): its new route, anchor, viewport
     * and breakpoint, checked as a new live comment's are. Its team author or the owner places
     * it, always on its own (`replaceLiveAnchor`).
     */
    live: commentLiveSchema.optional(),
    /**
     * Who the new words mention (`mentionsSchema`): only with `body`, since mentions belong to the
     * words, which are the author's alone. Sent only when the set changes.
     */
    mentions: mentionsSchema.optional(),
    /**
     * Who it's assigned to (063, D27): an active member's person key, or null for nobody. Any
     * member sets or clears it, on any comment, always on its own (`assignComment`).
     */
    assignee: personKeySchema.nullable().optional(),
    /**
     * Only with `assignee`: an Undo putting back a deleted comment's assignee, who isn't emailed
     * about it again (D34).
     */
    restore: z.literal(true).optional(),
  })
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), {
    message: "Nothing to change",
  })
  .refine((patch) => patch.mentions === undefined || patch.body !== undefined, {
    message: "Mentions change with the words",
  })
  .refine(
    ({ teamOnly, ...rest }) =>
      teamOnly === undefined || Object.values(rest).every((value) => value === undefined),
    { message: "Who sees a comment changes on its own" },
  )
  .refine(
    ({ position, cropPin, ...rest }) =>
      position === undefined
        ? cropPin === undefined
        : Object.values(rest).every((value) => value === undefined),
    { message: "A pin moves on its own" },
  )
  .refine(
    ({ live, ...rest }) =>
      live === undefined || Object.values(rest).every((value) => value === undefined),
    { message: "A pin is placed again on its own" },
  )
  .refine(
    ({ assignee, restore: _restore, ...rest }) =>
      assignee === undefined || Object.values(rest).every((value) => value === undefined),
    { message: "A comment is assigned on its own" },
  )
  .refine((patch) => patch.restore === undefined || patch.assignee !== undefined, {
    message: "Only an assignee is restored",
  });

/**
 * A reply by the signed-in member, posted under their own name (`author`
 * only while they have none). An Undo of their own reply sends back when it
 * was posted and last edited (`editedAt`, kept between `createdAt` and now)
 * and the browser details recorded then, `userAgent` included; a new reply
 * leaves out `userAgent`, which the server reads from the request. A guest's
 * (`fromShare`) takes everything but its id from the review link.
 */
export const replyCreateSchema = z
  .object({
    id: idSchema,
    body: text(LIMITS.body),
    author: text(LIMITS.author),
    createdAt: time.optional(),
    editedAt: time.optional(),
    clientInfo: clientInfoSchema.partial({ userAgent: true }).optional(),
    /**
     * A guest's reply, pulled from the project's review link: saved without an
     * author account. Only accepted for a reply a guest posted on that link.
     */
    fromShare: z.literal(true).optional(),
    /**
     * Kept off review links (057): only the team's own, so never with
     * `fromShare`. A reply under a team-only comment is stored team only anyway.
     */
    teamOnly: z.boolean().optional(),
    /** Who its words mention (`mentionsSchema`), as on a comment. */
    mentions: mentionsSchema.optional(),
    /** An Undo bringing the reply back, as on a comment: its mentions email nobody again (D34). */
    restore: z.literal(true).optional(),
  })
  .refine((reply) => !(reply.fromShare && reply.teamOnly), {
    message: "A client's reply is never team only",
  })
  .refine((reply) => !(reply.fromShare && reply.mentions), {
    message: "A client's reply mentions nobody",
  });

/**
 * A reply's new words, with who they mention when that changes, or whether review links leave it
 * out (057): the words or who sees it, one at a time.
 */
export const replyPatchSchema = z
  .object({
    body: text(LIMITS.body).optional(),
    teamOnly: z.boolean().optional(),
    mentions: mentionsSchema.optional(),
  })
  .refine((patch) => (patch.body === undefined) !== (patch.teamOnly === undefined), {
    message: "Change the words or who sees it",
  })
  .refine((patch) => patch.mentions === undefined || patch.body !== undefined, {
    message: "Mentions change with the words",
  });

/** At most this many projects in one Add to a folder link. */
export const FOLDER_ENTRIES_MAX = 100;

/**
 * An Add to a folder link (Rev 3, B1): each project with the share the member saw it linked by,
 * each project once.
 */
export const folderEntriesSchema = z.object({
  entries: z
    .array(z.object({ projectId: idSchema, shareId: idSchema }))
    .min(1)
    .max(FOLDER_ENTRIES_MAX)
    .refine((entries) => new Set(entries.map((entry) => entry.projectId)).size === entries.length, {
      message: "Each project once",
    }),
});

const reviewWindow = z.enum(REVIEW_WINDOWS);

/**
 * A review link made from the browser (`POST /api/shares`), attached to a
 * workspace project, with the review window its owner chose (left as it is when missing).
 */
export const shareAttachSchema = z.object({
  shareId: idSchema,
  token: secret,
  ownerKey: secret,
  reviewWindow: reviewWindow.optional(),
});

/**
 * A typed client name, cleaned (`cleanClientName`): blank or null clears it.
 * Longer than `CLIENT_NAME_MAX` once cleaned is refused, never cut.
 */
const clientName = z
  .string()
  .max(CLIENT_NAME_MAX * 4)
  .nullable()
  .transform(storedClientName)
  .refine((name) => name === null || Array.from(name).length <= CLIENT_NAME_MAX, {
    message: `At most ${CLIENT_NAME_MAX} characters`,
  });

/**
 * A workspace link's settings, one or both: how long its clients can comment
 * (from the link's creation), and who it's for.
 */
export const shareSettingsSchema = z
  .object({ reviewWindow: reviewWindow.optional(), clientName: clientName.optional() })
  .refine((settings) => settings.reviewWindow !== undefined || settings.clientName !== undefined, {
    message: "Nothing to change",
  });

/** How much to extend a link's review window by (D17): 24 hours, 3 days or 7 days. */
export const shareExtendSchema = z.object({ by: z.enum(EXTENSIONS) });

/** Whether a link's comments are paused (true) or taken (false). */
export const sharePauseSchema = z.object({ paused: z.boolean() });

/** Reopening a finished review, extending its window as it does when given (D22). */
export const shareReopenSchema = z.object({ extend: z.enum(EXTENSIONS).optional() });

/**
 * Who to email a link's invitation to: 1 to `MAX_INVITES_PER_SEND` entries
 * as typed. The route sorts them into addresses and what isn't one
 * (`prepareInvitees`).
 */
export const shareInvitesSchema = z.object({
  addresses: z.array(z.string().max(320)).min(1).max(MAX_INVITES_PER_SEND),
});

/** A workspace link's new password, kept exactly as typed (no trimming, no complexity rules). */
export const sharePasswordSchema = z.object({
  password: z.string().min(SHARE_LIMITS.password.min).max(SHARE_LIMITS.password.max),
});

/** Who a folder link is for (4b-4 PR 7), cleaned as a review link's: blank or null clears it. */
export const folderLinkSettingsSchema = z.object({ clientName });

/** A folder link's new password, as a review link's; null removes it. */
export const folderLinkPasswordSchema = z.object({
  password: sharePasswordSchema.shape.password.nullable(),
});

export const shareSyncSchema = z.object({
  cursor: z.number().int().nonnegative(),
  lastSyncedAt: time,
});

/** What the browser sends with a client upload (`clientPayload`), as JSON. */
export const uploadRequestSchema = z.object({
  projectId: idSchema,
  key: blobKeySchema,
  size: z.number().int().positive(),
  contentType: z.enum(BLOB_CONTENT_TYPES),
});

export const blobCommitSchema = z.object({ projectId: idSchema, key: blobKeySchema });

export const authorSchema = z.object({ name: text(LIMITS.author) });

/** One setting or both: client activity emails, and mention and assignment emails. */
export const notificationsSchema = z
  .object({
    guestActivity: z.enum(SETTABLE_CHOICES).optional(),
    teamActivity: z.enum(TEAM_CHOICES).optional(),
  })
  .refine((body) => body.guestActivity !== undefined || body.teamActivity !== undefined, {
    message: "Nothing to change",
  });

// ── Import ─────────────────────────────────────────────────────────────────

const importShareSchema = z.object({
  id: idSchema,
  token: secret,
  ownerKey: secret,
  createdAt: time,
  cursor: z.number().int().nonnegative(),
  lastSyncedAt: time.optional(),
});

const importFolderSchema = z.object({
  id: idSchema,
  name: text(LIMITS.folderName),
  createdAt: time,
  parentId: idSchema.nullable().default(null),
});

const importProjectSchema = z.object({
  id: idSchema,
  folderId: idSchema,
  name: text(LIMITS.projectName),
  source: sourceSchema,
  createdAt: time,
  updatedAt: time,
  share: importShareSchema.optional(),
});

const importSnapshotSchema = snapshotSchema.extend({ projectId: idSchema });

const importCommentSchema = z.object({
  id: idSchema,
  projectId: idSchema,
  x: percent,
  y: percent,
  body: text(LIMITS.body),
  author: text(LIMITS.author),
  status: z.enum(["active", "resolved"]),
  createdAt: time,
  updatedAt: time,
  resolvedAt: time.optional(),
  snapshotId: idSchema.optional(),
  pageId: idSchema.optional(),
  crop: cropSchema.optional(),
  /** Pulled from a review link (`Comment.fromClient`): imported as a client's. */
  fromClient: z.literal(true).optional(),
});

/** A browser's local data (`SquintData`), as the one-shot import sends it. */
export const importSchema = z.object({
  folders: z.array(importFolderSchema).max(LIMITS.importFolders),
  projects: z.array(importProjectSchema).max(LIMITS.importProjects),
  snapshots: z.array(importSnapshotSchema).max(LIMITS.importSnapshots),
  comments: z.array(importCommentSchema).max(LIMITS.importComments),
  /** The name this browser posts comments under: those comments become the member's own. */
  authorName: text(LIMITS.author).nullable().default(null),
});

export type FolderCreate = z.infer<typeof folderCreateSchema>;
export type FolderPatch = z.infer<typeof folderPatchSchema>;
export type ProjectCreate = z.infer<typeof projectCreateSchema>;
export type ProjectPatch = z.infer<typeof projectPatchSchema>;
export type PageInput = z.infer<typeof pageSchema>;
export type SourceInput = z.infer<typeof sourceSchema>;
export type SnapshotInput = z.infer<typeof snapshotSchema>;
export type CommentCreate = z.infer<typeof commentCreateSchema>;
export type CommentPatch = z.infer<typeof commentPatchSchema>;
export type ReplyCreate = z.infer<typeof replyCreateSchema>;
export type ReplyPatch = z.infer<typeof replyPatchSchema>;
export type ShareAttach = z.infer<typeof shareAttachSchema>;
export type FolderEntries = z.infer<typeof folderEntriesSchema>;
export type ShareSync = z.infer<typeof shareSyncSchema>;
export type ShareSettings = z.infer<typeof shareSettingsSchema>;
export type SharePasswordInput = z.infer<typeof sharePasswordSchema>;
export type FolderLinkSettings = z.infer<typeof folderLinkSettingsSchema>;
export type UploadRequest = z.infer<typeof uploadRequestSchema>;
export type ImportData = z.infer<typeof importSchema>;
export type ImportProject = ImportData["projects"][number];
