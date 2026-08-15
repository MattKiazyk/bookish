# BookishBirdCo

BookishBirdCo is a Next.js Faire brand-order workspace. It loads Faire orders and the product catalog live from Faire, while PostgreSQL persists BookishBirdCo production metadata and manually created orders that must survive between sessions.

## Runtime and database

The app is built for Vercel with the standard Next.js App Router. Product metadata and manual orders are stored through the standard PostgreSQL driver, which works with both local Postgres and a managed Neon database. Imported Faire orders remain session-only, and Faire credentials are never written to PostgreSQL. Faire remains authoritative for catalog membership and the read-only product fields shown by the app.

After an authorized Faire product load (or the first authorized Config request), the app creates its product and manual-order tables if they do not exist and inserts the checked-in metadata, property-rule, and color seeds. Seeded or stale database rows never create catalog products: they are used only when their product IDs are present in the current Faire response. Initialization is idempotent, so a brand-new database only needs a valid `DATABASE_URL`; no D1 migration or data conversion is required.

## Local setup

Requirements: Node.js 20.9 or newer, a Postgres database, and an app created in the [Faire Developer Portal](https://developers.faire.com/).

```bash
cp .env.example .env.local
npm ci
npm run dev
```

Set the Postgres connection string in `.env.local`:

```dotenv
DATABASE_URL=postgresql://user:password@host/database?sslmode=require
```

### Site password gate

Set both required site-access values in `.env.local` and in every Vercel environment:

```dotenv
SITE_PASSWORD=choose_a_strong_site_password
SITE_SESSION_SECRET=use_a_separate_high_entropy_signing_secret
```

Generate the signing secret with:

```bash
openssl rand -base64 32
```

Keep both values server-only. The signing secret must contain at least 32 characters and must differ from the site password; do not reuse either value or any Faire credential for another purpose. The app fails closed when either value is missing, blank, undersized, or reused: protected content does not become publicly accessible because of incomplete configuration.

The password gate runs ahead of every application page and API, including the Faire OAuth start, callback, and disconnect routes. Only the unlock flow and the minimal static/framework assets required to render it are public. A successful unlock creates a signed, `HttpOnly` session cookie; the password itself is not stored in the browser. The session has a 30-day sliding lifetime that renews as the authenticated browser continues to use the app. Rotating either `SITE_PASSWORD` or `SITE_SESSION_SECRET` invalidates existing sessions and requires every browser to unlock again.

For OAuth mode, also add the Faire credentials and exact callback URL:

```dotenv
FAIRE_APPLICATION_ID=your_application_id
FAIRE_APPLICATION_SECRET=your_application_secret
FAIRE_OAUTH_REDIRECT_URL=http://localhost:3000/api/faire/oauth/callback
```

Open `http://localhost:3000`, select **Connect Faire**, and approve the `READ_ORDERS` and `READ_PRODUCTS` permissions. BookishBirdCo stores the resulting token in an encrypted HTTP-only cookie, never in browser JavaScript or Postgres.

### Brand portal API token fallback

If Faire cannot complete OAuth, a brand can generate an API key from **Settings → Integrations** in the Faire brand portal. Add it to the server environment:

```dotenv
FAIRE_ACCESS_TOKEN=your_brand_portal_api_key
```

This mode uses `X-FAIRE-ACCESS-TOKEN`, needs no callback, and takes precedence while configured. Under `npm run dev`, it also authorizes manual orders without browser OAuth. The development server is bound to `127.0.0.1` so this bypass is not exposed to the local network. Keep the token server-only.

## Deploy to Vercel

This repository deploys to the `bookishbirdco` project in the `mattkiazyk-3452s-projects` Vercel team. Its CLI login is kept in a repo-local, gitignored profile so it does not replace another Vercel account configured on the same machine.

```bash
npm run vercel:login
npm run vercel:whoami
npm run vercel:link
npm run deploy:preview
npm run deploy:production
```

The login command prints a Vercel device URL instead of opening the default browser automatically. Open that URL in a clean browser session, sign in specifically as `mattkiazyk-3452`, confirm the account before approving, and then run `npm run vercel:whoami`. The login and link steps are needed once per checkout. Preview and production commands are pinned to Vercel CLI 59.1.3 and explicitly scoped to the BookishBirdCo team and project.

Add a Postgres integration such as [Neon from the Vercel Marketplace](https://vercel.com/marketplace/neon), then add the required site-access values and Faire variables from `.env.example` to the Vercel project. For OAuth, production must use `FAIRE_OAUTH_REDIRECT_URL=https://tracking.bookishbirdco.com/api/faire/oauth/callback`. The first authorized visit to Products or Config creates and seeds the clean database automatically.

Vercel no longer offers a separate first-party Vercel Postgres product; new Postgres databases are connected through Marketplace providers. A pooled Neon `DATABASE_URL` works with the same driver used for local development.

## Product metadata and portability

Faire-owned product ID, name, status, type, and first catalog image come from a fresh authorized Faire response and remain read-only. PostgreSQL can enrich a matching Faire product with BookishBirdCo fields—subtype, material, stand, sticker, backing, and the optional stand/backing/words colors—but database-only products are never returned. Production limits are controlled centrally in Config and resolved by subtype or product type plus material. The shared component-color list is also managed in Config and starts with White and Red. Config rules and colors are neither loaded nor mutable until Faire authorization succeeds.

On the Orders tab, each order card totals stands, backings, and words by color. Every configured component contributes the ordered product quantity, including words, so five units of a product configured with a words color appears as five words.

## Manual orders

The Orders tab also lists manual orders saved in PostgreSQL. Select **New order** to open the dedicated order editor, search the current Published Faire catalog, and add one or more top-level products. Duplicate product lines are supported, and every line has an independently editable positive whole-number quantity. Manual orders do not contain prices.

Customer name and order date are required, while the PO number is optional. A new order can be saved as a draft with no product lines or created in Processing with at least one line. Saved manual orders can be reopened to update their fields, products, quantities, and status, or deleted entirely. Product names, images, and production metadata always come from the latest stored Faire product record rather than an order-time snapshot.

Manual-order pages and APIs require a valid Faire OAuth cookie in production. During local `next dev` use on a loopback URL, `FAIRE_ACCESS_TOKEN` may authorize manual orders when no browser OAuth cookie is present. Manual orders are shared by everyone who signs in to the deployment through Faire OAuth. Drafts are visible in the order list but excluded from unshipped production totals; the status and source filters can be combined to isolate manual records.

The checked-in seed contains metadata for 195 Faire product IDs, including the spreadsheet-derived `street` subtype assignments, plus the four initial Config rules. Only IDs present in the current Faire catalog are displayed, and their custom metadata is preserved when Faire source fields refresh.

Use **Export metadata** to make a portable backup and **Import metadata** to merge it into another deployment. Both operations require a successful Faire catalog load. Imports apply custom metadata only to product IDs in the current Faire catalog, so a backup cannot establish catalog membership or replace Faire-owned fields. Exports never contain orders, connection strings, or Faire credentials. Version 1 and version 2 exports remain importable.

## Optional environment settings

- `FAIRE_ACCESS_TOKEN` uses a brand-portal API key instead of OAuth and authorizes manual orders only during loopback development.
- `FAIRE_OAUTH_ACCESS_TOKEN` skips the Connect Faire flow when you already have an OAuth token.
- `FAIRE_OAUTH_COOKIE_KEY` supplies a dedicated high-entropy key for OAuth-cookie encryption. When omitted, the app derives a domain-separated key from the application secret.
- `FAIRE_IMPORT_MAX_PAGES` limits the cursor pages processed by one import; the default is 100.
- `FAIRE_API_BASE_URL` defaults to `https://www.faire.com/external-api/v2`.

Keep `.env.local` private and do not use `NEXT_PUBLIC_` for the site password, session signing secret, database URL, or Faire secrets.

## API scope

The app retrieves incoming wholesale orders and the read-only catalog for a **Faire brand**. OAuth requests `READ_ORDERS` and `READ_PRODUCTS`. Faire does not expose retailer purchase history through this API.

Official references:

- [Faire Developer Documentation](https://developers.faire.com/docs)
- [Vercel Postgres integrations](https://vercel.com/docs/postgres)
- [Connecting to Neon](https://neon.com/docs/connect/connect-from-any-app)

## Commands

- `npm run dev` — start the Next.js development server on `127.0.0.1`
- `npm run build` — create a Vercel-compatible production build
- `npm run start` — run the production build locally
- `npm test` — build and run the verification suite
- `npm run db:generate` — generate an optional Postgres migration from the Drizzle schema
- `npm run vercel:login` — authenticate the repo-local `mattkiazyk-3452` Vercel profile
- `npm run vercel:whoami` — verify the repo-local Vercel account
- `npm run vercel:link` — link this checkout to the `bookishbirdco` project
- `npm run deploy:preview` — create a preview deployment
- `npm run deploy:production` — deploy to `tracking.bookishbirdco.com`
