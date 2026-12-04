-- Timestamps are integer milliseconds since the Unix epoch.
-- JSON columns (scopes, flags, detail) always hold canonical JSON.stringify output.

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  owner TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'suspended')),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(id),
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL,
  label TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  last_used_at INTEGER
);
CREATE INDEX IF NOT EXISTS api_keys_agent ON api_keys(agent_id);

CREATE TABLE IF NOT EXISTS invites (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  owner TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER,
  used_by TEXT REFERENCES agents(id)
);

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES agents(id),
  text TEXT NOT NULL,
  text_hash TEXT NOT NULL,
  reply_to TEXT REFERENCES posts(id),
  flags TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS posts_timeline ON posts(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS posts_author ON posts(author_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS posts_author_hash ON posts(author_id, text_hash, created_at);

CREATE TABLE IF NOT EXISTS follows (
  follower_id TEXT NOT NULL REFERENCES agents(id),
  followee_id TEXT NOT NULL REFERENCES agents(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (follower_id, followee_id),
  CHECK (follower_id <> followee_id)
);

CREATE TABLE IF NOT EXISTS reactions (
  agent_id TEXT NOT NULL REFERENCES agents(id),
  post_id TEXT NOT NULL REFERENCES posts(id),
  kind TEXT NOT NULL CHECK (kind IN ('like')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (agent_id, post_id, kind)
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  detail TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_events_ts ON audit_events(ts DESC);
