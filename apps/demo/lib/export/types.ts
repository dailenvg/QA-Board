import type { ClientInfo } from "../client-info/schema";
import type { ReactionId } from "../reactions/reaction-set";
import type { Breakpoint } from "../store/breakpoints";
import type { CommentPriority, CommentStatus, PageOrigin, Rect } from "../store/types";

/** What a pin's percentages are relative to. */
export type ExportSurface = "snapshot" | "page" | "frame" | "live";

/** Why a snapshot or page image isn't in the ZIP. */
export type OmittedReason = "too-large" | "unavailable";

/** Which page a pin is on: its 1-based number in reading order, and its name. */
export interface ExportPageRef {
  id: string;
  number: number;
  name: string;
}

/** Where on the live site a pin was placed (W19). */
export interface ExportLive {
  /** The page's path on the site, with its query and hash. */
  route: string;
  breakpoint: Breakpoint;
  /** The browser window it was placed in, in CSS px. */
  viewport: { width: number; height: number };
  /** The element's label, as Squint read it from the page; null without one. */
  element: string | null;
}

export interface ExportLocation {
  surface: ExportSurface;
  snapshotId: string | null;
  /** Set when `surface` is "page". */
  page: ExportPageRef | null;
  xPercent: number;
  yPercent: number;
  /**
   * Snapshot page px, page px, or the live site's window px; null on the plain frame, or a page
   * whose size isn't known.
   */
  x: number | null;
  y: number | null;
  surfaceWidth: number | null;
  surfaceHeight: number | null;
  /** Set when `surface` is "live". */
  live: ExportLive | null;
}

/** Someone who reacted, as an export names them: no keys, no "you", whoever the export is for. */
export interface ExportReactor {
  name: string;
  /** Someone on the team (a workspace member); false for a guest on the review link. */
  team: boolean;
}

/**
 * A comment's or a reply's reactions as exported: those anyone gave, by reaction id in set order,
 * each with its count and its actors oldest first. `{}` for none, so the key is always there.
 */
export type ExportReactions = Partial<
  Record<ReactionId, { count: number; actors: ExportReactor[] }>
>;

/** A reply in a comment's thread, as exported: oldest first under its comment. */
export interface ExportReply {
  id: string;
  author: string;
  body: string;
  createdAt: number;
  /** When its words last changed; null while they never have. */
  editedAt: number | null;
  /** Posted by a client on the review link. */
  fromClient: boolean;
  /** Kept to the team (057): written as team only, or under a team-only comment. Team exports only. */
  teamOnly: boolean;
  /** The browser it was posted from, as recorded; null when not. In the JSON only, as a comment's. */
  clientInfo: ClientInfo | null;
  /** Who reacted to it (W30); `{}` for none. */
  reactions: ExportReactions;
}

export interface ExportComment {
  /** Its number within its own sequence (D13): 1..n for clients' comments, 1..n for team-only ones. */
  number: number;
  /** What its pin shows: "4", or "T1" for a team-only comment. */
  label: string;
  /** Kept to the team (057). Team exports only: one for a client leaves these out. */
  teamOnly: boolean;
  id: string;
  status: CommentStatus;
  /** Must fix, Should fix or Nit (055); null for none. */
  priority: CommentPriority | null;
  /**
   * Who it's assigned to (063), by their current name; null for nobody. Team exports only: one
   * for a client leaves it out (D28).
   */
  assignee?: string | null;
  /**
   * The members its words mention (062), by their current name, in the order stored. Team
   * exports only, as `assignee`.
   */
  mentions?: string[];
  author: string;
  body: string;
  createdAt: number;
  updatedAt: number;
  resolvedAt: number | null;
  location: ExportLocation;
  pageUrl: string | null;
  /** The crop, when this browser still has it; `file` is its path in the ZIP. */
  screenshot: { file: string; rect: Rect } | null;
  /**
   * The browser it was posted from, as recorded (052); null for comments from
   * before. In the JSON only: the Markdown is for reading, not debugging.
   */
  clientInfo: ClientInfo | null;
  /** Who reacted to it (W30); `{}` for none. */
  reactions: ExportReactions;
  /** Its thread, oldest first; empty without replies. */
  replies: ExportReply[];
}

export interface ExportSnapshot {
  id: string;
  width: number;
  height: number;
  createdAt: number;
  sourceUrl: string;
  file: string | null;
  omitted: OmittedReason | null;
}

/** A page of a page project, with its image in the ZIP (`file`) or why it was left out. */
export interface ExportPage extends ExportPageRef {
  width: number | null;
  height: number | null;
  file: string | null;
  omitted: OmittedReason | null;
}

export type ExportSource =
  | { kind: "url"; url: string }
  | {
      kind: "pages";
      origin: PageOrigin;
      fileName: string;
      referenceUrl: string | null;
      /** Every page, in reading order. */
      pages: ExportPage[];
    };

/** Everything an export says, before it's written as Markdown or JSON. */
/**
 * Who an export is for (D14): the team gets every comment and reply, team-only ones marked; a
 * client gets only what the review link shows, without anyone's browser details.
 */
export type ExportAudience = "team" | "client";

/**
 * Which side a Markdown export marks among those who reacted (P11, W33): a team export marks
 * clients, a client export marks the team, by `teamCompany` (null: "Team"), as the screen it
 * came from does.
 */
export interface ExportMarker {
  audience: ExportAudience;
  teamCompany: string | null;
}

export interface ExportDocument {
  audience: ExportAudience;
  exportedAt: number;
  project: { id: string; name: string; source: ExportSource; createdAt: number; updatedAt: number };
  /** Only the snapshots that exported comments sit on, oldest first. */
  snapshots: ExportSnapshot[];
  /** Active comments first, then resolved, each in pin order (when each was made). */
  comments: ExportComment[];
}
