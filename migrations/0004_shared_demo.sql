INSERT OR IGNORE INTO businesses (id, name)
VALUES ('irenga-demo-business', 'irenga Demo Workspace');

INSERT OR IGNORE INTO users (id, business_id, name, email, password_hash, password_salt, email_verified)
VALUES (
  'irenga-demo-user',
  'irenga-demo-business',
  'irenga Demo',
  'demo@irenga.invalid',
  '',
  '',
  1
);

INSERT OR IGNORE INTO clients (id, business_id, name, email, phone, company)
VALUES
  ('demo-client-001', 'irenga-demo-business', 'Nala Creative', 'nala@example.invalid', '+27 11 555 0101', 'Nala Creative'),
  ('demo-client-002', 'irenga-demo-business', 'Sage Street Cafe', 'sage@example.invalid', '+27 21 555 0102', 'Sage Street Cafe'),
  ('demo-client-003', 'irenga-demo-business', 'Moya Media Studio', 'moya@example.invalid', '+27 31 555 0103', 'Moya Media Studio');

INSERT OR IGNORE INTO services (id, business_id, name, description, category, price_cents, unit)
VALUES
  ('demo-service-001', 'irenga-demo-business', 'Brand identity package', 'Logo and brand starter assets', 'Design', 850000, 'per project'),
  ('demo-service-002', 'irenga-demo-business', 'Monthly bookkeeping', 'Monthly accounts and reporting', 'Finance', 420000, 'per month'),
  ('demo-service-003', 'irenga-demo-business', 'Website refresh', 'Small business website updates', 'Web', 640000, 'per project');

INSERT OR IGNORE INTO invoices
  (business_id, invoice_number, client_id, issued_date, due_date, status, total_cents, vat_included, note, paid_at)
VALUES
  ('irenga-demo-business', 'DEMO-001', 'demo-client-001', date('now', '-45 days'), date('now', '-30 days'), 'Paid', 977500, 1, 'Brand identity project', datetime('now', '-32 days')),
  ('irenga-demo-business', 'DEMO-002', 'demo-client-002', date('now', '-20 days'), date('now', '-5 days'), 'Paid', 483000, 1, 'Monthly bookkeeping', datetime('now', '-4 days')),
  ('irenga-demo-business', 'DEMO-003', 'demo-client-003', date('now', '-8 days'), date('now', '-1 day'), 'Overdue', 736000, 1, 'Website refresh', NULL),
  ('irenga-demo-business', 'DEMO-004', 'demo-client-001', date('now', '-2 days'), date('now', '+12 days'), 'Pending', 420000, 0, 'Monthly support', NULL);

INSERT OR IGNORE INTO invoice_items (id, business_id, invoice_number, position, name, quantity, price_cents)
VALUES
  ('demo-item-001', 'irenga-demo-business', 'DEMO-001', 0, 'Brand identity package', 1, 850000),
  ('demo-item-002', 'irenga-demo-business', 'DEMO-002', 0, 'Monthly bookkeeping', 1, 420000),
  ('demo-item-003', 'irenga-demo-business', 'DEMO-003', 0, 'Website refresh', 1, 640000),
  ('demo-item-004', 'irenga-demo-business', 'DEMO-004', 0, 'Monthly support', 1, 420000);
