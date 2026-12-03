-- Store each document's full original text so it can be viewed and edited later
-- (chunks overlap, so the original can't be rebuilt exactly from them).

ALTER TABLE documents ADD COLUMN IF NOT EXISTS content TEXT;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
