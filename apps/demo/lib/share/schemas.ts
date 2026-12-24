import { z } from "zod";
import { sentClientInfoSchema } from "../client-info/schema";
import { commentLiveSchema, liveOnItsOwn } from "../live/comment-live";
import { REACTION_IDS } from "../reactions/reaction-set";
import { COMMENT_PRIORITIES } from "../store/priority";
import { SHARE_LIMITS } from "./limits";

export { SHARE_LIMITS } from "./limits";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
/** A snapshot's or comment's id, as a share stores it (also in a route's path). */
export const itemIdSchema = id;
const time = z.number().int().nonnegative();
const percent = z.number().finite().min(0).max(100);
const httpUrl = z
  .string()
  .max(SHARE_LIMITS.url)
  .refine((value) => {
    try {
      const { protocol } = new URL(value);
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }, "Only http and https addresses");
const text = (max: number) => z.string().trim().min(1).max(max);

const rect = z.object({
  x: z.number().finite().nonnegative(),
  y: z.number().finite().nonnegative(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
});

/** A point in surface px, as a crop's `rect` is. */
const surfacePoint = z.object({
  x: z.number().finite().nonnegative(),
  y: z.number().finite().nonnegative(),
});

const edge = z.number().int().min(1).max(SHARE_LIMITS.pageEdge);

const pageSchema = z
  .object({
    id,
    name: text(SHARE_LIMITS.fileName),
    width: edge.optional(),
    height: edge.optional(),
    rev: z.number().int().min(1).max(999_999_999).optional(),
  })
  .refine((page) => (page.width === undefined) === (page.height === undefined), {
    message: "Width and height come together",
  });

const pagesSchema = z
  .array(pageSchema)
  .min(1)
  .max(SHARE_LIMITS.pages)
  .refine((pages) => new Set(pages.map((page) => page.id)).size === pages.length, {
    message: "Page ids are unique",
  });

export const sourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("url"), url: httpUrl }),
  z.object({
    kind: z.literal("pages"),
    origin: z.enum(["image", "pdf"]),
    fileName: text(SHARE_LIMITS.fileName),
    referenceUrl: httpUrl.optional(),
    pages: pagesSchema,
  }),
]);

export const projectSchema = z.object({
  name: text(SHARE_LIMITS.projectName),
  source: sourceSchema,
  createdAt: time.optional(),
});

export const snapshotSchema = z.object({
  id,
  width: z.number().int().min(1).max(2560),
  height: z.number().int().min(1).max(16_000),
  createdAt: time,
  sourceUrl: httpUrl,
  scale: z.number().positive().max(1).optional(),
});

const commentFields = {
  id,
  x: percent,
  y: percent,
  body: text(SHARE_LIMITS.body),
  author: text(SHARE_LIMITS.author),
  snapshotId: id.optional(),
  pageId: id.optional(),
  /** Placed on the live site (069): never with `snapshotId` or `pageId`. */
  live: commentLiveSchema.optional(),
  crop: z.object({ rect }).optional(),
  /**
   * How much it matters; missing for none. The owner's push carries the
   * team's (D26); a guest picks one only when posting, never in an edit (D10).
   */
  priority: z.enum(COMMENT_PRIORITIES).optional(),
};

/**
 * A comment as the owner pushes it: any status, the owner's timestamps, and where its crop's
 * marker is drawn once the pin has moved (`crop.pin`, D43). A guest's post never sets it.
 */
export const commentSchema = z
  .object({
    ...commentFields,
    crop: z.object({ rect, pin: surfacePoint.optional() }).optional(),
    status: z.enum(["active", "resolved"]),
    createdAt: time,
    updatedAt: time,
    resolvedAt: time.optional(),
    editedAt: time.optional(),
  })
  .refine(liveOnItsOwn, { message: "A live comment is on no snapshot or page" });

/**
 * A reply as the owner pushes it, the owner's timestamps included. Nothing
 * else of it ever reaches a link: unknown keys (whose it is, the author's
 * photo, the browser it was posted from) are dropped.
 */
export const replySchema = z.object({
  id,
  commentId: id,
  body: text(SHARE_LIMITS.body),
  author: text(SHARE_LIMITS.author),
  createdAt: time,
  editedAt: time.optional(),
});

/** Replies a push carries; none from a browser that predates them. */
const repliesSchema = z.array(replySchema).max(SHARE_LIMITS.replies).default([]);

export const stateSchema = z.object({
  project: projectSchema,
  snapshots: z.array(snapshotSchema).max(SHARE_LIMITS.snapshots),
  comments: z.array(commentSchema).max(SHARE_LIMITS.comments),
  replies: repliesSchema,
});

/**
 * A batch of owner changes: upserts, and deletes the server applies only to
 * rows the owner has seen (its own, and client rows up to `cursor`).
 */
export const changeSchema = z.object({
  project: projectSchema.optional(),
  snapshots: z.array(snapshotSchema).max(SHARE_LIMITS.snapshots).default([]),
  comments: z.array(commentSchema).max(SHARE_LIMITS.comments).default([]),
  replies: repliesSchema,
  deleteSnapshots: z.array(id).max(SHARE_LIMITS.snapshots).default([]),
  deleteComments: z.array(id).max(SHARE_LIMITS.comments).default([]),
  deleteReplies: z.array(id).max(SHARE_LIMITS.replies).default([]),
  cursor: z.number().int().nonnegative(),
});

/**
 * A client's new comment. Status and timestamps are the server's to set, and
 * so is the user agent in its browser details (from the request). One placed
 * on the live site (`live`) is checked as a member's is, and sits on no
 * snapshot or page.
 */
export const clientCommentSchema = z
  .object({
    ...commentFields,
    clientInfo: sentClientInfoSchema.optional(),
  })
  .refine(liveOnItsOwn, { message: "A live comment is on no snapshot or page" });

/**
 * A client's reply to a comment of the link (the comment is in the path). Its
 * time is the server's to set, and so is the user agent in its browser details.
 */
export const clientReplySchema = z.object({
  id,
  body: text(SHARE_LIMITS.body),
  author: text(SHARE_LIMITS.author),
  clientInfo: sentClientInfoSchema.optional(),
});

/**
 * A guest finishing the review (client sign-off): the id their browser made
 * for this press of Finish, their name, and an optional note (blank is none).
 */
export const signOffSchema = z.object({
  id: z.uuid(),
  name: text(SHARE_LIMITS.author),
  note: z
    .string()
    .trim()
    .max(SHARE_LIMITS.signOffNote)
    .optional()
    .transform((note) => note || null),
});

/** One of the six comment reactions, as a guest's route names it (`…/reactions/love`). */
export const reactionIdSchema = z.enum(REACTION_IDS);

/**
 * A guest's reaction (`PUT …/reactions/<id>`): the name they review under on the link, when
 * their browser has one. Blank, once trimmed as names are, is none: they react as "Guest N".
 */
export const guestReactionSchema = z.object({
  name: z.string().trim().max(SHARE_LIMITS.author).optional(),
});

/** A client's edit of their own comment (4.12): its new words, and nothing else. */
export const clientEditSchema = z.object({ body: commentFields.body });

export const captureSchema = z.object({ width: z.number().finite() });

/**
 * `POST /api/s/<token>/unlock`: the password a guest typed, as typed. Anything
 * past the longest password a link can have is refused before it's checked.
 */
export const unlockSchema = z.object({
  password: z.string().min(1).max(SHARE_LIMITS.password.max),
});

/** `page:<pageId>` (with `:<rev>` once replaced), `snapshot:<id>` or `crop:<commentId>`. */
export const blobKeySchema = z
  .string()
  .regex(/^(page:[A-Za-z0-9_-]{1,64}(:\d{1,9})?|(snapshot|crop):[A-Za-z0-9_-]{1,64})$/);

export type BlobKind = keyof typeof SHARE_LIMITS.blobBytes;

export function blobKind(key: string): BlobKind {
  if (key.startsWith("page:")) return "page";
  return key.startsWith("snapshot:") ? "snapshot" : "crop";
}
