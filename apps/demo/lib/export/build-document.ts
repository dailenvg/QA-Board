import { REACTION_IDS, UNNAMED_MEMBER, type Reactions } from "../reactions/reaction-set";
import { pagesOf } from "../store/pages";
import { pinNumbers, pinOrder } from "../store/pin-numbers";
import type { Comment, Project, Reply, Snapshot } from "../store/types";
import type { Person } from "../workspace/types";
import { screenshotPath } from "./paths";
import type {
  ExportAudience,
  ExportComment,
  ExportDocument,
  ExportLive,
  ExportLocation,
  ExportPage,
  ExportReactions,
  ExportReply,
  ExportSnapshot,
  ExportSource,
  OmittedReason,
} from "./types";

export type SnapshotAsset = { file: string } | { omitted: OmittedReason };

/** A page's image as read for the export: its path in the ZIP or why it's left out, and its size. */
export type PageAsset = Pick<ExportPage, "width" | "height" | "file" | "omitted">;

/** What's known about the files that go with the comments (read from the blob store). */
export interface ExportAssets {
  /** The MIME type of each comment's crop stored in this browser, by comment id. */
  crops: ReadonlyMap<string, string>;
  snapshots: ReadonlyMap<string, SnapshotAsset>;
  /** Page projects: each page's image, by page id. */
  pages: ReadonlyMap<string, PageAsset>;
}

export interface ExportInput {
  /** Who it's for (D14): the team by default. */
  audience?: ExportAudience;
  project: Project;
  /** The project's comments, oldest first (pin order). */
  comments: readonly Comment[];
  /** The project's replies, in any order: each goes under its comment, oldest first. */
  replies: readonly Reply[];
  snapshots: readonly Snapshot[];
  assets: ExportAssets;
  exportedAt: number;
  /**
   * The workspace's members, to name a team export's assignees and mentions; none outside a
   * workspace (and a key nobody here has, or a member without a name, goes unnamed).
   */
  people?: readonly Pick<Person, "key" | "name">[];
}

const round = (value: number) => Math.round(value);

/** Every page in reading order; a size the page doesn't record comes from its image. */
function exportPages(project: Project, assets: ExportAssets["pages"]): ExportPage[] {
  return pagesOf(project).map((page, index) => {
    const asset = assets.get(page.id);
    return {
      id: page.id,
      number: index + 1,
      name: page.name,
      width: page.width ?? asset?.width ?? null,
      height: page.height ?? asset?.height ?? null,
      file: asset?.file ?? null,
      omitted: asset ? asset.omitted : "unavailable",
    };
  });
}

function sizeOf(page: ExportPage | undefined): { width: number; height: number } | null {
  return page?.width && page.height ? { width: page.width, height: page.height } : null;
}

/** A pin on the live site (W19): its page, breakpoint, window and element. */
function liveOf({ live }: Comment): ExportLive | null {
  return live
    ? {
        route: live.route,
        breakpoint: live.breakpoint,
        viewport: { width: live.viewport.width, height: live.viewport.height },
        element: live.anchor.label ?? null,
      }
    : null;
}

function surfaceOf(comment: Comment): ExportLocation["surface"] {
  if (comment.live) return "live";
  return comment.snapshotId ? "snapshot" : comment.pageId ? "page" : "frame";
}

function locate(
  comment: Comment,
  snapshot: Snapshot | undefined,
  page: ExportPage | undefined,
): ExportLocation {
  const surface = surfaceOf(comment);
  const live = liveOf(comment);
  const size = live ? live.viewport : surface === "snapshot" ? (snapshot ?? null) : sizeOf(page);
  return {
    surface,
    snapshotId: comment.snapshotId ?? null,
    page: page ? { id: page.id, number: page.number, name: page.name } : null,
    xPercent: comment.x,
    yPercent: comment.y,
    x: size ? round((comment.x / 100) * size.width) : null,
    y: size ? round((comment.y / 100) * size.height) : null,
    surfaceWidth: size?.width ?? null,
    surfaceHeight: size?.height ?? null,
    live,
  };
}

/** The site's address for a pin on it: its own page's on the live site (W19). */
function liveUrl(site: string, route: string): string {
  try {
    return `${new URL(site).origin}${route}`;
  } catch {
    return site;
  }
}

function pageUrl(project: Project, comment: Comment, snapshot: Snapshot | undefined) {
  if (snapshot) return snapshot.sourceUrl;
  const { source } = project;
  if (source.kind !== "url") return source.referenceUrl ?? null;
  return comment.live ? liveUrl(source.url, comment.live.route) : source.url;
}

function exportSource(project: Project, pages: ExportPage[]): ExportSource {
  const { source } = project;
  if (source.kind === "url") return { kind: "url", url: source.url };
  return {
    kind: "pages",
    origin: source.origin,
    fileName: source.fileName,
    referenceUrl: source.referenceUrl ?? null,
    pages,
  };
}

function exportSnapshot(snapshot: Snapshot, asset: SnapshotAsset | undefined): ExportSnapshot {
  const { id, width, height, createdAt, sourceUrl } = snapshot;
  return {
    id,
    width,
    height,
    createdAt,
    sourceUrl,
    file: asset && "file" in asset ? asset.file : null,
    omitted: asset && "omitted" in asset ? asset.omitted : asset ? null : "unavailable",
  };
}

/**
 * A comment's or reply's reactions as exported (W30): counts and who, oldest first as stored,
 * with the `team` flag and no keys, times or "you". A name that's missing is "Team member".
 */
function exportReactions(reactions: Reactions | undefined): ExportReactions {
  const exported: ExportReactions = {};
  for (const id of REACTION_IDS) {
    const summary = reactions?.[id];
    if (!summary || summary.count === 0) continue;
    exported[id] = {
      count: summary.count,
      actors: summary.actors.map((actor) => ({
        name: actor.name.trim() || UNNAMED_MEMBER,
        team: actor.team === true,
      })),
    };
  }
  return exported;
}

/** A reply as exported: under a team-only comment it's the team's too, whatever its own flag. */
function exportReply(reply: Reply, underTeamOnly: boolean): ExportReply {
  return {
    id: reply.id,
    author: reply.author,
    body: reply.body,
    createdAt: reply.createdAt,
    editedAt: reply.editedAt ?? null,
    fromClient: reply.fromClient === true,
    teamOnly: underTeamOnly || reply.teamOnly === true,
    clientInfo: reply.clientInfo ?? null,
    reactions: exportReactions(reply.reactions),
  };
}

/** Each comment's replies as exported, oldest first, by comment id. */
function threads(
  comments: readonly Comment[],
  replies: readonly Reply[],
): Map<string, ExportReply[]> {
  const teamOnly = new Set(comments.flatMap((comment) => (comment.teamOnly ? comment.id : [])));
  const byComment = new Map<string, ExportReply[]>();
  const oldestFirst = [...replies].sort((a, b) => a.createdAt - b.createdAt);
  for (const reply of oldestFirst) {
    const exported = exportReply(reply, teamOnly.has(reply.commentId));
    byComment.set(reply.commentId, [...(byComment.get(reply.commentId) ?? []), exported]);
  }
  return byComment;
}

/**
 * Who a team export names a comment's assignee and mentions as (D28): their current names, from
 * `names` (person key to name). A client's export has neither.
 */
function teamPeople(
  comment: Comment,
  names: ReadonlyMap<string, string>,
): Pick<ExportComment, "assignee" | "mentions"> {
  return {
    assignee: (comment.assignee && names.get(comment.assignee)) || null,
    mentions: (comment.mentions ?? []).flatMap((key) => names.get(key) ?? []),
  };
}

/** Each named member's name, by person key. */
function namesOf(people: ExportInput["people"] = []): Map<string, string> {
  return new Map(people.flatMap(({ key, name }) => (name ? [[key, name] as const] : [])));
}

/**
 * What an export for `audience` may hold (D14): everything for the team; for a client, what the
 * review link shows, without team-only comments, their replies, team-only replies, anyone's
 * browser details, or who a comment is assigned to or mentions (D28).
 */
export function forAudience(
  audience: ExportAudience,
  comments: readonly Comment[],
  replies: readonly Reply[],
): { comments: readonly Comment[]; replies: readonly Reply[] } {
  if (audience === "team") return { comments, replies };
  const shown = comments
    .filter((comment) => !comment.teamOnly)
    .map(({ clientInfo: _info, assignee: _assignee, mentions: _mentions, ...comment }) => comment);
  const ids = new Set(shown.map((comment) => comment.id));
  return {
    comments: shown,
    replies: replies
      .filter((reply) => ids.has(reply.commentId) && !reply.teamOnly)
      .map(({ clientInfo: _info, ...reply }) => reply),
  };
}

/** Turns a project's comments into the export model: numbered, located and linked to files. */
export function buildExportDocument({
  audience = "team",
  project,
  snapshots,
  assets,
  exportedAt,
  people,
  ...input
}: ExportInput): ExportDocument {
  const { comments, replies } = forAudience(audience, input.comments, input.replies);
  const names = namesOf(people);
  const numbers = pinNumbers(comments);
  const order = pinOrder(comments);
  const teamOnlyCount = comments.filter((comment) => comment.teamOnly).length;
  const repliesOf = threads(comments, replies);
  const byId = new Map(snapshots.map((snapshot) => [snapshot.id, snapshot]));
  const pages = exportPages(project, assets.pages);
  const pagesById = new Map(pages.map((page) => [page.id, page]));
  const entries: ExportComment[] = comments.map((comment) => {
    const pin = numbers.get(comment.id) ?? { number: 0, teamOnly: false, label: "" };
    const total = pin.teamOnly ? teamOnlyCount : comments.length - teamOnlyCount;
    const snapshot = comment.snapshotId ? byId.get(comment.snapshotId) : undefined;
    const page = comment.pageId && !comment.snapshotId ? pagesById.get(comment.pageId) : undefined;
    const onPage = page ? { number: page.number, total: pages.length } : null;
    const cropType = assets.crops.get(comment.id);
    return {
      number: pin.number,
      label: pin.label,
      teamOnly: pin.teamOnly,
      id: comment.id,
      status: comment.status,
      priority: comment.priority ?? null,
      ...(audience === "team" ? teamPeople(comment, names) : {}),
      author: comment.author,
      body: comment.body,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
      resolvedAt: comment.resolvedAt ?? null,
      location: locate(comment, snapshot, page),
      pageUrl: pageUrl(project, comment, snapshot),
      screenshot:
        comment.crop && cropType !== undefined
          ? {
              file: screenshotPath(pin, comment.id, total, cropType, onPage),
              rect: comment.crop.rect,
            }
          : null,
      clientInfo: comment.clientInfo ?? null,
      reactions: exportReactions(comment.reactions),
      replies: repliesOf.get(comment.id) ?? [],
    };
  });
  const group = (entry: ExportComment) => (entry.status === "active" ? 0 : 1);
  const made = (entry: ExportComment) => order.get(entry.id) ?? 0;
  entries.sort((a, b) => group(a) - group(b) || made(a) - made(b));
  const used = new Set(comments.flatMap((comment) => comment.snapshotId ?? []));
  return {
    audience,
    exportedAt,
    project: {
      id: project.id,
      name: project.name,
      source: exportSource(project, pages),
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
    },
    snapshots: snapshots
      .filter((snapshot) => used.has(snapshot.id))
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((snapshot) => exportSnapshot(snapshot, assets.snapshots.get(snapshot.id))),
    comments: entries,
  };
}
