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
  if (
    typeof item.quantity !== "number" ||
    !Number.isSafeInteger(item.quantity) ||
    item.quantity <= 0
  ) {
    throw invalid(`Item ${index + 1} quantity must be a positive whole number.`);
  }

  return { productId, quantity: item.quantity };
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

export function newManualOrderProductIds(
  existingItems: readonly Pick<ManualOrderItemInput, "productId">[],
  requestedItems: readonly Pick<ManualOrderItemInput, "productId">[],
): string[] {
  const existingProductIds = new Set(
    existingItems.map((item) => item.productId),
  );
  const result: string[] = [];
  const seen = new Set<string>();

  for (const item of requestedItems) {
    if (
      !existingProductIds.has(item.productId) &&
      !seen.has(item.productId)
    ) {
      seen.add(item.productId);
      result.push(item.productId);
    }
  }
  return result;
}

export function assertPublishedManualOrderProducts(
  productIds: readonly string[],
  currentProducts: readonly FaireProductSource[],
): void {
  if (productIds.length === 0) return;

  const publishedProductIds = new Set(
    currentProducts
      .filter(
        (product) => product.productStatus?.toUpperCase() === "PUBLISHED",
      )
      .map((product) => product.productId),
  );
  const unavailable = productIds.filter(
    (productId) => !publishedProductIds.has(productId),
  );
  if (unavailable.length > 0) {
    throw new ManualOrderValidationError(
      "MANUAL_ORDER_PRODUCT_UNAVAILABLE",
      unavailable.length === 1
        ? "The selected product is not a current Published Faire product."
        : "One or more selected products are not current Published Faire products.",
    );
  }
}
