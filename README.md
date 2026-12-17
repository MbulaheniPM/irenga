# irenga

irenga is a small-business invoicing app served by a Cloudflare Worker, with account data stored in Cloudflare D1.

## Local development

1. Install Node.js, then run `npm install`.
2. Create and migrate the local D1 database with `npm run db:migrate:local`.
3. Optionally copy `.dev.vars.example` to `.dev.vars` and configure Resend for email-based account registration. Never commit `.dev.vars`.
4. Start the Worker and static app with `npm run dev`.
5. Open the local URL printed by Wrangler and sign in to the shared demo.

Local D1 data is stored under `.wrangler/` and is not committed.

## Shared demo access

The demo login is `irenga.demo` / `DemoAccess2026`. It uses a dedicated D1 business with synthetic sample customers, services, and invoices. Anyone can sign in, and changes made to demo records are visible to other visitors.

This is intentionally public demo access, not a private account. Never enter real customer, invoice, or business information in the demo. Demo data can be edited by anyone and may be reset or removed.

## Invoices and price list

Add your own services or products from the price list, or type a one-off item directly on an invoice. Create customers from the customer page, or add one directly in the invoice form and select them immediately. Customer cards let you edit names and contact details.

Invoices can be edited without changing their invoice number or payment status. Invoice actions also let you update payment status, print or save a PDF, and permanently delete an invoice. The PDF action opens the browser print dialog; choose **Save as PDF** there. It includes the customer, dates, line items, subtotal, VAT, and total.

Deleting an invoice is permanent and also removes its line items. The linked customer remains in the customer list.

## Cloudflare deployment

1. Run `npx wrangler login` to authorize Wrangler with your Cloudflare account.
2. Register a `workers.dev` subdomain in the  dashboard before deploying.
3. If deploying to a different Cloudflare account, create a D1 database with `npx wrangler d1 create irenga-db` and update `database_id` in `wrangler.jsonc` with the returned ID.
4. Apply the schema to the remote database with `npm run db:migrate:remote`.
5. Run `npm run deploy` and open the Worker URL.
6. Add the Resend sender address and API key as Cloudflare Worker secrets:
   - `npx wrangler secret put EMAIL_FROM`
   - `npx wrangler secret put RESEND_API_KEY`

The Worker serves the app and its `/api/` endpoints from the same origin. D1 queries are scoped to the signed-in business. Never place Cloudflare credentials in the source tree.

Email-based sign-up and password recovery remain disabled until both email secrets are configured. Verify the sender domain in Resend before enabling public registration. Email verification links expire after 24 hours; password reset links expire after one hour. Authentication endpoints use D1-backed request limits, and password reset invalidates existing sessions.

This is an initial SaaS foundation, not a complete commercial launch. Account deletion, billing, backups, and production monitoring still need product decisions and implementation before inviting the public.
