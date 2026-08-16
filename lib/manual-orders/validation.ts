import type { FaireProductSource } from "@/lib/faire/types";

import {
  MANUAL_ORDER_STATUSES,
  type ManualOrderItemInput,
  type ManualOrderStatus,
  type ValidatedManualOrderInput,
} from "./types";

type UnknownRecord = Record<string, unknown>;

const manualOrderStatusSet = new Set<string>(MANUAL_ORDER_STATUSES);

export class ManualOrderValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ManualOrderValidationError";
    this.code = code;
  }
}

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function invalid(message: string): ManualOrderValidationError {
  return new ManualOrderValidationError("INVALID_MANUAL_ORDER", message);
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw invalid(`${label} is required.`);
  }
  return value.trim();
}

function optionalString(value: unknown, label: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw invalid(`${label} must be a string.`);
  }
  return value.trim() || null;
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function isValidManualOrderDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;

  const daysInMonth = [
    31,
    isLeapYear(year) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  return day <= daysInMonth[month - 1];
}

export function isManualOrderStatus(value: unknown): value is ManualOrderStatus {
  return typeof value === "string" && manualOrderStatusSet.has(value);
}

function parseItem(value: unknown, index: number): ManualOrderItemInput {
  const item = asRecord(value);
  if (!item) {
    throw invalid(`Item ${index + 1} must be an object.`);
  }

  const productId = requiredString(item.productId, `Item ${index + 1} product`);
  const variantId = requiredString(item.variantId, `Item ${index + 1} variant`);
  if (
    typeof item.quantity !== "number" ||
    !Number.isSafeInteger(item.quantity) ||
    item.quantity <= 0
  ) {
    throw invalid(`Item ${index + 1} quantity must be a positive whole number.`);
  }

  return { productId, variantId, quantity: item.quantity };
}

export function parseManualOrderInput(
  value: unknown,
): ValidatedManualOrderInput {
  const input = asRecord(value);
  if (!input) {
    throw invalid("The manual order body must be a JSON object.");
  }

  const customerName = requiredString(input.customerName, "Customer name");
  const orderDate = requiredString(input.orderDate, "Order date");
  if (!isValidManualOrderDate(orderDate)) {
    throw invalid("Order date must be a real date in YYYY-MM-DD format.");
  }

  if (!isManualOrderStatus(input.status)) {
    throw invalid("Status is not a supported manual order status.");
  }
  if (!Array.isArray(input.items)) {
    throw invalid("Items must be an array.");
  }

  const items = input.items.map(parseItem);
  if (input.status !== "DRAFT" && items.length === 0) {
    throw invalid("A non-draft manual order must contain at least one product.");
  }

  return {
    customerName,
    orderDate,
    poNumber: optionalString(input.poNumber, "PO number"),
    status: input.status,
    items,
  };
}

export type ManualOrderVariantSelection = Pick<
  ManualOrderItemInput,
  "productId" | "variantId"
>;

function selectionKey(selection: {
  productId: string;
  variantId: string | null;
}): string {
  return JSON.stringify([selection.productId, selection.variantId]);
}

export function newManualOrderVariantSelections(
  existingItems: readonly {
    productId: string;
    variantId: string | null;
  }[],
  requestedItems: readonly ManualOrderVariantSelection[],
): ManualOrderVariantSelection[] {
  const existingSelections = new Set(existingItems.map(selectionKey));
  const result: ManualOrderVariantSelection[] = [];
  const seen = new Set<string>();

  for (const item of requestedItems) {
    const key = selectionKey(item);
    if (!existingSelections.has(key) && !seen.has(key)) {
      seen.add(key);
      result.push({ productId: item.productId, variantId: item.variantId });
    }
  }
  return result;
}

export function assertAvailableManualOrderVariants(
  selections: readonly ManualOrderVariantSelection[],
  currentProducts: readonly FaireProductSource[],
): void {
  if (selections.length === 0) return;

  const publishedProducts = new Map(
    currentProducts
      .filter(
        (product) => product.productStatus?.toUpperCase() === "PUBLISHED",
      )
      .map((product) => [product.productId, product] as const),
  );
  const unavailable = selections.filter(
    ({ productId, variantId }) =>
      !publishedProducts
        .get(productId)
        ?.variants.some((variant) => variant.variantId === variantId),
  );
  if (unavailable.length > 0) {
    throw new ManualOrderValidationError(
      "MANUAL_ORDER_VARIANT_UNAVAILABLE",
      unavailable.length === 1
        ? "The selected variant is not available on a current Published Faire product."
        : "One or more selected variants are not available on current Published Faire products.",
    );
  }
}
