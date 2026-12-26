-- Cutout cards (AR §4.6): the card style and cutout method of each account, and Gemini Batch jobs of AI cutouts.
ALTER TABLE users ADD COLUMN card_photos TEXT NOT NULL DEFAULT 'full';
ALTER TABLE users ADD COLUMN cutout_method TEXT NOT NULL DEFAULT 'device';
-- One row per submitted batch. `items` = JSON [{ key, spaceId, recipeId, source }]; `provider_name` = the
-- provider's batch id (Gemini `batches/…`; `fake:…` with AI_PROVIDER=fake). status: running | done | failed.
CREATE TABLE cutout_batches (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, provider_name TEXT,
  status TEXT NOT NULL, items TEXT NOT NULL, error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  next_poll_at INTEGER NOT NULL);
CREATE INDEX cutout_batches_status ON cutout_batches(status, next_poll_at);
