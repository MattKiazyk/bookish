# BookishBirdCo

BookishBirdCo is a Next.js Faire brand-order workspace. It loads orders live from Faire and stores only the product lookup data and BookishBirdCo metadata that must persist between sessions.

## Runtime and database

The app is built for Vercel with the standard Next.js App Router. Product metadata is stored through the standard PostgreSQL driver, which works with both local Postgres and a managed Neon database; orders and Faire credentials are never written to that database.

On the first product request, the app creates its three tables if they do not exist and inserts the checked-in product, property-rule, and color seeds. The initialization is idempotent, so a brand-new database only needs a valid `DATABASE_URL`; no D1 migration or data conversion is required.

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

This mode uses `X-FAIRE-ACCESS-TOKEN`, needs no callback, and takes precedence while configured. Keep it server-only.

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

Add a Postgres integration such as [Neon from the Vercel Marketplace](https://vercel.com/marketplace/neon), then add the Faire variables from `.env.example` to the Vercel project. For OAuth, production must use `FAIRE_OAUTH_REDIRECT_URL=https://tracking.bookishbirdco.com/api/faire/oauth/callback`. The first visit to Products or Config creates and seeds the clean database automatically.

Vercel no longer offers a separate first-party Vercel Postgres product; new Postgres databases are connected through Marketplace providers. A pooled Neon `DATABASE_URL` works with the same driver used for local development.

## Product metadata and portability

Faire-owned product ID, name, status, type, and first catalog image are refreshed from Faire and remain read-only. The image is stored as a URL and shown in the Products list and order details. BookishBirdCo fields—subtype, material, stand, sticker, backing, and the optional stand/backing/words colors—are editable. Production limits are controlled centrally in Config and resolved by subtype or product type plus material. The shared component-color list is also managed in Config and starts with White and Red.

On the Orders tab, each order card totals stands, backings, and words by color. Every configured component contributes the ordered product quantity, including words, so five units of a product configured with a words color appears as five words.

The checked-in seed contains 195 products, including the spreadsheet-derived `street` subtype assignments, plus the four initial Config rules. Existing custom metadata is preserved when Faire source fields refresh.

Use **Export JSON** to make a portable backup and **Import JSON** to merge it into another deployment. Exports contain product metadata, Config rules, and the shared color list only—never orders, connection strings, or Faire credentials. Version 1 and version 2 exports remain importable.

## Optional environment settings

- `FAIRE_ACCESS_TOKEN` uses a brand-portal API key instead of OAuth.
- `FAIRE_OAUTH_ACCESS_TOKEN` skips the Connect Faire flow when you already have an OAuth token.
- `FAIRE_OAUTH_COOKIE_KEY` supplies a dedicated high-entropy key for OAuth-cookie encryption. When omitted, the app derives a domain-separated key from the application secret.
- `FAIRE_IMPORT_MAX_PAGES` limits the cursor pages processed by one import; the default is 100.
- `FAIRE_API_BASE_URL` defaults to `https://www.faire.com/external-api/v2`.

Keep `.env.local` private and do not use `NEXT_PUBLIC_` for database or Faire secrets.

## API scope

The app retrieves incoming wholesale orders and the read-only catalog for a **Faire brand**. OAuth requests `READ_ORDERS` and `READ_PRODUCTS`. Faire does not expose retailer purchase history through this API.

Official references:

- [Faire Developer Documentation](https://developers.faire.com/docs)
- [Vercel Postgres integrations](https://vercel.com/docs/postgres)
- [Connecting to Neon](https://neon.com/docs/connect/connect-from-any-app)

## Commands

- `npm run dev` — start the Next.js development server
- `npm run build` — create a Vercel-compatible production build
- `npm run start` — run the production build locally
- `npm test` — build and run the verification suite
- `npm run db:generate` — generate an optional Postgres migration from the Drizzle schema
- `npm run vercel:login` — authenticate the repo-local `mattkiazyk-3452` Vercel profile
- `npm run vercel:whoami` — verify the repo-local Vercel account
- `npm run vercel:link` — link this checkout to the `bookishbirdco` project
- `npm run deploy:preview` — create a preview deployment
- `npm run deploy:production` — deploy to `tracking.bookishbirdco.com`
