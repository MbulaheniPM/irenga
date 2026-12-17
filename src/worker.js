const SESSION_COOKIE = "__Host-irenga_session";
const SESSION_LIFETIME = 60 * 60 * 24 * 30;
const PASSWORD_ITERATIONS = 310_000;
const AUTH_TOKEN_LIFETIME = 60 * 60 * 24;
const PASSWORD_RESET_LIFETIME = 60 * 60;
// Public credentials for the isolated demo workspace only.
const DEMO_USERNAME = "irenga.demo";
const DEMO_PASSWORD = "DemoAccess2026";
const DEMO_EMAIL = "demo@irenga.invalid";
const DEMO_USER_ID = "irenga-demo-user";
const encoder = new TextEncoder();

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers
    }
  });
}

function fail(message, status = 400, headers = {}) {
  return json({ error: message }, status, headers);
}

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(value) {
  return new Uint8Array(value.match(/.{2}/g).map((part) => parseInt(part, 16)));
}

async function digest(value) {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}

async function derivePassword(password, salt) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2",
    salt: hexToBytes(salt),
    iterations: PASSWORD_ITERATIONS,
    hash: "SHA-256"
  }, key, 256);
  return bytesToHex(new Uint8Array(bits));
}

function constantTimeEqual(left, right) {
  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return difference === 0;
}

function cookieValue(request, name) {
  const cookies = request.headers.get("Cookie") || "";
  const match = cookies.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? match.slice(name.length + 1) : "";
}

function sessionCookie(token, maxAge = SESSION_LIFETIME) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

async function createSession(db, userId) {
  const random = crypto.getRandomValues(new Uint8Array(32));
  const token = bytesToHex(random);
  const tokenHash = await digest(token);
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + SESSION_LIFETIME;
  await db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now).run();
  await db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(tokenHash, userId, expiresAt).run();
  return token;
}

async function authRateLimit(db, scope, value, limit, windowSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const windowStartedAt = Math.floor(now / windowSeconds) * windowSeconds;
  const keyHash = await digest(`${scope}\u0000${value}`);
  const row = await db.prepare(`
    INSERT INTO auth_rate_limits (key_hash, window_started_at, request_count)
    VALUES (?, ?, 1)
    ON CONFLICT(key_hash) DO UPDATE SET
      window_started_at = excluded.window_started_at,
      request_count = CASE
        WHEN auth_rate_limits.window_started_at = excluded.window_started_at
          THEN auth_rate_limits.request_count + 1
        ELSE 1
      END
    RETURNING request_count, window_started_at
  `).bind(keyHash, windowStartedAt).first();
  if (now % 3600 < 60) {
    await db.prepare("DELETE FROM auth_rate_limits WHERE window_started_at < ?")
      .bind(now - 86400).run();
  }
  if (row.request_count <= limit) return null;
  return Math.max(1, row.window_started_at + windowSeconds - now);
}

async function createAuthToken(db, userId, purpose, lifetime) {
  const token = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await digest(token);
  const now = Math.floor(Date.now() / 1000);
  await db.batch([
    db.prepare("DELETE FROM auth_tokens WHERE user_id = ? AND purpose = ?").bind(userId, purpose),
    db.prepare("DELETE FROM auth_tokens WHERE expires_at <= ?").bind(now),
    db.prepare("INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at) VALUES (?, ?, ?, ?)")
      .bind(tokenHash, userId, purpose, now + lifetime)
  ]);
  return token;
}

async function consumeAuthToken(db, token, purpose) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
  const tokenHash = await digest(token);
  const now = Math.floor(Date.now() / 1000);
  const row = await db.prepare(`
    SELECT user_id FROM auth_tokens
    WHERE token_hash = ? AND purpose = ? AND expires_at > ?
  `).bind(tokenHash, purpose, now).first();
  if (!row) return null;
  const result = await db.prepare(`
    DELETE FROM auth_tokens
    WHERE token_hash = ? AND purpose = ? AND expires_at > ?
  `).bind(tokenHash, purpose, now).run();
  return result.meta.changes ? row.user_id : null;
}

function emailIsConfigured(env) {
  return typeof env.RESEND_API_KEY === "string" && env.RESEND_API_KEY.length > 0
    && typeof env.EMAIL_FROM === "string" && env.EMAIL_FROM.length > 0;
}

async function sendAuthEmail(env, recipient, purpose, token, origin) {
  const link = new URL("/", origin);
  const isVerification = purpose === "verify-email";
  link.searchParams.set(isVerification ? "verify" : "reset", token);
  const action = isVerification ? "Verify your email address" : "Reset your password";
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [recipient],
      subject: isVerification ? "Verify your irenga account" : "Reset your irenga password",
      html: `<p>${action} for your irenga account:</p><p><a href="${link.toString()}">${action}</a></p><p>This link expires in ${isVerification ? "24 hours" : "1 hour"}. If you did not request this, you can ignore this email.</p>`
    }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) {
    throw new Error(`Resend rejected the email with status ${response.status}.`);
  }
}

function scheduleAuthEmail(ctx, env, recipient, purpose, token, origin) {
  ctx.waitUntil(sendAuthEmail(env, recipient, purpose, token, origin).catch((error) => {
    console.error("Authentication email delivery failed", {
      purpose,
      message: String(error.message)
    });
  }));
}

function rateLimitResponse(retryAfter) {
  return fail("Too many authentication attempts. Please wait before trying again.", 429, {
    "Retry-After": String(retryAfter)
  });
}

async function authContext(request, db) {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await digest(token);
  const row = await db.prepare(`
    SELECT users.id, users.name, users.email, users.email_verified, users.business_id, businesses.name AS business_name,
           sessions.token_hash
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    JOIN businesses ON businesses.id = users.business_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
      AND users.email_verified = 1
  `).bind(tokenHash, Math.floor(Date.now() / 1000)).first();
  return row || null;
}

function publicUser(context) {
  return {
    id: context.id,
    name: context.name,
    email: context.email,
    emailVerified: Boolean(context.email_verified),
    businessName: context.business_name,
    isDemo: context.id === DEMO_USER_ID
  };
}

async function readJson(request) {
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > 1_000_000) return { error: "Request body is too large." };
  const text = await request.text();
  if (text.length > 1_000_000) return { error: "Request body is too large." };
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { error: "Request body must be valid JSON." };
  }
}

function validEmail(value) {
  return typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validText(value, maxLength, required = false) {
  return typeof value === "string" && value.length <= maxLength && (!required || value.trim().length > 0);
}

function normalizeClient(body) {
  return {
    name: body.name.trim(),
    email: (body.email || "").trim().toLowerCase(),
    phone: (body.phone || "").trim(),
    company: (body.company || "").trim()
  };
}

function validClient(body) {
  return body && validText(body.name, 120, true)
    && validText(body.email || "", 254)
    && (!(body.email || "").trim() || validEmail(body.email.trim()))
    && validText(body.phone || "", 40)
    && validText(body.company || "", 120);
}

async function signup(request, env, ctx) {
  const db = env.DB;
  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);
  const body = parsed.value;
  if (!body || !validText(body.name, 100, true) || !validText(body.businessName, 120, true)
      || !validEmail(body.email) || typeof body.password !== "string" || body.password.length < 12 || body.password.length > 256) {
    return fail("Add your name, business name, a valid email address, and a password of at least 12 characters.");
  }
  if (!emailIsConfigured(env)) return fail("Email signup is not configured yet. Use the shared demo login.", 503);
  const email = body.email.trim().toLowerCase();
  const retryAfter = await authRateLimit(db, "signup-email", email, 5, 3600);
  if (retryAfter) return rateLimitResponse(retryAfter);
  const userId = crypto.randomUUID();
  const businessId = crypto.randomUUID();
  const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  const passwordHash = await derivePassword(body.password, salt);
  let user;
  try {
    await db.batch([
      db.prepare("INSERT INTO businesses (id, name) VALUES (?, ?)").bind(businessId, body.businessName.trim()),
      db.prepare("INSERT INTO users (id, business_id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(userId, businessId, body.name.trim(), email, passwordHash, salt)
    ]);
    user = { id: userId, email, email_verified: 0 };
  } catch (error) {
    if (!String(error.message).toLowerCase().includes("users.email")) throw error;
    user = await db.prepare("SELECT id, email, email_verified FROM users WHERE email = ?").bind(email).first();
    if (!user) throw error;
  }
  if (!user.email_verified) {
    const token = await createAuthToken(db, user.id, "verify-email", AUTH_TOKEN_LIFETIME);
    scheduleAuthEmail(ctx, env, email, "verify-email", token, request.url);
  }
  return json({ message: "If an account can be created for this email, a verification link will be sent." }, 202);
}

async function login(request, db) {
  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);
  const body = parsed.value;
  if (!body || typeof body.email !== "string" || typeof body.password !== "string" || body.password.length > 256) {
    return fail("Enter a username or email address and password.");
  }
  const identifier = body.email.trim();
  if (identifier.toLowerCase() === DEMO_USERNAME.toLowerCase()) {
    if (!constantTimeEqual(body.password, DEMO_PASSWORD)) return fail("Username or password is incorrect.", 401);
    const user = await db.prepare(`
      SELECT id, name, email, business_id, email_verified
      FROM users WHERE email = ?
    `).bind(DEMO_EMAIL).first();
    if (!user || user.id !== DEMO_USER_ID) return fail("The demo workspace is not available.", 503);
    const token = await createSession(db, user.id);
    const business = await db.prepare("SELECT name FROM businesses WHERE id = ?").bind(user.business_id).first();
    return json({
      user: publicUser({ ...user, business_name: business.name })
    }, 200, { "Set-Cookie": sessionCookie(token) });
  }
  if (!validEmail(identifier)) return fail("Username or password is incorrect.", 401);
  const email = identifier.toLowerCase();
  const retryAfter = await authRateLimit(db, "login-email", email, 8, 900);
  if (retryAfter) return rateLimitResponse(retryAfter);
  const user = await db.prepare("SELECT id, name, email, business_id, password_hash, password_salt, email_verified FROM users WHERE email = ?")
    .bind(email).first();
  const salt = user ? user.password_salt : "00000000000000000000000000000000";
  const candidate = await derivePassword(body.password, salt);
  if (!user || !constantTimeEqual(candidate, user.password_hash)) return fail("Email or password is incorrect.", 401);
  if (!user.email_verified) return fail("Verify your email address before signing in. You can resend the verification link.", 403);
  const token = await createSession(db, user.id);
  const business = await db.prepare("SELECT name FROM businesses WHERE id = ?").bind(user.business_id).first();
  return json({
    user: publicUser({ ...user, business_name: business.name })
  }, 200, { "Set-Cookie": sessionCookie(token) });
}

async function resendVerification(request, env, ctx) {
  const db = env.DB;
  if (!emailIsConfigured(env)) return fail("Email delivery is not configured. Please try again later.", 503);
  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);
  const email = parsed.value && typeof parsed.value.email === "string" ? parsed.value.email.trim().toLowerCase() : "";
  if (validEmail(email)) {
    const retryAfter = await authRateLimit(db, "verification-email", email, 3, 3600);
    if (retryAfter) return rateLimitResponse(retryAfter);
    const user = await db.prepare("SELECT id, email_verified FROM users WHERE email = ?").bind(email).first();
    if (user && !user.email_verified) {
      const token = await createAuthToken(db, user.id, "verify-email", AUTH_TOKEN_LIFETIME);
      scheduleAuthEmail(ctx, env, email, "verify-email", token, request.url);
    }
  }
  return json({ message: "If an unverified account uses that email, a verification link will be sent." });
}

async function verifyEmail(request, env) {
  const db = env.DB;
  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);
  const userId = await consumeAuthToken(db, parsed.value && parsed.value.token, "verify-email");
  if (!userId) return fail("This verification link is invalid or has expired.", 400);
  await db.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").bind(userId).run();
  const token = await createSession(db, userId);
  const user = await db.prepare(`
    SELECT users.id, users.name, users.email, users.email_verified, businesses.name AS business_name
    FROM users JOIN businesses ON businesses.id = users.business_id
    WHERE users.id = ?
  `).bind(userId).first();
  if (!user) return fail("The account for this link no longer exists.", 400);
  return json({ user: publicUser(user) }, 200, { "Set-Cookie": sessionCookie(token) });
}

async function requestPasswordReset(request, env, ctx) {
  const db = env.DB;
  if (!emailIsConfigured(env)) return fail("Email delivery is not configured. Please try again later.", 503);
  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);
  const email = parsed.value && typeof parsed.value.email === "string" ? parsed.value.email.trim().toLowerCase() : "";
  if (validEmail(email)) {
    const retryAfter = await authRateLimit(db, "password-reset-email", email, 3, 3600);
    if (retryAfter) return rateLimitResponse(retryAfter);
    const user = await db.prepare("SELECT id FROM users WHERE email = ? AND email_verified = 1").bind(email).first();
    if (user) {
      const token = await createAuthToken(db, user.id, "password-reset", PASSWORD_RESET_LIFETIME);
      scheduleAuthEmail(ctx, env, email, "password-reset", token, request.url);
    }
  }
  return json({ message: "If a verified account uses that email, a password reset link will be sent." });
}

async function resetPassword(request, env) {
  const db = env.DB;
  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);
  const body = parsed.value;
  if (!body || typeof body.password !== "string" || body.password.length < 12 || body.password.length > 256) {
    return fail("Choose a password between 12 and 256 characters.");
  }
  const tokenUserId = await consumeAuthToken(db, body.token, "password-reset");
  if (!tokenUserId) return fail("This password reset link is invalid or has expired.", 400);
  const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  const passwordHash = await derivePassword(body.password, salt);
  await db.batch([
    db.prepare("UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?")
      .bind(passwordHash, salt, tokenUserId),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(tokenUserId),
    db.prepare("DELETE FROM auth_tokens WHERE user_id = ?").bind(tokenUserId)
  ]);
  return json({ passwordReset: true });
}

async function appData(db, businessId) {
  const [clientsResult, servicesResult, invoicesResult, itemsResult] = await Promise.all([
    db.prepare("SELECT id, name, email, phone, company FROM clients WHERE business_id = ? ORDER BY name COLLATE NOCASE")
      .bind(businessId).all(),
    db.prepare("SELECT id, name, description, category, price_cents, unit FROM services WHERE business_id = ? ORDER BY name COLLATE NOCASE")
      .bind(businessId).all(),
    db.prepare("SELECT invoice_number, client_id, issued_date, due_date, status, total_cents, vat_included, note, paid_at FROM invoices WHERE business_id = ? ORDER BY issued_date DESC, invoice_number DESC")
      .bind(businessId).all(),
    db.prepare("SELECT invoice_number, name, quantity, price_cents FROM invoice_items WHERE business_id = ? ORDER BY invoice_number, position")
      .bind(businessId).all()
  ]);
  const itemsByInvoice = new Map();
  for (const row of itemsResult.results) {
    const items = itemsByInvoice.get(row.invoice_number) || [];
    items.push({ name: row.name, qty: row.quantity, price: row.price_cents / 100 });
    itemsByInvoice.set(row.invoice_number, items);
  }
  return {
    clients: clientsResult.results,
    services: servicesResult.results.map((service) => ({
      id: service.id,
      name: service.name,
      description: service.description,
      category: service.category,
      price: service.price_cents / 100,
      unit: service.unit
    })),
    invoices: invoicesResult.results.map((invoice) => ({
      id: invoice.invoice_number,
      clientId: invoice.client_id,
      issued: invoice.issued_date,
      due: invoice.due_date,
      status: invoice.status,
      total: invoice.total_cents / 100,
      vat: Boolean(invoice.vat_included),
      paidAt: invoice.paid_at,
      note: invoice.note,
      items: itemsByInvoice.get(invoice.invoice_number) || []
    }))
  };
}

async function createClient(request, db, businessId) {
  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);
  if (!validClient(parsed.value)) return fail("Check the customer name, email, phone, and company fields.");
  const client = normalizeClient(parsed.value);
  const clientId = crypto.randomUUID();
  const result = await db.prepare(`
    INSERT OR IGNORE INTO clients (id, business_id, name, email, phone, company)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(clientId, businessId, client.name, client.email, client.phone, client.company).run();
  if (!result.meta.changes) return fail("A customer with that email already exists.", 409);
  return json({ id: clientId, imported: 1 }, 201);
}

async function updateClient(request, db, businessId, clientId) {
  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);
  if (!validClient(parsed.value)) return fail("Check the customer name, email, phone, and company fields.");
  const client = normalizeClient(parsed.value);
  try {
    const result = await db.prepare(`
      UPDATE clients
      SET name = ?, email = ?, phone = ?, company = ?
      WHERE business_id = ? AND id = ?
    `).bind(client.name, client.email, client.phone, client.company, businessId, clientId).run();
    if (!result.meta.changes) return fail("Customer not found.", 404);
    return json({ updated: true });
  } catch (error) {
    if (String(error.message).toLowerCase().includes("clients.business_id")) {
      return fail("A customer with that email already exists.", 409);
    }
    throw error;
  }
}

async function importClients(request, db, businessId) {
  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);
  if (!parsed.value || !Array.isArray(parsed.value.clients) || parsed.value.clients.length > 500) {
    return fail("Import between 1 and 500 customers at a time.");
  }
  if (parsed.value.clients.some((client) => !validClient(client))) {
    return fail("One or more customer records are invalid. Check the name, email, phone, and company fields.");
  }
  if (!parsed.value.clients.length) return json({ imported: 0, skipped: 0 });
  const statements = parsed.value.clients.map((value) => {
    const client = normalizeClient(value);
    return db.prepare(`
      INSERT OR IGNORE INTO clients (id, business_id, name, email, phone, company)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(crypto.randomUUID(), businessId, client.name, client.email, client.phone, client.company);
  });
  const results = await db.batch(statements);
  const imported = results.reduce((sum, result) => sum + result.meta.changes, 0);
  return json({ imported, skipped: results.length - imported });
}

async function removeClient(db, businessId, clientId) {
  const invoice = await db.prepare("SELECT 1 FROM invoices WHERE business_id = ? AND client_id = ? LIMIT 1")
    .bind(businessId, clientId).first();
  if (invoice) return fail("This customer is linked to an invoice, so they can’t be removed.", 409);
  const result = await db.prepare("DELETE FROM clients WHERE business_id = ? AND id = ?")
    .bind(businessId, clientId).run();
  if (!result.meta.changes) return fail("Customer not found.", 404);
  return json({ deleted: true });
}

async function createService(request, db, businessId) {
  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);
  const body = parsed.value;
  if (!body || !validText(body.name, 120, true) || !validText(body.description || "", 500)
      || !validText(body.category || "Service", 60, true) || !validText(body.unit || "per item", 40, true)
      || !Number.isFinite(body.price) || body.price < 0 || body.price > 1_000_000_000) {
    return fail("Check the service name, description, category, unit, and price.");
  }
  await db.prepare(`
    INSERT INTO services (id, business_id, name, description, category, price_cents, unit)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(crypto.randomUUID(), businessId, body.name.trim(), (body.description || "").trim(),
    (body.category || "Service").trim(), Math.round(body.price * 100), (body.unit || "per item").trim()).run();
  return json({ created: true }, 201);
}

async function createInvoice(request, db, businessId) {
  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);
  const body = parsed.value;
  if (!body || typeof body.clientId !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.issued)
      || !/^\d{4}-\d{2}-\d{2}$/.test(body.due) || body.due < body.issued
      || !["Pending", "Draft"].includes(body.status) || !Array.isArray(body.items)
      || body.items.length < 1 || body.items.length > 50
      || body.items.some((item) => !item || !validText(item.name, 160, true)
        || !Number.isInteger(item.qty) || item.qty < 1 || item.qty > 100_000
        || !Number.isFinite(item.price) || item.price < 0 || item.price > 1_000_000_000)
      || (body.note !== undefined && !validText(body.note, 2000))) {
    return fail("Check the invoice dates, customer, and line items.");
  }
  const client = await db.prepare("SELECT id FROM clients WHERE business_id = ? AND id = ?")
    .bind(businessId, body.clientId).first();
  if (!client) return fail("Choose a customer in your account.", 400);
  const year = Number(body.issued.slice(0, 4));
  const sequence = await db.prepare(`
    INSERT INTO invoice_sequences (business_id, invoice_year, last_value) VALUES (?, ?, 1)
    ON CONFLICT (business_id, invoice_year) DO UPDATE SET last_value = last_value + 1
    RETURNING last_value
  `).bind(businessId, year).first();
  const invoiceNumber = `INV-${year}-${String(sequence.last_value).padStart(3, "0")}`;
  const vat = body.vat === true;
  const subtotalCents = body.items.reduce((sum, item) => sum + Math.round(item.price * 100) * item.qty, 0);
  const totalCents = subtotalCents + (vat ? Math.round(subtotalCents * 0.15) : 0);
  const statements = [
    db.prepare(`
      INSERT INTO invoices
        (business_id, invoice_number, client_id, issued_date, due_date, status, total_cents, vat_included, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(businessId, invoiceNumber, body.clientId, body.issued, body.due, body.status, totalCents, Number(vat), (body.note || "").trim()),
    ...body.items.map((item, position) => db.prepare(`
      INSERT INTO invoice_items (id, business_id, invoice_number, position, name, quantity, price_cents)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(crypto.randomUUID(), businessId, invoiceNumber, position, item.name.trim(), item.qty, Math.round(item.price * 100)))
  ];
  await db.batch(statements);
  return json({ id: invoiceNumber }, 201);
}

async function updateInvoice(request, db, businessId, invoiceNumber) {
  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);
  const body = parsed.value;
  if (!body || typeof body.clientId !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.issued)
      || !/^\d{4}-\d{2}-\d{2}$/.test(body.due) || body.due < body.issued
      || !Array.isArray(body.items) || body.items.length < 1 || body.items.length > 50
      || body.items.some((item) => !item || !validText(item.name, 160, true)
        || !Number.isInteger(item.qty) || item.qty < 1 || item.qty > 100_000
        || !Number.isFinite(item.price) || item.price < 0 || item.price > 1_000_000_000)
      || (body.note !== undefined && !validText(body.note, 2000))) {
    return fail("Check the invoice dates, customer, and line items.");
  }
  const client = await db.prepare("SELECT id FROM clients WHERE business_id = ? AND id = ?")
    .bind(businessId, body.clientId).first();
  if (!client) return fail("Choose a customer in your account.", 400);
  const invoice = await db.prepare("SELECT 1 FROM invoices WHERE business_id = ? AND invoice_number = ?")
    .bind(businessId, invoiceNumber).first();
  if (!invoice) return fail("Invoice not found.", 404);
  const subtotalCents = body.items.reduce((sum, item) => sum + Math.round(item.price * 100) * item.qty, 0);
  const vat = body.vat === true;
  const totalCents = subtotalCents + (vat ? Math.round(subtotalCents * 0.15) : 0);
  const statements = [
    db.prepare(`
      UPDATE invoices
      SET client_id = ?, issued_date = ?, due_date = ?, total_cents = ?, vat_included = ?, note = ?
      WHERE business_id = ? AND invoice_number = ?
    `).bind(body.clientId, body.issued, body.due, totalCents, Number(vat), (body.note || "").trim(), businessId, invoiceNumber),
    db.prepare("DELETE FROM invoice_items WHERE business_id = ? AND invoice_number = ?")
      .bind(businessId, invoiceNumber),
    ...body.items.map((item, position) => db.prepare(`
      INSERT INTO invoice_items (id, business_id, invoice_number, position, name, quantity, price_cents)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(crypto.randomUUID(), businessId, invoiceNumber, position, item.name.trim(), item.qty, Math.round(item.price * 100)))
  ];
  await db.batch(statements);
  return json({ updated: true, id: invoiceNumber });
}

async function setInvoiceStatus(request, db, businessId, invoiceNumber) {
  const parsed = await readJson(request);
  if (parsed.error) return fail(parsed.error, 400);
  const status = parsed.value && parsed.value.status;
  if (!["Pending", "Paid"].includes(status)) return fail("Choose a valid invoice status.");
  const result = await db.prepare(`
    UPDATE invoices
    SET status = ?, paid_at = CASE WHEN ? = 'Paid' THEN datetime('now') ELSE NULL END
    WHERE business_id = ? AND invoice_number = ?
  `).bind(status, status, businessId, invoiceNumber).run();
  if (!result.meta.changes) return fail("Invoice not found.", 404);
  return json({ updated: true });
}

async function deleteInvoice(db, businessId, invoiceNumber) {
  const result = await db.prepare("DELETE FROM invoices WHERE business_id = ? AND invoice_number = ?")
    .bind(businessId, invoiceNumber).run();
  if (!result.meta.changes) return fail("Invoice not found.", 404);
  return json({ deleted: true });
}

async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();
  if (method === "GET" && path === "/api/config") {
    return json({ emailAuthEnabled: emailIsConfigured(env) });
  }
  if (method === "GET" && path === "/api/health") {
    await env.DB.prepare("SELECT 1").first();
    return json({ ok: true });
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)
      && request.headers.get("Origin") !== url.origin) {
    return fail("Request origin was not accepted.", 403);
  }
  const authRateLimits = {
    "/api/auth/signup": [8, 3600],
    "/api/auth/login": [20, 900],
    "/api/auth/verification": [10, 3600],
    "/api/auth/verify": [20, 3600],
    "/api/auth/password-reset/request": [10, 3600],
    "/api/auth/password-reset/confirm": [10, 3600]
  };
  if (method === "POST" && authRateLimits[path]) {
    const [limit, windowSeconds] = authRateLimits[path];
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const retryAfter = await authRateLimit(env.DB, `${path}:ip`, ip, limit, windowSeconds);
    if (retryAfter) return rateLimitResponse(retryAfter);
  }
  if (method === "POST" && path === "/api/auth/signup") return signup(request, env, ctx);
  if (method === "POST" && path === "/api/auth/login") return login(request, env.DB);
  if (method === "POST" && path === "/api/auth/verification") return resendVerification(request, env, ctx);
  if (method === "POST" && path === "/api/auth/verify") return verifyEmail(request, env);
  if (method === "POST" && path === "/api/auth/password-reset/request") return requestPasswordReset(request, env, ctx);
  if (method === "POST" && path === "/api/auth/password-reset/confirm") return resetPassword(request, env);
  if (method === "POST" && path === "/api/auth/logout") {
    const token = cookieValue(request, SESSION_COOKIE);
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await digest(token)).run();
    return json({ signedOut: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
  }
  if (method === "GET" && path === "/api/auth/me") {
    const context = await authContext(request, env.DB);
    return json({ user: context ? publicUser(context) : null });
  }
  const context = await authContext(request, env.DB);
  if (!context) return fail("Sign in to continue.", 401);
  if (method === "GET" && path === "/api/data") return json(await appData(env.DB, context.business_id));
  if (method === "POST" && path === "/api/clients") return createClient(request, env.DB, context.business_id);
  if (method === "POST" && path === "/api/clients/import") return importClients(request, env.DB, context.business_id);
  if (method === "POST" && path === "/api/services") return createService(request, env.DB, context.business_id);
  if (method === "POST" && path === "/api/invoices") return createInvoice(request, env.DB, context.business_id);
  const clientMatch = path.match(/^\/api\/clients\/([^/]+)$/);
  if (method === "PATCH" && clientMatch) {
    return updateClient(request, env.DB, context.business_id, decodeURIComponent(clientMatch[1]));
  }
  if (method === "DELETE" && clientMatch) {
    return removeClient(env.DB, context.business_id, decodeURIComponent(clientMatch[1]));
  }
  const invoiceStatusMatch = path.match(/^\/api\/invoices\/([^/]+)\/status$/);
  if (method === "PATCH" && invoiceStatusMatch) {
    return setInvoiceStatus(request, env.DB, context.business_id, decodeURIComponent(invoiceStatusMatch[1]));
  }
  const invoiceMatch = path.match(/^\/api\/invoices\/([^/]+)$/);
  if (method === "PATCH" && invoiceMatch) {
    return updateInvoice(request, env.DB, context.business_id, decodeURIComponent(invoiceMatch[1]));
  }
  if (method === "DELETE" && invoiceMatch) {
    return deleteInvoice(env.DB, context.business_id, decodeURIComponent(invoiceMatch[1]));
  }
  return fail("API route not found.", 404);
}

function secureStaticResponse(response) {
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env, ctx) {
    try {
      if (new URL(request.url).pathname.startsWith("/api/")) return await handleApi(request, env, ctx);
      return secureStaticResponse(await env.ASSETS.fetch(request));
    } catch (error) {
      console.error("irenga request failed", error);
      return fail("The request could not be completed. Please try again.", 500);
    }
  }
};
