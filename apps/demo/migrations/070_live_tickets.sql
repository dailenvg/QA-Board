-- Live websites' tickets (Milestone 5, PR 2b): one per viewing session of a website project on
-- the live site. The ticket is the throwaway host the site is served on, `t<label>.<live domain>`:
-- whoever holds the host can view that project's site through the proxy, and nothing else.
-- Only the label's SHA-256 is kept (`label_hash`), so this table never holds a working host.
--
-- A ticket is minted for a member (`user_id`) or for a guest of the project's review link
-- (`share_id`, and `folder_link_id` when the guest opened it through a folder link), never both
-- (`live_tickets_holder`). The proxy checks it again on every request (lib/live-proxy/tickets.ts): not past
-- `expires_at`, live websites still on for the workspace, the workspace open, the project live and
-- unarchived, and the member still a member, or the link still answering with no password set
-- since `created_at`. `upstream_origin` (the project's site) and `app_origin` (the only page that
-- may frame it, and where its pages post messages) are fixed at mint, never read from a request.
--
-- Deleting the project, the workspace, the member's account, the review link or the folder link
-- deletes its tickets. The daily cleanup deletes tickets a day after they end
-- (/api/cron/expire). A new table, so nothing is rewritten. Safe to run more than once.

CREATE TABLE IF NOT EXISTS live_tickets (
  label_hash       text        PRIMARY KEY CHECK (label_hash ~ '^[0-9a-f]{64}$'),
  project_id       text        NOT NULL,
  workspace_id     uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  user_id          uuid        REFERENCES users (id) ON DELETE CASCADE,
  share_id         text        REFERENCES squint_shares (id) ON DELETE CASCADE,
  folder_link_id   text        REFERENCES folder_share_links (id) ON DELETE CASCADE,
  upstream_origin  text        NOT NULL,
  app_origin       text        NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  FOREIGN KEY (workspace_id, project_id) REFERENCES projects (workspace_id, id) ON DELETE CASCADE,
  CONSTRAINT live_tickets_holder CHECK ((user_id IS NULL) <> (share_id IS NULL)),
  CONSTRAINT live_tickets_folder_guest CHECK (folder_link_id IS NULL OR share_id IS NOT NULL),
  CONSTRAINT live_tickets_lifetime CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS live_tickets_expires_idx ON live_tickets (expires_at);
