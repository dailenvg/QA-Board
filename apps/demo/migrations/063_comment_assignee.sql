-- Who a comment is assigned to (4b-4, D27-D29): one member of its workspace, or nobody (null).
-- Any member sets or clears it, on any comment (a client's or a team-only one too), and only a
-- member who is active when it's set: the server checks under the workspace's members lock
-- (shared), so a member being removed can't be assigned in between (lib/workspace/assignees.ts).
-- The browser only ever sees the assignee as a person key, and reads show it only while they're
-- still an active member. It never reaches a review link, a guest or a client's export.
--
-- Removing a member clears their assignments in that workspace in the removal's transaction
-- (members/remove-member.ts). Purging an account doesn't delete its row: it scrubs it and drops
-- its memberships (account/account-purge.ts), so the column keeps the id and reads hide it, the
-- membership being gone. ON DELETE SET NULL only covers a user row deleted by hand.
--
-- Nullable with no default, so nothing is rewritten: the ALTER holds `comments` (and `users`, for
-- the foreign key) for a moment, and checking the key over an all-null column is instant. The
-- partial index keeps "assigned to me" and the removal's clear quick without indexing the many
-- unassigned comments. Safe to run more than once.

ALTER TABLE comments
  ADD COLUMN IF NOT EXISTS assignee_id uuid REFERENCES users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS comments_assignee_idx
  ON comments (assignee_id) WHERE assignee_id IS NOT NULL;
