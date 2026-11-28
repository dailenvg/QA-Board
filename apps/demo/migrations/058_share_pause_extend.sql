-- A review link's two hand controls, beside its review window (035). `review_ends_at` is when the
-- window ends after an Extend (epoch ms, as every time on this table since 022): Extend adds 24
-- hours, 3 days or 7 days to the later of now and the current end, and null means the end is
-- still counted from the link's creation (`created_at` plus `review_window_hours`). Choosing a
-- window again clears it. `comments_paused_at` is since when the team has paused comments: while
-- it's set, guests can read but can't comment, reply, edit or take snapshots; null means the link
-- takes comments. Pausing survives an Extend, and an Extend never resumes
-- (lib/share/review-state.ts reads both).
--
-- Only a workspace's link has these (the CHECKs): an anonymous share keeps its 72 hours.
--
-- No backfill: every link keeps the window it has, taking comments. Nullable without a default,
-- so nothing is rewritten; adding each CHECK reads the table once. Safe to run more than once.

ALTER TABLE squint_shares ADD COLUMN IF NOT EXISTS review_ends_at bigint;
ALTER TABLE squint_shares ADD COLUMN IF NOT EXISTS comments_paused_at bigint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'squint_shares_review_ends_at_workspace'
      AND conrelid = 'squint_shares'::regclass
  ) THEN
    ALTER TABLE squint_shares ADD CONSTRAINT squint_shares_review_ends_at_workspace
      CHECK (review_ends_at IS NULL OR workspace_id IS NOT NULL);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'squint_shares_comments_paused_at_workspace'
      AND conrelid = 'squint_shares'::regclass
  ) THEN
    ALTER TABLE squint_shares ADD CONSTRAINT squint_shares_comments_paused_at_workspace
      CHECK (comments_paused_at IS NULL OR workspace_id IS NOT NULL);
  END IF;
END;
$$;
