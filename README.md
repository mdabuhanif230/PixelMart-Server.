# PixelMart API — Express + TypeScript

Backend for the PixelMart digital-product marketplace. Powers authentication checks,
the product catalogue, orders, Stripe payments, dashboards and AI recommendations
for the Next.js client.

## Stack

- **Runtime**: Node.js + Express 5 + TypeScript (ESM)
- **Database**: MongoDB via Mongoose — 6 collections, indexed for the hot queries
- **Auth**: Better Auth session (on the Next.js side) → HS256 **JWT** verified here
- **Payments**: Stripe PaymentIntents + webhook (raw-body signature verification)
- **Uploads**: Multer — public images in `uploads/`, private product files in `private/`
- **Validation**: Zod on every request body
- **AI discovery**: query-based `/api/ai/recommend` through Express, plus a local relevance fallback
- **Personalized picks**: `/api/ai/for-you` ranks approved products from wishlist and paid-purchase interests without adding a collection
- **Chatbot**: Google Gemini `/api/chatbot/chat` with live catalogue context and key kept server-side

## Quick start

```bash
npm install
cp .env.example .env        # fill in MONGODB_URI, BETTER_AUTH_SECRET, Stripe keys, GEMINI_API_KEY
npm run seed                # demo data (admin/seller/buyer accounts, 17 products, orders)
npm run dev                 # http://localhost:5000
```

`BETTER_AUTH_SECRET` **must match** the client's `BETTER_AUTH_SECRET` — it signs the
JWT that this API verifies.

The chatbot needs `GEMINI_API_KEY` (server-side only) from Google AI Studio;
`GEMINI_MODEL` defaults to `gemini-3.5-flash-lite`. When the key is missing or the
API is unreachable, `/api/chatbot/chat` returns a friendly canned reply with
`source: "fallback"` so the UI never hard-errors.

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
| `npm run migrate:notifications` | dry-run legacy notification migration |

CI runs typecheck → test → build on every push/PR (`.github/workflows/ci.yml`).
`mongodb-memory-server` downloads mongod in CI; locally set `MONGOMS_SYSTEM_BINARY`
to reuse an existing binary.

Note: the seeded admin password lives in `src/seed/seed.ts` for the demo only —
replace it with a `SEED_ADMIN_PASSWORD` env value before sharing this repo.

## API surface (prefix `/api`)

