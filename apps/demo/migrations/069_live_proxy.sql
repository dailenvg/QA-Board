-- Live websites (Milestone 5), the data only: nothing reads it until the live proxy ships.
--
-- `workspaces.live_proxy_enabled`: whether the workspace's website projects open on the live site
-- (served from the live domain, apart from the app's). Only the Squint admin turns it on or off
-- (`setLiveProxy`, audited). Every workspace starts with it off, so nothing changes for anyone.
--
-- `comments.live`: where a pin placed on the live site sits (`CommentLive` in
-- lib/live/comment-live.ts): the page's route, the element it's anchored to, the frame's size and
-- its breakpoint. Null on every other comment. A live comment sits on no snapshot and no page, so
-- the CHECK keeps the three surfaces apart; 018 left `comments` without a surface CHECK for this.
-- The breakpoint is pinned to the three the viewer has, as it lists comments by it. COALESCE:
-- a missing breakpoint would make the IN null, and a CHECK lets null through.
--
-- Review links keep a comment's `live` inside its `data` (squint_share_comments), as the rest of
-- what the link shows, so existing links are untouched.
--
-- A constant default (Postgres 11+) and a nullable column: nothing is rewritten; adding the CHECK
-- reads `comments` once. Safe to run more than once.

ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS live_proxy_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE comments ADD COLUMN IF NOT EXISTS live jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'comments_live_surface' AND conrelid = 'comments'::regclass
  ) THEN
    ALTER TABLE comments ADD CONSTRAINT comments_live_surface CHECK (
      live IS NULL OR (
        snapshot_id IS NULL AND page_id IS NULL AND jsonb_typeof(live) = 'object'
        AND COALESCE(live->>'breakpoint', '') IN ('desktop', 'tablet', 'mobile')
      )
    );
  END IF;
END;
$$;
