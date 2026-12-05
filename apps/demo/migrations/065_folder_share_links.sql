-- Folder links (4b-4 §5, Decision 1, Option A): one guest link per folder that lists the projects
-- the team added to it, each served through that project's own review link (squint_shares).
--
-- `folder_share_links`: one per folder. Its token is a 256-bit secret, kept as a SHA-256 hash
-- (looked up by it) and sealed for members (lib/workspace/sealed-secrets.ts, bound to the
-- workspace, the folder and the field). The client name, password and invite count are created
-- here so the folder link's settings and invites (PR 7, PR 8) add no ALTER. Deleting the folder
-- deletes its link; moving the folder keeps it.
--
-- `folder_share_entries`: the inclusion list. A row names a project and the share it was added
-- with. A project is on the folder link only while a row names it and its current share, and it
-- is still directly in the folder, live and unarchived (lib/share/folder-entries.ts), so a moved,
-- replaced or revoked project drops off at once and nothing joins by itself. The share's foreign
-- key is over (id, workspace_id, project_id), as project_share_links' is (023), so a row can only
-- ever name that project's own share; revoking it deletes the row. `entry_key` is derived from
-- the link and the share (22 characters of an HMAC) and stored, so a guest's request resolves with
-- one indexed lookup; the folder token, looked up first, is the secret.
--
-- Two new tables, so nothing is rewritten. Safe to run more than once.

CREATE TABLE IF NOT EXISTS folder_share_links (
  id                  text        PRIMARY KEY,
  workspace_id        uuid        NOT NULL,
  folder_id           text        NOT NULL,
  token_hash          text        NOT NULL UNIQUE,
  token_sealed        text        NOT NULL,
  created_by_user_id  uuid        REFERENCES users (id) ON DELETE SET NULL,
  client_name         text,
  password_hash       text,
  password_set_at     timestamptz,
  invited_count       integer     NOT NULL DEFAULT 0 CHECK (invited_count >= 0),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, folder_id),
  UNIQUE (id, workspace_id),
  FOREIGN KEY (workspace_id, folder_id) REFERENCES folders (workspace_id, id) ON DELETE CASCADE,
  CHECK ((password_hash IS NULL) = (password_set_at IS NULL)),
  CHECK (client_name IS NULL OR (char_length(client_name) BETWEEN 1 AND 80
    AND client_name = btrim(client_name)))
);

CREATE TABLE IF NOT EXISTS folder_share_entries (
  link_id           text        NOT NULL,
  workspace_id      uuid        NOT NULL,
  project_id        text        NOT NULL,
  share_id          text        NOT NULL,
  entry_key         text        NOT NULL CHECK (char_length(entry_key) = 22),
  added_by_user_id  uuid        REFERENCES users (id) ON DELETE SET NULL,
  added_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (link_id, project_id),
  UNIQUE (link_id, entry_key),
  FOREIGN KEY (link_id, workspace_id) REFERENCES folder_share_links (id, workspace_id)
    ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, project_id) REFERENCES projects (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (share_id, workspace_id, project_id)
    REFERENCES squint_shares (id, workspace_id, project_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS folder_share_entries_project_idx
  ON folder_share_entries (workspace_id, project_id);
CREATE INDEX IF NOT EXISTS folder_share_entries_share_idx ON folder_share_entries (share_id);
