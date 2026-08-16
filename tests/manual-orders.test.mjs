import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  DELETE as deleteManualOrder,
  GET as getManualOrder,
  PATCH as patchManualOrder,
  PUT as putManualOrder,
} from "../app/api/manual-orders/[id]/route.ts";
import {
  GET as listManualOrders,
  POST as createManualOrder,
} from "../app/api/manual-orders/route.ts";
import { serializeFaireAccessTokenCookie } from "../lib/faire/oauth.ts";
import {
  loadCurrentFaireOAuthProductCatalog,
  loadCurrentFaireOAuthProductFeed,
  verifyFaireOAuthRequestAuthorization,
} from "../lib/product-meta/catalog.ts";
import {
  assertAvailableManualOrderVariants,
  isValidManualOrderDate,
  ManualOrderValidationError,
  newManualOrderVariantSelections,
  parseManualOrderInput,
} from "../lib/manual-orders/validation.ts";

const origin = "https://bookishbirdco.example";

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

const serverTokenEnvironment = {
  DATABASE_URL: null,
  FAIRE_ACCESS_TOKEN: "server_api_token_must_not_authorize",
  FAIRE_APPLICATION_ID: "manual_order_app",
  FAIRE_APPLICATION_SECRET: "manual_order_secret",
  FAIRE_OAUTH_ACCESS_TOKEN: "server_oauth_token_must_not_authorize",
  FAIRE_OAUTH_COOKIE_KEY: "manual_order_cookie_key",
  FAIRE_API_BASE_URL: null,
  FAIRE_IMPORT_MAX_PAGES: null,
};

const validBody = JSON.stringify({
  customerName: "Book Nook",
  orderDate: "2026-08-15",
  poNumber: "PO-42",
  status: "PROCESSING",
  items: [{ productId: "p_one", variantId: "v_blue", quantity: 2 }],
});

test("validates and normalizes the complete manual-order input", () => {
  assert.deepEqual(
    parseManualOrderInput({
      customerName: "  Book Nook  ",
      orderDate: "2024-02-29",
      poNumber: "   ",
      status: "DRAFT",
      items: [
        {
          productId: " p_one ",
          variantId: " v_blue ",
          quantity: Number.MAX_SAFE_INTEGER,
        },
        { productId: "p_one", variantId: "v_red", quantity: 1 },
      ],
    }),
    {
      customerName: "Book Nook",
      orderDate: "2024-02-29",
      poNumber: null,
      status: "DRAFT",
      items: [
        {
          productId: "p_one",
          variantId: "v_blue",
          quantity: Number.MAX_SAFE_INTEGER,
        },
        { productId: "p_one", variantId: "v_red", quantity: 1 },
      ],
    },
  );
});

test("allows an empty draft but requires an item for every non-draft status", () => {
  assert.equal(
    parseManualOrderInput({
      customerName: "Book Nook",
      orderDate: "2026-08-15",
      status: "DRAFT",
      items: [],
    }).items.length,
    0,
  );

  assert.throws(
    () =>
      parseManualOrderInput({
        customerName: "Book Nook",
        orderDate: "2026-08-15",
        status: "NEW",
        items: [],
      }),
    (error) =>
      error instanceof ManualOrderValidationError &&
      /at least one product/.test(error.message),
  );
});

test("requires customer, a real YYYY-MM-DD date, and positive whole quantities", () => {
  assert.equal(isValidManualOrderDate("2024-02-29"), true);
  assert.equal(isValidManualOrderDate("2023-02-29"), false);
  assert.equal(isValidManualOrderDate("2026-13-01"), false);
  assert.equal(isValidManualOrderDate("08/15/2026"), false);

  for (const body of [
    {
      customerName: " ",
      orderDate: "2026-08-15",
      status: "DRAFT",
      items: [],
    },
    {
      customerName: "Book Nook",
      orderDate: "2023-02-29",
      status: "DRAFT",
      items: [],
    },
    {
      customerName: "Book Nook",
      orderDate: "2026-08-15",
      status: "PROCESSING",
      items: [{ productId: "p_one", variantId: "v_one", quantity: 1.5 }],
    },
    {
      customerName: "Book Nook",
      orderDate: "2026-08-15",
      status: "PROCESSING",
      items: [{ productId: "p_one", variantId: "v_one", quantity: 0 }],
    },
    {
      customerName: "Book Nook",
      orderDate: "2026-08-15",
      status: "PROCESSING",
      items: [{ productId: "p_one", quantity: 1 }],
    },
  ]) {
    assert.throws(() => parseManualOrderInput(body), ManualOrderValidationError);
  }
});

test("permits duplicate lines while identifying only newly selected variants", () => {
  assert.deepEqual(
    newManualOrderVariantSelections(
      [{ productId: "p_existing", variantId: "v_existing" }],
      [
        { productId: "p_existing", variantId: "v_existing" },
        { productId: "p_existing", variantId: "v_new" },
        { productId: "p_existing", variantId: "v_new" },
        { productId: "p_other", variantId: "v_other" },
      ],
    ),
    [
      { productId: "p_existing", variantId: "v_new" },
      { productId: "p_other", variantId: "v_other" },
    ],
  );
});

test("accepts only current variants on Published Faire products for new lines", () => {
  const products = [
    {
      productId: "p_published",
      productName: "Published",
      productStatus: "PUBLISHED",
      productType: null,
      productImageUrl: null,
      variants: [
        {
          variantId: "v_published",
          variantName: "Blue",
          position: 0,
          isDefault: true,
        },
      ],
    },
    {
      productId: "p_draft",
      productName: "Draft",
      productStatus: "DRAFT",
      productType: null,
      productImageUrl: null,
      variants: [
        {
          variantId: "v_draft",
          variantName: "Red",
          position: 0,
          isDefault: true,
        },
      ],
    },
  ];

  assert.doesNotThrow(() =>
    assertAvailableManualOrderVariants(
      [{ productId: "p_published", variantId: "v_published" }],
      products,
    ),
  );
  assert.throws(
    () =>
      assertAvailableManualOrderVariants(
        [{ productId: "p_draft", variantId: "v_draft" }],
        products,
      ),
    (error) =>
      error instanceof ManualOrderValidationError &&
      error.code === "MANUAL_ORDER_VARIANT_UNAVAILABLE",
  );
  assert.throws(
    () =>
      assertAvailableManualOrderVariants(
        [{ productId: "p_published", variantId: "v_missing" }],
        products,
      ),
    ManualOrderValidationError,
  );
});

test("server-wide Faire tokens cannot authorize any manual-order route in test", async () => {
  await withProcessEnvironment(
    { ...serverTokenEnvironment, NODE_ENV: "test" },
    async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      return Response.json({ products: [], next_cursor: "" });
    };

    try {
      const context = { params: Promise.resolve({ id: "manual-id" }) };
      const requests = [
        listManualOrders(new Request(`${origin}/api/manual-orders`)),
        createManualOrder(
          new Request(`${origin}/api/manual-orders`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin,
            },
            body: validBody,
          }),
        ),
        getManualOrder(
          new Request(`${origin}/api/manual-orders/manual-id`),
          context,
        ),
        putManualOrder(
          new Request(`${origin}/api/manual-orders/manual-id`, {
            method: "PUT",
            headers: {
              "content-type": "application/json",
              origin,
            },
            body: validBody,
          }),
          context,
        ),
        patchManualOrder(
          new Request(`${origin}/api/manual-orders/manual-id`, {
            method: "PATCH",
            headers: {
              "content-type": "application/json",
              origin,
            },
            body: validBody,
          }),
          context,
        ),
        deleteManualOrder(
          new Request(`${origin}/api/manual-orders/manual-id`, {
            method: "DELETE",
            headers: { origin },
          }),
          context,
        ),
      ];

      const responses = await Promise.all(requests);
      for (const response of responses) {
        assert.equal(response.status, 401);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal((await response.json()).code, "FAIRE_OAUTH_REQUIRED");
      }
      assert.equal(fetchCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
    },
  );
});

test("cookie verification ignores configured API and environment OAuth tokens in test", async () => {
  await withProcessEnvironment(
    { ...serverTokenEnvironment, NODE_ENV: "test" },
    async () => {
    const cookie = (
      await serializeFaireAccessTokenCookie("browser_cookie_token", false, null)
    ).split(";", 1)[0];
    const originalFetch = globalThis.fetch;
    let outboundHeaders = null;
    let fetchCalls = 0;
    globalThis.fetch = async (_input, init = {}) => {
      fetchCalls += 1;
      outboundHeaders = new Headers(init.headers);
      return Response.json({ products: [], next_cursor: "" });
    };

    try {
      await verifyFaireOAuthRequestAuthorization(
        new Request(`${origin}/api/manual-orders`, {
          headers: { cookie },
        }),
      );
      assert.equal(fetchCalls, 1);
      assert.equal(
        outboundHeaders?.get("X-FAIRE-OAUTH-ACCESS-TOKEN"),
        "browser_cookie_token",
      );
      assert.equal(outboundHeaders?.get("X-FAIRE-ACCESS-TOKEN"), null);
      assert.notEqual(
        outboundHeaders?.get("X-FAIRE-OAUTH-ACCESS-TOKEN"),
        process.env.FAIRE_OAUTH_ACCESS_TOKEN,
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
    },
  );
});

test("production and test refuse environment tokens for manual-order authorization", async () => {
  for (const nodeEnvironment of ["production", "test"]) {
    await withProcessEnvironment(
      { ...serverTokenEnvironment, NODE_ENV: nodeEnvironment },
      async () => {
        const originalFetch = globalThis.fetch;
        let fetchCalls = 0;
        globalThis.fetch = async () => {
          fetchCalls += 1;
          return Response.json({ products: [], next_cursor: "" });
        };

        try {
          const request = new Request(
            "http://localhost:3000/api/manual-orders",
          );
          await assert.rejects(
            () => verifyFaireOAuthRequestAuthorization(request),
            (error) =>
              error?.code === "FAIRE_OAUTH_REQUIRED" && error?.status === 401,
          );
          await assert.rejects(
            () => loadCurrentFaireOAuthProductFeed(request),
            (error) =>
              error?.code === "FAIRE_OAUTH_REQUIRED" && error?.status === 401,
          );
          await assert.rejects(
            () => loadCurrentFaireOAuthProductCatalog(request),
            (error) =>
              error?.code === "FAIRE_OAUTH_REQUIRED" && error?.status === 401,
          );
          assert.equal(fetchCalls, 0, nodeEnvironment);
        } finally {
          globalThis.fetch = originalFetch;
        }
      },
    );
  }
});

test("development uses FAIRE_ACCESS_TOKEN as the no-cookie fallback on loopback URLs", async () => {
  await withProcessEnvironment(
    {
      ...serverTokenEnvironment,
      NODE_ENV: "development",
      FAIRE_ACCESS_TOKEN: "development_api_token",
    },
    async () => {
      const originalFetch = globalThis.fetch;
      const outboundHeaders = [];
      globalThis.fetch = async (_input, init = {}) => {
        outboundHeaders.push(new Headers(init.headers));
        return Response.json({
          products: [
            {
              id: "p_development",
              name: "Development product",
              lifecycle_state: "PUBLISHED",
            },
          ],
          next_cursor: "",
        });
      };

      try {
        for (const requestUrl of [
          "http://localhost:3000/api/manual-orders",
          "http://127.0.0.1:3000/api/manual-orders",
          "http://[::1]:3000/api/manual-orders",
        ]) {
          const request = new Request(requestUrl);
          await verifyFaireOAuthRequestAuthorization(request);
          const feed = await loadCurrentFaireOAuthProductFeed(request);
          assert.equal(feed.products[0]?.productId, "p_development");
        }

        assert.equal(outboundHeaders.length, 6);
        for (const headers of outboundHeaders) {
          assert.equal(
            headers.get("X-FAIRE-ACCESS-TOKEN"),
            "development_api_token",
          );
          assert.equal(headers.get("X-FAIRE-OAUTH-ACCESS-TOKEN"), null);
          assert.equal(headers.get("X-FAIRE-APP-CREDENTIALS"), null);
        }
      } finally {
        globalThis.fetch = originalFetch;
      }
    },
  );
});

test("development does not use FAIRE_OAUTH_ACCESS_TOKEN as the fallback", async () => {
  await withProcessEnvironment(
    {
      ...serverTokenEnvironment,
      NODE_ENV: "development",
      FAIRE_ACCESS_TOKEN: null,
      FAIRE_OAUTH_ACCESS_TOKEN: "environment_oauth_token_must_not_authorize",
    },
    async () => {
      const originalFetch = globalThis.fetch;
      let fetchCalls = 0;
      globalThis.fetch = async () => {
        fetchCalls += 1;
        return Response.json({ products: [], next_cursor: "" });
      };

      try {
        await assert.rejects(
          () =>
            verifyFaireOAuthRequestAuthorization(
              new Request("http://localhost:3000/api/manual-orders"),
            ),
          (error) =>
            error?.code === "FAIRE_OAUTH_REQUIRED" && error?.status === 401,
        );
        assert.equal(fetchCalls, 0);
      } finally {
        globalThis.fetch = originalFetch;
      }
    },
  );
});

test("development does not replace a malformed OAuth cookie with the API token", async () => {
  await withProcessEnvironment(
    {
      ...serverTokenEnvironment,
      NODE_ENV: "development",
      FAIRE_ACCESS_TOKEN: "development_fallback_token",
    },
    async () => {
      const originalFetch = globalThis.fetch;
      let fetchCalls = 0;
      globalThis.fetch = async () => {
        fetchCalls += 1;
        return Response.json({ products: [], next_cursor: "" });
      };

      try {
        await assert.rejects(
          () =>
            verifyFaireOAuthRequestAuthorization(
              new Request("http://localhost:3000/api/manual-orders", {
                headers: {
                  cookie: "bookishbirdco_faire_oauth_token=malformed",
                },
              }),
            ),
          (error) =>
            error?.code === "FAIRE_OAUTH_REQUIRED" && error?.status === 401,
        );
        assert.equal(fetchCalls, 0);
      } finally {
        globalThis.fetch = originalFetch;
      }
    },
  );
});

test("development does not replace a rejected browser OAuth cookie with the API token", async () => {
  await withProcessEnvironment(
    {
      ...serverTokenEnvironment,
      NODE_ENV: "development",
      FAIRE_ACCESS_TOKEN: "development_fallback_token",
    },
    async () => {
      const cookie = (
        await serializeFaireAccessTokenCookie("expired_cookie_token", false, null)
      ).split(";", 1)[0];
      const originalFetch = globalThis.fetch;
      const attemptedTokens = [];
      globalThis.fetch = async (_input, init = {}) => {
        const token = new Headers(init.headers).get(
          "X-FAIRE-OAUTH-ACCESS-TOKEN",
        );
        attemptedTokens.push(token);
        return token === "expired_cookie_token"
          ? Response.json({ error: "expired" }, { status: 401 })
          : Response.json({ products: [], next_cursor: "" });
      };

      try {
        await assert.rejects(
          () =>
            verifyFaireOAuthRequestAuthorization(
              new Request("http://localhost:3000/api/manual-orders", {
                headers: { cookie },
              }),
            ),
          (error) =>
            error?.code === "FAIRE_AUTHENTICATION_FAILED" &&
            error?.status === 401,
        );
        assert.deepEqual(attemptedTokens, ["expired_cookie_token"]);
      } finally {
        globalThis.fetch = originalFetch;
      }
    },
  );
});

test("development fallback is limited to loopback requests", async () => {
  await withProcessEnvironment(
    {
      ...serverTokenEnvironment,
      NODE_ENV: "development",
      FAIRE_ACCESS_TOKEN: "development_fallback_token",
    },
    async () => {
      const originalFetch = globalThis.fetch;
      let fetchCalls = 0;
      globalThis.fetch = async () => {
        fetchCalls += 1;
        return Response.json({ products: [], next_cursor: "" });
      };

      try {
        await assert.rejects(
          () =>
            verifyFaireOAuthRequestAuthorization(
              new Request(`${origin}/api/manual-orders`),
            ),
          (error) =>
            error?.code === "FAIRE_OAUTH_REQUIRED" && error?.status === 401,
        );
        assert.equal(fetchCalls, 0);
      } finally {
        globalThis.fetch = originalFetch;
      }
    },
  );
});

test("mutations reject cross-origin requests before authorization or writes", async () => {
  await withProcessEnvironment(serverTokenEnvironment, async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error("Cross-origin mutation contacted Faire.");
    };

    try {
      const createResponse = await createManualOrder(
        new Request(`${origin}/api/manual-orders`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://attacker.example",
          },
          body: validBody,
        }),
      );
      const deleteResponse = await deleteManualOrder(
        new Request(`${origin}/api/manual-orders/manual-id`, {
          method: "DELETE",
          headers: { origin: "https://attacker.example" },
        }),
        { params: Promise.resolve({ id: "manual-id" }) },
      );
      assert.equal(createResponse.status, 403);
      assert.equal(deleteResponse.status, 403);
      assert.equal(fetchCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("schema and runtime initialization preserve duplicate variant lines and migrate legacy rows", async () => {
  const [schema, store, migration] = await Promise.all([
    readFile(new URL("../db/schema.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/manual-orders/store.ts", import.meta.url), "utf8"),
    readFile(
      new URL("../drizzle/0003_yummy_katie_power.sql", import.meta.url),
      "utf8",
    ),
  ]);
  const sources = `${schema}\n${store}\n${migration}`;

  assert.match(sources, /manual_order_item/);
  assert.match(sources, /ON DELETE CASCADE|onDelete: "cascade"/);
  assert.match(sources, /BIGINT|bigint\("quantity"/);
  assert.match(sources, /manual_order_item_quantity_positive/);
  assert.match(sources, /variant_id/);
  assert.match(sources, /manual_order_item_product_variant_fk/);
  assert.match(store, /ADD COLUMN IF NOT EXISTS variant_id/);
  assert.match(store, /BACKFILL_MANUAL_ORDER_ITEM_VARIANTS_SQL/);
  assert.match(store, /WHERE NOT is_archived/);
  assert.match(store, /pg_advisory_xact_lock/);
  assert.doesNotMatch(store, /NOT is_archived OR/);
  assert.doesNotMatch(
    sources,
    /UNIQUE\s*\(\s*"?order_id"?\s*,\s*"?product_id"?/i,
  );
});
