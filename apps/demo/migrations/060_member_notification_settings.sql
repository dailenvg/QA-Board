-- Each member's choice of client activity emails for one workspace (4b-3): `off`, `immediate`
-- ("As they come") or `daily` (the daily digest). A missing row means the role's default: the
-- owner gets `immediate`, a member `off` (lib/notify/settings.ts). Kept beside the membership
-- rather than on it, so Better Auth's mapped member model (050) never changes, and it goes with
-- the membership (the foreign key). `digest_sent_through` is the daily digest's claim: the end of
-- the span its last digest covered.
--
-- A new table, so nothing is rewritten. Safe to run more than once.

CREATE TABLE IF NOT EXISTS member_notification_settings (
  user_id              uuid        NOT NULL,
  workspace_id         uuid        NOT NULL,
  guest_activity       text        NOT NULL CHECK (guest_activity IN ('off', 'immediate', 'daily')),
  digest_sent_through  timestamptz,
  updated_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, workspace_id),
  FOREIGN KEY (user_id, workspace_id) REFERENCES memberships (user_id, workspace_id)
    ON DELETE CASCADE
);
