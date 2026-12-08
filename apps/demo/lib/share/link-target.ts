/**
 * Whether the link's `shared` comment or reply is the workspace's `item` (same project, same id).
 * Ids are made in browsers, so the id alone proves nothing. An owner row was pushed from the
 * workspace item it copies, and guests can't write one: the id is enough there, whatever the
 * item's origin (a replacement link pushes an earlier link's guest comments as owner rows). A
 * guest's row needs a guest's item made at the same moment: the workspace copies `createdAt`
 * from the link when it saves one, and `extract` is exact to the ms (numeric, PG14+).
 */
const SAME_ITEM = (shared: string, item: string) => `(${shared}.origin = 'owner'
    OR (${shared}.origin = 'client' AND ${item}.origin = 'client'
      AND CASE WHEN jsonb_typeof(${shared}.data->'createdAt') = 'number'
        THEN floor(extract(epoch FROM ${item}.created_at) * 1000)
          = (${shared}.data->>'createdAt')::numeric
        ELSE false END))`;

/**
 * Which workspace comment or reply each link target is, as rows of (`share_id`, `project_id`,
 * `comment_id`, `reply_id`): `reply_id` null for a comment. A link comment matches the
 * workspace comment with its id when `SAME_ITEM` says so; a link reply matches the workspace
 * reply with its id under the same comment when the reply and its comment both match.
 * Team-only comments and replies match nothing, so nothing of theirs ever reaches a link.
 * Comment reactions read through it both ways: the mirror copies a link's guest reactions only
 * onto what it matches, and a guest's view shows the workspace's reactions only on what it
 * matches.
 */
export const LINK_TARGET = `(
  SELECT link.id AS share_id, link.project_id, comment.id AS comment_id, NULL::text AS reply_id
  FROM squint_shares AS link
  JOIN squint_share_comments AS shared ON shared.share_id = link.id AND NOT shared.pending
  JOIN comments AS comment
    ON comment.project_id = link.project_id AND comment.id = shared.id AND NOT comment.team_only
  WHERE ${SAME_ITEM("shared", "comment")}
  UNION ALL
  SELECT link.id, link.project_id, comment.id, reply.id
  FROM squint_shares AS link
  JOIN squint_share_replies AS shared ON shared.share_id = link.id
  JOIN squint_share_comments AS parent
    ON parent.share_id = link.id AND parent.id = shared.comment_id AND NOT parent.pending
  JOIN comments AS comment
    ON comment.project_id = link.project_id AND comment.id = parent.id AND NOT comment.team_only
  JOIN comment_replies AS reply
    ON reply.project_id = link.project_id AND reply.id = shared.id
    AND reply.comment_id = comment.id AND NOT reply.team_only
  WHERE ${SAME_ITEM("parent", "comment")} AND ${SAME_ITEM("shared", "reply")}
)`;
