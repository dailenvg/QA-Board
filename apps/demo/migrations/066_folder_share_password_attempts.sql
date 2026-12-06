-- Wrong passwords on folder links (4b-4 §5.2, PR 7), for their rate limit: 5 per folder link and
-- address in 15 minutes, as 037 counts them for review links. The 30 per address counts this
-- table and 037's together (lib/share/password-attempts.ts), so tries at folder links never buy an
-- address more guesses at review links, or the reverse. As in 037, the address is only ever an
-- HMAC of it, keyed from AUTH_SECRET; an attempt is recorded before its password is checked and
-- removed if it was right, so what's left are failures. Rows older than a day are deleted by the
-- daily cleanup (/api/cron/expire) with 037's, and whenever a right password comes in; every row
-- goes with its folder link.
--
-- One new table, so nothing is rewritten. Safe to run more than once.

CREATE TABLE IF NOT EXISTS folder_share_password_attempts (
  id        bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  link_id   text        NOT NULL REFERENCES folder_share_links (id) ON DELETE CASCADE,
  ip_hash   text        NOT NULL,
  at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS folder_share_password_attempts_pair_idx
  ON folder_share_password_attempts (link_id, ip_hash, at);
CREATE INDEX IF NOT EXISTS folder_share_password_attempts_ip_idx
  ON folder_share_password_attempts (ip_hash, at);
CREATE INDEX IF NOT EXISTS folder_share_password_attempts_at_idx
  ON folder_share_password_attempts (at);
