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

export interface OrderSheetRequirementConfiguration {
  productType: string | null;
  subtype: string | null;
  material: string | null;
  quantity: number;
  maximumPerSheet: number | null;
  sheets: number | null;
}

export interface OrderSheetRequirementColor {
  color: string;
  quantity: number;
  sheets: number | null;
  configurations: OrderSheetRequirementConfiguration[];
}

export type OrderSheetRequirements = Record<
  OrderComponent,
  OrderSheetRequirementColor[]
>;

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

interface MutableSheetRequirement extends OrderSheetRequirementConfiguration {
  color: string;
}

function normalizedKey(value: string | null): string {
  return value?.trim().toLocaleLowerCase("en-US") ?? "";
}

function addSheetRequirement(
  requirements: Map<string, MutableSheetRequirement>,
  metadata: ProductMetadata,
  color: string,
  maximumPerSheet: number | null,
  quantity: number,
): void {
  if (quantity <= 0) return;
  const usableMaximum =
    maximumPerSheet !== null && maximumPerSheet > 0 ? maximumPerSheet : null;
  const key = [
    normalizedKey(color),
    normalizedKey(metadata.productType),
    normalizedKey(metadata.subtype),
    normalizedKey(metadata.material),
    usableMaximum ?? "missing",
  ].join("|");
  const existing = requirements.get(key);

  if (existing) {
    existing.quantity += quantity;
    existing.sheets =
      existing.maximumPerSheet === null
        ? null
        : Math.ceil(existing.quantity / existing.maximumPerSheet);
    return;
  }

  requirements.set(key, {
    color,
    productType: metadata.productType,
    subtype: metadata.subtype,
    material: metadata.material,
    quantity,
    maximumPerSheet: usableMaximum,
    sheets: usableMaximum === null ? null : Math.ceil(quantity / usableMaximum),
  });
}

function groupSheetRequirements(
  requirements: Map<string, MutableSheetRequirement>,
): OrderSheetRequirementColor[] {
  const colors = new Map<string, OrderSheetRequirementColor>();

  for (const requirement of requirements.values()) {
    const colorKey = normalizedKey(requirement.color);
    const configuration: OrderSheetRequirementConfiguration = {
      productType: requirement.productType,
      subtype: requirement.subtype,
      material: requirement.material,
      quantity: requirement.quantity,
      maximumPerSheet: requirement.maximumPerSheet,
      sheets: requirement.sheets,
    };
    const existing = colors.get(colorKey);

    if (existing) {
      existing.quantity += requirement.quantity;
      existing.configurations.push(configuration);
      existing.sheets =
        existing.sheets === null || requirement.sheets === null
          ? null
          : existing.sheets + requirement.sheets;
    } else {
      colors.set(colorKey, {
        color: requirement.color,
        quantity: requirement.quantity,
        sheets: requirement.sheets,
        configurations: [configuration],
      });
    }
  }

  return [...colors.values()]
    .map((color) => ({
      ...color,
      configurations: color.configurations.sort((left, right) => {
        const leftLabel = [left.subtype || left.productType, left.material]
          .filter(Boolean)
          .join(" ");
        const rightLabel = [right.subtype || right.productType, right.material]
          .filter(Boolean)
          .join(" ");
        return leftLabel.localeCompare(rightLabel, undefined, {
          sensitivity: "base",
        });
      }),
    }))
    .sort((left, right) =>
      left.color.localeCompare(right.color, undefined, { sensitivity: "base" }),
    );
}

export function summarizeOrderSheetRequirements(
  order: ImportedOrder,
  productMetadataById: ReadonlyMap<string, ProductMetadata>,
): OrderSheetRequirements {
  const stand = new Map<string, MutableSheetRequirement>();
  const backing = new Map<string, MutableSheetRequirement>();
  const words = new Map<string, MutableSheetRequirement>();

  for (const item of order.items) {
    if (!item.productId || item.quantity <= 0) continue;
    const metadata = productMetadataById.get(item.productId);
    if (!metadata) continue;

    if (metadata.hasStand && metadata.standColor) {
      addSheetRequirement(
        stand,
        metadata,
        metadata.standColor,
        metadata.maxStand,
        item.quantity,
      );
    }
    if (metadata.hasBacking && metadata.backingColor) {
      addSheetRequirement(
        backing,
        metadata,
        metadata.backingColor,
        metadata.maxBacking,
        item.quantity,
      );
    }
    if (metadata.wordsColor) {
      addSheetRequirement(
        words,
        metadata,
        metadata.wordsColor,
        metadata.maxWords,
        item.quantity,
      );
    }
  }

  return {
    stand: groupSheetRequirements(stand),
    backing: groupSheetRequirements(backing),
    words: groupSheetRequirements(words),
  };
}
