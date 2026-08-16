import assert from "node:assert/strict";
import test from "node:test";

import {
  resolveProductVariantMetadata,
  summarizeOrderComponents,
  summarizeOrdersComponents,
} from "../lib/orders/component-summary.ts";
import { manualOrderToWorkspaceOrder } from "../lib/orders/workspace-order.ts";

function variant(overrides = {}) {
  return {
    productId: "p_one",
    variantId: "v_one",
    variantName: "Blue",
    position: 0,
    isDefault: false,
    isArchived: false,
    needsMetadata: false,
    material: "acrylic",
    subtype: "street",
    hasStand: true,
    hasSticker: false,
    hasBacking: true,
    standColor: "White",
    backingColor: "Red",
    wordsColor: "White",
    maxStand: 30,
    maxBacking: 18,
    maxWords: 20,
    updatedAt: "2026-08-15T12:00:00.000Z",
    ...overrides,
  };
}

function product(overrides = {}) {
  return {
    productId: "p_one",
    productName: "Shelf sign",
    productStatus: "PUBLISHED",
    productType: "Sign",
    productImageUrl: null,
    variants: [variant()],
    ...overrides,
  };
}

function item(overrides = {}) {
  return {
    id: "line-one",
    productId: "p_one",
    variantId: "v_one",
    productName: "Shelf sign",
    variantName: "Blue",
    sku: null,
    quantity: 1,
    state: null,
    unitPrice: null,
    totalPrice: null,
    customizations: [],
    ...overrides,
  };
}

test("resolves exact archived variants and only falls back for null variant IDs", () => {
  const current = variant();
  const archived = variant({
    variantId: "v_archived",
    variantName: "Old red",
    isArchived: true,
  });
  const metadata = product({ variants: [current, archived] });

  assert.equal(resolveProductVariantMetadata(metadata, "v_archived"), archived);
  assert.equal(resolveProductVariantMetadata(metadata, "v_unknown"), null);
  assert.equal(resolveProductVariantMetadata(metadata, null), current);

  const multi = product({
    variants: [
      current,
      variant({ variantId: "v_two", variantName: "Green", position: 1 }),
    ],
  });
  assert.equal(resolveProductVariantMetadata(multi, null), null);
});

test("uses variant metadata for totals and identifies the exact variant missing a color", () => {
  const metadata = product({
    variants: [
      variant(),
      variant({
        variantId: "v_green",
        variantName: "Green",
        position: 1,
        standColor: null,
        backingColor: "Blue",
        wordsColor: null,
      }),
      variant({
        variantId: "v_yellow",
        variantName: "Yellow",
        position: 2,
        hasBacking: false,
        standColor: null,
        backingColor: null,
        wordsColor: null,
        maxWords: null,
      }),
    ],
  });
  const summary = summarizeOrderComponents(
    {
      items: [
        item({ quantity: 2 }),
        item({
          id: "line-two",
          variantId: "v_green",
          variantName: "Green",
          quantity: 3,
        }),
        item({
          id: "line-three",
          variantId: "v_yellow",
          variantName: "Yellow",
          quantity: 1,
        }),
      ],
    },
    new Map([[metadata.productId, metadata]]),
  );

  assert.deepEqual(summary.stand, [{ color: "White", quantity: 2 }]);
  assert.deepEqual(summary.backing, [
    { color: "Blue", quantity: 3 },
    { color: "Red", quantity: 2 },
  ]);
  assert.deepEqual(summary.words, [{ color: "White", quantity: 2 }]);
  assert.deepEqual(summary.missing.stand, [
    {
      productId: "p_one",
      productName: "Shelf sign",
      variantId: "v_green",
      variantName: "Green",
      quantity: 3,
    },
    {
      productId: "p_one",
      productName: "Shelf sign",
      variantId: "v_yellow",
      variantName: "Yellow",
      quantity: 1,
    },
  ]);
  assert.deepEqual(summary.missing.words, [
    {
      productId: "p_one",
      productName: "Shelf sign",
      variantId: "v_green",
      variantName: "Green",
      quantity: 3,
    },
  ]);
  assert.deepEqual(summary.variantIssues, []);
});

test("flags unknown, ambiguous, missing, and unconfigured variants without counting them", () => {
  const metadata = product({
    variants: [
      variant(),
      variant({
        variantId: "v_blank",
        variantName: "New color",
        position: 1,
        needsMetadata: true,
        material: null,
        subtype: null,
        hasStand: false,
        hasBacking: false,
        standColor: null,
        backingColor: null,
        wordsColor: null,
        maxStand: null,
        maxBacking: null,
        maxWords: null,
      }),
    ],
  });
  const summary = summarizeOrderComponents(
    {
      items: [
        item({ id: "unknown", variantId: "v_unknown", quantity: 2 }),
        item({ id: "ambiguous", variantId: null, variantName: null, quantity: 3 }),
        item({ id: "blank", variantId: "v_blank", variantName: "New color", quantity: 4 }),
        item({
          id: "missing-product",
          productId: "p_missing",
          variantId: "v_missing",
          productName: "Missing product",
          variantName: "Missing variant",
          quantity: 5,
        }),
        item({
          id: "missing-id",
          productId: null,
          variantId: null,
          productName: "No ID",
          variantName: null,
          quantity: 6,
        }),
      ],
    },
    new Map([[metadata.productId, metadata]]),
  );

  assert.deepEqual(summary.stand, []);
  assert.deepEqual(summary.backing, []);
  assert.deepEqual(summary.words, []);
  assert.deepEqual(
    Object.fromEntries(
      summary.variantIssues.map(({ reason, quantity }) => [reason, quantity]),
    ),
    {
      product_metadata_missing: 5,
      product_id_missing: 6,
      variant_metadata_required: 4,
      variant_id_required: 3,
      variant_metadata_missing: 2,
    },
  );

  const combined = summarizeOrdersComponents(
    [
      { items: [item({ variantId: "v_unknown", quantity: 2 })] },
      { items: [item({ variantId: "v_unknown", quantity: 3 })] },
    ],
    new Map([[metadata.productId, metadata]]),
  );
  assert.equal(combined.variantIssues[0].quantity, 5);
});

test("preserves manual-order variant identity in workspace order lines", () => {
  const workspace = manualOrderToWorkspaceOrder({
    id: "manual-one",
    displayId: "M-manual-one",
    customerName: "Book Nook",
    orderDate: "2026-08-15",
    poNumber: null,
    status: "PROCESSING",
    items: [
      {
        id: "item-one",
        productId: "p_one",
        variantId: "v_one",
        quantity: 2,
        position: 0,
        productName: "Shelf sign",
        variantName: "Blue",
        variantIsArchived: false,
        productStatus: "PUBLISHED",
        productType: "Sign",
        productImageUrl: null,
      },
    ],
    createdAt: "2026-08-15T12:00:00.000Z",
    updatedAt: "2026-08-15T12:00:00.000Z",
  });

  assert.equal(workspace.items[0].variantId, "v_one");
  assert.equal(workspace.items[0].variantName, "Blue");
});
