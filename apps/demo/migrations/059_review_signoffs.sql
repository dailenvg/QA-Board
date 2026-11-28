-- Client sign-off: a guest finishes the review on a workspace's link ("Finish review"), with their
-- name and an optional note. While a link has an open sign-off (`reopened_at` null), guests can
-- read but can't comment, reply, edit or take snapshots (lib/share/review-state.ts reads it), until
-- a member reopens it. At most one open sign-off per link (the partial unique index), made by any
-- guest; a Reopen marks the row and a later Finish adds a new one, so the rows are the project's
-- history. `id` is made by the guest's browser, new for each Finish, so a retry of the same press
-- finds its own row. The counts are the link's visible client comments when it was signed, any
-- status, and how many of them were still open; replies and the team's comments don't count.
--
-- History outlives the link: revoking it keeps the rows (`share_id` goes null), and only deleting
-- the project removes them. Times are timestamptz, as the workspace's own tables keep them.
--
-- A new table, so nothing is rewritten. Safe to run more than once.

CREATE TABLE IF NOT EXISTS review_signoffs (
  id                   uuid        PRIMARY KEY,
  workspace_id         uuid        NOT NULL,
  project_id           text        NOT NULL,
  share_id             text        REFERENCES squint_shares (id) ON DELETE SET NULL,
  signer_name          text        NOT NULL CHECK (
    char_length(signer_name) BETWEEN 1 AND 80 AND signer_name = btrim(signer_name)
  ),
  note                 text        CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 1000),
  comment_count        integer     NOT NULL CHECK (comment_count >= 0),
  open_count           integer     NOT NULL CHECK (open_count >= 0 AND open_count <= comment_count),
  signed_at            timestamptz NOT NULL DEFAULT now(),
  reopened_at          timestamptz,
  reopened_by_user_id  uuid        REFERENCES users (id) ON DELETE SET NULL,
  FOREIGN KEY (workspace_id, project_id) REFERENCES projects (workspace_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS review_signoffs_open_idx ON review_signoffs (share_id)
  WHERE reopened_at IS NULL AND share_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS review_signoffs_project_idx
  ON review_signoffs (workspace_id, project_id, signed_at DESC);
