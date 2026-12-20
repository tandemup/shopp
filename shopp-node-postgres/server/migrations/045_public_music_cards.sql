CREATE TABLE public_music_cards (
  id UUID PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  collection TEXT NOT NULL CHECK (collection IN ('playlist','classical')),
  source_key TEXT NOT NULL,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (owner_id, collection, source_key)
);
