# PixelMart API — Express + TypeScript

Backend for the PixelMart digital-product marketplace. Powers authentication checks,
the product catalogue, orders, Stripe payments, dashboards and AI recommendations
for the Next.js client.

**Live server:** https://pixelmart-server-28hl.onrender.com (`/api/health` for liveness)

## Stack

- **Runtime**: Node.js + Express 4 + TypeScript (CommonJS)
- **Database**: MongoDB via Mongoose — 6 collections, indexed for the hot queries
- **Auth**: Better Auth session (on the Next.js side) → HS256 **JWT** verified here
- **Payments**: Stripe PaymentIntents + webhook (raw-body signature verification)
- **Uploads**: Multer — public images in `uploads/` (max 5 MB), private product files in `private/` (`MAX_FILE_SIZE_MB`)
- **Validation**: Zod on every request body; query strings are type-checked (strings/ObjectIds only — no operator injection)
- **AI discovery**: query-based `/api/ai/recommend` through Express, plus a local relevance fallback
- **Personalized picks**: `/api/ai/for-you` ranks approved products from wishlist and paid-purchase interests without adding a collection
- **Chatbot**: Google Gemini `/api/chatbot/chat` with live catalogue context and key kept server-side

## npm packages

**dependencies**

| Package | Purpose |
| ------- | ------- |
| `better-auth` | Better Auth session + credential hashing shared with the client |
| `cors` | Allowed-origin CORS policy |
| `dotenv` | Loads `.env` configuration |
| `express` | HTTP server & routing |
| `express-rate-limit` | Per-route rate limiting |
| `helmet` | Security response headers |
| `jsonwebtoken` | HS256 signing/verification of the session JWT |
| `mongoose` | MongoDB ODM, schemas, indexes & aggregations |
| `morgan` | Request logging |
| `multer` | Multipart uploads (public images + private product files) |
| `stripe` | PaymentIntents and webhook signature verification |
| `zod` | Request body validation |

**devDependencies**

| Package | Purpose |
| ------- | ------- |
| `@types/cors`, `@types/express`, `@types/jsonwebtoken`, `@types/morgan`, `@types/multer`, `@types/node`, `@types/supertest`, `@types/pdfkit` | TypeScript declarations |
| `adm-zip`, `pdfkit`, `pptxgenjs` | Generating demo assets for seed/scripts |
| `mongodb-memory-server` | In-memory MongoDB for tests |
| `supertest` | HTTP assertions in tests |
| `tsx` | Running TypeScript scripts (`seed`, migrations) |
| `typescript` | Typechecking and compilation |
| `vitest` | Test runner |

## Quick start

```bash
npm install
cp .env.example .env
# fill in MONGODB_URI, BETTER_AUTH_SECRET (min 32 chars), Stripe keys, GEMINI_API_KEY,
# and SEED_ADMIN_PASSWORD / SEED_SELLER_PASSWORD / SEED_BUYER_PASSWORD
npm run seed                # demo data (admin/seller/buyer accounts, 17 products, orders)
npm run dev                 # http://localhost:5000
```

`BETTER_AUTH_SECRET` **must match** the client's `BETTER_AUTH_SECRET` — it signs
the JWT that this API verifies.

The chatbot needs `GEMINI_API_KEY` (server-side only) from Google AI Studio;
`GEMINI_MODEL` defaults to `gemini-3.5-flash-lite`. When the key is missing or the
API is unreachable, `/api/chatbot/chat` returns a friendly canned reply with
`source: "fallback"` so the UI never hard-errors.

The seed script refuses to run unless all three demo password env vars are set:
`SEED_ADMIN_PASSWORD`, `SEED_SELLER_PASSWORD`, and `SEED_BUYER_PASSWORD`. They are
never hardcoded in source; keep real values in the git-ignored `.env` only.

## Scripts

| Script            | Purpose                        |
| ----------------- | ------------------------------ |
| `npm run dev`     | tsx watch, hot reload          |
| `npm run build`   | tsc → `dist/`                  |
| `npm start`       | run the built server           |
| `npm run seed`    | reset + populate demo data     |
| `npm run test`    | Vitest + Supertest (in-memory MongoDB) |
| `npm run test:watch` | watch mode                  |
| `npm run typecheck` | typecheck only              |
| `npm run admin:reset-password` | interactive admin password reset |
| `npm run migrate:notifications` | dry-run legacy notification migration |

CI runs typecheck → test → build on every push/PR (`.github/workflows/ci.yml`).
`mongodb-memory-server` downloads mongod in CI; locally set `MONGOMS_SYSTEM_BINARY`
to reuse an existing binary.

## Authentication & authorization (Challenge 4)

1. **Better Auth signs in the user** on the Next.js side (email/password or Google,
   MongoDB adapter) and establishes a Better Auth session cookie.
2. The Next.js `/api/token` route validates that Better Auth session and issues a
   short-lived JWT signed with the shared `BETTER_AUTH_SECRET` (HS256), with
   `iss: "pixelmart"` and `aud: "pixelmart-api"`. It embeds `sub` (user id),
   `email`, `name` and `role`.
3. Every protected Express route runs `verifyToken`:
   - Extracts the token from `Authorization: Bearer <jwt>` (missing/malformed header → **401**).
   - Verifies the **HS256** signature, expiry, `iss` and `aud` with `BETTER_AUTH_SECRET`
     (`algorithms: ["HS256"]` pins the algorithm against `alg: none`/confusion attacks).
     Invalid or expired tokens → **401**.
   - Reloads the user from MongoDB by `payload.sub` — client-provided ids, roles and
     status are never trusted, so role changes and blocks take effect immediately.
   - A blocked (`isBlocked`) user → **403**; a deleted user → **401**.
4. Role guards (`verifyAdmin`, `verifySeller`, `verifyBuyer`) check the DB-loaded
   `req.user.role` → **403** on mismatch; controller-level ownership checks enforce
   that sellers/ buyers only touch their own resources.
5. `attachOptionalUser` verifies the same token for public routes, but treats
   missing/invalid tokens as a guest rather than rejecting the request.

In short: **401 = missing/invalid/expired token or vanished account**,
**403 = authenticated but blocked or lacking the required role/ownership**.

## API surface (prefix `/api`)

- `GET  /health` — liveness
- `GET  /categories` — categories + product counts (aggregation)
- `GET  /products` — search / filter (incl. effective price) / sort / pagination (server-side), plus
  `/featured`, `/trending`, `/recent`, `/best-selling`
- `POST /upload/image` — authenticated profile image upload (max 5 MB)
- `POST /products/seller/products` — multipart create (`file`, `thumbnail`, `previews`); file type & size derived from the upload
- `PATCH /products/seller/products/:id/archive` (alias `/seller/products/:id/archive`) — archive own product
- `PATCH /admin/products/:id/status` — approve / reject (reason) / archive
- `DELETE /admin/products/:id` — hard delete product and clean up its files
- `POST /orders` — checkout with **DB-frozen prices** → Stripe PaymentIntent
- `GET  /orders/:id/verify` — sync real Stripe status into the DB
- `GET  /orders/:id/download/:itemId` — private file, purchase-gated
- `POST /payments/webhook` — Stripe events (raw body, signature checked)
- `POST /reviews` — purchase-gated, one per product, never on own listings
- `DELETE /reviews/:id` — author only; `DELETE /reviews/admin/:id` — moderation with reason
- `POST /applications` → `PATCH /admin/applications/:id` — seller approval flips role
- `GET  /sellers/sales` — per-item ledger with gross/fee/net (aggregation)
- `GET  /admin/users` / `PATCH /admin/users/:id/role|block` — RBAC management
- `GET  /orders/admin/orders` — search by order id, order number, intent id or buyer
- `GET  /payments/admin/payments` — payment audit log
- `GET  /stats/buyer|seller|admin|platform` — dashboard aggregations
- `POST /ai/recommend` — query-based AI product recommendations from the live catalogue (with local fallback)
- `GET /ai/for-you` — personalized approved-product picks from saved and purchased products; guests get popular picks
- `POST /chatbot/chat` — Gemini-powered support/shopping chat (public, catalog-grounded, graceful fallback)
- `GET  /chatbot/status` — whether the Gemini key is configured

Every protected route runs `verifyToken` + the appropriate role guard
(`verifyAdmin` / `verifySeller` / `verifyBuyer`); blocked accounts are rejected
on every request because the user is re-loaded from the DB.

Paginated endpoints return `total`, `page`, `limit`, `currentPage`, `pageSize`,
`totalPages` (and `hasMore` where applicable) so both the client keys and the
Challenge 2 key names are present.

## Demo accounts (after seed)

| Role   | Email                   | Password |
| ------ | ----------------------- | -------- |
| Admin  | mhabuhanif230@gmail.com | Provided in the submission note / configured via `SEED_ADMIN_PASSWORD` |
| Seller | nusrat@pixelmart.com    | Provided in the submission note / configured via `SEED_SELLER_PASSWORD` |
| Buyer  | rafi@pixelmart.com      | Provided in the submission note / configured via `SEED_BUYER_PASSWORD` |

Passwords are set through the `SEED_ADMIN_PASSWORD`, `SEED_SELLER_PASSWORD` and
`SEED_BUYER_PASSWORD` environment variables (all three required by `npm run seed`),
never hardcoded in the repository.

To set a new password for the seeded admin without wiping marketplace data, run
`npm run admin:reset-password` from the server directory. Enter and confirm the
password in the terminal prompt; input is not displayed. This requires the server `.env` to
point at the same MongoDB database as the client.

Notifications are embedded in user records. `npm run migrate:notifications`
only reports the legacy notification count by default. After deploying the
embedded-notification backend, verify the configured database and run
`npm run migrate:notifications -- --apply --drop-legacy --backend-updated`.
The script verifies each migrated notification before dropping the old
`notifications` collection and refuses to drop it if a recipient or record
cannot be verified.

## Environment

See `.env.example` — all secrets live in `.env` (git-ignored). Never expose
`STRIPE_SECRET_KEY`, `BETTER_AUTH_SECRET`, `AI_API_KEY`, `GEMINI_API_KEY` or the
`SEED_*_PASSWORD` values to the client.
