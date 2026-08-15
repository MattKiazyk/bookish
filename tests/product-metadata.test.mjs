import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  applyProductPropertyConfig,
  SEEDED_PRODUCT_PROPERTY_CONFIGS,
} from "../lib/product-meta/config.ts";
import {
  parseProductMetadataExport,
  parseProductMetadataPatch,
  parseProductPropertyConfigPatch,
  ProductMetadataValidationError,
} from "../lib/product-meta/validation.ts";
import { PATCH as patchConfig } from "../app/api/products/config/route.ts";

const seed = JSON.parse(
  await readFile(new URL("../data/product-metadata.seed.json", import.meta.url), "utf8"),
);

function sampleProduct(overrides = {}) {
  return {
    productId: "p_test123",
    productName: "Test product",
    productStatus: "PUBLISHED",
    productType: "Sign",
    material: "acrylic",
    subtype: "street",
    hasStand: true,
    hasSticker: false,
    hasBacking: true,
    maxStand: null,
    maxBacking: null,
    maxWords: null,
    updatedAt: "2026-08-15T03:20:24.431Z",
    ...overrides,
  };
}

test("keeps the checked-in spreadsheet-derived seed", () => {
  const parsed = parseProductMetadataExport(seed);
  assert.equal(parsed.products.length, 195);

  const streetMatches = parsed.products.filter(
    (product) =>
      product.productType?.toLowerCase() === "sign" &&
      product.productName.toLowerCase().includes("acrylic shelf sign w/ stand"),
  );
  assert.equal(streetMatches.length, 32);
  assert.ok(streetMatches.every((product) => product.subtype === "street"));
});

test("accepts version 1 backups and version 2 backups with Config rules", () => {
  const product = sampleProduct();
  const versionOne = parseProductMetadataExport({
    schemaVersion: 1,
    exportedAt: product.updatedAt,
    products: [{ ...product, subtype: undefined }],
  });
  assert.equal(versionOne.products[0].subtype, null);
  assert.deepEqual(versionOne.configs, []);

  const versionTwo = parseProductMetadataExport({
    schemaVersion: 2,
    exportedAt: product.updatedAt,
    products: [product],
    configs: SEEDED_PRODUCT_PROPERTY_CONFIGS,
  });
  assert.equal(versionTwo.configs.length, 4);
});

test("rejects duplicate product IDs and unsupported backup versions", () => {
  const product = sampleProduct();
  assert.throws(
    () =>
      parseProductMetadataExport({
        schemaVersion: 2,
        exportedAt: product.updatedAt,
        products: [product, product],
        configs: [],
      }),
    ProductMetadataValidationError,
  );
  assert.throws(
    () =>
      parseProductMetadataExport({
        schemaVersion: 3,
        exportedAt: product.updatedAt,
        products: [],
        configs: [],
      }),
    /unsupported schema version/i,
  );
});

test("only permits BookishBirdCo metadata fields in product edits", () => {
  assert.deepEqual(
    parseProductMetadataPatch({
      productId: "p_test123",
      material: "wood",
      subtype: null,
      hasStand: false,
    }),
    {
      productId: "p_test123",
      material: "wood",
      subtype: null,
      hasStand: false,
    },
  );

  assert.throws(
    () =>
      parseProductMetadataPatch({
        productId: "p_test123",
        productName: "Not editable",
      }),
    /unsupported field: productName/i,
  );
  assert.throws(
    () =>
      parseProductMetadataPatch({ productId: "p_test123", maxStand: 99 }),
    /unsupported field: maxStand/i,
  );
});

test("derives nullable limits with subtype precedence", () => {
  const product = sampleProduct();
  const resolved = applyProductPropertyConfig(
    product,
    SEEDED_PRODUCT_PROPERTY_CONFIGS,
  );
  assert.equal(resolved.maxStand, 30);
  assert.equal(resolved.maxBacking, 18);
  assert.equal(resolved.maxWords, 20);

  const patch = parseProductPropertyConfigPatch({
    id: "subtype-street-material-acrylic",
    maxStand: null,
    maxBacking: 8,
    maxWords: 12,
  });
  assert.deepEqual(patch, {
    id: "subtype-street-material-acrylic",
    maxStand: null,
    maxBacking: 8,
    maxWords: 12,
  });
});

test("rejects cross-origin Config changes before database access", async () => {
  const response = await patchConfig(
    new Request("https://bookishbirdco.example/api/products/config", {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: "https://malicious.example",
      },
      body: "{}",
    }),
  );
  assert.equal(response.status, 403);
  assert.equal((await response.json()).code, "INVALID_PROPERTY_CONFIG_ORIGIN");
});

test("uses Postgres schema and contains no Cloudflare runtime imports", async () => {
  const [schemaSource, databaseSource, storeSource] = await Promise.all([
    readFile(new URL("../db/schema.ts", import.meta.url), "utf8"),
    readFile(new URL("../db/index.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/product-meta/store.ts", import.meta.url), "utf8"),
  ]);
  assert.match(schemaSource, /drizzle-orm\/pg-core/);
  assert.match(databaseSource, /drizzle-orm\/node-postgres/);
  assert.doesNotMatch(`${schemaSource}\n${databaseSource}\n${storeSource}`, /cloudflare:workers|D1Database|drizzle-orm\/d1/);
});
