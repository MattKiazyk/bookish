import type { ImportedOrder } from "@/lib/faire/types";
import type { ProductMetadata } from "@/lib/product-meta/types";

export type OrderComponent = "stand" | "backing" | "words";

export interface OrderComponentColorTotal {
  color: string;
  quantity: number;
}

export interface OrderComponentMissingProduct {
  productId: string;
  productName: string;
  quantity: number;
}

export interface OrderComponentSummary {
  stand: OrderComponentColorTotal[];
  backing: OrderComponentColorTotal[];
  words: OrderComponentColorTotal[];
  missing: Record<OrderComponent, OrderComponentMissingProduct[]>;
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
  productId: string,
  productName: string,
  quantity: number,
): void {
  if (quantity <= 0) return;
  const existing = products.get(productId);
  if (existing) {
    existing.quantity += quantity;
  } else {
    products.set(productId, { productId, productName, quantity });
  }
}

function sortedMissingProducts(
  products: Map<string, OrderComponentMissingProduct>,
): OrderComponentMissingProduct[] {
  return [...products.values()].sort((left, right) =>
    left.productName.localeCompare(right.productName, undefined, {
      sensitivity: "base",
    }),
  );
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

  for (const item of order.items) {
    if (!item.productId) continue;
    const metadata = productMetadataById.get(item.productId);
    if (!metadata) continue;

    if (metadata.hasStand) {
      if (metadata.standColor) {
        addQuantity(stand, metadata.standColor, item.quantity);
      } else {
        addMissingProduct(
          missingStand,
          metadata.productId,
          metadata.productName,
          item.quantity,
        );
      }
    }

    if (metadata.hasBacking) {
      if (metadata.backingColor) {
        addQuantity(backing, metadata.backingColor, item.quantity);
      } else {
        addMissingProduct(
          missingBacking,
          metadata.productId,
          metadata.productName,
          item.quantity,
        );
      }
    }

    const requiresWords = metadata.maxWords !== null || metadata.wordsColor !== null;
    if (requiresWords) {
      if (metadata.wordsColor) {
        addQuantity(words, metadata.wordsColor, item.quantity);
      } else {
        addMissingProduct(
          missingWords,
          metadata.productId,
          metadata.productName,
          item.quantity,
        );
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
      addMissingProduct(
        missingStand,
        product.productId,
        product.productName,
        product.quantity,
      );
    }
    for (const product of summary.missing.backing) {
      addMissingProduct(
        missingBacking,
        product.productId,
        product.productName,
        product.quantity,
      );
    }
    for (const product of summary.missing.words) {
      addMissingProduct(
        missingWords,
        product.productId,
        product.productName,
        product.quantity,
      );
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
  };
}
