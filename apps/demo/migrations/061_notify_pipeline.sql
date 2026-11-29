-- The client activity email pipeline (4b-3, lib/notify). Three tables:
--
-- `guest_notifications` is the outbox: one row per client comment, reply or sign-off on a
-- workspace's link, written by the statement that makes the item visible, so the two commit
-- together. The UNIQUE absorbs a retried post. A flush claims rows (`claimed_at`) and points them
-- at the send it made, if any.
--
-- `notify_sends` is one Resend batch request, frozen when it's claimed: `emails` holds the
-- rendered emails with their recipients, and `id` is its idempotency key, so a retry is the same
-- bytes under the same key. `attempts` counts leases that may have reached Resend. Rows are
-- never released back to `pending` once tried, and the daily cleanup deletes them after 8 days,
-- with the addresses and client text in them.
--
-- `notify_throttle` is when each project's last batch was claimed: the first email goes at once,
-- then at most one per project every 5 minutes.
--
-- New tables, so nothing is rewritten. Safe to run more than once.

CREATE TABLE IF NOT EXISTS notify_sends (
  id               uuid        PRIMARY KEY,
  kind             text        NOT NULL CHECK (kind IN ('batch', 'digest')),
  workspace_id     uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  project_id       text,
  emails           jsonb       NOT NULL,
  email_count      integer     NOT NULL CHECK (email_count BETWEEN 1 AND 100),
  state            text        NOT NULL CHECK (
    state IN ('pending', 'unknown', 'held', 'sent', 'failed', 'abandoned', 'cancelled')
  ),
  attempts         smallint    NOT NULL DEFAULT 0,
  next_attempt_at  timestamptz NOT NULL DEFAULT now(),
  last_error       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz
);

CREATE INDEX IF NOT EXISTS notify_sends_due_idx ON notify_sends (next_attempt_at)
  WHERE state IN ('pending', 'unknown', 'held');
CREATE INDEX IF NOT EXISTS notify_sends_created_idx ON notify_sends (created_at);

CREATE TABLE IF NOT EXISTS guest_notifications (
  id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id  uuid        NOT NULL,
  project_id    text        NOT NULL,
  share_id      text        NOT NULL REFERENCES squint_shares (id) ON DELETE CASCADE,
  kind          text        NOT NULL CHECK (kind IN ('comment', 'reply', 'sign-off')),
  item_id       text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  claimed_at    timestamptz,
  send_id       uuid        REFERENCES notify_sends (id) ON DELETE SET NULL,
  UNIQUE (share_id, kind, item_id),
  FOREIGN KEY (workspace_id, project_id) REFERENCES projects (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS guest_notifications_pending_idx
  ON guest_notifications (workspace_id, project_id) WHERE claimed_at IS NULL;
CREATE INDEX IF NOT EXISTS guest_notifications_created_idx
  ON guest_notifications (workspace_id, created_at);

CREATE TABLE IF NOT EXISTS notify_throttle (
  workspace_id     uuid        NOT NULL,
  project_id       text        NOT NULL,
  last_claimed_at  timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, project_id),
  FOREIGN KEY (workspace_id, project_id) REFERENCES projects (workspace_id, id) ON DELETE CASCADE
);
