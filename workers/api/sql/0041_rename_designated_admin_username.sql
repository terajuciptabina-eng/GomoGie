-- Rename only the designated admin account. The user ID and all relationships/posts remain unchanged.
-- This preserves existing auto-follow links and the owner identity of every admin post.
UPDATE users
SET username = 'GomoGie',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE lower(username) = lower('Abea_Skramz')
  AND status = 'active'
  AND NOT EXISTS (
    SELECT 1 FROM users AS existing
    WHERE lower(existing.username) = lower('GomoGie')
      AND existing.id <> users.id
  );
