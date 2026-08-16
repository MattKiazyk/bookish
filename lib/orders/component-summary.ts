import type { ImportedOrder } from "@/lib/faire/types";
import { findProductVariant } from "@/lib/product-meta/merge";
import type {
  ProductMetadata,
  ProductVariantMetadata,
} from "@/lib/product-meta/types";

export type OrderComponent = "stand" | "backing" | "words";

export interface OrderComponentColorTotal {
  color: string;
  quantity: number;
}

export interface OrderComponentMissingProduct {
  productId: string;
  productName: string;
  variantId: string;
  variantName: string;
  quantity: number;
}

export type OrderVariantIssueReason =
  | "product_id_missing"
  | "product_metadata_missing"
  | "variant_id_required"
  | "variant_metadata_missing"
  | "variant_metadata_required";

export interface OrderVariantIssue {
  productId: string | null;
  productName: string;
  variantId: string | null;
  variantName: string | null;
  quantity: number;
  reason: OrderVariantIssueReason;
}

export interface OrderComponentSummary {
  stand: OrderComponentColorTotal[];
  backing: OrderComponentColorTotal[];
  words: OrderComponentColorTotal[];
  missing: Record<OrderComponent, OrderComponentMissingProduct[]>;
  variantIssues: OrderVariantIssue[];
}

const excludedProductionSummaryStates = new Set([
  "DRAFT",
  "PRE_TRANSIT",
  "IN_TRANSIT",
  "DELIVERED",
  "CANCELED",
]);

export function orderIsPendingShipment(
  order: Pick<ImportedOrder, "state">,
): boolean {
  return !excludedProductionSummaryStates.has(order.state ?? "");
}

/**
 * Resolves the production metadata for an order line without guessing.
 * Exact Faire variant IDs may resolve archived metadata for historical orders.
 */
export function resolveProductVariantMetadata(
  product: ProductMetadata | null | undefined,
  variantId: string | null | undefined,
): ProductVariantMetadata | null {
  return product ? findProductVariant(product, variantId ?? null) : null;
}

function addQuantity(
  totals: Map<string, OrderComponentColorTotal>,
  color: string | null,
  quantity: number,
): void {
  if (!color || quantity <= 0) return;
  const key = color.toLocaleLowerCase("en-US");
  const existing = totals.get(key);
  if (existing) {
    existing.quantity += quantity;
  } else {
    totals.set(key, { color, quantity });
  }
}

function sortedTotals(
  totals: Map<string, OrderComponentColorTotal>,
): OrderComponentColorTotal[] {
  return [...totals.values()].sort((left, right) =>
    left.color.localeCompare(right.color, undefined, { sensitivity: "base" }),
  );
}

function addMissingProduct(
  products: Map<string, OrderComponentMissingProduct>,
  product: OrderComponentMissingProduct,
): void {
  if (product.quantity <= 0) return;
  const key = JSON.stringify([product.productId, product.variantId]);
  const existing = products.get(key);
  if (existing) {
    existing.quantity += product.quantity;
  } else {
    products.set(key, { ...product });
  }
}

function sortedMissingProducts(
  products: Map<string, OrderComponentMissingProduct>,
): OrderComponentMissingProduct[] {
  return [...products.values()].sort(
    (left, right) =>
      left.productName.localeCompare(right.productName, undefined, {
        sensitivity: "base",
      }) ||
      left.variantName.localeCompare(right.variantName, undefined, {
        sensitivity: "base",
      }) ||
      left.variantId.localeCompare(right.variantId),
  );
}

function addVariantIssue(
  issues: Map<string, OrderVariantIssue>,
  issue: OrderVariantIssue,
): void {
  if (issue.quantity <= 0) return;
  const key = JSON.stringify([issue.reason, issue.productId, issue.variantId]);
  const existing = issues.get(key);
  if (existing) {
    existing.quantity += issue.quantity;
  } else {
    issues.set(key, { ...issue });
  }
}

function sortedVariantIssues(
  issues: Map<string, OrderVariantIssue>,
): OrderVariantIssue[] {
  return [...issues.values()].sort(
    (left, right) =>
      left.productName.localeCompare(right.productName, undefined, {
        sensitivity: "base",
      }) ||
      (left.variantName ?? "").localeCompare(right.variantName ?? "", undefined, {
        sensitivity: "base",
      }) ||
      (left.variantId ?? "").localeCompare(right.variantId ?? "") ||
      left.reason.localeCompare(right.reason),
  );
}

function unresolvedVariantReason(
  product: ProductMetadata | undefined,
  variantId: string | null,
): OrderVariantIssueReason {
  if (!product) return "product_metadata_missing";
  return variantId ? "variant_metadata_missing" : "variant_id_required";
}

export function summarizeOrderComponents(
  order: ImportedOrder,
  productMetadataById: ReadonlyMap<string, ProductMetadata>,
): OrderComponentSummary {
  const stand = new Map<string, OrderComponentColorTotal>();
  const backing = new Map<string, OrderComponentColorTotal>();
  const words = new Map<string, OrderComponentColorTotal>();
  const missingStand = new Map<string, OrderComponentMissingProduct>();
  const missingBacking = new Map<string, OrderComponentMissingProduct>();
  const missingWords = new Map<string, OrderComponentMissingProduct>();
  const variantIssues = new Map<string, OrderVariantIssue>();

  for (const item of order.items) {
    if (!item.productId) {
      addVariantIssue(variantIssues, {
        productId: null,
        productName: item.productName,
        variantId: item.variantId,
        variantName: item.variantName,
        quantity: item.quantity,
        reason: "product_id_missing",
      });
      continue;
    }

    const product = productMetadataById.get(item.productId);
    if (!product) {
      addVariantIssue(variantIssues, {
        productId: item.productId,
        productName: item.productName,
        variantId: item.variantId,
        variantName: item.variantName,
        quantity: item.quantity,
        reason: "product_metadata_missing",
      });
      continue;
    }

    const variant = resolveProductVariantMetadata(product, item.variantId);
    if (!variant) {
      addVariantIssue(variantIssues, {
        productId: item.productId,
        productName: product.productName,
        variantId: item.variantId,
        variantName: item.variantName,
        quantity: item.quantity,
        reason: unresolvedVariantReason(product, item.variantId),
      });
      continue;
    }

    if (variant.needsMetadata) {
      addVariantIssue(variantIssues, {
        productId: product.productId,
        productName: product.productName,
        variantId: variant.variantId,
        variantName: variant.variantName,
        quantity: item.quantity,
        reason: "variant_metadata_required",
      });
      continue;
    }

    if (variant.hasStand) {
      if (variant.standColor) {
        addQuantity(stand, variant.standColor, item.quantity);
      } else {
        addMissingProduct(missingStand, {
          productId: product.productId,
          productName: product.productName,
          variantId: variant.variantId,
          variantName: variant.variantName,
          quantity: item.quantity,
        });
      }
    }

    if (variant.hasBacking) {
      if (variant.backingColor) {
        addQuantity(backing, variant.backingColor, item.quantity);
      } else {
        addMissingProduct(missingBacking, {
          productId: product.productId,
          productName: product.productName,
          variantId: variant.variantId,
          variantName: variant.variantName,
          quantity: item.quantity,
        });
      }
    }

    const requiresWords =
      variant.maxWords !== null || variant.wordsColor !== null;
    if (requiresWords) {
      if (variant.wordsColor) {
        addQuantity(words, variant.wordsColor, item.quantity);
      } else {
        addMissingProduct(missingWords, {
          productId: product.productId,
          productName: product.productName,
          variantId: variant.variantId,
          variantName: variant.variantName,
          quantity: item.quantity,
        });
      }
    }
  }

  return {
    stand: sortedTotals(stand),
    backing: sortedTotals(backing),
    words: sortedTotals(words),
    missing: {
      stand: sortedMissingProducts(missingStand),
      backing: sortedMissingProducts(missingBacking),
      words: sortedMissingProducts(missingWords),
    },
    variantIssues: sortedVariantIssues(variantIssues),
  };
}

export function summarizeOrdersComponents(
  orders: readonly ImportedOrder[],
  productMetadataById: ReadonlyMap<string, ProductMetadata>,
): OrderComponentSummary {
  const stand = new Map<string, OrderComponentColorTotal>();
  const backing = new Map<string, OrderComponentColorTotal>();
  const words = new Map<string, OrderComponentColorTotal>();
  const missingStand = new Map<string, OrderComponentMissingProduct>();
  const missingBacking = new Map<string, OrderComponentMissingProduct>();
  const missingWords = new Map<string, OrderComponentMissingProduct>();
  const variantIssues = new Map<string, OrderVariantIssue>();

  for (const order of orders) {
    const summary = summarizeOrderComponents(order, productMetadataById);
    for (const total of summary.stand) {
      addQuantity(stand, total.color, total.quantity);
    }
    for (const total of summary.backing) {
      addQuantity(backing, total.color, total.quantity);
    }
    for (const total of summary.words) {
      addQuantity(words, total.color, total.quantity);
    }
    for (const product of summary.missing.stand) {
      addMissingProduct(missingStand, product);
    }
    for (const product of summary.missing.backing) {
      addMissingProduct(missingBacking, product);
    }
    for (const product of summary.missing.words) {
      addMissingProduct(missingWords, product);
    }
    for (const issue of summary.variantIssues) {
      addVariantIssue(variantIssues, issue);
    }
  }

  return {
    stand: sortedTotals(stand),
    backing: sortedTotals(backing),
    words: sortedTotals(words),
    missing: {
      stand: sortedMissingProducts(missingStand),
      backing: sortedMissingProducts(missingBacking),
      words: sortedMissingProducts(missingWords),
    },
    variantIssues: sortedVariantIssues(variantIssues),
  };
}
