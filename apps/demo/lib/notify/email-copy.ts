import { oneLine } from "../email/branded-html";
import { REACTION_LABEL, type ReactionId } from "../reactions/reaction-set";
import { cleanClientName } from "../share/client-name";
import { PRIORITY_LABEL } from "../store/priority";
import type { CommentPriority } from "../store/types";

/**
 * The words of client activity emails (plan §6.6), in one place for Writer.
 * Client names and words arrive here raw: names are cleaned (`cleanName`),
 * words cut (`cut`); escaping is the template's (`branded-html.ts`).
 */

/** Most comments and replies one email lists; the rest are "And {n} more". */
export const MAX_ITEMS = 5;

/** Most projects one daily digest lists; the rest are "And {n} more projects". */
export const DIGEST_MAX_PROJECTS = 10;

/** Most comments and replies a daily digest lists under each project. */
export const DIGEST_MAX_ITEMS = 3;

/** A comment's first line is cut here in a daily digest's reaction line. */
export const REACTION_QUOTE_MAX = 60;

/** Longest client name kept, in characters, before it reaches a subject or preview. */
export const NAME_MAX = 80;

/** A comment's or reply's words are cut here, with "…". */
export const BODY_MAX = 280;

/** How much of a reply's comment shows above it. */
export const PARENT_QUOTE_MAX = 80;

/** How much of one item's words a preview shows. */
export const PREHEADER_QUOTE_MAX = 90;

/** How much of a sign-off's note a preview shows. */
export const NOTE_PREHEADER_MAX = 60;

/** Who wrote it when the name has nothing left once cleaned. */
const UNNAMED = "A client";

/**
 * A client's name for a subject, a preview or the email, as a link's client
 * name is cleaned (`cleanClientName`): line breaks and control characters
 * become spaces, the format characters that can flip or hide text go (bidi
 * overrides and isolates, zero-width spaces, the BOM), spaces collapse, and
 * it's capped at `NAME_MAX` characters.
 */
export function cleanName(name: string): string {
  const cleaned = Array.from(cleanClientName(name)).slice(0, NAME_MAX).join("").trim();
  return cleaned || UNNAMED;
}

/** `text` cut to `max` characters, ending in "…" when it was longer. */
export function cut(text: string, max: number): string {
  const characters = Array.from(text.trim());
  return characters.length > max ? `${characters.slice(0, max).join("").trimEnd()}…` : text.trim();
}

const curly = (text: string) => `“${text}”`;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** What one email is about: who and how many, for its subject and preview. */
export interface EmailSummary {
  project: string;
  /** Names in the order of each one's first item, cleaned. */
  names: readonly string[];
  comments: number;
  replies: number;
  /** The first item's words, when there's exactly one. */
  onlyBody: string | null;
  signOff: { name: string; note: string | null; commentCount: number; openCount: number } | null;
}

export function subject({ project, names, comments, replies, signOff }: EmailSummary): string {
  if (signOff) return `${signOff.name} finished reviewing ${project}`;
  const first = names[0] ?? UNNAMED;
  if (comments + replies === 1) {
    return comments === 1 ? `${first} commented on ${project}` : `${first} replied on ${project}`;
  }
  if (replies === 0) return `${comments} new comments on ${project}`;
  if (comments === 0) return `${replies} new replies on ${project}`;
  return `${plural(comments, "new comment", "new comments")} and ${plural(replies, "reply", "replies")} on ${project}`;
}

/** A name inside a sentence: an unnamed client is "a client" there. */
const midSentence = (name: string) => (name === UNNAMED ? "a client" : name);

/** "From Ana.", "From Ana and Ben.", "From a client, Ben and 2 others." */
function fromNames(names: readonly string[]): string {
  const [first = UNNAMED, second] = names.map(midSentence);
  if (second === undefined) return `From ${first}.`;
  if (names.length === 2) return `From ${first} and ${second}.`;
  return `From ${first}, ${second} and ${plural(names.length - 2, "other", "others")}.`;
}

/** "And 2 more comments", "And 1 more reply", "And 2 more comments and 1 reply". */
function moreItems(comments: number, replies: number): string {
  if (replies === 0) return `And ${plural(comments, "more comment", "more comments")}`;
  if (comments === 0) return `And ${plural(replies, "more reply", "more replies")}`;
  return `And ${plural(comments, "more comment", "more comments")} and ${plural(replies, "reply", "replies")}`;
}

/** A sign-off's counts in a few words: "3 comments, 1 open", "1 comment, resolved". */
function countPhrase(commentCount: number, openCount: number): string {
  if (commentCount === 0) return "No client comments";
  if (commentCount === 1) return openCount ? "1 comment, still open" : "1 comment, resolved";
  const comments = plural(commentCount, "comment", "comments");
  return openCount === 0 ? `${comments}, all resolved` : `${comments}, ${openCount} open`;
}

/** The inbox's preview line (`preheader`). */
export function preheaderText(summary: EmailSummary): string {
  const { signOff, onlyBody, names } = summary;
  if (signOff) {
    const counts = `${countPhrase(signOff.commentCount, signOff.openCount)}.`;
    const note = signOff.note ? oneLine(signOff.note) : "";
    return note ? `${counts} ${curly(cut(note, NOTE_PREHEADER_MAX))}` : counts;
  }
  if (onlyBody !== null) return curly(cut(oneLine(onlyBody), PREHEADER_QUOTE_MAX));
  return fromNames(names);
}

/** The meta line above a comment: "Comment 3 · Must fix · Desktop", leaving out what's missing. */
export function commentMeta(
  number: number,
  priority: CommentPriority | null,
  place: string | null,
): string {
  return [`Comment ${number}`, priority ? PRIORITY_LABEL[priority] : null, place]
    .filter((part): part is string => part !== null)
    .join(" · ");
}

/** "Reply to comment 3", by the number its comment shows ("T2" for a team-only one). */
export const replyMeta = (number: number | string) => `Reply to comment ${number}`;

export const cropAlt = (number: number) => `Screenshot at comment ${number}`;

/** A website comment placed before snapshots, as the viewer's placement chip names it. */
export const LIVE_PAGE = "Live page";

/** W34: a comment placed on the live site, by its breakpoint and page: "Desktop on /pricing". */
export const livePlace = (breakpoint: string, route: string) => `${breakpoint} on ${route}`;

/** A website comment whose snapshot is gone, as the viewer's placement chip names it. */
export const SNAPSHOT_UNAVAILABLE = "Snapshot unavailable";

/** A page of a page project, as the viewer numbers it. */
export const pageName = (number: number) => `Page ${number}`;

/** The sign-off's paragraph on the link's comments when it was signed. */
export function signOffCounts(commentCount: number, openCount: number): string {
  const closed = "The link takes no new comments until you reopen the review.";
  if (commentCount === 0) return `This review has no client comments. ${closed}`;
  if (commentCount === 1) {
    const state = openCount ? "still open" : "resolved";
    return `This review has 1 client comment, ${state}. ${closed}`;
  }
  const open = openCount === 0 ? "all resolved" : `${openCount} still open`;
  return `This review has ${commentCount} client comments, ${open}. ${closed}`;
}

/** "a", "a and b", "a, b and c". */
function listJoin(parts: readonly string[]): string {
  if (parts.length < 2) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** A daily digest's subject: its one project by name, or how many. */
export function digestSubject(projects: readonly string[]): string {
  const [only] = projects;
  const what = projects.length === 1 && only !== undefined ? only : `${projects.length} projects`;
  return `Daily digest: client activity on ${what}`;
}

/** What a daily digest counts across its projects, or in one. */
export interface DigestCounts {
  comments: number;
  replies: number;
  reactions: number;
  signOffs: number;
}

/** A daily digest's preview line: "3 comments, 1 reply and 5 reactions in the last day.", zeros left out. */
export function digestPreheader({ comments, replies, reactions, signOffs }: DigestCounts): string {
  const parts = [
    comments ? plural(comments, "comment", "comments") : null,
    replies ? plural(replies, "reply", "replies") : null,
    reactions ? plural(reactions, "reaction", "reactions") : null,
    signOffs ? plural(signOffs, "sign-off", "sign-offs") : null,
  ].filter((part): part is string => part !== null);
  return parts.length ? `${listJoin(parts)} in the last day.` : "";
}

/**
 * A project's line in a daily digest: "3 new comments · 1 reply · 5
 * reactions · Cleo finished the review", leaving out what didn't happen.
 * `signedOffBy` is the latest sign-off's name, cleaned.
 */
export function digestProjectCounts(
  { comments, replies, reactions }: Omit<DigestCounts, "signOffs">,
  signedOffBy: string | null,
): string {
  return [
    comments ? plural(comments, "new comment", "new comments") : null,
    replies ? plural(replies, "reply", "replies") : null,
    reactions ? plural(reactions, "reaction", "reactions") : null,
    signedOffBy === null ? null : `${signedOffBy} finished the review`,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
}

/** One comment's (or reply's) guest reactions in a daily digest: "Love it ×3 · Hmm ×1 on “Hero copy…”". */
export function digestReactionLine(
  counts: ReadonlyArray<readonly [ReactionId, number]>,
  comment: string,
  onReply: boolean,
): string {
  const what = counts.map(([id, count]) => `${REACTION_LABEL[id]} ×${count}`).join(" · ");
  const quoted = curly(cut(oneLine(comment), REACTION_QUOTE_MAX));
  return `${what} on ${onReply ? "a reply to " : ""}${quoted}`;
}

export const COPY = {
  openComment: "Open comment",
  /** An item's own link, by the number its meta line shows. */
  openCommentNumber: (number: number | string) => `Open comment ${number}`,
  openProject: "Open project",
  alsoNew: "Also new",
  /** What the list leaves out, by kind. */
  more: moreItems,
  noteIntro: (name: string) => `${name} added a note:`,
  signOffNext: "From the project you can mark it as Approved or reopen the review.",
  footer: (workspace: string) =>
    `You got this email because you get client activity emails for ${workspace} as they come.`,
  digestHeadline: (workspace: string) => `Client activity in ${workspace} since yesterday`,
  /** The projects past `DIGEST_MAX_PROJECTS`. */
  moreProjects: (count: number) => `And ${plural(count, "more project", "more projects")}`,
  /** The comments with reactions past `DIGEST_MAX_ITEMS`. */
  moreReactions: (count: number) =>
    `And reactions on ${plural(count, "more comment", "more comments")}`,
  openSquint: "Open Squint",
  digestFooter: (workspace: string) =>
    `You got this email because you get client activity emails for ${workspace} as a daily digest.`,
  changeSettings: "Change email settings",
  unsubscribe: "Unsubscribe",
} as const;
