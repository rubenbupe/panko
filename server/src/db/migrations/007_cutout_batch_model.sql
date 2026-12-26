-- The image model a batch was sent to (AI_IMAGE_PROVIDER at the time), to poll it there.
ALTER TABLE cutout_batches ADD COLUMN model TEXT NOT NULL DEFAULT 'gemini';
