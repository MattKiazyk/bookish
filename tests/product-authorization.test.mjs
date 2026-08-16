import assert from "node:assert/strict";
import test from "node:test";

import {
  GET as getProductMetadata,
  PATCH as patchProductMetadata,
} from "../app/api/products/meta/route.ts";
import {
  GET as getProductConfig,
  PATCH as patchProductConfig,
  POST as createProductColor,
} from "../app/api/products/config/route.ts";
import { GET as exportProductMetadata } from "../app/api/products/meta/export/route.ts";
import { POST as importProductMetadata } from "../app/api/products/meta/import/route.ts";
import { POST as syncProductMetadata } from "../app/api/products/meta/sync/route.ts";

const origin = "https://bookishbirdco.example";
const disconnectedEnvironment = {
  DATABASE_URL: null,
  FAIRE_ACCESS_TOKEN: null,
  FAIRE_APPLICATION_ID: null,
  FAIRE_APPLICATION_SECRET: null,
  FAIRE_OAUTH_ACCESS_TOKEN: null,
  FAIRE_OAUTH_COOKIE_KEY: null,
};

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

async function assertFaireNotConnected(label, response) {
  assert.equal(response.status, 401, `${label} should require Faire authorization`);
  assert.equal(
    response.headers.get("cache-control"),
    "no-store",
    `${label} should not cache the authorization failure`,
  );
  const body = await response.json();
  assert.equal(body.code, "FAIRE_NOT_CONNECTED", label);
}

test("product and config routes stop at Faire authorization before fetch or database access", async () => {
  await withProcessEnvironment(disconnectedEnvironment, async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error("An unauthorized product request contacted Faire.");
    };

    try {
      const patchBody = {
        productId: "p_authorization_test",
        variantId: "po_authorization_test",
        material: "wood",
      };
      const validBackup = {
        schemaVersion: 4,
        exportedAt: "2026-08-15T12:00:00.000Z",
        products: [],
        configs: [],
        colors: [],
      };
      const validConfigPatch = {
        id: "subtype-street-material-acrylic",
        maxStand: 30,
        maxBacking: 18,
        maxWords: 20,
      };
      const responses = [
        [
          "GET /api/products/meta",
          await getProductMetadata(
            new Request(`${origin}/api/products/meta`, {
              headers: { accept: "application/json" },
            }),
          ),
        ],
        [
          "POST /api/products/meta/sync",
          await syncProductMetadata(
            new Request(`${origin}/api/products/meta/sync`, {
              method: "POST",
              headers: { accept: "application/json", origin },
            }),
          ),
        ],
        [
          "PATCH /api/products/meta",
          await patchProductMetadata(
            new Request(`${origin}/api/products/meta`, {
              method: "PATCH",
              headers: {
                accept: "application/json",
                "content-type": "application/json",
                origin,
              },
              body: JSON.stringify(patchBody),
            }),
          ),
        ],
        [
          "POST /api/products/meta/import",
          await importProductMetadata(
            new Request(`${origin}/api/products/meta/import`, {
              method: "POST",
              headers: {
                accept: "application/json",
                "content-type": "application/json",
                origin,
              },
              body: JSON.stringify(validBackup),
            }),
          ),
        ],
        [
          "GET /api/products/meta/export",
          await exportProductMetadata(
            new Request(`${origin}/api/products/meta/export`, {
              headers: { accept: "application/json" },
            }),
          ),
        ],
        [
          "GET /api/products/config",
          await getProductConfig(
            new Request(`${origin}/api/products/config`, {
              headers: { accept: "application/json" },
            }),
          ),
        ],
        [
          "POST /api/products/config",
          await createProductColor(
            new Request(`${origin}/api/products/config`, {
              method: "POST",
              headers: {
                accept: "application/json",
                "content-type": "application/json",
                origin,
              },
              body: JSON.stringify({ name: "Blue" }),
            }),
          ),
        ],
        [
          "PATCH /api/products/config",
          await patchProductConfig(
            new Request(`${origin}/api/products/config`, {
              method: "PATCH",
              headers: {
                accept: "application/json",
                "content-type": "application/json",
                origin,
              },
              body: JSON.stringify(validConfigPatch),
            }),
          ),
        ],
      ];

      for (const [label, response] of responses) {
        await assertFaireNotConnected(label, response);
      }
      assert.equal(fetchCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
