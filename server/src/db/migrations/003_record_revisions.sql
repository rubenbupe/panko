-- Edit history of records (recipes for now). One row per edit session (edits by the same user within 10 minutes
-- are coalesced). `before`/`after` hold the values of the `changed` fields; `snapshot` (full fields after the
-- change) is stored on creation and every 10th revision so any version can be reconstructed.
-- created_at is strictly increasing per record (it is also the chronological order and the list cursor).
CREATE TABLE record_revisions (
  id TEXT PRIMARY KEY, space_id TEXT NOT NULL, type TEXT NOT NULL, record_id TEXT NOT NULL,
  user_id TEXT NOT NULL, device_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  changed TEXT NOT NULL, before TEXT NOT NULL, after TEXT NOT NULL, snapshot TEXT, restored_from TEXT);
CREATE INDEX record_revisions_record ON record_revisions(space_id, type, record_id, created_at);
-- When a record disappears for good (tombstone GC, space or account deletion) so does its history.
CREATE TRIGGER records_delete_revisions AFTER DELETE ON records BEGIN
  DELETE FROM record_revisions WHERE space_id = old.space_id AND type = old.type AND record_id = old.id;
END;
