-- Discover (AR §10): url → feed resolution (cache, negative too) and item preview (7 days).
CREATE TABLE feed_resolutions (url TEXT PRIMARY KEY, feed_url TEXT, title TEXT, site_url TEXT, icon_url TEXT, error TEXT,
  resolved_at INTEGER NOT NULL);
CREATE TABLE feed_item_previews (item_id TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at INTEGER NOT NULL);
-- Server-side import of exports from other apps (Crouton).
CREATE TABLE archive_imports (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, space_id TEXT NOT NULL, upload_id TEXT,
  format TEXT, status TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, options TEXT NOT NULL,
  summary TEXT, error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, finished_at INTEGER);
CREATE INDEX archive_imports_user ON archive_imports(user_id, created_at);
