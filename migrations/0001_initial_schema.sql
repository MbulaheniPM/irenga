CREATE TABLE businesses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE clients (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_id, id)
);
CREATE UNIQUE INDEX clients_business_email
  ON clients(business_id, email COLLATE NOCASE)
  WHERE email != '';
CREATE INDEX clients_business_name ON clients(business_id, name);

CREATE TABLE services (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Service',
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  unit TEXT NOT NULL DEFAULT 'per item',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_id, id)
);

CREATE TABLE invoices (
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  invoice_number TEXT NOT NULL,
  client_id TEXT NOT NULL,
  issued_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Draft', 'Pending', 'Paid', 'Overdue')),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  vat_included INTEGER NOT NULL DEFAULT 0 CHECK (vat_included IN (0, 1)),
  note TEXT NOT NULL DEFAULT '',
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (business_id, invoice_number),
  FOREIGN KEY (business_id, client_id) REFERENCES clients(business_id, id) ON DELETE RESTRICT
);
CREATE INDEX invoices_business_issued ON invoices(business_id, issued_date DESC);
CREATE INDEX invoices_business_status ON invoices(business_id, status);

CREATE TABLE invoice_items (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  invoice_number TEXT NOT NULL,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  UNIQUE (business_id, invoice_number, position),
  FOREIGN KEY (business_id, invoice_number) REFERENCES invoices(business_id, invoice_number) ON DELETE CASCADE
);

CREATE TABLE invoice_sequences (
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  invoice_year INTEGER NOT NULL,
  last_value INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, invoice_year)
);
