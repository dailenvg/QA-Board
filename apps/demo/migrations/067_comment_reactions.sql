-- Squiggy reactions on comments and replies. One row per (target, reaction, actor): a comment
-- (`reply_id` null) or one of its replies, one of six fixed reactions, and who reacted.
--
-- `comment_reactions` is what the workspace knows: members' reactions (`origin` 'team', keyed by
-- their user id, the name they had then standing in once the account has none), and guests'
-- reactions copied from a review link (`origin` 'client', keyed by a hash of their per-link
-- reactor cookie, with the link they came from). Deleting the comment, the reply, the project or
-- the workspace deletes them. The reply foreign key is MATCH SIMPLE, so a comment's own row skips
-- it; writers check the reply sits under `comment_id`, as 062's do.
--
-- `squint_share_reactions` is what guests did on one review link. A guest's un-react keeps the
-- row as a tombstone (`removed`) with a new `seq`, so the owner's pull and the mirror see it.
-- `seq` comes from `squint_share_seq`, so one pull cursor covers comments, replies and these.
-- `reacted_at` changes only when a row goes live; a rename bumps `seq` alone, so the daily digest
-- never sends it again. "Guest N" is `guest_number`, from the link's counter below. Deleting the
-- link's comment or reply, or the link, deletes them.
--
-- `squint_share_reaction_mirror` is the mirror's watermark per link: the highest link `seq` it
-- has copied into the workspace (`through`), held only by the server and never sent by the
-- browser, and the link's "Guest N" counter (`next_guest_number`), which only goes up so a
-- number is never given twice. It goes with its link.
--
-- Three new tables, so nothing is rewritten. Safe to run more than once.

CREATE TABLE IF NOT EXISTS comment_reactions (
  project_id       text        NOT NULL,
  comment_id       text        NOT NULL,
  reply_id         text,
  reaction         text        NOT NULL CONSTRAINT comment_reactions_reaction_check
                   CHECK (reaction IN ('love', 'agree', 'hmm', 'wow', 'watching', 'later')),
  origin           text        NOT NULL CONSTRAINT comment_reactions_origin_check
                   CHECK (origin IN ('team', 'client')),
  actor_key        text        NOT NULL CONSTRAINT comment_reactions_actor_key_check
                   CHECK (length(actor_key) BETWEEN 1 AND 64),
  actor_user_id    uuid        REFERENCES users (id) ON DELETE CASCADE,
  actor_name       text        CONSTRAINT comment_reactions_actor_name_check
                   CHECK (actor_name IS NULL OR length(actor_name) <= 80),
  -- A client row's link: no foreign key, so it outlives a revoke.
  source_share_id  text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT comment_reactions_actor_check CHECK (
    (origin = 'team' AND actor_user_id IS NOT NULL AND actor_key = actor_user_id::text) OR
    (origin = 'client' AND actor_user_id IS NULL AND source_share_id IS NOT NULL)),
  FOREIGN KEY (project_id, comment_id) REFERENCES comments (project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, reply_id) REFERENCES comment_replies (project_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS comment_reactions_item_idx
  ON comment_reactions (project_id, comment_id, COALESCE(reply_id, ''), reaction, actor_key);
CREATE INDEX IF NOT EXISTS comment_reactions_user_idx
  ON comment_reactions (actor_user_id) WHERE actor_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS squint_share_reactions (
  share_id      text        NOT NULL,
  comment_id    text        NOT NULL,
  reply_id      text,
  reaction      text        NOT NULL CONSTRAINT squint_share_reactions_reaction_check
                CHECK (reaction IN ('love', 'agree', 'hmm', 'wow', 'watching', 'later')),
  actor_key     text        NOT NULL CONSTRAINT squint_share_reactions_actor_key_check
                CHECK (length(actor_key) BETWEEN 1 AND 64),
  actor_name    text        NOT NULL CONSTRAINT squint_share_reactions_actor_name_check
                CHECK (length(actor_name) BETWEEN 1 AND 80),
  guest_number  integer     CONSTRAINT squint_share_reactions_guest_number_check
                CHECK (guest_number IS NULL OR guest_number > 0),
  removed       boolean     NOT NULL DEFAULT false,
  seq           bigint      NOT NULL DEFAULT nextval('squint_share_seq'),
  reacted_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (share_id, comment_id) REFERENCES squint_share_comments (share_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (share_id, reply_id) REFERENCES squint_share_replies (share_id, id)
    ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS squint_share_reactions_item_idx
  ON squint_share_reactions (share_id, comment_id, COALESCE(reply_id, ''), reaction, actor_key);
CREATE INDEX IF NOT EXISTS squint_share_reactions_seq_idx ON squint_share_reactions (share_id, seq);
-- The daily digest reads a link's live reactions by when they went live.
CREATE INDEX IF NOT EXISTS squint_share_reactions_live_idx
  ON squint_share_reactions (share_id, reacted_at) WHERE NOT removed;

CREATE TABLE IF NOT EXISTS squint_share_reaction_mirror (
  share_id           text    PRIMARY KEY REFERENCES squint_shares (id) ON DELETE CASCADE,
  through            bigint  NOT NULL DEFAULT 0
                     CONSTRAINT squint_share_reaction_mirror_through_check CHECK (through >= 0),
  next_guest_number  integer NOT NULL DEFAULT 1
                     CONSTRAINT squint_share_reaction_mirror_next_guest_number_check
                     CHECK (next_guest_number > 0)
);
