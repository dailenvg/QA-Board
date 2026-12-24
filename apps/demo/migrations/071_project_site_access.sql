-- Site access for live websites (Milestone 5, PR 5): a way past a website project's login, saved
-- per project and per kind (M8): a Vercel protection bypass secret (`vercel`), a username and
-- password (`basic`), or a custom header (`header`). One row per kind, so each is kept, replaced
-- or cleared on its own.
--
-- `origin` is the https origin the row was saved for, as the proxy compares origins (the URL's
-- `origin`: scheme, lowercased host, port only when it isn't the default). A row is used only
-- while it's the project's own origin: change the project's address to another site and its
-- saved access goes unused (the dialog says "Needs re-entering") until it's saved again there,
-- or the address changes back.
--
-- `sealed` is the value as JSON, sealed with AES-256-GCM under a key derived from
-- PROJECT_AUTH_KEY (lib/workspace/sealed-secrets.ts, `siteAccessKey`), bound to
-- `project-site-access:<projectId>:<kind>:<origin>`, so a row copied to another project or kind,
-- or with its `origin` edited, doesn't open. No AUTH_SECRET fallback (D7): without a usable key,
-- site access isn't offered. Rotating the key leaves rows that no longer open; the dialog says
-- "Needs re-entering" for them.
--
-- Members write it and never read it back (D8, D36): the API returns when and by whom each kind
-- was saved, and a custom header's name. It's used only for the project's own https address,
-- and only while live websites are on for the workspace (D37); turning them off keeps the rows,
-- unused (F7). Deleting the project deletes them; deleting the member who saved one keeps it,
-- without their name. A new table, so nothing is rewritten. Safe to run more than once.

CREATE TABLE IF NOT EXISTS project_site_access (
  project_id  text        NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  kind        text        NOT NULL CHECK (kind IN ('vercel', 'basic', 'header')),
  origin      text        NOT NULL,   -- e.g. https://preview.example.com
  sealed      text        NOT NULL,   -- sealSecret(JSON, "project-site-access:<projectId>:<kind>:<origin>", PROJECT_AUTH_KEY)
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid        REFERENCES users (id) ON DELETE SET NULL,
  PRIMARY KEY (project_id, kind)
);
