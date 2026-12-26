-- The recipe card design (AR §4.7), synced per account: the stored choice as JSON ({"preset": id} or
-- {"preset": "custom", "design": {…}}); NULL until a device uploads its own.
ALTER TABLE users ADD COLUMN card_design TEXT;
