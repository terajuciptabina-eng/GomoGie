-- Guest access for standalone GomoGie Conference.
-- Invite and session credentials are stored only as SHA-256 hashes.
CREATE TABLE IF NOT EXISTS gomogie_conference_guest_invites (
  invite_id TEXT PRIMARY KEY,
  conference_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  max_uses INTEGER NOT NULL DEFAULT 5 CHECK(max_uses BETWEEN 1 AND 5),
  use_count INTEGER NOT NULL DEFAULT 0 CHECK(use_count BETWEEN 0 AND 5),
  FOREIGN KEY(conference_id) REFERENCES gomogie_conference_sessions(conference_id)
);
CREATE INDEX IF NOT EXISTS idx_conference_guest_invites_room
  ON gomogie_conference_guest_invites(conference_id, expires_at);

CREATE TABLE IF NOT EXISTS gomogie_conference_guests (
  guest_id TEXT PRIMARY KEY,
  conference_id TEXT NOT NULL,
  invite_id TEXT NOT NULL,
  display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 48),
  session_token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('joined','left','removed')),
  joined_at TEXT NOT NULL,
  left_at TEXT,
  last_seen_at TEXT NOT NULL,
  FOREIGN KEY(conference_id) REFERENCES gomogie_conference_sessions(conference_id),
  FOREIGN KEY(invite_id) REFERENCES gomogie_conference_guest_invites(invite_id)
);
CREATE INDEX IF NOT EXISTS idx_conference_guests_room
  ON gomogie_conference_guests(conference_id, status, joined_at);

CREATE TABLE IF NOT EXISTS gomogie_conference_guest_messages (
  message_id TEXT PRIMARY KEY,
  conference_id TEXT NOT NULL,
  guest_id TEXT NOT NULL,
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 4000),
  created_at TEXT NOT NULL,
  FOREIGN KEY(conference_id) REFERENCES gomogie_conference_sessions(conference_id),
  FOREIGN KEY(guest_id) REFERENCES gomogie_conference_guests(guest_id)
);
CREATE INDEX IF NOT EXISTS idx_conference_guest_messages_room
  ON gomogie_conference_guest_messages(conference_id, created_at DESC);
