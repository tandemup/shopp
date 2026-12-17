CREATE TABLE shopping_items_import (
  owner_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL,
  import_key TEXT NOT NULL,
  payload JSONB NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (owner_id, import_key)
);
