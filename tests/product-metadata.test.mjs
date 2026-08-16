import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { PATCH as patchConfig } from "../app/api/products/config/route.ts";
import {
  applyProductPropertyConfig,
  SEEDED_PRODUCT_COLORS,
  SEEDED_PRODUCT_PROPERTY_CONFIGS,
} from "../lib/product-meta/config.ts";
import {
  findProductVariant,
  mergeFaireProductsWithLocalMetadata,
  selectImportableProductMetadata,
} from "../lib/product-meta/merge.ts";
import { canonicalizeImportedProductMetadataColors } from "../lib/product-meta/store.ts";
import {
  parseLegacyProductMetadataSeed,
  parseProductColorCreate,
  parseProductMetadataExport,
  parseProductMetadataPatch,
  parseProductPropertyConfigPatch,
  ProductMetadataValidationError,
} from "../lib/product-meta/validation.ts";

const seed = JSON.parse(
  await readFile(
    new URL("../data/product-metadata.seed.json", import.meta.url),
    "utf8",
  ),
);

const UPDATED_AT = "2026-08-15T03:20:24.431Z";

function sampleVariant(overrides = {}) {
  return {
    productId: "p_test123",
    variantId: "po_test123",
    variantName: "Blue",
    position: 0,
    isDefault: true,
    isArchived: false,
    needsMetadata: false,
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
    updatedAt: UPDATED_AT,
    ...overrides,
  };
}

function sampleProduct(overrides = {}) {
  return {
    productId: "p_test123",
    productName: "Test product",
    productStatus: "PUBLISHED",
    productType: "Sign",
    productImageUrl: null,
    variants: [sampleVariant()],
    ...overrides,
  };
}

function sourceVariant(overrides = {}) {
  return {
    variantId: "po_test123",
    variantName: "Blue",
    position: 0,
    isDefault: true,
    ...overrides,
  };
}

function sourceProduct(overrides = {}) {
  return {
    productId: "p_test123",
    productName: "Test product",
    productStatus: "PUBLISHED",
    productType: "Sign",
    productImageUrl: null,
    variants: [sourceVariant()],
    ...overrides,
  };
}

test("keeps the checked-in spreadsheet-derived legacy seed", () => {
  const products = parseLegacyProductMetadataSeed(seed);
  assert.equal(products.length, 195);

  const streetMatches = products.filter(
    (product) =>
      product.productType?.toLowerCase() === "sign" &&
      product.productName.toLowerCase().includes("acrylic shelf sign w/ stand"),
  );
  assert.equal(streetMatches.length, 32);
  assert.ok(streetMatches.every((product) => product.subtype === "street"));
});

test("accepts hierarchical version 4 portable metadata only", () => {
  const product = sampleProduct();
  const parsed = parseProductMetadataExport({
    schemaVersion: 4,
    exportedAt: UPDATED_AT,
    products: [product],
    configs: SEEDED_PRODUCT_PROPERTY_CONFIGS,
    colors: SEEDED_PRODUCT_COLORS,
  });
  assert.equal(parsed.schemaVersion, 4);
  assert.equal(parsed.products[0].variants[0].variantId, "po_test123");
  assert.equal(parsed.configs.length, 4);

  assert.throws(
    () =>
      parseProductMetadataExport({
        schemaVersion: 3,
        exportedAt: UPDATED_AT,
        products: [],
        configs: [],
        colors: [],
      }),
    /unsupported schema version/i,
  );
});

test("rejects duplicate product and per-product variant IDs", () => {
  const product = sampleProduct();
  assert.throws(
    () =>
      parseProductMetadataExport({
        schemaVersion: 4,
        exportedAt: UPDATED_AT,
        products: [product, product],
        configs: [],
        colors: [],
      }),
    ProductMetadataValidationError,
  );
  assert.throws(
    () =>
      parseProductMetadataExport({
        schemaVersion: 4,
        exportedAt: UPDATED_AT,
        products: [
          sampleProduct({ variants: [sampleVariant(), sampleVariant()] }),
        ],
        configs: [],
        colors: [],
      }),
    /duplicate variant ID/i,
  );
});

test("requires a product and variant ID and permits only editable metadata", () => {
  assert.deepEqual(
    parseProductMetadataPatch({
      productId: "p_test123",
      variantId: "po_test123",
      material: "wood",
      subtype: null,
      hasStand: false,
      standColor: "White",
      backingColor: null,
      wordsColor: "Red",
    }),
    {
      productId: "p_test123",
      variantId: "po_test123",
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
        variantId: "po_test123",
        productName: "Not editable",
      }),
    /unsupported field: productName/i,
  );
  assert.throws(
    () =>
      parseProductMetadataPatch({
        productId: "p_test123",
        variantId: "po_test123",
        maxStand: 99,
      }),
    /unsupported field: maxStand/i,
  );
  assert.throws(
    () => parseProductMetadataPatch({ productId: "p_test123", material: "wood" }),
    /variantId must be a string/i,
  );
});

test("uses current Faire source fields and keeps removed variants archived", () => {
  const fallbackUpdatedAt = "2026-08-15T12:00:00.000Z";
  const storedProducts = [
    sampleProduct({
      productId: "p_matching",
      productName: "Stale database name",
      productStatus: "STALE_STATUS",
      productType: "Stale type",
      productImageUrl: "https://cdn.faire.com/stale.jpeg",
      variants: [
        sampleVariant({
          productId: "p_matching",
          variantId: "po_current",
          variantName: "Stale blue name",
          isDefault: false,
          material: "wood",
          standColor: "White",
        }),
        sampleVariant({
          productId: "p_matching",
          variantId: "po_removed",
          variantName: "Old red",
          position: 1,
          isDefault: false,
          wordsColor: "Red",
        }),
      ],
    }),
    sampleProduct({
      productId: "p_database_only",
      productName: "Database-only product",
    }),
  ];
  const faireProducts = [
    sourceProduct({
      productId: "p_matching",
      productName: "Current Faire name",
      productStatus: null,
      productType: null,
      productImageUrl: null,
      variants: [
        sourceVariant({
          variantId: "po_current",
          variantName: "Current blue name",
          isDefault: false,
        }),
        sourceVariant({
          variantId: "po_new",
          variantName: "Green",
          position: 1,
          isDefault: false,
        }),
      ],
    }),
  ];

  const merged = mergeFaireProductsWithLocalMetadata(
    faireProducts,
    storedProducts,
    fallbackUpdatedAt,
  );

  assert.deepEqual(merged.map((product) => product.productId), ["p_matching"]);
  assert.equal(merged[0].productName, "Current Faire name");
  assert.deepEqual(
    merged[0].variants.map((variant) => [
      variant.variantId,
      variant.variantName,
      variant.isArchived,
      variant.needsMetadata,
    ]),
    [
      ["po_current", "Current blue name", false, false],
      ["po_new", "Green", false, true],
      ["po_removed", "Old red", true, false],
    ],
  );
  assert.equal(merged[0].variants[0].material, "wood");
  assert.equal(merged[0].variants[1].material, null);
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

test("resolves exact archived variants and defaults only missing IDs", () => {
  const active = sampleVariant({ isDefault: true });
  const archived = sampleVariant({
    variantId: "po_archived",
    isDefault: false,
    isArchived: true,
  });
  const product = sampleProduct({ variants: [active, archived] });
  assert.equal(findProductVariant(product, "po_archived"), archived);
  assert.equal(findProductVariant(product, "po_unknown"), null);
  assert.equal(findProductVariant(product, null), active);
});

test("restores backup-only variants as archived and preserves current Faire source fields", () => {
  const backup = sampleProduct({
    variants: [
      sampleVariant({
        variantId: "po_current",
        variantName: "Stale current name",
        position: 9,
        isDefault: false,
        isArchived: true,
      }),
      sampleVariant({
        variantId: "po_removed",
        variantName: "Removed after export",
        position: 1,
        isDefault: true,
        isArchived: false,
      }),
    ],
  });
  const selected = selectImportableProductMetadata(
    [backup, sampleProduct({ productId: "p_not_current" })],
    [
      sourceProduct({
        variants: [
          sourceVariant({
            variantId: "po_current",
            variantName: "Current Faire name",
            position: 0,
            isDefault: true,
          }),
        ],
      }),
    ],
  );

  assert.equal(selected.length, 1);
  assert.deepEqual(
    selected[0].variants.map((variant) => ({
      id: variant.variantId,
      name: variant.variantName,
      position: variant.position,
      isDefault: variant.isDefault,
      isArchived: variant.isArchived,
    })),
    [
      {
        id: "po_current",
        name: "Current Faire name",
        position: 0,
        isDefault: true,
        isArchived: false,
      },
      {
        id: "po_removed",
        name: "Removed after export",
        position: 1,
        isDefault: false,
        isArchived: true,
      },
    ],
  );
});

test("canonicalizes imported variant colors before persistence", () => {
  const [canonical] = canonicalizeImportedProductMetadataColors(
    [
      sampleProduct({
        variants: [
          sampleVariant({
            standColor: "white",
            backingColor: "RED",
            wordsColor: null,
          }),
        ],
      }),
    ],
    SEEDED_PRODUCT_COLORS,
  );
  assert.equal(canonical.variants[0].standColor, "White");
  assert.equal(canonical.variants[0].backingColor, "Red");
  assert.throws(
    () =>
      canonicalizeImportedProductMetadataColors(
        [
          sampleProduct({
            variants: [sampleVariant({ standColor: "Missing blue" })],
          }),
        ],
        SEEDED_PRODUCT_COLORS,
      ),
    /not in the configured color list/i,
  );
});

test("validates shared colors in version 4 variant metadata", () => {
  assert.deepEqual(parseProductColorCreate({ name: "  Blue  " }), {
    name: "Blue",
  });
  const product = sampleProduct({
    variants: [sampleVariant({ standColor: "White", wordsColor: "Red" })],
  });
  const parsed = parseProductMetadataExport({
    schemaVersion: 4,
    exportedAt: UPDATED_AT,
    products: [product],
    configs: SEEDED_PRODUCT_PROPERTY_CONFIGS,
    colors: SEEDED_PRODUCT_COLORS,
  });
  assert.deepEqual(
    parsed.colors.map((color) => color.name),
    ["White", "Red"],
  );
  assert.equal(parsed.products[0].variants[0].standColor, "White");
  assert.equal(parsed.products[0].variants[0].wordsColor, "Red");
});

test("derives nullable limits for each variant with subtype precedence", () => {
  const resolved = applyProductPropertyConfig(
    sampleVariant(),
    "Sign",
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

test("uses an indexed Postgres variant table and no Cloudflare runtime", async () => {
  const [schemaSource, databaseSource, storeSource] = await Promise.all([
    readFile(new URL("../db/schema.ts", import.meta.url), "utf8"),
    readFile(new URL("../db/index.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/product-meta/store.ts", import.meta.url), "utf8"),
  ]);
  assert.match(schemaSource, /product_variant_metadata/);
  assert.match(schemaSource, /product_variant_metadata_product_id_idx/);
  assert.match(storeSource, /importProductMetadataExport[\s\S]*database\.transaction/);
  assert.match(storeSource, /syncFaireProductSources[\s\S]*database\.transaction/);
  assert.match(storeSource, /pg_advisory_xact_lock/);
  assert.match(schemaSource, /drizzle-orm\/pg-core/);
  assert.match(databaseSource, /drizzle-orm\/node-postgres/);
  assert.doesNotMatch(
    `${schemaSource}\n${databaseSource}\n${storeSource}`,
    /cloudflare:workers|D1Database|drizzle-orm\/d1/,
  );
});
