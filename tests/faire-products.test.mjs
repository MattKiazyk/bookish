import assert from "node:assert/strict";
import test from "node:test";

import { GET as loadProducts } from "../app/api/faire/products/route.ts";
import { GET as startOauth } from "../app/api/faire/oauth/start/route.ts";
import { GET as finishOauth } from "../app/api/faire/oauth/callback/route.ts";
import { verifyFaireAuthorization } from "../lib/faire/client.ts";
import { normalizeFaireProduct } from "../lib/faire/normalize.ts";

async function request(path, init = {}) {
  const request = new Request(`http://localhost${path}`, init);
  if (path.startsWith("/api/faire/oauth/start")) return startOauth(request);
  if (path.startsWith("/api/faire/oauth/callback")) return finishOauth(request);
  if (path.startsWith("/api/faire/products")) return loadProducts(request);
  throw new Error(`No test route for ${path}`);
}

async function withProcessEnvironment(values, callback) {
  const original = Object.fromEntries(
    Object.keys(values).map((key) => [key, process.env[key]]),
  );
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  try {
    return await callback();
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function cookiePair(response, name) {
  const values =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  const pattern = new RegExp(`(?:^|[,\\s])${name}=([^;,]*)`);

  for (const value of values) {
    const match = value.match(pattern);
    if (match) return `${name}=${match[1]}`;
  }

  return null;
}

const apiTokenEnvironment = {
  FAIRE_ACCESS_TOKEN: "faire_product_api_token",
  FAIRE_APPLICATION_ID: null,
  FAIRE_APPLICATION_SECRET: null,
  FAIRE_OAUTH_ACCESS_TOKEN: null,
  FAIRE_API_BASE_URL: null,
  FAIRE_IMPORT_MAX_PAGES: null,
};

const oauthEnvironment = {
  FAIRE_ACCESS_TOKEN: null,
  FAIRE_APPLICATION_ID: "app_product_test",
  FAIRE_APPLICATION_SECRET: "secret_product_test",
  FAIRE_OAUTH_ACCESS_TOKEN: null,
  FAIRE_OAUTH_REDIRECT_URL: "http://localhost/api/faire/oauth/callback",
  FAIRE_API_BASE_URL: null,
  FAIRE_IMPORT_MAX_PAGES: null,
};

test("loads and normalizes all Faire product cursor pages with an API token", async () => {
  await withProcessEnvironment(apiTokenEnvironment, async () => {
    const originalFetch = globalThis.fetch;
    const outboundRequests = [];

    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      const headers = new Headers(init.headers);
      outboundRequests.push({ url, headers });

      if (!url.searchParams.has("cursor")) {
        return Response.json({
          products: [
            {
              id: "p_first",
              name: "First product",
              lifecycle_state: "PUBLISHED",
              sale_state: "FOR_SALE",
              taxonomy_type: {
                id: "tt_bookmark",
                name: "Bookmark",
              },
              images: [
                {
                  url: "https://cdn.faire.com/first-product.jpeg",
                  tags: ["image-only-tag"],
                },
                { url: "https://cdn.faire.com/ignored-second-image.jpeg" },
              ],
              variants: [{ id: "po_blue", name: "Blue" }],
            },
          ],
          next_cursor: "next product page",
        });
      }

      assert.equal(url.searchParams.get("cursor"), "next product page");
      return Response.json({
        products: [
          {
            id: "p_second",
            name: "Second product",
            sale_state: "NOT_FOR_SALE",
            taxonomy_type: null,
          },
        ],
        next_cursor: "",
      });
    };

    try {
      const response = await request("/api/faire/products", {
        headers: { accept: "application/json", host: "localhost" },
      });

      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const body = await response.json();
      assert.deepEqual(body.products, [
        {
          productId: "p_first",
          productName: "First product",
          productStatus: "PUBLISHED",
          productType: "Bookmark",
          productImageUrl: "https://cdn.faire.com/first-product.jpeg",
          variants: [
            {
              variantId: "po_blue",
              variantName: "Blue",
              position: 0,
              isDefault: true,
            },
          ],
        },
        {
          productId: "p_second",
          productName: "Second product",
          productStatus: "NOT_FOR_SALE",
          productType: null,
          productImageUrl: null,
          variants: [
            {
              variantId: "default:p_second",
              variantName: "Default",
              position: 0,
              isDefault: true,
            },
          ],
        },
      ]);
      assert.equal(body.pageCount, 2);
      assert.equal(new Date(body.loadedAt).toISOString(), body.loadedAt);

      assert.equal(outboundRequests.length, 2);
      for (const outbound of outboundRequests) {
        assert.equal(outbound.url.pathname, "/external-api/v2/products");
        assert.equal(
          outbound.headers.get("X-FAIRE-ACCESS-TOKEN"),
          "faire_product_api_token",
        );
        assert.equal(
          outbound.headers.get("X-FAIRE-OAUTH-ACCESS-TOKEN"),
          null,
        );
        assert.equal(outbound.headers.get("X-FAIRE-APP-CREDENTIALS"), null);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("normalizes zero, one, and multiple Faire variants without replacing real IDs", () => {
  const noVariants = normalizeFaireProduct({ id: "p_none", name: "None" });
  assert.deepEqual(noVariants?.variants, [
    {
      variantId: "default:p_none",
      variantName: "Default",
      position: 0,
      isDefault: true,
    },
  ]);

  const oneVariant = normalizeFaireProduct({
    id: "p_one",
    name: "One",
    variants: [{ id: "po_real", name: "Faire's real name" }],
  });
  assert.deepEqual(oneVariant?.variants, [
    {
      variantId: "po_real",
      variantName: "Faire's real name",
      position: 0,
      isDefault: true,
    },
  ]);

  const multipleVariants = normalizeFaireProduct({
    id: "p_many",
    name: "Many",
    variants: [
      { id: "po_red", name: "Red" },
      { id: "po_green", options: [{ name: "Color", value: "Green" }] },
    ],
  });
  assert.deepEqual(multipleVariants?.variants, [
    {
      variantId: "po_red",
      variantName: "Red",
      position: 0,
      isDefault: false,
    },
    {
      variantId: "po_green",
      variantName: "Green",
      position: 1,
      isDefault: false,
    },
  ]);
});

test("verifies Faire authorization with one product request", async () => {
  await withProcessEnvironment(apiTokenEnvironment, async () => {
    const originalFetch = globalThis.fetch;
    let requestCount = 0;
    let outboundHeaders = null;

    globalThis.fetch = async (_input, init = {}) => {
      requestCount += 1;
      outboundHeaders = new Headers(init.headers);
      return Response.json({ products: [], next_cursor: "unused-next-page" });
    };

    try {
      await verifyFaireAuthorization();
      assert.equal(requestCount, 1);
      assert.equal(
        outboundHeaders?.get("X-FAIRE-ACCESS-TOKEN"),
        "faire_product_api_token",
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("loads Faire products with the encrypted browser OAuth cookie", async () => {
  await withProcessEnvironment(oauthEnvironment, async () => {
    const startResponse = await request("/api/faire/oauth/start", {
      headers: { host: "localhost" },
    });
    const authorizationLocation = new URL(startResponse.headers.get("location"));
    const state = authorizationLocation.searchParams.get("state");
    const stateCookie = cookiePair(
      startResponse,
      "bookishbirdco_faire_oauth_state",
    );
    assert.ok(state);
    assert.ok(stateCookie);

    const originalFetch = globalThis.fetch;
    let productHeaders = null;
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );

      if (url.pathname === "/api/external-api-oauth2/token") {
        return Response.json({
          access_token: "oauth_product_access_token",
          token_type: "BEARER",
        });
      }

      if (url.pathname === "/external-api/v2/products") {
        productHeaders = new Headers(init.headers);
        return Response.json({ products: [], next_cursor: "" });
      }

      throw new Error(`Unexpected outbound request: ${url}`);
    };

    try {
      const callbackResponse = await request(
        `/api/faire/oauth/callback?authorization_code=product_code&state=${encodeURIComponent(state)}`,
        {
          headers: { cookie: stateCookie, host: "localhost" },
        },
      );
      assert.equal(callbackResponse.status, 303);
      const tokenCookie = cookiePair(
        callbackResponse,
        "bookishbirdco_faire_oauth_token",
      );
      assert.ok(tokenCookie);

      const productResponse = await request("/api/faire/products", {
        headers: {
          accept: "application/json",
          cookie: tokenCookie,
          host: "localhost",
        },
      });
      assert.equal(productResponse.status, 200);
      assert.equal(
        productHeaders?.get("X-FAIRE-OAUTH-ACCESS-TOKEN"),
        "oauth_product_access_token",
      );
      assert.equal(
        productHeaders?.get("X-FAIRE-APP-CREDENTIALS"),
        Buffer.from("app_product_test:secret_product_test").toString("base64"),
      );
      assert.equal(productHeaders?.get("X-FAIRE-ACCESS-TOKEN"), null);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("stops when Faire repeats a product cursor", async () => {
  await withProcessEnvironment(apiTokenEnvironment, async () => {
    const originalFetch = globalThis.fetch;
    let requestCount = 0;
    globalThis.fetch = async () => {
      requestCount += 1;
      return Response.json({ products: [], next_cursor: "repeated" });
    };

    try {
      const response = await request("/api/faire/products", {
        headers: { accept: "application/json", host: "localhost" },
      });
      assert.equal(response.status, 502);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const body = await response.json();
      assert.equal(body.code, "FAIRE_REPEATED_CURSOR");
      assert.equal(requestCount, 2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
