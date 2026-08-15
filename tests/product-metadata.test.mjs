import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  applyProductPropertyConfig,
  SEEDED_PRODUCT_COLORS,
  SEEDED_PRODUCT_PROPERTY_CONFIGS,
} from "../lib/product-meta/config.ts";
import { mergeFaireProductsWithLocalMetadata } from "../lib/product-meta/merge.ts";
import {
  parseProductMetadataExport,
  parseProductMetadataPatch,
  parseProductColorCreate,
  parseProductPropertyConfigPatch,
  ProductMetadataValidationError,
} from "../lib/product-meta/validation.ts";
import { PATCH as patchConfig } from "../app/api/products/config/route.ts";
import {
  orderIsPendingShipment,
  summarizeOrderComponents,
  summarizeOrdersComponents,
} from "../lib/orders/component-summary.ts";

const seed = JSON.parse(
  await readFile(new URL("../data/product-metadata.seed.json", import.meta.url), "utf8"),
);

function sampleProduct(overrides = {}) {
  return {
    productId: "p_test123",
    productName: "Test product",
    productStatus: "PUBLISHED",
    productType: "Sign",
    productImageUrl: null,
    material: "acrylic",
    subtype: "street",
    hasStand: true,
    hasSticker: false,
    hasBacking: true,
    standColor: null,
    backingColor: null,
    wordsColor: null,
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
        schemaVersion: 4,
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
      standColor: "White",
      backingColor: null,
      wordsColor: "Red",
    }),
    {
      productId: "p_test123",
      material: "wood",
      subtype: null,
      hasStand: false,
      standColor: "White",
      backingColor: null,
      wordsColor: "Red",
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

test("uses the current Faire feed for product membership and source fields", () => {
  const fallbackUpdatedAt = "2026-08-15T12:00:00.000Z";
  const storedProducts = [
    sampleProduct({
      productId: "p_matching",
      productName: "Stale database name",
      productStatus: "STALE_STATUS",
      productType: "Stale type",
      productImageUrl: "https://cdn.faire.com/stale.jpeg",
      material: "wood",
      subtype: "street",
      hasStand: true,
      hasSticker: true,
      hasBacking: true,
      standColor: "White",
      backingColor: "Red",
      wordsColor: "White",
      maxStand: 30,
      maxBacking: 18,
      maxWords: 20,
    }),
    sampleProduct({
      productId: "p_database_only",
      productName: "Database-only product",
    }),
  ];
  const faireProducts = [
    {
      productId: "p_matching",
      productName: "Current Faire name",
      productStatus: null,
      productType: null,
      productImageUrl: null,
    },
    {
      productId: "p_faire_only",
      productName: "New Faire product",
      productStatus: "PUBLISHED",
      productType: "Bookmark",
      productImageUrl: "https://cdn.faire.com/new.jpeg",
    },
  ];

  const merged = mergeFaireProductsWithLocalMetadata(
    faireProducts,
    storedProducts,
    fallbackUpdatedAt,
  );

  assert.deepEqual(
    merged.map((product) => product.productId),
    ["p_matching", "p_faire_only"],
  );
  assert.deepEqual(merged[0], {
    productId: "p_matching",
    productName: "Current Faire name",
    productStatus: null,
    productType: null,
    productImageUrl: null,
    material: "wood",
    subtype: "street",
    hasStand: true,
    hasSticker: true,
    hasBacking: true,
    standColor: "White",
    backingColor: "Red",
    wordsColor: "White",
    maxStand: 30,
    maxBacking: 18,
    maxWords: 20,
    updatedAt: "2026-08-15T03:20:24.431Z",
  });
  assert.deepEqual(merged[1], {
    productId: "p_faire_only",
    productName: "New Faire product",
    productStatus: "PUBLISHED",
    productType: "Bookmark",
    productImageUrl: "https://cdn.faire.com/new.jpeg",
    material: null,
    subtype: null,
    hasStand: false,
    hasSticker: false,
    hasBacking: false,
    standColor: null,
    backingColor: null,
    wordsColor: null,
    maxStand: null,
    maxBacking: null,
    maxWords: null,
    updatedAt: fallbackUpdatedAt,
  });
});

test("returns no products when the current Faire feed is empty", () => {
  assert.deepEqual(
    mergeFaireProductsWithLocalMetadata(
      [],
      [sampleProduct({ productId: "p_stale" })],
      "2026-08-15T12:00:00.000Z",
    ),
    [],
  );
});

test("validates shared colors and version 3 portable data", () => {
  assert.deepEqual(parseProductColorCreate({ name: "  Blue  " }), {
    name: "Blue",
  });
  const product = sampleProduct({ standColor: "White", wordsColor: "Red" });
  const parsed = parseProductMetadataExport({
    schemaVersion: 3,
    exportedAt: product.updatedAt,
    products: [product],
    configs: SEEDED_PRODUCT_PROPERTY_CONFIGS,
    colors: SEEDED_PRODUCT_COLORS,
  });
  assert.deepEqual(
    parsed.colors.map((color) => color.name),
    ["White", "Red"],
  );
  assert.equal(parsed.products[0].standColor, "White");
  assert.equal(parsed.products[0].wordsColor, "Red");
});

test("groups order component quantities by configured color", () => {
  const metadata = new Map([
    [
      "p_one",
      sampleProduct({
        productId: "p_one",
        standColor: "White",
        backingColor: "Red",
        wordsColor: "White",
      }),
    ],
    [
      "p_two",
      sampleProduct({
        productId: "p_two",
        standColor: "white",
        backingColor: null,
        wordsColor: "Red",
      }),
    ],
    [
      "p_three",
      sampleProduct({
        productId: "p_three",
        productName: "Words missing color",
        hasStand: false,
        hasBacking: false,
        maxWords: 5,
        wordsColor: null,
      }),
    ],
  ]);
  const summary = summarizeOrderComponents(
    {
      items: [
        { productId: "p_one", quantity: 2 },
        { productId: "p_two", quantity: 3 },
        { productId: "p_three", quantity: 2 },
        { productId: "p_three", quantity: 1 },
        { productId: null, quantity: 99 },
      ],
    },
    metadata,
  );
  assert.deepEqual(summary.stand, [{ color: "White", quantity: 5 }]);
  assert.deepEqual(summary.backing, [{ color: "Red", quantity: 2 }]);
  assert.deepEqual(summary.words, [
    { color: "Red", quantity: 3 },
    { color: "White", quantity: 2 },
  ]);
  assert.deepEqual(summary.missing.stand, []);
  assert.deepEqual(summary.missing.backing, [
    { productId: "p_two", productName: "Test product", quantity: 3 },
  ]);
  assert.deepEqual(summary.missing.words, [
    {
      productId: "p_three",
      productName: "Words missing color",
      quantity: 3,
    },
  ]);

  const combined = summarizeOrdersComponents(
    [
      { items: [{ productId: "p_one", quantity: 2 }] },
      {
        items: [
          { productId: "p_two", quantity: 3 },
          { productId: "p_two", quantity: 1 },
        ],
      },
    ],
    metadata,
  );
  assert.deepEqual(combined.stand, [{ color: "White", quantity: 6 }]);
  assert.deepEqual(combined.missing.backing, [
    { productId: "p_two", productName: "Test product", quantity: 4 },
  ]);
});

test("keeps only orders still pending shipment in the global summary", () => {
  assert.equal(orderIsPendingShipment({ state: "NEW" }), true);
  assert.equal(orderIsPendingShipment({ state: "PROCESSING" }), true);
  assert.equal(orderIsPendingShipment({ state: "BACKORDERED" }), true);
  assert.equal(orderIsPendingShipment({ state: "PRE_TRANSIT" }), false);
  assert.equal(orderIsPendingShipment({ state: "IN_TRANSIT" }), false);
  assert.equal(orderIsPendingShipment({ state: "DELIVERED" }), false);
  assert.equal(orderIsPendingShipment({ state: "CANCELED" }), false);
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
