-- Panko — initial schema (AR Appendix A + S3 uploads from §6.8).
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, password_hash TEXT NOT NULL,
  email_verified_at INTEGER, locale TEXT NOT NULL DEFAULT 'es-ES', units TEXT NOT NULL DEFAULT 'metric', is_admin INTEGER NOT NULL DEFAULT 0,
  ai_access TEXT NOT NULL DEFAULT 'default', ai_daily_limit INTEGER, video_daily_limit INTEGER,
  ai_daily_limit_set INTEGER NOT NULL DEFAULT 0, video_daily_limit_set INTEGER NOT NULL DEFAULT 0,
  personal_space_id TEXT NOT NULL, default_space_id TEXT NOT NULL, disabled_at INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE devices (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, platform TEXT NOT NULL,
  app_version TEXT, token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, last_seen_at INTEGER, last_ip TEXT,
  revoked_at INTEGER, cookie_renewed_at INTEGER, push_provider TEXT, push_token TEXT, push_env TEXT, push_topic TEXT,
  push_subscription TEXT, push_updated_at INTEGER);
CREATE INDEX devices_user ON devices(user_id);
CREATE TABLE email_tokens (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, purpose TEXT NOT NULL,
  expires_at INTEGER NOT NULL, used_at INTEGER);
CREATE TABLE signup_invites (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, email TEXT, created_by TEXT NOT NULL,
  expires_at INTEGER NOT NULL, used_at INTEGER, used_by TEXT, created_at INTEGER NOT NULL);
CREATE TABLE spaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, epoch TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0,
  gc_seq INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at INTEGER NOT NULL);
CREATE TABLE memberships (space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL, joined_at INTEGER NOT NULL, PRIMARY KEY (space_id, user_id));
CREATE INDEX memberships_user ON memberships(user_id);
CREATE TABLE space_invites (id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL, max_uses INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, revoked_at INTEGER);
CREATE TABLE records (
  space_id TEXT NOT NULL, type TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, deleted INTEGER NOT NULL,
  fields TEXT NOT NULL, clocks TEXT NOT NULL,
  created_by TEXT, updated_by TEXT, server_created_at INTEGER NOT NULL, server_updated_at INTEGER NOT NULL,
  PRIMARY KEY (space_id, type, id));
CREATE INDEX records_seq ON records(space_id, seq);
CREATE INDEX records_type ON records(space_id, type, deleted);
CREATE VIRTUAL TABLE recipes_fts USING fts5(space_id UNINDEXED, id UNINDEXED, title, ingredients, tags, summary, notes,
  tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE blobs (hash TEXT PRIMARY KEY, size INTEGER NOT NULL, mime TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE space_blobs (space_id TEXT NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (space_id, hash));
CREATE TABLE uploads (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  status TEXT NOT NULL, storage_key TEXT NOT NULL, filename TEXT, sha256 TEXT, idempotency_key TEXT,
  created_at INTEGER NOT NULL, completed_at INTEGER, expires_at INTEGER NOT NULL);
CREATE INDEX uploads_user ON uploads(user_id, created_at);
CREATE UNIQUE INDEX uploads_idem ON uploads(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE TABLE import_jobs (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, space_id TEXT NOT NULL, status TEXT NOT NULL, stage TEXT,
  progress REAL NOT NULL DEFAULT 0, input TEXT NOT NULL, options TEXT NOT NULL, locale TEXT NOT NULL DEFAULT 'es-ES',
  cache_key TEXT, idempotency_key TEXT, cached INTEGER NOT NULL DEFAULT 0, source TEXT,
  result TEXT, error TEXT, method TEXT, usage TEXT, quota_charged TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  started_at INTEGER, finished_at INTEGER);
CREATE INDEX import_jobs_user ON import_jobs(user_id, created_at);
CREATE UNIQUE INDEX import_jobs_idem ON import_jobs(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE TABLE import_cache (cache_key TEXT NOT NULL, scope_user_id TEXT NOT NULL DEFAULT '', result TEXT NOT NULL, created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL, PRIMARY KEY (cache_key, scope_user_id));
CREATE TABLE usage_counters (user_id TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (user_id, day, kind));
CREATE TABLE ai_usage (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, job_id TEXT, provider TEXT NOT NULL, model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cost_usd REAL, created_at INTEGER NOT NULL);
CREATE TABLE feed_sources (id TEXT PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT, site_url TEXT, icon_url TEXT, etag TEXT,
  last_modified TEXT, last_fetched_at INTEGER, next_fetch_at INTEGER NOT NULL, error_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT, last_subscribed_at INTEGER, first_error_at INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE feed_items (id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES feed_sources(id) ON DELETE CASCADE, guid TEXT NOT NULL,
  url TEXT, title TEXT NOT NULL, summary TEXT, image_url TEXT, published_at INTEGER, fetched_at INTEGER NOT NULL, UNIQUE (source_id, guid));
CREATE INDEX feed_items_pub ON feed_items(source_id, published_at DESC);
CREATE TABLE oauth_clients (client_id TEXT PRIMARY KEY, client_name TEXT, client_uri TEXT, redirect_uris TEXT NOT NULL,
  secret_hash TEXT, metadata_url TEXT, created_at INTEGER NOT NULL);
CREATE TABLE oauth_codes (code_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, user_id TEXT NOT NULL, redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL, scope TEXT NOT NULL, space_ids TEXT NOT NULL, resource TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER);
CREATE TABLE oauth_grants (id TEXT PRIMARY KEY, client_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL, space_ids TEXT NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER, revoked_at INTEGER);
CREATE TABLE oauth_tokens (token_hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER, revoked_at INTEGER);
CREATE TABLE passkeys (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, credential TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE idempotency (user_id TEXT NOT NULL, key TEXT NOT NULL, route TEXT NOT NULL, status INTEGER NOT NULL, body TEXT NOT NULL,
  created_at INTEGER NOT NULL, PRIMARY KEY (user_id, route, key));
