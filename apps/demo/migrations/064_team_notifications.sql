-- Emails for mentions and assignments (4b-4, D31-D36), through the client activity pipeline
-- (061). Four changes:
--
-- 1. `notify_sends.kind` also takes `team`: one member's email about their mentions and
--    assignments, with no project (`project_id` null). Its own kind, so a switch to the daily
--    digest (which prunes `batch`) never cuts it, and its own daily cap. Swapped first, before
--    anything below references `notify_sends`, so the strongest lock (ACCESS EXCLUSIVE) is taken
--    first and never upgraded from a foreign key's SHARE ROW EXCLUSIVE later in the transaction.
--    Skipped when the CHECK already names 'team', so a second run never swaps it again. The swap
--    only widens: old code never writes `team`, and it scans at most 8 days of sends once.
--
-- 2. `member_notification_settings.team_activity`: `off` or `immediate` ("As they come"); null
--    means the role's default, which is `immediate` for every role. `guest_activity` may now be
--    null too (the role's default, as a missing row already means), so saving one setting never
--    freezes the other at today's default. Dropping NOT NULL is catalog-only; every reader already
--    falls back to the role's default on null. 060's inline CHECK passes a null as it is.
--
-- 3. `member_notifications`, the team outbox: one row per mention or assignment, written in the
--    transaction of the write that caused it. Only rows not yet claimed are unique, so a repeat
--    before the flush is absorbed and a later one queues again. A flush claims rows
--    (`claimed_at`) and points them at the send it made, if any. Removing the member deletes
--    their rows (the memberships foreign key), and so does deleting the project or workspace.
--
-- 4. `member_notify_throttle`, when each member's last team email was claimed: the first goes at
--    once, then at most one every 5 minutes.
--
-- Safe to run more than once.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'notify_sends'::regclass AND conname = 'notify_sends_kind_check'
      AND pg_get_constraintdef(oid) LIKE '%''team''%'
  ) THEN
    ALTER TABLE notify_sends DROP CONSTRAINT IF EXISTS notify_sends_kind_check;
    ALTER TABLE notify_sends ADD CONSTRAINT notify_sends_kind_check
      CHECK (kind IN ('batch', 'digest', 'team'));
  END IF;
END;
$$;

ALTER TABLE member_notification_settings ADD COLUMN IF NOT EXISTS team_activity text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'member_notification_settings'::regclass
      AND conname = 'member_notification_settings_team_activity_check'
  ) THEN
    ALTER TABLE member_notification_settings
      ADD CONSTRAINT member_notification_settings_team_activity_check
      CHECK (team_activity IS NULL OR team_activity IN ('off', 'immediate'));
  END IF;
END;
$$;

ALTER TABLE member_notification_settings ALTER COLUMN guest_activity DROP NOT NULL;

CREATE TABLE IF NOT EXISTS member_notifications (
  id             bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id   uuid        NOT NULL,
  project_id     text        NOT NULL,
  user_id        uuid        NOT NULL,
  kind           text        NOT NULL CHECK (kind IN ('mention', 'assigned')),
  comment_id     text        NOT NULL,
  reply_id       text,
  actor_user_id  uuid        REFERENCES users (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  claimed_at     timestamptz,
  send_id        uuid        REFERENCES notify_sends (id) ON DELETE SET NULL,
  FOREIGN KEY (workspace_id, project_id) REFERENCES projects (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, workspace_id) REFERENCES memberships (user_id, workspace_id)
    ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS member_notifications_item_idx
  ON member_notifications (user_id, kind, project_id, comment_id, COALESCE(reply_id, ''))
  WHERE claimed_at IS NULL;
CREATE INDEX IF NOT EXISTS member_notifications_pending_idx
  ON member_notifications (workspace_id, user_id) WHERE claimed_at IS NULL;
CREATE INDEX IF NOT EXISTS member_notifications_created_idx ON member_notifications (created_at);

CREATE TABLE IF NOT EXISTS member_notify_throttle (
  user_id          uuid        NOT NULL,
  workspace_id     uuid        NOT NULL,
  last_claimed_at  timestamptz NOT NULL,
  PRIMARY KEY (user_id, workspace_id),
  FOREIGN KEY (user_id, workspace_id) REFERENCES memberships (user_id, workspace_id)
    ON DELETE CASCADE
);
