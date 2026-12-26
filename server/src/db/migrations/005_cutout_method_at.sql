-- When the cutout method last changed (AR §4.6): covers set before it go to the AI only through the batch offered
-- on switching, never one by one.
ALTER TABLE users ADD COLUMN cutout_method_at INTEGER NOT NULL DEFAULT 0;
