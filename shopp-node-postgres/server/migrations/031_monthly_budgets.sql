CREATE TABLE IF NOT EXISTS shopping_monthly_budgets (
  owner_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  cents BIGINT CHECK (cents BETWEEN 1 AND 9007199254740991),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, currency)
);
