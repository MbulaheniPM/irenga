import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../src/worker.js";

class TestD1 {
  constructor() {
    this.users = new Map();
    this.businesses = new Map();
    this.tokens = new Map();
    this.sessions = new Map();
    this.limits = new Map();
    this.clients = [];
    this.services = [];
    this.invoices = [];
    this.items = [];
  }

  prepare(sql) {
    const database = this;
    return {
      sql,
      values: [],
      bind(...values) {
        this.values = values;
        return this;
      },
      first() {
        return database.first(this.sql, this.values);
      },
      all() {
        return database.all(this.sql, this.values);
      },
      run() {
        return database.run(this.sql, this.values);
      }
    };
  }

  async batch(statements) {
    const results = [];
    for (const statement of statements) results.push(await statement.run());
    return results;
  }

  async first(sql, values) {
    sql = sql.replace(/\s+/g, " ").trim();
    if (sql.includes("FROM clients WHERE business_id = ? AND id = ?")) {
      const client = this.clients.find((item) => item.business_id === values[0] && item.id === values[1]);
      return client ? { id: client.id } : null;
    }
    if (sql.includes("FROM invoices WHERE business_id = ? AND invoice_number = ?")) {
      return this.invoices.some((item) => item.business_id === values[0] && item.invoice_number === values[1])
        ? { 1: 1 }
        : null;
    }
    if (sql.includes("INSERT INTO auth_rate_limits")) {
      const [key, window] = values;
      const previous = this.limits.get(key);
      const row = {
        request_count: previous && previous.window_started_at === window ? previous.request_count + 1 : 1,
        window_started_at: window
      };
      this.limits.set(key, row);
      return row;
    }
    if (sql.includes("FROM auth_tokens")) {
      const [tokenHash, purpose, expiresAt] = values;
      const token = this.tokens.get(tokenHash);
      return token && token.purpose === purpose && token.expires_at > expiresAt
        ? { user_id: token.user_id }
        : null;
    }
    if (sql.includes("FROM sessions JOIN users")) {
      const [tokenHash, expiresAt] = values;
      const session = this.sessions.get(tokenHash);
      const user = session && session.expires_at > expiresAt
        ? [...this.users.values()].find((item) => item.id === session.user_id)
        : null;
      const business = user && this.businesses.get(user.business_id);
      return user && user.email_verified ? {
        id: user.id,
        name: user.name,
        email: user.email,
        email_verified: user.email_verified,
        business_id: user.business_id,
        business_name: business.name,
        token_hash: tokenHash
      } : null;
    }
    if (sql.includes("JOIN businesses ON")) {
      const user = [...this.users.values()].find((item) => item.id === values[0]);
      const business = user && this.businesses.get(user.business_id);
      return user ? {
        id: user.id,
        name: user.name,
        email: user.email,
        email_verified: user.email_verified,
        business_name: business.name
      } : null;
    }
    if (sql.includes("FROM businesses WHERE id = ?")) {
      const business = this.businesses.get(values[0]);
      return business ? { name: business.name } : null;
    }
    if (sql.includes("FROM users WHERE email = ?")) {
      const user = this.users.get(String(values[0]).toLowerCase());
      if (!user || (sql.includes("email_verified = 1") && !user.email_verified)) return null;
      return user;
    }
    throw new Error(`Unexpected first() query: ${sql}`);
  }

  async all(sql, values) {
    sql = sql.replace(/\s+/g, " ").trim();
    const businessId = values[0];
    if (sql.includes("FROM clients WHERE business_id = ?")) {
      return { results: this.clients.filter((item) => item.business_id === businessId) };
    }
    if (sql.includes("FROM services WHERE business_id = ?")) {
      return { results: this.services.filter((item) => item.business_id === businessId) };
    }
    if (sql.includes("FROM invoices WHERE business_id = ?")) {
      return { results: this.invoices.filter((item) => item.business_id === businessId) };
    }
    if (sql.includes("FROM invoice_items WHERE business_id = ?")) {
      return { results: this.items.filter((item) => item.business_id === businessId) };
    }
    throw new Error(`Unexpected all() query: ${sql}`);
  }

  async run(sql, values) {
    sql = sql.replace(/\s+/g, " ").trim();
    if (sql.includes("INSERT OR IGNORE INTO clients")) {
      const [id, business_id, name, email, phone, company] = values;
      const duplicate = email && this.clients.some((item) =>
        item.business_id === business_id && item.email.toLowerCase() === email.toLowerCase());
      if (duplicate) return { meta: { changes: 0 } };
      this.clients.push({ id, business_id, name, email, phone, company });
      return { meta: { changes: 1 } };
    }
    if (sql.includes("UPDATE clients SET name = ?, email = ?, phone = ?, company = ?")) {
      const [name, email, phone, company, businessId, clientId] = values;
      const duplicate = email && this.clients.some((item) =>
        item.business_id === businessId && item.id !== clientId && item.email.toLowerCase() === email.toLowerCase());
      if (duplicate) throw new Error("UNIQUE constraint failed: clients.business_id, clients.email");
      const client = this.clients.find((item) => item.business_id === businessId && item.id === clientId);
      if (client) Object.assign(client, { name, email, phone, company });
      return { meta: { changes: client ? 1 : 0 } };
    }
    if (sql.includes("UPDATE invoices SET client_id = ?, issued_date = ?, due_date = ?")) {
      const [client_id, issued_date, due_date, total_cents, vat_included, note, businessId, invoiceNumber] = values;
      const invoice = this.invoices.find((item) =>
        item.business_id === businessId && item.invoice_number === invoiceNumber);
      if (invoice) Object.assign(invoice, { client_id, issued_date, due_date, total_cents, vat_included, note });
      return { meta: { changes: invoice ? 1 : 0 } };
    }
    if (sql.includes("DELETE FROM invoice_items WHERE business_id = ? AND invoice_number = ?")) {
      const [businessId, invoiceNumber] = values;
      const previousCount = this.items.length;
      this.items = this.items.filter((item) =>
        item.business_id !== businessId || item.invoice_number !== invoiceNumber);
      return { meta: { changes: previousCount - this.items.length } };
    }
    if (sql.includes("INSERT INTO invoice_items")) {
      const [id, business_id, invoice_number, position, name, quantity, price_cents] = values;
      this.items.push({ id, business_id, invoice_number, position, name, quantity, price_cents });
      return { meta: { changes: 1 } };
    }
    if (sql.includes("INSERT INTO businesses")) {
      const [id, name] = values;
      this.businesses.set(id, { id, name });
      return { meta: { changes: 1 } };
    }
    if (sql.includes("INSERT INTO users")) {
      const [id, business_id, name, email, password_hash, password_salt] = values;
      if (this.users.has(email)) throw new Error("UNIQUE constraint failed: users.email");
      this.users.set(email, {
        id,
        business_id,
        name,
        email,
        password_hash,
        password_salt,
        email_verified: 0
      });
      return { meta: { changes: 1 } };
    }
    if (sql.includes("DELETE FROM auth_tokens WHERE user_id = ? AND purpose = ?")) {
      const [userId, purpose] = values;
      for (const [hash, token] of this.tokens) {
        if (token.user_id === userId && token.purpose === purpose) this.tokens.delete(hash);
      }
      return { meta: { changes: 1 } };
    }
    if (sql.includes("DELETE FROM auth_tokens WHERE expires_at <= ?")) {
      const [now] = values;
      for (const [hash, token] of this.tokens) {
        if (token.expires_at <= now) this.tokens.delete(hash);
      }
      return { meta: { changes: 1 } };
    }
    if (sql.includes("INSERT INTO auth_tokens")) {
      const [token_hash, user_id, purpose, expires_at] = values;
      this.tokens.set(token_hash, { user_id, purpose, expires_at });
      return { meta: { changes: 1 } };
    }
    if (sql.includes("DELETE FROM auth_tokens WHERE token_hash = ?")) {
      const [hash, purpose] = values;
      const token = this.tokens.get(hash);
      if (token && token.purpose === purpose) this.tokens.delete(hash);
      return { meta: { changes: token && token.purpose === purpose ? 1 : 0 } };
    }
    if (sql.includes("UPDATE users SET email_verified = 1")) {
      const user = [...this.users.values()].find((item) => item.id === values[0]);
      if (user) user.email_verified = 1;
      return { meta: { changes: user ? 1 : 0 } };
    }
    if (sql.includes("DELETE FROM auth_rate_limits")) {
      const [cutoff] = values;
      for (const [key, row] of this.limits) {
        if (row.window_started_at < cutoff) this.limits.delete(key);
      }
      return { meta: { changes: 1 } };
    }
    if (sql.includes("DELETE FROM sessions WHERE expires_at <= ?")) {
      const [now] = values;
      for (const [hash, session] of this.sessions) {
        if (session.expires_at <= now) this.sessions.delete(hash);
      }
      return { meta: { changes: 1 } };
    }
    if (sql.includes("INSERT INTO sessions")) {
      const [token_hash, user_id, expires_at] = values;
      this.sessions.set(token_hash, { user_id, expires_at });
      return { meta: { changes: 1 } };
    }
    if (sql.includes("UPDATE users SET password_hash")) {
      const [password_hash, password_salt, id] = values;
      const user = [...this.users.values()].find((item) => item.id === id);
      if (user) Object.assign(user, { password_hash, password_salt });
      return { meta: { changes: user ? 1 : 0 } };
    }
    if (sql.includes("DELETE FROM sessions WHERE user_id = ?")) {
      const [userId] = values;
      for (const [hash, session] of this.sessions) {
        if (session.user_id === userId) this.sessions.delete(hash);
      }
      return { meta: { changes: 1 } };
    }
    if (sql.includes("DELETE FROM invoices WHERE business_id = ? AND invoice_number = ?")) {
      const [businessId, invoiceNumber] = values;
      const existing = this.invoices.some((invoice) =>
        invoice.business_id === businessId && invoice.invoice_number === invoiceNumber);
      this.invoices = this.invoices.filter((invoice) =>
        invoice.business_id !== businessId || invoice.invoice_number !== invoiceNumber);
      this.items = this.items.filter((item) =>
        item.business_id !== businessId || item.invoice_number !== invoiceNumber);
      return { meta: { changes: existing ? 1 : 0 } };
    }
    if (sql.includes("DELETE FROM auth_tokens WHERE user_id = ?")) {
      const [userId] = values;
      for (const [hash, token] of this.tokens) {
        if (token.user_id === userId) this.tokens.delete(hash);
      }
      return { meta: { changes: 1 } };
    }
    throw new Error(`Unexpected run() query: ${sql}`);
  }
}

function authRequest(path, body, ip = "198.51.100.12") {
  const url = `https://irenga.test${path}`;
  return new Request(url, {
    method: "POST",
    headers: {
      Origin: "https://irenga.test",
      "CF-Connecting-IP": ip,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
}

function businessRequest(path, method, cookie, body) {
  return new Request(`https://irenga.test${path}`, {
    method,
    headers: {
      Origin: "https://irenga.test",
      Cookie: cookie,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
}

async function loginDemo(db) {
  const demoBusinessId = "irenga-demo-business";
  db.businesses.set(demoBusinessId, { id: demoBusinessId, name: "irenga Demo Workspace" });
  db.users.set("demo@irenga.invalid", {
    id: "irenga-demo-user",
    business_id: demoBusinessId,
    name: "irenga Demo",
    email: "demo@irenga.invalid",
    email_verified: 1
  });
  const response = await worker.fetch(authRequest("/api/auth/login", {
    email: "irenga.demo",
    password: "DemoAccess2026"
  }), { DB: db });
  assert.equal(response.status, 200);
  return response.headers.get("Set-Cookie").split(";")[0];
}

test("signup verifies email before issuing a session and reset invalidates sessions", async () => {
  const db = new TestD1();
  const sentEmails = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    sentEmails.push({ url: String(url), ...JSON.parse(options.body) });
    return new Response("{}", { status: 200 });
  };
  const env = {
    DB: db,
    RESEND_API_KEY: "test-key",
    EMAIL_FROM: "irenga <hello@example.test>"
  };
  const pendingTasks = [];
  const ctx = { waitUntil: (promise) => pendingTasks.push(promise) };
  try {
    const signup = await worker.fetch(authRequest("/api/auth/signup", {
      name: "Test User",
      businessName: "Test Business",
      email: "test@example.test",
      password: "a secure password"
    }), env, ctx);
    assert.equal(signup.status, 202);
    await Promise.all(pendingTasks.splice(0));
    assert.equal(signup.headers.has("Set-Cookie"), false);
    assert.equal(db.users.get("test@example.test").email_verified, 0);
    assert.equal(sentEmails.length, 1);
    const verificationUrl = sentEmails[0].html.match(/href="([^"]+)"/)[1];
    const verificationToken = new URL(verificationUrl).searchParams.get("verify");

    const verified = await worker.fetch(authRequest("/api/auth/verify", { token: verificationToken }), env, ctx);
    assert.equal(verified.status, 200, await verified.clone().text());
    assert.equal(db.users.get("test@example.test").email_verified, 1);
    const sessionCookie = verified.headers.get("Set-Cookie").split(";")[0];
    assert.match(sessionCookie, /^__Host-irenga_session=/);
    const activeSession = await worker.fetch(new Request("https://irenga.test/api/auth/me", {
      headers: { Cookie: sessionCookie }
    }), env, ctx);
    const activeSessionResult = await activeSession.json();
    assert.equal(activeSessionResult.user.email, "test@example.test");
    assert.equal(activeSessionResult.user.emailVerified, true);

    const resetRequest = await worker.fetch(authRequest("/api/auth/password-reset/request", {
      email: "test@example.test"
    }), env, ctx);
    await Promise.all(pendingTasks.splice(0));
    assert.equal(resetRequest.status, 200);
    assert.equal(sentEmails.length, 2);
    const resetUrl = sentEmails[1].html.match(/href="([^"]+)"/)[1];
    const resetToken = new URL(resetUrl).searchParams.get("reset");

    const reset = await worker.fetch(authRequest("/api/auth/password-reset/confirm", {
      token: resetToken,
      password: "a different password"
    }), env, ctx);
    assert.equal(reset.status, 200);
    assert.equal(db.sessions.size, 0);
    const expiredSession = await worker.fetch(new Request("https://irenga.test/api/auth/me", {
      headers: { Cookie: sessionCookie }
    }), env, ctx);
    assert.equal((await expiredSession.json()).user, null);
    const reused = await worker.fetch(authRequest("/api/auth/password-reset/confirm", {
      token: resetToken,
      password: "another different password"
    }), env, ctx);
    assert.equal(reused.status, 400);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("signup remains disabled without email delivery and limits repeated attempts", async () => {
  const db = new TestD1();
  const env = { DB: db };
  let response;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    response = await worker.fetch(authRequest("/api/auth/signup", {
      name: "Test User",
      businessName: "Test Business",
      email: `test${attempt}@example.test`,
      password: "a secure password"
    }), env);
    assert.equal(response.status, 503);
  }
  response = await worker.fetch(authRequest("/api/auth/signup", {
    name: "Test User",
    businessName: "Test Business",
    email: "ninth@example.test",
    password: "a secure password"
  }), env);
  assert.equal(response.status, 429);
  assert.equal(db.users.size, 0);
});

test("shared demo login is available without email and reads only its own workspace data", async () => {
  const db = new TestD1();
  const demoBusinessId = "irenga-demo-business";
  db.businesses.set(demoBusinessId, { id: demoBusinessId, name: "irenga Demo Workspace" });
  db.users.set("demo@irenga.invalid", {
    id: "irenga-demo-user",
    business_id: demoBusinessId,
    name: "irenga Demo",
    email: "demo@irenga.invalid",
    email_verified: 1
  });
  db.clients.push(
    { id: "demo-client", business_id: demoBusinessId, name: "Sample Customer" },
    { id: "private-client", business_id: "another-business", name: "Private Customer" }
  );

  const login = await worker.fetch(authRequest("/api/auth/login", {
    email: "irenga.demo",
    password: "DemoAccess2026"
  }), { DB: db });
  assert.equal(login.status, 200, await login.clone().text());
  const result = await login.json();
  assert.equal(result.user.id, "irenga-demo-user");
  assert.equal(result.user.isDemo, true);
  assert.equal(result.user.emailVerified, true);
  const sessionCookie = login.headers.get("Set-Cookie").split(";")[0];

  const activeSession = await worker.fetch(new Request("https://irenga.test/api/auth/me", {
    headers: { Cookie: sessionCookie }
  }), { DB: db });
  assert.equal((await activeSession.json()).user.isDemo, true);

  const dataResponse = await worker.fetch(new Request("https://irenga.test/api/data", {
    headers: { Cookie: sessionCookie }
  }), { DB: db });
  const workspaceData = await dataResponse.json();
  assert.equal(workspaceData.clients.length, 1);
  assert.equal(workspaceData.clients[0].name, "Sample Customer");

  const wrongPassword = await worker.fetch(authRequest("/api/auth/login", {
    email: "irenga.demo",
    password: "not-the-demo-password"
  }), { DB: db });
  assert.equal(wrongPassword.status, 401);
});

test("customers can be edited only within the signed-in business", async () => {
  const db = new TestD1();
  const cookie = await loginDemo(db);
  db.clients.push(
    { id: "client-1", business_id: "irenga-demo-business", name: "Before", email: "old@example.test", phone: "", company: "" },
    { id: "client-duplicate", business_id: "irenga-demo-business", name: "Existing", email: "existing@example.test", phone: "", company: "" },
    { id: "client-2", business_id: "another-business", name: "Private", email: "private@example.test", phone: "", company: "" }
  );
  const update = await worker.fetch(businessRequest("/api/clients/client-1", "PATCH", cookie, {
    name: "Updated Customer",
    email: "updated@example.test",
    phone: "+27 11 123 4567",
    company: "Updated Company"
  }), { DB: db });
  assert.equal(update.status, 200, await update.clone().text());
  assert.deepEqual(db.clients[0], {
    id: "client-1",
    business_id: "irenga-demo-business",
    name: "Updated Customer",
    email: "updated@example.test",
    phone: "+27 11 123 4567",
    company: "Updated Company"
  });
  const invalid = await worker.fetch(businessRequest("/api/clients/client-1", "PATCH", cookie, {
    name: "Updated Customer",
    email: "not-an-email",
    phone: "",
    company: ""
  }), { DB: db });
  assert.equal(invalid.status, 400);
  const duplicateEmail = await worker.fetch(businessRequest("/api/clients/client-1", "PATCH", cookie, {
    name: "Updated Customer",
    email: "existing@example.test",
    phone: "",
    company: ""
  }), { DB: db });
  assert.equal(duplicateEmail.status, 409);
  const otherBusiness = await worker.fetch(businessRequest("/api/clients/client-2", "PATCH", cookie, {
    name: "Private",
    email: "private@example.test",
    phone: "",
    company: ""
  }), { DB: db });
  assert.equal(otherBusiness.status, 404);
  assert.equal(db.clients[2].name, "Private");
});

test("new customers can be created through the invoice client picker endpoint", async () => {
  const db = new TestD1();
  const cookie = await loginDemo(db);
  const response = await worker.fetch(businessRequest("/api/clients", "POST", cookie, {
    name: "Quick Add Customer",
    email: "quick@example.test",
    phone: "",
    company: ""
  }), { DB: db });
  assert.equal(response.status, 201, await response.clone().text());
  const result = await response.json();
  assert.ok(result.id);
  assert.equal(db.clients[0].name, "Quick Add Customer");
});

test("invoices can be edited without changing their number or payment status", async () => {
  const db = new TestD1();
  const cookie = await loginDemo(db);
  db.clients.push(
    { id: "client-1", business_id: "irenga-demo-business", name: "Customer", email: "", phone: "", company: "" },
    { id: "private-client", business_id: "another-business", name: "Private", email: "", phone: "", company: "" }
  );
  db.invoices.push({
    business_id: "irenga-demo-business",
    invoice_number: "INV-2026-001",
    client_id: "client-1",
    issued_date: "2026-01-01",
    due_date: "2026-01-15",
    status: "Paid",
    total_cents: 10000,
    vat_included: 0,
    note: "",
    paid_at: "2026-01-10"
  }, {
    business_id: "another-business",
    invoice_number: "INV-2025-999",
    client_id: "private-client",
    issued_date: "2026-01-01",
    due_date: "2026-01-15",
    status: "Pending",
    total_cents: 5000,
    vat_included: 0,
    note: "",
    paid_at: null
  });
  db.items.push({
    id: "old-item",
    business_id: "irenga-demo-business",
    invoice_number: "INV-2026-001",
    position: 0,
    name: "Old item",
    quantity: 1,
    price_cents: 10000
  });
  const response = await worker.fetch(businessRequest("/api/invoices/INV-2026-001", "PATCH", cookie, {
    clientId: "client-1",
    issued: "2026-02-01",
    due: "2026-02-14",
    items: [{ name: "Updated work", qty: 2, price: 100 }],
    vat: true,
    note: "Updated terms"
  }), { DB: db });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal((await response.json()).id, "INV-2026-001");
  assert.equal(db.invoices[0].total_cents, 23000);
  assert.equal(db.invoices[0].status, "Paid");
  assert.equal(db.invoices[0].paid_at, "2026-01-10");
  assert.deepEqual(db.items.map(({ name, quantity, price_cents }) => ({ name, quantity, price_cents })), [
    { name: "Updated work", quantity: 2, price_cents: 10000 }
  ]);
  const invalidClient = await worker.fetch(businessRequest("/api/invoices/INV-2026-001", "PATCH", cookie, {
    clientId: "private-client",
    issued: "2026-02-01",
    due: "2026-02-14",
    items: [{ name: "Updated work", qty: 1, price: 100 }],
    vat: false
  }), { DB: db });
  assert.equal(invalidClient.status, 400);
  const otherBusinessInvoice = await worker.fetch(businessRequest("/api/invoices/INV-2025-999", "PATCH", cookie, {
    clientId: "client-1",
    issued: "2026-02-01",
    due: "2026-02-14",
    items: [{ name: "Updated work", qty: 1, price: 100 }],
    vat: false
  }), { DB: db });
  assert.equal(otherBusinessInvoice.status, 404);
  assert.equal(db.invoices[1].total_cents, 5000);
});

test("invoice deletion removes its line items and cannot affect another business", async () => {
  const db = new TestD1();
  const demoBusinessId = "irenga-demo-business";
  db.businesses.set(demoBusinessId, { id: demoBusinessId, name: "irenga Demo Workspace" });
  db.users.set("demo@irenga.invalid", {
    id: "irenga-demo-user",
    business_id: demoBusinessId,
    name: "irenga Demo",
    email: "demo@irenga.invalid",
    email_verified: 1
  });
  db.invoices.push(
    { business_id: demoBusinessId, invoice_number: "INV-2026-001" },
    { business_id: "another-business", invoice_number: "INV-2026-001" }
  );
  db.items.push(
    { business_id: demoBusinessId, invoice_number: "INV-2026-001", name: "Demo item" },
    { business_id: "another-business", invoice_number: "INV-2026-001", name: "Private item" }
  );

  const login = await worker.fetch(authRequest("/api/auth/login", {
    email: "irenga.demo",
    password: "DemoAccess2026"
  }), { DB: db });
  const sessionCookie = login.headers.get("Set-Cookie").split(";")[0];
  const deleteRequest = () => new Request("https://irenga.test/api/invoices/INV-2026-001", {
    method: "DELETE",
    headers: {
      Origin: "https://irenga.test",
      Cookie: sessionCookie
    }
  });

  const response = await worker.fetch(deleteRequest(), { DB: db });
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(db.invoices, [{ business_id: "another-business", invoice_number: "INV-2026-001" }]);
  assert.deepEqual(db.items, [{ business_id: "another-business", invoice_number: "INV-2026-001", name: "Private item" }]);

  const missing = await worker.fetch(deleteRequest(), { DB: db });
  assert.equal(missing.status, 404);
  assert.equal(db.invoices.length, 1);
});

test("public config enables account creation only when email delivery is configured", async () => {
  const request = new Request("https://irenga.test/api/config");
  const disabled = await worker.fetch(request, { DB: new TestD1() });
  assert.deepEqual(await disabled.json(), { emailAuthEnabled: false });

  const enabled = await worker.fetch(request, {
    DB: new TestD1(),
    RESEND_API_KEY: "test-key",
    EMAIL_FROM: "irenga <hello@example.test>"
  });
  assert.deepEqual(await enabled.json(), { emailAuthEnabled: true });
});
