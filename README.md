# irenga

irenga is a small-business invoicing app served by a Cloudflare Worker, with account data stored in Cloudflare D1.

## Local development

1. Install Node.js, then run `npm install`.
2. Create and migrate the local D1 database with `npm run db:migrate:local`.
3. Copy `.dev.vars.example` to `.dev.vars` and set your Resend API key and verified sender address. Never commit `.dev.vars`.
4. Start the Worker and static app with `npm run dev`.
5. Open the local URL printed by Wrangler and create a business account.

Local D1 data is stored under `.wrangler/` and is not committed.

## Cloudflare deployment

1. Run `npx wrangler login` to authorize Wrangler with your Cloudflare account.
2. Register a `workers.dev` subdomain in the Cloudflare dashboard before deploying.
3. If deploying to a different Cloudflare account, create a D1 database with `npx wrangler d1 create irenga-db` and update `database_id` in `wrangler.jsonc` with the returned ID.
4. Apply the schema to the remote database with `npm run db:migrate:remote`.
5. Run `npm run deploy` and open the Worker URL.
6. Add the Resend sender address and API key as Cloudflare Worker secrets:
   - `npx wrangler secret put EMAIL_FROM`
   - `npx wrangler secret put RESEND_API_KEY`

The Worker serves the app and its `/api/` endpoints from the same origin. D1 queries are scoped to the signed-in business. Never place Cloudflare credentials in the source tree.

Public sign-up stays disabled until both email secrets are configured. Verify the sender domain in Resend before enabling registration. Email verification links expire after 24 hours; password reset links expire after one hour. Authentication endpoints use D1-backed request limits, and password reset invalidates existing sessions.

This is an initial SaaS foundation, not a complete commercial launch. Account deletion, billing, backups, and production monitoring still need product decisions and implementation before inviting the public.
