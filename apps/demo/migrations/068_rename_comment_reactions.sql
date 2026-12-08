-- Renames two of the six comment reactions (067) for the emoji-style sticker set: `watching`
-- becomes `good` ("Looks good") and `later` becomes `dislike`. The other four keep their ids, and
-- the order stays love, agree, hmm, wow, good, dislike.
--
-- For both reaction tables, in one swap each: the reaction CHECK is dropped, old rows are renamed,
-- and the CHECK comes back naming the new set. A rename could collide on the unique item index
-- when one actor already has the new reaction on the same target as the old one (written by newer
-- code before this ran); the old row is deleted first, so the newer row wins. Link rows keep their
-- `seq`: the workspace's copies are renamed here too, so the mirror's watermark
-- (`squint_share_reaction_mirror`, which holds no reaction values) still matches.
--
-- Each swap is skipped once its CHECK already names 'good', so a second run changes nothing.
-- Production has 067 and, with reactions still dark, no rows; the renames are for safety.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'comment_reactions'::regclass
      AND conname = 'comment_reactions_reaction_check'
      AND pg_get_constraintdef(oid) LIKE '%''good''%'
  ) THEN
    ALTER TABLE comment_reactions DROP CONSTRAINT IF EXISTS comment_reactions_reaction_check;
    DELETE FROM comment_reactions AS old
      USING comment_reactions AS renamed
      WHERE (old.reaction, renamed.reaction) IN (('watching', 'good'), ('later', 'dislike'))
        AND renamed.project_id = old.project_id
        AND renamed.comment_id = old.comment_id
        AND COALESCE(renamed.reply_id, '') = COALESCE(old.reply_id, '')
        AND renamed.actor_key = old.actor_key;
    UPDATE comment_reactions
      SET reaction = CASE reaction WHEN 'watching' THEN 'good' ELSE 'dislike' END
      WHERE reaction IN ('watching', 'later');
    ALTER TABLE comment_reactions ADD CONSTRAINT comment_reactions_reaction_check
      CHECK (reaction IN ('love', 'agree', 'hmm', 'wow', 'good', 'dislike'));
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'squint_share_reactions'::regclass
      AND conname = 'squint_share_reactions_reaction_check'
      AND pg_get_constraintdef(oid) LIKE '%''good''%'
  ) THEN
    ALTER TABLE squint_share_reactions
      DROP CONSTRAINT IF EXISTS squint_share_reactions_reaction_check;
    DELETE FROM squint_share_reactions AS old
      USING squint_share_reactions AS renamed
      WHERE (old.reaction, renamed.reaction) IN (('watching', 'good'), ('later', 'dislike'))
        AND renamed.share_id = old.share_id
        AND renamed.comment_id = old.comment_id
        AND COALESCE(renamed.reply_id, '') = COALESCE(old.reply_id, '')
        AND renamed.actor_key = old.actor_key;
    UPDATE squint_share_reactions
      SET reaction = CASE reaction WHEN 'watching' THEN 'good' ELSE 'dislike' END
      WHERE reaction IN ('watching', 'later');
    ALTER TABLE squint_share_reactions ADD CONSTRAINT squint_share_reactions_reaction_check
      CHECK (reaction IN ('love', 'agree', 'hmm', 'wow', 'good', 'dislike'));
  END IF;
END;
$$;
