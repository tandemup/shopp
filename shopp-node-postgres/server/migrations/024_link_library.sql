CREATE TABLE IF NOT EXISTS link_libraries (
  owner_id TEXT PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  revision BIGINT NOT NULL CHECK (revision > 0),
  document JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS link_library_imports (
  owner_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  document JSONB NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (owner_id, digest)
);
