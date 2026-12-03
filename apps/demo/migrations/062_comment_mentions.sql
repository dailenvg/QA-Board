-- Who a comment or a reply mentions (4b-4): one row per member mentioned in the words of a comment
-- (`reply_id` null) or of one of its replies. The words keep the plain "@Name" the author typed;
-- these rows are what the team's view marks and filters on ("Mentions me"), read as person keys
-- (lib/workspace/mentions.ts), never as user ids. Only members are mentioned, by members: a
-- guest's comment or reply has no rows.
--
-- The browser sends the whole set with a write that carries it, and the server replaces it in the
-- same transaction, under the workspace's members lock (shared), so a member being removed can't
-- slip in between the check and the insert. A removed member's rows stay, as history, and reads
-- leave them out; deleting the account for good deletes them (the users foreign key). Deleting the
-- comment, the reply, the project or the workspace deletes them too. The reply foreign key is
-- MATCH SIMPLE, so a comment's own row (`reply_id` null) skips it.
--
-- A new table, so nothing is rewritten. Safe to run more than once.

CREATE TABLE IF NOT EXISTS comment_mentions (
  project_id  text        NOT NULL,
  comment_id  text        NOT NULL,
  reply_id    text,
  user_id     uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id, comment_id) REFERENCES comments (project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, reply_id) REFERENCES comment_replies (project_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS comment_mentions_item_idx
  ON comment_mentions (project_id, comment_id, COALESCE(reply_id, ''), user_id);
CREATE INDEX IF NOT EXISTS comment_mentions_user_idx ON comment_mentions (user_id);
