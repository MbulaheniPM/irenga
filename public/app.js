const money = new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" });
const compactMoney = new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR", notation: "compact", maximumFractionDigits: 0 });
const isoDate = (date) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
};
const daysFromToday = (days) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return isoDate(date);
};
const byId = (id) => document.getElementById(id);
const escapeHTML = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const initials = (name) => name.split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
const dateLabel = (date) => new Date(`${date}T00:00:00`).toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" });
const statusClass = (status) => `status status-${status.toLowerCase()}`;
const emptyData = () => ({ clients: [], services: [], invoices: [] });
let data = emptyData();
let currentUser = null;
let toastTimer;
let pendingResetToken = "";
let emailAuthEnabled = false;
let editingClientId = null;
let editingInvoiceId = null;

async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  let response;
  try {
    response = await fetch(path, {
      ...options,
      headers,
      credentials: "same-origin",
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
  } catch (error) {
    console.error(`Could not reach irenga API at ${path}.`, error);
    throw new Error("Could not reach irenga. Check your connection and try again.");
  }
  let result;
  try {
    result = await response.json();
  } catch (error) {
    console.error(`Irenga API returned an invalid response for ${path}.`, error);
    throw new Error("Irenga returned an invalid response. Please try again.");
  }
  if (!response.ok) {
    const error = new Error(result.error || `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return result;
}

function showToast(message) {
  const toast = byId("toast");
  toast.textContent = message;
  toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("hidden"), 4000);
}

function setAuthMode(mode) {
  const forms = {
    signin: "signin-form",
    signup: "signup-form",
    verify: "verification-form",
    forgot: "forgot-form",
    reset: "reset-form"
  };
  Object.entries(forms).forEach(([name, id]) => byId(id).classList.toggle("hidden", name !== mode));
  const signup = mode === "signup";
  const showSwitcher = emailAuthEnabled && (mode === "signin" || signup);
  const showSubtitle = mode === "signin" || signup;
  const titles = {
    signin: "Welcome back",
    signup: "Start your business workspace",
    verify: "Verify your email",
    forgot: "Reset your password",
    reset: "Choose a new password"
  };
  byId("auth-title").textContent = titles[mode] || titles.signin;
  byId("auth-subtitle").classList.toggle("hidden", !showSubtitle);
  byId("auth-subtitle").textContent = signup
    ? "One secure place for your customers, invoices, and business activity."
    : emailAuthEnabled ? "Sign in to keep your business moving." : "Sign in to explore the shared demo workspace.";
  byId("auth-switch").classList.toggle("hidden", !showSwitcher);
  byId("auth-switch").textContent = signup ? "Already have an account? Sign in" : "New to irenga? Create an account";
  byId("forgot-password").classList.toggle("hidden", mode !== "signin" || !emailAuthEnabled);
  ["signin-error", "signup-error", "verification-error", "forgot-error", "reset-error"]
    .forEach((id) => byId(id).classList.add("hidden"));
  ["signin-message", "verification-message", "forgot-message"]
    .forEach((id) => byId(id).classList.add("hidden"));
  byId("auth-screen").classList.remove("hidden");
  byId("app-shell").classList.add("hidden");
}

async function showApp(user) {
  currentUser = user;
  data = await apiRequest("/api/data");
  const displayName = user.name || user.businessName;
  const firstName = displayName.split(/\s+/)[0];
  const initialsText = initials(displayName) || "IR";
  byId("account-name").textContent = user.businessName;
  byId("account-email").textContent = user.isDemo ? "Shared demo account" : user.email;
  byId("verify-account-email").classList.toggle("hidden", user.isDemo || user.emailVerified);
  byId("demo-banner").classList.toggle("hidden", !user.isDemo);
  byId("account-avatar").textContent = initialsText;
  byId("top-avatar").textContent = initialsText;
  byId("sidebar").classList.remove("open");
  byId("app-shell").classList.remove("hidden");
  byId("auth-screen").classList.add("hidden");
  const now = new Date();
  byId("today-label").textContent = now.toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" });
  byId("greeting").textContent = now.toLocaleDateString("en-ZA", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).toUpperCase();
  byId("page-title").textContent = `Welcome back, ${firstName}!`;
  renderAll();
}

async function refreshData() {
  data = await apiRequest("/api/data");
  renderAll();
}

function renderStats() {
  const paid = data.invoices.filter((invoice) => invoice.status === "Paid").reduce((sum, invoice) => sum + invoice.total, 0);
  const unpaidInvoices = data.invoices.filter((invoice) => invoice.status === "Pending" || invoice.status === "Overdue");
  const unpaid = unpaidInvoices.reduce((sum, invoice) => sum + invoice.total, 0);
  const overdue = unpaidInvoices.filter((invoice) => invoice.status === "Overdue").length;
  const totalForStatus = (status) => data.invoices
    .filter((invoice) => invoice.status === status)
    .reduce((sum, invoice) => sum + invoice.total, 0);
  byId("stat-revenue").textContent = money.format(paid);
  byId("stat-outstanding").textContent = money.format(unpaid);
  byId("stat-invoices").textContent = String(data.invoices.length);
  byId("stat-clients").textContent = String(data.clients.length);
  byId("overdue-label").textContent = `${overdue} overdue`;
  byId("invoice-count").textContent = String(data.invoices.length);
  const paidTotal = totalForStatus("Paid");
  const pendingTotal = totalForStatus("Pending");
  const overdueTotal = totalForStatus("Overdue");
  byId("collection-paid").textContent = money.format(paidTotal);
  byId("collection-pending").textContent = money.format(pendingTotal);
  byId("collection-overdue").textContent = money.format(overdueTotal);
  const activeTotal = paidTotal + pendingTotal + overdueTotal;
  const paidEnd = activeTotal ? (paidTotal / activeTotal) * 100 : 0;
  const pendingEnd = activeTotal ? ((paidTotal + pendingTotal) / activeTotal) * 100 : 0;
  const paidPercent = Math.round(paidEnd);
  const distribution = byId("payment-distribution");
  distribution.style.background = activeTotal
    ? `conic-gradient(#655bdf 0 ${paidEnd}%, #e0aa58 ${paidEnd}% ${pendingEnd}%, #e052b7 ${pendingEnd}% 100%)`
    : "conic-gradient(#e9ece5 0 100%)";
  distribution.setAttribute("aria-label", `${paidPercent}% of invoiced value collected`);
  byId("payment-paid-percent").textContent = `${paidPercent}%`;
  byId("report-paid").textContent = money.format(paid);
  byId("report-unpaid").textContent = money.format(unpaid);
  byId("report-average").textContent = money.format(data.invoices.length ? data.invoices.reduce((sum, invoice) => sum + invoice.total, 0) / data.invoices.length : 0);
  byId("report-clients").textContent = String(data.clients.length);
}

function renderChart(target) {
  const chart = byId(target);
  if (!chart) return;
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - 5 + index, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    return { key, label: date.toLocaleDateString("en-ZA", { month: "short" }), issued: 0, paid: 0 };
  });
  const monthByKey = new Map(months.map((month) => [month.key, month]));
  data.invoices.forEach((invoice) => {
    const issuedMonth = monthByKey.get(invoice.issued.slice(0, 7));
    if (issuedMonth) issuedMonth.issued += invoice.total;
    if (invoice.status === "Paid") {
      const paidMonth = monthByKey.get((invoice.paidAt || invoice.issued).slice(0, 7));
      if (paidMonth) paidMonth.paid += invoice.total;
    }
  });
  const maxAmount = Math.max(0, ...months.map((month) => Math.max(month.issued, month.paid)));
  const step = maxAmount > 20000 ? 5000 : maxAmount > 8000 ? 2500 : maxAmount > 3000 ? 1000 : 500;
  const axisMax = Math.max(step * 4, Math.ceil(maxAmount / step) * step);
  const left = 64;
  const top = 16;
  const plotWidth = 666;
  const plotHeight = 150;
  const baseline = top + plotHeight;
  const tickCount = 5;
  const gridLines = Array.from({ length: tickCount }, (_, index) => {
    const y = top + (plotHeight * index) / (tickCount - 1);
    const value = axisMax * (1 - index / (tickCount - 1));
    const label = value === 0 ? "R 0" : `R ${Math.round(value / 1000)}K`;
    return `<line class="chart-grid-line" x1="${left}" y1="${y}" x2="${left + plotWidth}" y2="${y}"></line><text class="chart-axis-label" x="${left - 10}" y="${y + 4}" text-anchor="end">${escapeHTML(label)}</text>`;
  }).join("");
  const groupWidth = plotWidth / months.length;
  const barWidth = 26;
  const bars = months.map((month, index) => {
    const center = left + groupWidth * (index + 0.5);
    const issuedHeight = (month.issued / axisMax) * plotHeight;
    const paidHeight = (month.paid / axisMax) * plotHeight;
    const issuedY = baseline - issuedHeight;
    const paidY = baseline - paidHeight;
    return `
      <rect class="chart-bar-issued" x="${center - barWidth - 3}" y="${issuedY}" width="${barWidth}" height="${issuedHeight}" rx="5">
        <title>${escapeHTML(month.label)} issued: ${escapeHTML(money.format(month.issued))}</title>
      </rect>
      <rect class="chart-bar-paid" x="${center + 3}" y="${paidY}" width="${barWidth}" height="${paidHeight}" rx="5">
        <title>${escapeHTML(month.label)} paid: ${escapeHTML(money.format(month.paid))}</title>
      </rect>
      <text class="chart-month-label" x="${center}" y="${baseline + 24}" text-anchor="middle">${escapeHTML(month.label)}</text>
    `;
  }).join("");
  chart.setAttribute("aria-label", "Monthly invoice totals for the last six months. Blue bars show issued totals and pink bars show paid totals.");
  chart.innerHTML = `${gridLines}<line class="chart-grid-line" x1="${left}" y1="${baseline}" x2="${left + plotWidth}" y2="${baseline}"></line>${bars}`;
}

function renderCharts() {
  renderChart("overview-chart");
  renderChart("reports-chart");
}

function invoiceRow(invoice, includeDue = false) {
  const client = data.clients.find((item) => item.id === invoice.clientId);
  const clientName = client ? client.name : "Deleted customer";
  const palette = ["", "peach-avatar", "plum-avatar", "pink-avatar"];
  return `<tr>
    <td><span class="invoice-number">${escapeHTML(invoice.id)}</span></td>
    <td><span class="client-cell"><span class="client-avatar ${palette[Math.abs((clientName.length + invoice.id.length) % palette.length)]}">${escapeHTML(initials(clientName))}</span>${escapeHTML(clientName)}</span></td>
    <td>${escapeHTML(dateLabel(invoice.issued))}</td>
    ${includeDue ? `<td>${escapeHTML(dateLabel(invoice.due))}</td>` : ""}
    <td><strong>${money.format(invoice.total)}</strong></td>
    <td><span class="${statusClass(invoice.status)}">${escapeHTML(invoice.status)}</span></td>
    <td class="invoice-actions-cell"><button class="invoice-edit-button" data-invoice-edit="${escapeHTML(invoice.id)}" aria-label="Edit invoice ${escapeHTML(invoice.id)}" title="Edit invoice">Edit</button><button class="invoice-pdf-button" data-invoice-pdf="${escapeHTML(invoice.id)}" aria-label="Print or save invoice ${escapeHTML(invoice.id)} as PDF" title="Print or save as PDF">PDF</button><button class="row-menu" data-invoice-action="${escapeHTML(invoice.id)}" aria-label="Toggle payment status for ${escapeHTML(invoice.id)}" title="Toggle payment status">···</button><button class="invoice-delete-button" data-invoice-delete="${escapeHTML(invoice.id)}" aria-label="Delete invoice ${escapeHTML(invoice.id)}" title="Delete invoice">×</button></td>
  </tr>`;
}

function invoicePrintHtml(invoice) {
  const client = data.clients.find((item) => item.id === invoice.clientId);
  const subtotal = invoice.items.reduce((sum, item) => sum + item.qty * item.price, 0);
  const vatAmount = invoice.vat ? Math.round(Math.round(subtotal * 100) * 0.15) / 100 : 0;
  const itemRows = invoice.items.map((item) => `<tr>
    <td>${escapeHTML(item.name)}</td>
    <td class="print-number">${escapeHTML(String(item.qty))}</td>
    <td class="print-number">${escapeHTML(money.format(item.price))}</td>
    <td class="print-number">${escapeHTML(money.format(item.qty * item.price))}</td>
  </tr>`).join("");
  const sellerEmail = currentUser.isDemo ? "" : `<p>${escapeHTML(currentUser.email)}</p>`;
  const clientDetails = client
    ? [client.company, client.email, client.phone].filter(Boolean).map((value) => `<p>${escapeHTML(value)}</p>`).join("")
    : "<p>Customer details unavailable</p>";
  return `<div class="print-invoice-sheet">
    <header class="print-invoice-header">
      <div><div class="print-wordmark">irenga</div><p>Invoice from</p><strong>${escapeHTML(currentUser.businessName)}</strong>${sellerEmail}</div>
      <div class="print-invoice-number"><span>INVOICE</span><h1>${escapeHTML(invoice.id)}</h1><span class="${statusClass(invoice.status)}">${escapeHTML(invoice.status)}</span></div>
    </header>
    <section class="print-invoice-parties">
      <div><span class="print-label">BILL TO</span><strong>${escapeHTML(client ? client.name : "Deleted customer")}</strong>${clientDetails}</div>
      <div><span class="print-label">ISSUED</span><strong>${escapeHTML(dateLabel(invoice.issued))}</strong><span class="print-label print-due-label">DUE DATE</span><strong>${escapeHTML(dateLabel(invoice.due))}</strong></div>
    </section>
    <table class="print-invoice-table">
      <thead><tr><th>Description</th><th class="print-number">Qty</th><th class="print-number">Unit price</th><th class="print-number">Amount</th></tr></thead>
      <tbody>${itemRows}</tbody>
    </table>
    <section class="print-invoice-totals">
      <div><span>Subtotal</span><strong>${escapeHTML(money.format(subtotal))}</strong></div>
      <div><span>VAT (15%)${invoice.vat ? "" : " — not charged"}</span><strong>${escapeHTML(money.format(vatAmount))}</strong></div>
      <div class="print-total-due"><span>Total due</span><strong>${escapeHTML(money.format(invoice.total))}</strong></div>
    </section>
    ${invoice.note ? `<p class="print-invoice-note">${escapeHTML(invoice.note)}</p>` : ""}
    <footer class="print-invoice-footer">Thank you for your business.</footer>
  </div>`;
}

function downloadInvoicePdf(invoiceId) {
  const invoice = data.invoices.find((item) => item.id === invoiceId);
  if (!invoice) {
    showToast("Invoice not found.");
    return;
  }
  byId("print-invoice").innerHTML = invoicePrintHtml(invoice);
  document.body.classList.add("printing-invoice");
  showToast("Choose Save as PDF in the print dialog.");
  window.addEventListener("afterprint", () => {
    document.body.classList.remove("printing-invoice");
    byId("print-invoice").innerHTML = "";
  }, { once: true });
  window.print();
}

async function deleteInvoice(invoiceId) {
  const invoice = data.invoices.find((item) => item.id === invoiceId);
  if (!invoice) return;
  if (!window.confirm(`Permanently delete ${invoice.id} and its line items? This cannot be undone.`)) return;
  try {
    await apiRequest(`/api/invoices/${encodeURIComponent(invoiceId)}`, { method: "DELETE" });
    data.invoices = data.invoices.filter((item) => item.id !== invoiceId);
    renderAll();
    showToast(`${invoice.id} deleted.`);
  } catch (error) {
    showToast(error.message);
  }
}

function renderInvoices() {
  const sorted = [...data.invoices].sort((a, b) => b.issued.localeCompare(a.issued) || b.id.localeCompare(a.id));
  byId("recent-invoices").innerHTML = sorted.slice(0, 4).map((invoice) => invoiceRow(invoice)).join("");
  byId("recent-empty").classList.toggle("hidden", sorted.length > 0);
  const query = (byId("invoice-search")?.value || "").trim().toLowerCase();
  const status = byId("invoice-filter")?.value || "all";
  const filtered = sorted.filter((invoice) => {
    const client = data.clients.find((item) => item.id === invoice.clientId);
    const matchesText = invoice.id.toLowerCase().includes(query) || (client && client.name.toLowerCase().includes(query));
    return matchesText && (status === "all" || invoice.status === status);
  });
  byId("all-invoices").innerHTML = filtered.map((invoice) => invoiceRow(invoice, true)).join("");
  byId("invoices-empty").classList.toggle("hidden", filtered.length > 0);
}

function renderClients() {
  const query = (byId("client-search")?.value || "").trim().toLowerCase();
  const filtered = data.clients.filter((client) => `${client.name} ${client.email} ${client.company} ${client.phone}`.toLowerCase().includes(query));
  byId("client-list").innerHTML = filtered.map((client, index) => {
    const palette = ["", "peach-avatar", "plum-avatar", "pink-avatar"];
    return `<article class="client-card">
      <div class="client-card-actions"><button type="button" data-client-edit="${escapeHTML(client.id)}" aria-label="Edit ${escapeHTML(client.name)}">Edit</button><button class="client-card-delete" type="button" data-client-action="${escapeHTML(client.id)}" aria-label="Remove ${escapeHTML(client.name)}">Remove</button></div>
      <div class="client-card-top"><span class="client-avatar ${palette[index % palette.length]}">${escapeHTML(initials(client.name))}</span><div><h3>${escapeHTML(client.name)}</h3><small>${escapeHTML(client.company || "Customer")}</small></div></div>
      <div class="client-card-details"><span>${escapeHTML(client.email || "No email address")}</span><span>${escapeHTML(client.phone || "No phone number")}</span></div>
    </article>`;
  }).join("");
  byId("clients-empty").classList.toggle("hidden", filtered.length > 0);
}

function renderPrices() {
  byId("price-list").innerHTML = data.services.map((service) => `<article class="price-card"><span class="price-category">${escapeHTML(service.category)}</span><button data-service-action="${escapeHTML(service.id)}" aria-label="Service actions">···</button><h3>${escapeHTML(service.name)}</h3><p>${escapeHTML(service.description || "")}</p><div class="price-amount">${money.format(service.price)} <span class="price-unit">${escapeHTML(service.unit || "")}</span></div></article>`).join("");
  byId("prices-empty").classList.toggle("hidden", data.services.length > 0);
}

function renderAll() {
  renderStats();
  renderInvoices();
  renderClients();
  renderPrices();
  renderCharts();
}

const pageDetails = {
  overview: ["Overview", "", "Here’s what’s happening with your business today."],
  invoices: ["Invoices", "Your invoices", "Create, send and keep track of every payment."],
  clients: ["Customers", "Your customers", "Keep all your customer details close at hand."],
  prices: ["Price list", "Your pricing, your way", "Keep your services and rates ready for the next invoice."],
  reports: ["Reports", "Your business at a glance", "A simple snapshot of your invoicing activity."]
};

function navigate(page) {
  const [label, title, subtitle] = pageDetails[page] || pageDetails.overview;
  document.querySelectorAll(".nav-link").forEach((link) => link.classList.toggle("active", link.dataset.page === page));
  byId("breadcrumb-current").textContent = label;
  byId("page-title").textContent = title || `Welcome back, ${(currentUser.name || currentUser.businessName).split(/\s+/)[0]}!`;
  byId("page-subtitle").textContent = subtitle;
  byId("overview-content").classList.toggle("hidden", page !== "overview");
  byId("recent-invoices-panel").classList.toggle("hidden", page !== "overview");
  ["invoices", "clients", "prices", "reports"].forEach((name) => byId(`${name}-page`).classList.toggle("hidden", page !== name));
  byId("stats-grid").classList.toggle("hidden", page !== "overview");
  byId("sidebar").classList.remove("open");
}

function addLineItem(service = null) {
  const row = document.createElement("div");
  row.className = "line-item-row";
  row.innerHTML = `<input class="item-name" type="text" list="invoice-service-options" value="${service ? escapeHTML(service.name) : ""}" placeholder="Item or service" aria-label="Item or service" required><input class="qty-input" type="number" min="1" step="1" value="${service && service.qty ? service.qty : 1}" aria-label="Quantity"><input class="price-input" type="number" min="0" step="0.01" value="${service ? service.price : ""}" placeholder="0.00" aria-label="Unit price" required><button type="button" class="remove-line" aria-label="Remove item">×</button>`;
  byId("invoice-items").appendChild(row);
  const nameInput = row.querySelector(".item-name");
  nameInput.addEventListener("change", () => {
    const selected = data.services.find((item) => item.name.toLowerCase() === nameInput.value.trim().toLowerCase());
    if (selected) row.querySelector(".price-input").value = selected.price;
    calculateInvoice();
  });
  row.querySelectorAll("input").forEach((input) => input.addEventListener("input", calculateInvoice));
  row.querySelector(".remove-line").addEventListener("click", () => {
    if (byId("invoice-items").children.length > 1) row.remove();
    calculateInvoice();
  });
  calculateInvoice();
}

function calculateInvoice() {
  const subtotal = [...byId("invoice-items").querySelectorAll(".line-item-row")].reduce((sum, row) => {
    const qty = Number(row.querySelector(".qty-input").value);
    const price = Number(row.querySelector(".price-input").value);
    return sum + (Number.isFinite(qty) && Number.isFinite(price) ? qty * price : 0);
  }, 0);
  const vat = byId("include-vat").checked ? subtotal * 0.15 : 0;
  byId("invoice-subtotal").textContent = money.format(subtotal);
  byId("invoice-vat").textContent = money.format(vat);
  byId("invoice-total").textContent = money.format(subtotal + vat);
  byId("vat-row").classList.toggle("hidden", vat === 0);
}

function openInvoiceModal(invoiceId = null) {
  const invoice = invoiceId ? data.invoices.find((item) => item.id === invoiceId) : null;
  if (invoiceId && !invoice) {
    showToast("Invoice not found.");
    return;
  }
  editingInvoiceId = invoice ? invoice.id : null;
  byId("form-error").classList.add("hidden");
  byId("invoice-form").reset();
  byId("invoice-items").innerHTML = "";
  byId("invoice-quick-client").classList.add("hidden");
  byId("toggle-invoice-client-create").classList.remove("hidden");
  byId("invoice-service-options").innerHTML = data.services
    .map((service) => `<option value="${escapeHTML(service.name)}"></option>`).join("");
  byId("invoice-client").innerHTML = `<option value="">Choose a customer</option>${data.clients.map((client) => `<option value="${escapeHTML(client.id)}">${escapeHTML(client.name)}</option>`).join("")}`;
  byId("modal-title").textContent = invoice ? `Edit ${invoice.id}` : "Create an invoice";
  byId("save-invoice-button").innerHTML = invoice ? "Save changes" : "Create invoice <span>→</span>";
  byId("save-draft-button").classList.toggle("hidden", Boolean(invoice));
  byId("invoice-date").value = invoice ? invoice.issued : isoDate(new Date());
  byId("invoice-due").value = invoice ? invoice.due : daysFromToday(14);
  byId("invoice-client").value = invoice ? invoice.clientId : "";
  byId("include-vat").checked = invoice ? invoice.vat : false;
  byId("invoice-note").value = invoice ? invoice.note || "" : "";
  if (invoice) invoice.items.forEach((item) => addLineItem(item));
  else addLineItem();
  calculateInvoice();
  byId("modal-backdrop").classList.remove("hidden");
  byId("invoice-client").focus();
}

function closeInvoiceModal() {
  byId("modal-backdrop").classList.add("hidden");
  editingInvoiceId = null;
  byId("save-draft-button").classList.remove("hidden");
}

async function makeInvoice(status) {
  const invoiceBeingEdited = editingInvoiceId;
  const clientId = byId("invoice-client").value;
  const items = [...byId("invoice-items").querySelectorAll(".line-item-row")].map((row) => ({
    name: row.querySelector(".item-name").value.trim(),
    qty: Number(row.querySelector(".qty-input").value),
    price: Number(row.querySelector(".price-input").value)
  }));
  if (!clientId) return "Choose a customer before saving this invoice.";
  if (!byId("invoice-date").value || !byId("invoice-due").value) return "Add an issue date and a due date.";
  if (byId("invoice-due").value < byId("invoice-date").value) return "The due date can’t be earlier than the issue date.";
  if (!items.length || items.some((item) => !item.name.trim() || !Number.isInteger(item.qty) || item.qty < 1 || !Number.isFinite(item.price) || item.price < 0)) return "Add a valid description, quantity and price for each line item.";
  if (items.every((item) => item.price === 0)) return "Add a price to at least one line item.";
  try {
    const result = await apiRequest(invoiceBeingEdited
      ? `/api/invoices/${encodeURIComponent(invoiceBeingEdited)}`
      : "/api/invoices", {
      method: invoiceBeingEdited ? "PATCH" : "POST",
      body: {
        clientId,
        issued: byId("invoice-date").value,
        due: byId("invoice-due").value,
        status,
        items,
        vat: byId("include-vat").checked,
        note: byId("invoice-note").value.trim()
      }
    });
    await refreshData();
    closeInvoiceModal();
    showToast(invoiceBeingEdited
      ? `${result.id} updated successfully.`
      : status === "Draft" ? "Draft saved." : `${result.id} created successfully.`);
    return null;
  } catch (error) {
    return error.message;
  }
}

function openClientModal(clientId = null) {
  const client = clientId ? data.clients.find((item) => item.id === clientId) : null;
  if (clientId && !client) {
    showToast("Customer not found.");
    return;
  }
  editingClientId = client ? client.id : null;
  byId("client-form").reset();
  byId("client-modal-title").textContent = client ? "Edit customer" : "Add a customer";
  byId("save-client-button").textContent = client ? "Save changes" : "Save customer";
  if (client) {
    byId("client-name").value = client.name;
    byId("client-email").value = client.email || "";
    byId("client-phone").value = client.phone || "";
    byId("client-company").value = client.company || "";
  }
  byId("client-form-error").classList.add("hidden");
  byId("client-modal-backdrop").classList.remove("hidden");
  byId("client-name").focus();
}

function closeClientModal() {
  byId("client-modal-backdrop").classList.add("hidden");
  editingClientId = null;
}

async function saveInvoiceClientQuick() {
  const client = {
    name: byId("invoice-new-client-name").value.trim(),
    email: byId("invoice-new-client-email").value.trim(),
    phone: byId("invoice-new-client-phone").value.trim(),
    company: byId("invoice-new-client-company").value.trim()
  };
  const error = byId("invoice-new-client-error");
  error.classList.add("hidden");
  if (!client.name) {
    error.textContent = "Enter the customer name.";
    error.classList.remove("hidden");
    byId("invoice-new-client-name").focus();
    return;
  }
  try {
    const result = await apiRequest("/api/clients", { method: "POST", body: client });
    await refreshData();
    const option = document.createElement("option");
    option.value = result.id;
    option.textContent = client.name;
    byId("invoice-client").append(option);
    byId("invoice-client").value = result.id;
    byId("invoice-quick-client").classList.add("hidden");
    byId("toggle-invoice-client-create").classList.remove("hidden");
    byId("invoice-new-client-name").value = "";
    byId("invoice-new-client-email").value = "";
    byId("invoice-new-client-phone").value = "";
    byId("invoice-new-client-company").value = "";
    showToast(`${client.name} added and selected.`);
  } catch (requestError) {
    error.textContent = requestError.message;
    error.classList.remove("hidden");
  }
}

async function saveClient(event) {
  event.preventDefault();
  const clientBeingEdited = editingClientId;
  const client = {
    name: byId("client-name").value.trim(),
    email: byId("client-email").value.trim(),
    phone: byId("client-phone").value.trim(),
    company: byId("client-company").value.trim()
  };
  try {
    await apiRequest(clientBeingEdited ? `/api/clients/${encodeURIComponent(clientBeingEdited)}` : "/api/clients", {
      method: clientBeingEdited ? "PATCH" : "POST",
      body: client
    });
    await refreshData();
    closeClientModal();
    showToast(clientBeingEdited ? `${client.name} updated.` : `${client.name} added to your customers.`);
  } catch (error) {
    byId("client-form-error").textContent = error.message;
    byId("client-form-error").classList.remove("hidden");
  }
}

function openServiceModal() {
  byId("service-form").reset();
  byId("service-category").value = "Service";
  byId("service-price").value = "0";
  byId("service-unit").value = "per item";
  byId("service-form-error").classList.add("hidden");
  byId("service-modal-backdrop").classList.remove("hidden");
  byId("service-name").focus();
}

function closeServiceModal() {
  byId("service-modal-backdrop").classList.add("hidden");
}

async function saveService(event) {
  event.preventDefault();
  const service = {
    name: byId("service-name").value.trim(),
    description: byId("service-description").value.trim(),
    category: byId("service-category").value.trim(),
    price: Number(byId("service-price").value),
    unit: byId("service-unit").value.trim()
  };
  if (!service.name || !service.category || !service.unit || !Number.isFinite(service.price) || service.price < 0) {
    byId("service-form-error").textContent = "Enter an item name, category, unit and a valid price.";
    byId("service-form-error").classList.remove("hidden");
    return;
  }
  try {
    await apiRequest("/api/services", { method: "POST", body: service });
    await refreshData();
    closeServiceModal();
    showToast(`${service.name} added to your price list.`);
  } catch (error) {
    byId("service-form-error").textContent = error.message;
    byId("service-form-error").classList.remove("hidden");
  }
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      row.push(field);
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      field = "";
      if (char === "\r" && source[index + 1] === "\n") index += 1;
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error("The CSV has an unfinished quoted field.");
  row.push(field);
  if (row.some((cell) => cell.trim())) rows.push(row);
  return rows;
}

function importClientRecords(rows) {
  if (!rows.length) throw new Error("The CSV file is empty.");
  const headers = rows[0].map((value) => value.trim().toLowerCase().replace(/[\s_-]+/g, ""));
  const findHeader = (...names) => names.map((name) => headers.indexOf(name)).find((index) => index >= 0);
  const nameIndex = findHeader("name", "customername", "fullname");
  if (nameIndex === undefined) throw new Error("Add a Name column to the CSV header.");
  const emailIndex = findHeader("email", "emailaddress");
  const phoneIndex = findHeader("phone", "phonenumber");
  const companyIndex = findHeader("company", "category");
  const candidates = [];
  const seen = new Set(data.clients.map((client) => client.email.trim().toLowerCase()
    ? `email:${client.email.trim().toLowerCase()}`
    : `name:${client.name.trim().toLowerCase()}|${client.company.trim().toLowerCase()}`));
  let skipped = 0;
  let invalid = 0;
  for (const cells of rows.slice(1)) {
    const valueAt = (index) => index === undefined ? "" : (cells[index] || "").trim();
    const client = {
      name: valueAt(nameIndex),
      email: valueAt(emailIndex),
      phone: valueAt(phoneIndex),
      company: valueAt(companyIndex)
    };
    if (!client.name || client.name.length > 120 || client.email.length > 254 || client.phone.length > 40 || client.company.length > 120
        || (client.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(client.email))) {
      invalid += 1;
      continue;
    }
    const key = client.email
      ? `email:${client.email.toLowerCase()}`
      : `name:${client.name.toLowerCase()}|${client.company.toLowerCase()}`;
    if (seen.has(key)) {
      skipped += 1;
      continue;
    }
    seen.add(key);
    candidates.push(client);
  }
  if (rows.length - 1 > 500) throw new Error("Import up to 500 customers per CSV file.");
  return { candidates, skipped, invalid };
}

function csvCell(value) {
  let safe = String(value || "");
  if (/^[\s]*[=+\-@]/.test(safe)) safe = `'${safe}`;
  return `"${safe.replace(/"/g, '""')}"`;
}

function exportClientsCsv() {
  const rows = [["name", "email", "phone", "company"], ...data.clients.map((client) => [client.name, client.email, client.phone, client.company])];
  const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "irenga-customers.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importClientsFile(file) {
  if (!file) return;
  if (file.size > 1_000_000) {
    showToast("CSV files must be smaller than 1 MB.");
    return;
  }
  try {
    const rows = parseCsv(await file.text());
    const { candidates, skipped, invalid } = importClientRecords(rows);
    let imported = 0;
    let serverSkipped = 0;
    if (candidates.length) {
      const result = await apiRequest("/api/clients/import", { method: "POST", body: { clients: candidates } });
      imported = result.imported;
      serverSkipped = result.skipped;
      await refreshData();
    }
    showToast(`${imported} imported, ${skipped + serverSkipped} duplicates skipped, ${invalid} invalid rows.`);
  } catch (error) {
    showToast(error.message);
  } finally {
    byId("client-import-file").value = "";
  }
}

async function removeClient(clientId) {
  const client = data.clients.find((item) => item.id === clientId);
  if (!client) return;
  if (data.invoices.some((invoice) => invoice.clientId === clientId)) {
    showToast("This customer is linked to an invoice, so they can’t be removed.");
    return;
  }
  if (!window.confirm(`Remove ${client.name} from your customers? This cannot be undone.`)) return;
  try {
    await apiRequest(`/api/clients/${encodeURIComponent(clientId)}`, { method: "DELETE" });
    data.clients = data.clients.filter((item) => item.id !== clientId);
    renderAll();
    showToast(`${client.name} removed.`);
  } catch (error) {
    showToast(error.message);
  }
}

async function initialize() {
  const now = new Date();
  byId("today-label").textContent = now.toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" });
  let configError = "";
  try {
    const config = await apiRequest("/api/config");
    emailAuthEnabled = config.emailAuthEnabled === true;
  } catch (error) {
    configError = error.message;
  }
  const pageUrl = new URL(window.location.href);
  const verificationToken = pageUrl.searchParams.get("verify");
  pendingResetToken = pageUrl.searchParams.get("reset") || "";
  if (verificationToken) {
    window.history.replaceState(null, "", pageUrl.pathname);
    try {
      const result = await apiRequest("/api/auth/verify", {
        method: "POST",
        body: { token: verificationToken }
      });
      await showApp(result.user);
    } catch (error) {
      setAuthMode("verify");
      byId("verification-error").textContent = error.message;
      byId("verification-error").classList.remove("hidden");
    }
    return;
  }
  if (pendingResetToken) {
    window.history.replaceState(null, "", pageUrl.pathname);
    setAuthMode("reset");
    return;
  }
  try {
    const result = await apiRequest("/api/auth/me");
    if (result.user) {
      await showApp(result.user);
    } else {
      setAuthMode("signin");
      if (configError) {
        byId("signin-error").textContent = `Account options could not be loaded: ${configError}`;
        byId("signin-error").classList.remove("hidden");
      }
    }
  } catch (error) {
    setAuthMode("signin");
    if (error.status !== 401 || configError) {
      byId("signin-error").textContent = configError
        ? `Account options could not be loaded: ${configError}`
        : error.message;
      byId("signin-error").classList.remove("hidden");
    }
  }
}

byId("auth-switch").addEventListener("click", () => {
  const signupVisible = !byId("signup-form").classList.contains("hidden");
  setAuthMode(signupVisible ? "signin" : "signup");
});
byId("signin-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  byId("signin-error").classList.add("hidden");
  byId("signin-message").classList.add("hidden");
  try {
    const result = await apiRequest("/api/auth/login", {
      method: "POST",
      body: { email: byId("signin-email").value.trim(), password: byId("signin-password").value }
    });
    await showApp(result.user);
  } catch (error) {
    if (error.status === 403) {
      byId("verification-email").value = byId("signin-email").value.trim();
      setAuthMode("verify");
      byId("verification-message").textContent = error.message;
      byId("verification-message").classList.remove("hidden");
      return;
    }
    byId("signin-error").textContent = error.message;
    byId("signin-error").classList.remove("hidden");
  }
});
byId("signup-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  byId("signup-error").classList.add("hidden");
  try {
    const result = await apiRequest("/api/auth/signup", {
      method: "POST",
      body: {
        name: byId("signup-name").value.trim(),
        businessName: byId("signup-business").value.trim(),
        email: byId("signup-email").value.trim(),
        password: byId("signup-password").value
      }
    });
    if (result.user) {
      byId("signup-password").value = "";
      await showApp(result.user);
      return;
    }
    byId("verification-email").value = byId("signup-email").value.trim();
    setAuthMode("verify");
    byId("verification-message").textContent = result.message;
    byId("verification-message").classList.remove("hidden");
  } catch (error) {
    byId("signup-error").textContent = error.message;
    byId("signup-error").classList.remove("hidden");
  }
});
byId("forgot-password").addEventListener("click", () => {
  byId("forgot-email").value = byId("signin-email").value.trim();
  byId("forgot-message").classList.add("hidden");
  setAuthMode("forgot");
});
document.querySelectorAll("[data-auth-back]").forEach((button) => {
  button.addEventListener("click", () => setAuthMode("signin"));
});
byId("resend-verification").addEventListener("click", async () => {
  const form = byId("verification-form");
  if (!form.reportValidity()) return;
  byId("verification-error").classList.add("hidden");
  byId("verification-message").classList.add("hidden");
  try {
    const result = await apiRequest("/api/auth/verification", {
      method: "POST",
      body: { email: byId("verification-email").value.trim() }
    });
    byId("verification-message").textContent = result.message;
    byId("verification-message").classList.remove("hidden");
  } catch (error) {
    byId("verification-error").textContent = error.message;
    byId("verification-error").classList.remove("hidden");
  }
});
byId("forgot-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  byId("forgot-error").classList.add("hidden");
  byId("forgot-message").classList.add("hidden");
  try {
    const result = await apiRequest("/api/auth/password-reset/request", {
      method: "POST",
      body: { email: byId("forgot-email").value.trim() }
    });
    byId("forgot-message").textContent = result.message;
    byId("forgot-message").classList.remove("hidden");
  } catch (error) {
    byId("forgot-error").textContent = error.message;
    byId("forgot-error").classList.remove("hidden");
  }
});
byId("reset-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  byId("reset-error").classList.add("hidden");
  try {
    await apiRequest("/api/auth/password-reset/confirm", {
      method: "POST",
      body: { token: pendingResetToken, password: byId("reset-password").value }
    });
    pendingResetToken = "";
    byId("reset-password").value = "";
    setAuthMode("signin");
    byId("signin-message").textContent = "Your password was changed. Sign in with your new password.";
    byId("signin-message").classList.remove("hidden");
  } catch (error) {
    byId("reset-error").textContent = error.message;
    byId("reset-error").classList.remove("hidden");
  }
});
byId("logout-button").addEventListener("click", async () => {
  try {
    await apiRequest("/api/auth/logout", { method: "POST", body: {} });
    currentUser = null;
    data = emptyData();
    setAuthMode("signin");
    byId("signin-password").value = "";
  } catch (error) {
    showToast(error.message);
  }
});
byId("verify-account-email").addEventListener("click", async () => {
  try {
    const result = await apiRequest("/api/auth/verification", {
      method: "POST",
      body: { email: currentUser.email }
    });
    showToast(result.message);
  } catch (error) {
    showToast(error.message);
  }
});
document.querySelectorAll(".nav-link").forEach((link) => link.addEventListener("click", () => navigate(link.dataset.page)));
document.querySelectorAll("[data-navigate]").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.navigate)));
document.querySelectorAll("#new-invoice-button, [data-create-invoice]").forEach((button) => button.addEventListener("click", () => openInvoiceModal()));
byId("close-modal").addEventListener("click", closeInvoiceModal);
byId("modal-backdrop").addEventListener("click", (event) => {
  if (event.target === byId("modal-backdrop")) closeInvoiceModal();
});
byId("close-client-modal").addEventListener("click", closeClientModal);
byId("cancel-client-modal").addEventListener("click", closeClientModal);
byId("client-modal-backdrop").addEventListener("click", (event) => {
  if (event.target === byId("client-modal-backdrop")) closeClientModal();
});
byId("close-service-modal").addEventListener("click", closeServiceModal);
byId("cancel-service-modal").addEventListener("click", closeServiceModal);
byId("service-modal-backdrop").addEventListener("click", (event) => {
  if (event.target === byId("service-modal-backdrop")) closeServiceModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeInvoiceModal();
    closeClientModal();
    closeServiceModal();
  }
});
byId("add-line-button").addEventListener("click", () => addLineItem());
byId("toggle-invoice-client-create").addEventListener("click", () => {
  byId("invoice-new-client-error").classList.add("hidden");
  byId("invoice-quick-client").classList.remove("hidden");
  byId("toggle-invoice-client-create").classList.add("hidden");
  byId("invoice-new-client-name").focus();
});
byId("cancel-invoice-client-create").addEventListener("click", () => {
  byId("invoice-quick-client").classList.add("hidden");
  byId("toggle-invoice-client-create").classList.remove("hidden");
});
byId("save-invoice-client-create").addEventListener("click", saveInvoiceClientQuick);
byId("include-vat").addEventListener("change", calculateInvoice);
byId("invoice-search").addEventListener("input", renderInvoices);
byId("invoice-filter").addEventListener("change", renderInvoices);
byId("client-search").addEventListener("input", renderClients);
byId("invoice-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const error = await makeInvoice("Pending");
  if (error) {
    byId("form-error").textContent = error;
    byId("form-error").classList.remove("hidden");
  }
});
byId("save-draft-button").addEventListener("click", async () => {
  const error = await makeInvoice("Draft");
  if (error) {
    byId("form-error").textContent = error;
    byId("form-error").classList.remove("hidden");
  }
});
byId("client-form").addEventListener("submit", saveClient);
byId("service-form").addEventListener("submit", saveService);
byId("add-client-button").addEventListener("click", () => openClientModal());
document.querySelector("[data-add-client]").addEventListener("click", () => openClientModal());
byId("import-clients-button").addEventListener("click", () => byId("client-import-file").click());
byId("client-import-file").addEventListener("change", (event) => importClientsFile(event.target.files[0]));
byId("export-clients-button").addEventListener("click", exportClientsCsv);
byId("dashboard-export-button").addEventListener("click", exportClientsCsv);
byId("add-service-button").addEventListener("click", openServiceModal);
document.querySelector("[data-add-service]").addEventListener("click", openServiceModal);
byId("mobile-menu").addEventListener("click", () => byId("sidebar").classList.toggle("open"));
byId("brand-home").addEventListener("click", (event) => {
  event.preventDefault();
  navigate("overview");
});
document.addEventListener("click", async (event) => {
  const editClientButton = event.target.closest("[data-client-edit]");
  if (editClientButton) {
    openClientModal(editClientButton.dataset.clientEdit);
    return;
  }
  const clientButton = event.target.closest("[data-client-action]");
  if (clientButton) {
    await removeClient(clientButton.dataset.clientAction);
    return;
  }
  const pdfButton = event.target.closest("[data-invoice-pdf]");
  if (pdfButton) {
    downloadInvoicePdf(pdfButton.dataset.invoicePdf);
    return;
  }
  const editInvoiceButton = event.target.closest("[data-invoice-edit]");
  if (editInvoiceButton) {
    openInvoiceModal(editInvoiceButton.dataset.invoiceEdit);
    return;
  }
  const deleteButton = event.target.closest("[data-invoice-delete]");
  if (deleteButton) {
    await deleteInvoice(deleteButton.dataset.invoiceDelete);
    return;
  }
  const invoiceButton = event.target.closest("[data-invoice-action]");
  if (!invoiceButton) return;
  const invoice = data.invoices.find((item) => item.id === invoiceButton.dataset.invoiceAction);
  if (!invoice) return;
  const next = invoice.status === "Paid" ? "Pending" : "Paid";
  if (!window.confirm(`${invoice.id}: mark this invoice as ${next.toLowerCase()}?`)) return;
  try {
    await apiRequest(`/api/invoices/${encodeURIComponent(invoice.id)}/status`, { method: "PATCH", body: { status: next } });
    invoice.status = next;
    renderAll();
    showToast(`${invoice.id} marked ${next.toLowerCase()}.`);
  } catch (error) {
    showToast(error.message);
  }
});

initialize();
