import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  applyProductPropertyConfig,
  SEEDED_PRODUCT_COLORS,
  SEEDED_PRODUCT_PROPERTY_CONFIGS,
} from "../lib/product-meta/config.ts";
import {
  parseProductMetadataExport,
  parseProductMetadataPatch,
  parseProductColorCreate,
  parseProductPropertyConfigPatch,
  ProductMetadataValidationError,
} from "../lib/product-meta/validation.ts";
import { PATCH as patchConfig } from "../app/api/products/config/route.ts";
import {
  summarizeOrderComponents,
  summarizeOrderSheetRequirements,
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
});

test("calculates printing sheets by color and metadata configuration", () => {
  const metadata = new Map([
    [
      "p_acrylic",
      sampleProduct({
        productId: "p_acrylic",
        productName: "Acrylic stand",
        standColor: "White",
        maxStand: 9,
      }),
    ],
    [
      "p_wood",
      sampleProduct({
        productId: "p_wood",
        productName: "Wood stand",
        material: "wood",
        subtype: null,
        standColor: "white",
        maxStand: 5,
      }),
    ],
    [
      "p_missing",
      sampleProduct({
        productId: "p_missing",
        productName: "Backing without maximum",
        hasStand: false,
        backingColor: "Red",
        maxBacking: null,
      }),
    ],
  ]);
  const requirements = summarizeOrderSheetRequirements(
    {
      items: [
        { productId: "p_acrylic", quantity: 12 },
        { productId: "p_wood", quantity: 6 },
        { productId: "p_missing", quantity: 4 },
      ],
    },
    metadata,
  );

  assert.equal(requirements.stand.length, 1);
  assert.equal(requirements.stand[0].color, "White");
  assert.equal(requirements.stand[0].quantity, 18);
  assert.equal(requirements.stand[0].sheets, 4);
  assert.deepEqual(
    requirements.stand[0].configurations.map((configuration) => ({
      material: configuration.material,
      quantity: configuration.quantity,
      maximumPerSheet: configuration.maximumPerSheet,
      sheets: configuration.sheets,
    })),
    [
      { material: "wood", quantity: 6, maximumPerSheet: 5, sheets: 2 },
      { material: "acrylic", quantity: 12, maximumPerSheet: 9, sheets: 2 },
    ],
  );
  assert.equal(requirements.backing[0].color, "Red");
  assert.equal(requirements.backing[0].quantity, 4);
  assert.equal(requirements.backing[0].sheets, null);
  assert.equal(requirements.backing[0].configurations[0].maximumPerSheet, null);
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
