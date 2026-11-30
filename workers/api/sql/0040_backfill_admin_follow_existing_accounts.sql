-- Backfill the designated admin follow for every existing active account.
-- Idempotent: safe to run on every production deployment.
INSERT INTO follows (follower_id, following_id, status, created_at)
SELECT u.id, admin.id, 'accepted', unixepoch()
FROM users AS u
JOIN users AS admin
  ON lower(admin.username) = lower('Abea_Skramz')
 AND admin.status = 'active'
WHERE u.status = 'active'
  AND u.id <> admin.id
ON CONFLICT(follower_id, following_id)
DO UPDATE SET status = 'accepted';
