import {
  guestName,
  isReactionId,
  UNNAMED_MEMBER,
  type ReactionActor,
  type ReactionId,
} from "../reactions/reaction-set";
import {
  summariseByTarget,
  type LinkReactionEntry,
  type LinkReactions,
} from "./link-reaction-summaries";
import { LINK_TARGET } from "./link-target";
import type { Queryable } from "./migrate";
import { SHARE_ANSWERS } from "./share-sql";
import { lockLinkReactions } from "./share-lock";
import type {
  ClientReactionOutcome,
  ClientReactor,
  LinkReactionTarget,
  SequencedReaction,
} from "./types";

/**
 * Guests' comment reactions on a review link in Postgres (067): the rows behind
 * `ShareStore.reactions`, `setClientReaction` and `reactionsSince`. One row per guest per
 * reaction per target, kept when taken back (`removed`) so the owner's pull sees it go.
 */

/** One row of the link's own reactions: the target, the reaction and the guest's key. */
const ROW_MATCH = `share_id = $1 AND comment_id = $2 AND COALESCE(reply_id, '') = COALESCE($3, '')
  AND reaction = $4 AND actor_key = $5`;

/**
 * Locks the visible comment (`FOR KEY SHARE`, so an owner's push deleting it waits for this
 * write, and one that deleted it first leaves nothing) and answers its status; null when it
 * isn't there.
 */
async function lockedCommentStatus(
  tx: Queryable,
  shareId: string,
  commentId: string,
): Promise<string | null> {
  const { rows } = await tx.query<{ status: string | null }>(
    `SELECT data->>'status' AS status FROM squint_share_comments
     WHERE share_id = $1 AND id = $2 AND NOT pending FOR KEY SHARE`,
    [shareId, commentId],
  );
  return rows[0] ? (rows[0].status ?? "") : null;
}

/** Locks the reply under the comment as `lockedCommentStatus` does; false when it isn't there. */
async function lockedReply(
  tx: Queryable,
  shareId: string,
  { commentId, replyId }: LinkReactionTarget,
): Promise<boolean> {
  const { rows } = await tx.query(
    `SELECT 1 FROM squint_share_replies
     WHERE share_id = $1 AND id = $2 AND comment_id = $3 FOR KEY SHARE`,
    [shareId, replyId, commentId],
  );
  return rows.length === 1;
}

/** Why the guest can't react on the target: not there, or its comment resolved; else null. */
async function targetRefusal(
  tx: Queryable,
  shareId: string,
  target: LinkReactionTarget,
): Promise<"missing" | "locked" | null> {
  const status = await lockedCommentStatus(tx, shareId, target.commentId);
  if (status === null) return "missing";
  if (target.replyId !== null && !(await lockedReply(tx, shareId, target))) return "missing";
  return status === "active" ? null : "locked";
}

/** What the link already holds for the guest's reaction: the link's rows, and the guest's. */
interface Standing {
  total: number;
  /** The guest's row for this target and reaction exists, live or taken back. */
  hasRow: boolean;
  /** The guest's number on the link, once they have one. */
  number: number | null;
  /** The name the guest last reacted under on the link. */
  name: string | null;
}

async function standing(
  tx: Queryable,
  shareId: string,
  target: LinkReactionTarget,
  reaction: ReactionId,
  actorKey: string,
): Promise<Standing> {
  const { rows } = await tx.query<{
    total: number;
    has_row: boolean;
    number: number | null;
    name: string | null;
  }>(
    `SELECT
       (SELECT count(*)::int FROM squint_share_reactions WHERE share_id = $1) AS total,
       EXISTS (SELECT 1 FROM squint_share_reactions WHERE ${ROW_MATCH}) AS has_row,
       (SELECT max(guest_number) FROM squint_share_reactions
        WHERE share_id = $1 AND actor_key = $5) AS number,
       (SELECT actor_name FROM squint_share_reactions
        WHERE share_id = $1 AND actor_key = $5 ORDER BY seq DESC LIMIT 1) AS name`,
    [shareId, target.commentId, target.replyId, reaction, actorKey],
  );
  const [row] = rows;
  return {
    total: Number(row?.total ?? 0),
    hasRow: Boolean(row?.has_row),
    number: row?.number ?? null,
    name: row?.name ?? null,
  };
}

/**
 * The link's next "Guest N", from its counter on the watermark row (made here when it has
 * none): it only goes up, so a number is never given twice, whatever rows a cascade deletes.
 */
async function nextGuestNumber(tx: Queryable, shareId: string): Promise<number> {
  const { rows } = await tx.query<{ number: number }>(
    `INSERT INTO squint_share_reaction_mirror AS mirror (share_id, next_guest_number)
     VALUES ($1, 2)
     ON CONFLICT (share_id) DO UPDATE SET next_guest_number = mirror.next_guest_number + 1
     RETURNING next_guest_number - 1 AS number`,
    [shareId],
  );
  return Number(rows[0]?.number);
}

/**
 * The name and number the guest's reaction goes in under: the name they give, else the one they
 * last reacted under here, else "Guest N" with a new number. Their number stays theirs.
 */
async function identity(
  tx: Queryable,
  shareId: string,
  actor: ClientReactor,
  held: Standing,
): Promise<{ name: string; number: number | null }> {
  if (actor.name !== null) return { name: actor.name, number: held.number };
  if (held.name !== null) return { name: held.name, number: held.number };
  const number = held.number ?? (await nextGuestNumber(tx, shareId));
  return { name: guestName(number), number };
}

/**
 * Puts the reaction on, or brings a taken-back one back: a fresh seq only when something
 * changes (live again, or another name), its time ($8) only when it goes live, and a number
 * already stored never wiped.
 */
const REACT_ON = `INSERT INTO squint_share_reactions AS reaction
    (share_id, comment_id, reply_id, reaction, actor_key, actor_name, guest_number, reacted_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
  ON CONFLICT (share_id, comment_id, (COALESCE(reply_id, '')), reaction, actor_key)
  DO UPDATE SET removed = false, seq = nextval('squint_share_seq'),
    reacted_at = CASE WHEN reaction.removed THEN EXCLUDED.reacted_at ELSE reaction.reacted_at END,
    actor_name = EXCLUDED.actor_name,
    guest_number = COALESCE(reaction.guest_number, EXCLUDED.guest_number)
  WHERE reaction.removed OR reaction.actor_name IS DISTINCT FROM EXCLUDED.actor_name
  RETURNING 1`;

/**
 * The guest's other live rows take their new name, with a fresh seq for the mirror; not a new
 * time.
 */
const RENAME = `UPDATE squint_share_reactions SET actor_name = $3, seq = nextval('squint_share_seq')
  WHERE share_id = $1 AND actor_key = $2 AND NOT removed AND actor_name IS DISTINCT FROM $3`;

async function reactOn(
  tx: Queryable,
  shareId: string,
  target: LinkReactionTarget,
  reaction: ReactionId,
  actor: ClientReactor,
  cap: number,
  now: number,
): Promise<ClientReactionOutcome> {
  const held = await standing(tx, shareId, target, reaction, actor.key);
  if (!held.hasRow && held.total >= cap) return "full";
  const { name, number } = await identity(tx, shareId, actor, held);
  const { rows } = await tx.query(REACT_ON, [
    shareId,
    target.commentId,
    target.replyId,
    reaction,
    actor.key,
    name,
    number,
    new Date(now),
  ]);
  if (actor.name !== null) await tx.query(RENAME, [shareId, actor.key, actor.name]);
  return rows.length === 1 ? "set" : "same";
}

async function reactOff(
  tx: Queryable,
  shareId: string,
  target: LinkReactionTarget,
  reaction: ReactionId,
  actorKey: string,
): Promise<ClientReactionOutcome> {
  const { rows } = await tx.query(
    `UPDATE squint_share_reactions SET removed = true, seq = nextval('squint_share_seq')
     WHERE ${ROW_MATCH} AND NOT removed RETURNING 1`,
    [shareId, target.commentId, target.replyId, reaction, actorKey],
  );
  return rows.length === 1 ? "set" : "same";
}

/**
 * `ShareStore.setClientReaction` in the transaction `tx` (the guest's review lock's): the
 * link's reactions lock first, before any seq is taken, then the target, then the write.
 */
export async function setLinkReaction(
  tx: Queryable,
  shareId: string,
  target: LinkReactionTarget,
  reaction: ReactionId,
  actor: ClientReactor,
  on: boolean,
  cap: number,
  now: number,
): Promise<ClientReactionOutcome> {
  await lockLinkReactions(tx, shareId);
  const refused = await targetRefusal(tx, shareId, target);
  if (refused) return refused;
  return on
    ? reactOn(tx, shareId, target, reaction, actor, cap, now)
    : reactOff(tx, shareId, target, reaction, actor.key);
}

interface ViewRow {
  comment_id: string;
  reply_id: string | null;
  reaction: string;
  name: string;
  you: boolean;
  team: boolean;
  at: Date;
  part: number;
  seq: string | number | null;
  /** For a stable order only; never leaves this module. */
  actor_key: string;
}

/**
 * Every live reaction a guest of the link sees, oldest first: (1) the link's own guests', the
 * viewer's (`$2`) marked; then, on what the link shows of the workspace (`LINK_TARGET`, under
 * `SHARE_ANSWERS`), (2) its members', by their name as it is now, and (3) the project's earlier
 * links' guests'. A team-only comment or reply matches nothing, so its reactions never show.
 */
const GUEST_VIEW = `SELECT shared.comment_id, shared.reply_id, shared.reaction,
    shared.actor_name AS name, shared.actor_key = $2 AS you, false AS team,
    shared.reacted_at AS at, 1 AS part, shared.seq, shared.actor_key
  FROM squint_share_reactions AS shared
  WHERE shared.share_id = $1 AND NOT shared.removed
  UNION ALL
  SELECT reaction.comment_id, reaction.reply_id, reaction.reaction,
    CASE reaction.origin WHEN 'team' THEN COALESCE(account.name, reaction.actor_name, $3)
      ELSE reaction.actor_name END,
    false, reaction.origin = 'team', reaction.created_at, 2, NULL, reaction.actor_key
  FROM squint_shares
  JOIN ${LINK_TARGET} AS target ON target.share_id = squint_shares.id
  JOIN comment_reactions AS reaction
    ON reaction.project_id = target.project_id AND reaction.comment_id = target.comment_id
    AND reaction.reply_id IS NOT DISTINCT FROM target.reply_id
  LEFT JOIN users AS account ON reaction.origin = 'team' AND account.id = reaction.actor_user_id
  WHERE squint_shares.id = $1 AND ${SHARE_ANSWERS}
    AND (reaction.origin = 'team' OR reaction.source_share_id <> squint_shares.id)
  ORDER BY at, part, seq, actor_key`;

function viewEntry(row: ViewRow): LinkReactionEntry[] {
  if (!isReactionId(row.reaction)) return [];
  const actor: ReactionActor = {
    name: row.name,
    ...(row.you ? { you: true as const } : {}),
    ...(row.team ? { team: true as const } : {}),
  };
  return [{ commentId: row.comment_id, replyId: row.reply_id, reaction: row.reaction, actor }];
}

/** `ShareStore.reactions`: the link's reactions as the guest with `reactorKey` sees them. */
export async function guestLinkReactions(
  db: Queryable,
  shareId: string,
  reactorKey: string | null,
): Promise<LinkReactions> {
  const { rows } = await db.query<ViewRow>(GUEST_VIEW, [shareId, reactorKey, UNNAMED_MEMBER]);
  return summariseByTarget(rows.flatMap(viewEntry));
}

interface PulledRow {
  seq: string | number;
  comment_id: string;
  reply_id: string | null;
  reaction: string;
  actor_key: string;
  actor_name: string;
  removed: boolean;
  reacted_at: Date;
}

/** `ShareStore.reactionsSince`: the link's rows changed after `since`, in seq order. */
export async function linkReactionsSince(
  db: Queryable,
  shareId: string,
  since: number,
): Promise<SequencedReaction[]> {
  const { rows } = await db.query<PulledRow>(
    `SELECT seq, comment_id, reply_id, reaction, actor_key, actor_name, removed, reacted_at
     FROM squint_share_reactions WHERE share_id = $1 AND seq > $2 ORDER BY seq`,
    [shareId, since],
  );
  return rows.flatMap((row) =>
    isReactionId(row.reaction)
      ? [
          {
            seq: Number(row.seq),
            commentId: row.comment_id,
            replyId: row.reply_id,
            reaction: row.reaction,
            key: row.actor_key,
            name: row.actor_name,
            removed: row.removed,
            at: new Date(row.reacted_at).getTime(),
          },
        ]
      : [],
  );
}
