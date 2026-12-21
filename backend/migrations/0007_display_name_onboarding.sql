ALTER TABLE users
    ADD COLUMN IF NOT EXISTS needs_display_name BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE users
SET
    display_name = COALESCE(NULLIF(BTRIM(SPLIT_PART(email, '@', 1)), ''), 'User'),
    needs_display_name = TRUE
WHERE BTRIM(display_name) = ''
  AND deleted_at IS NULL;
