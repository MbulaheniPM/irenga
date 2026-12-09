ALTER TABLE users
  ADD COLUMN owner_login_allowed INTEGER NOT NULL DEFAULT 0 CHECK (owner_login_allowed IN (0, 1));

CREATE TABLE owner_setup_claims (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  claim_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
