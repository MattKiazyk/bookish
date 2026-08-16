import type {
  ImportedAddress,
  ImportedCustomization,
  ImportedMoney,
  ImportedOrder,
  ImportedOrderItem,
  ImportedRetailer,
  FaireProductSource,
  FaireProductVariantSource,
} from "./types";

type UnknownRecord = Record<string, unknown>;

export interface ParsedFaireOrdersPage {
  orders: unknown[];
  nextCursor: string | null;
}

export interface ParsedFaireProductsPage {
  products: unknown[];
  nextCursor: string | null;
}

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function firstValue(
  record: UnknownRecord | null,
  keys: readonly string[],
): unknown {
  if (!record) {
    return undefined;
  }

  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null) {
      return value;
    }
  }

  return undefined;
}

function firstRecord(
  record: UnknownRecord | null,
  keys: readonly string[],
): UnknownRecord | null {
  for (const key of keys) {
    const candidate = asRecord(record?.[key]);
    if (candidate) {
      return candidate;
    }
  }

  return null;
}

function optionalString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }

  return null;
}

function readString(
  record: UnknownRecord | null,
  keys: readonly string[],
): string | null {
  return optionalString(firstValue(record, keys));
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function readNumber(
  record: UnknownRecord | null,
  keys: readonly string[],
): number | null {
  return finiteNumber(firstValue(record, keys));
}

function normalizeCurrency(
  value: unknown,
  fallback: string | null = null,
): string | null {
  const currency = optionalString(value) ?? fallback;
  return currency ? currency.toUpperCase() : null;
}

function normalizeMinorAmount(value: unknown): number | null {
  const amount = finiteNumber(value);
  return amount === null ? null : Math.round(amount);
}

function moneyFromObject(
  value: unknown,
  fallbackCurrency: string | null,
): ImportedMoney | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }

  const explicitMinor = normalizeMinorAmount(
    firstValue(record, [
      "amount_minor",
      "amountMinor",
      "amount_cents",
      "amountCents",
      "cents",
      "minor_units",
      "minorUnits",
    ]),
  );
  const decimalAmount = finiteNumber(
    firstValue(record, ["amount", "value", "price"]),
  );
  const amountMinor =
    explicitMinor ?? (decimalAmount === null ? null : Math.round(decimalAmount * 100));

  if (amountMinor === null) {
    return null;
  }

  return {
    amountMinor,
    currencyCode: normalizeCurrency(
      firstValue(record, ["currency_code", "currencyCode", "currency"]),
      fallbackCurrency,
    ),
  };
}

function readMoney(
  record: UnknownRecord | null,
  objectKeys: readonly string[],
  minorKeys: readonly string[],
  fallbackCurrency: string | null,
): ImportedMoney | null {
  for (const key of objectKeys) {
    const money = moneyFromObject(record?.[key], fallbackCurrency);
    if (money) {
      return money;
    }
  }

  const amountMinor = normalizeMinorAmount(firstValue(record, minorKeys));
  return amountMinor === null
    ? null
    : {
        amountMinor,
        currencyCode: fallbackCurrency,
      };
}

function normalizeTimestamp(value: unknown): string | null {
  const input = optionalString(value);
  if (!input) {
    return null;
  }

  // Faire examples can use the compact ISO-8601 date form (YYYYMMDDThhmmssZ).
  const compactMatch = input.match(
    /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2}(?:\.\d+)?)(Z|[+-]\d{2}:?\d{2})$/,
  );
  const parseable = compactMatch
    ? `${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}T${compactMatch[4]}:${compactMatch[5]}:${compactMatch[6]}${compactMatch[7]}`
    : input;
  const timestamp = Date.parse(parseable);

  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function normalizeCustomization(
  value: unknown,
  fallbackName: string,
): ImportedCustomization | null {
  if (typeof value === "string" || typeof value === "number") {
    const normalizedValue = optionalString(value);
    return normalizedValue
      ? { name: fallbackName, value: normalizedValue }
      : null;
  }

  const record = asRecord(value);
  if (!record) {
    return null;
  }

  const name =
    readString(record, [
      "name",
      "label",
      "option_name",
      "optionName",
      "type",
    ]) ?? fallbackName;
  const normalizedValue = readString(record, [
    "value",
    "text",
    "option_value",
    "optionValue",
    "selection",
  ]);

  return normalizedValue ? { name, value: normalizedValue } : null;
}

function normalizeCustomizations(value: unknown): ImportedCustomization[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => {
      const customization = normalizeCustomization(entry, `Option ${index + 1}`);
      return customization ? [customization] : [];
    });
  }

  const record = asRecord(value);
  if (!record) {
    return [];
  }

  return Object.entries(record).flatMap(([name, entry]) => {
    const customization = normalizeCustomization(entry, name);
    return customization ? [customization] : [];
  });
}

function normalizeAddress(order: UnknownRecord): ImportedAddress | null {
  const address = firstRecord(order, [
    "address",
    "shipping_address",
    "shippingAddress",
    "ship_to",
    "shipTo",
  ]);
  if (!address) {
    return null;
  }

  const normalized: ImportedAddress = {
    name: readString(address, ["name", "full_name", "fullName"]),
    company: readString(address, [
      "company",
      "company_name",
      "companyName",
      "business_name",
      "businessName",
    ]),
    address1: readString(address, [
      "address1",
      "address_1",
      "line1",
      "line_1",
      "street",
    ]),
    address2: readString(address, [
      "address2",
      "address_2",
      "line2",
      "line_2",
    ]),
    city: readString(address, ["city", "locality"]),
    region: readString(address, [
      "state",
      "state_code",
      "stateCode",
      "province",
      "province_code",
      "provinceCode",
      "region",
    ]),
    postalCode: readString(address, [
      "postal_code",
      "postalCode",
      "postcode",
      "zip",
      "zip_code",
      "zipCode",
    ]),
    countryCode: readString(address, [
      "country_code",
      "countryCode",
      "country",
    ]),
  };

  return Object.values(normalized).some((value) => value !== null)
    ? normalized
    : null;
}

function normalizeRetailer(
  order: UnknownRecord,
  address: ImportedAddress | null,
): ImportedRetailer {
  const retailer = firstRecord(order, [
    "retailer",
    "retailer_profile",
    "retailerProfile",
    "customer",
  ]);

  return {
    id:
      readString(order, ["retailer_id", "retailerId", "customer_id", "customerId"]) ??
      readString(retailer, ["id", "retailer_id", "retailerId"]),
    name:
      readString(retailer, [
        "name",
        "business_name",
        "businessName",
        "company_name",
        "companyName",
      ]) ??
      address?.company ??
      address?.name ??
      null,
  };
}

function normalizeOrderItem(
  value: unknown,
  index: number,
  orderId: string,
  orderCurrency: string | null,
): ImportedOrderItem | null {
  const item = asRecord(value);
  if (!item) {
    return null;
  }

  const product = firstRecord(item, ["product"]);
  const variant = firstRecord(item, ["variant", "product_variant", "productVariant"]);
  const productId =
    readString(item, ["product_id", "productId"]) ?? readString(product, ["id"]);
  const variantId =
    readString(item, ["variant_id", "variantId"]) ?? readString(variant, ["id"]);
  const sku =
    readString(item, ["sku"]) ??
    readString(variant, ["sku"]) ??
    readString(product, ["sku"]);
  const id =
    readString(item, ["id", "item_id", "itemId", "order_item_id", "orderItemId"]) ??
    `${orderId}:${variantId ?? productId ?? sku ?? "item"}:${index}`;
  const quantityValue = readNumber(item, ["quantity", "qty", "units"]);
  const quantity = quantityValue === null ? 0 : Math.max(0, Math.trunc(quantityValue));
  const itemCurrency = normalizeCurrency(
    firstValue(item, ["currency_code", "currencyCode", "currency"]),
    orderCurrency,
  );
  const unitPrice = readMoney(
    item,
    ["unit_price", "unitPrice", "price", "wholesale_price", "wholesalePrice"],
    [
      "unit_price_cents",
      "unitPriceCents",
      "price_cents",
      "priceCents",
      "wholesale_price_cents",
      "wholesalePriceCents",
    ],
    itemCurrency,
  );
  const explicitTotalPrice = readMoney(
    item,
    ["total_price", "totalPrice", "line_total", "lineTotal"],
    [
      "total_price_cents",
      "totalPriceCents",
      "total_cents",
      "totalCents",
      "line_total_cents",
      "lineTotalCents",
    ],
    itemCurrency,
  );

  return {
    id,
    productId,
    variantId,
    productName:
      readString(item, ["product_name", "productName", "name"]) ??
      readString(product, ["name", "title"]) ??
      "Unnamed product",
    variantName:
      readString(item, ["variant_name", "variantName"]) ??
      readString(variant, ["name", "title"]),
    sku,
    quantity,
    state: readString(item, ["state", "status"]),
    unitPrice,
    totalPrice:
      explicitTotalPrice ??
      (unitPrice
        ? {
            amountMinor: unitPrice.amountMinor * quantity,
            currencyCode: unitPrice.currencyCode,
          }
        : null),
    customizations: normalizeCustomizations(
      firstValue(item, [
        "customizations",
        "customization",
        "options",
        "variant_options",
        "variantOptions",
      ]),
    ),
  };
}

function sumItemTotals(items: ImportedOrderItem[]): ImportedMoney | null {
  if (items.length === 0 || items.some((item) => item.totalPrice === null)) {
    return null;
  }

  const currencies = new Set(
    items
      .map((item) => item.totalPrice?.currencyCode ?? null)
      .filter((currency): currency is string => currency !== null),
  );
  if (currencies.size > 1) {
    return null;
  }

  return {
    amountMinor: items.reduce(
      (sum, item) => sum + (item.totalPrice?.amountMinor ?? 0),
      0,
    ),
    currencyCode: currencies.values().next().value ?? null,
  };
}

export function normalizeFaireOrder(value: unknown): ImportedOrder | null {
  const order = asRecord(value);
  if (!order) {
    return null;
  }

  const id = readString(order, ["id", "order_id", "orderId"]);
  if (!id) {
    return null;
  }

  const currency = normalizeCurrency(
    firstValue(order, ["currency_code", "currencyCode", "currency"]),
  );
  const rawItems = firstValue(order, ["items", "order_items", "orderItems", "line_items", "lineItems"]);
  const items = Array.isArray(rawItems)
    ? rawItems.flatMap((item, index) => {
        const normalized = normalizeOrderItem(item, index, id, currency);
        return normalized ? [normalized] : [];
      })
    : [];
  const shippingAddress = normalizeAddress(order);
  const computedSubtotal = sumItemTotals(items);
  const subtotal =
    readMoney(
      order,
      ["subtotal", "order_subtotal", "orderSubtotal"],
      [
        "subtotal_cents",
        "subtotalCents",
        "order_subtotal_cents",
        "orderSubtotalCents",
      ],
      currency,
    ) ?? computedSubtotal;
  const total =
    readMoney(
      order,
      ["total", "order_total", "orderTotal"],
      [
        "total_cents",
        "totalCents",
        "order_total_cents",
        "orderTotalCents",
        "total_amount_cents",
        "totalAmountCents",
      ],
      currency,
    ) ?? subtotal;

  return {
    id,
    displayId:
      readString(order, [
        "display_id",
        "displayId",
        "order_number",
        "orderNumber",
        "number",
      ]) ?? id,
    state: readString(order, ["state", "status"]),
    createdAt: normalizeTimestamp(
      firstValue(order, ["created_at", "createdAt", "creation_date", "creationDate"]),
    ),
    updatedAt: normalizeTimestamp(
      firstValue(order, ["updated_at", "updatedAt", "modified_at", "modifiedAt"]),
    ),
    retailer: normalizeRetailer(order, shippingAddress),
    shippingAddress,
    items,
    itemCount: items.length,
    totalQuantity: items.reduce((sum, item) => sum + item.quantity, 0),
    subtotal,
    total,
  };
}

function cursorFromRecord(record: UnknownRecord | null): string | null {
  return readString(record, [
    "next_cursor",
    "nextCursor",
    "cursor",
    "after_cursor",
    "afterCursor",
  ]);
}

export function parseFaireOrdersPage(value: unknown): ParsedFaireOrdersPage {
  if (Array.isArray(value)) {
    return { orders: value, nextCursor: null };
  }

  const root = asRecord(value);
  if (!root) {
    throw new TypeError("Faire returned an invalid orders payload.");
  }

  const dataRecord = asRecord(root.data);
  const ordersValue =
    firstValue(root, ["orders", "results", "items"]) ??
    firstValue(dataRecord, ["orders", "results", "items"]) ??
    (Array.isArray(root.data) ? root.data : undefined);
  if (!Array.isArray(ordersValue)) {
    throw new TypeError("Faire returned an orders payload without an orders list.");
  }

  const page =
    firstRecord(root, ["page", "pagination", "page_info", "pageInfo"]) ??
    firstRecord(dataRecord, ["page", "pagination", "page_info", "pageInfo"]);
  const meta = firstRecord(root, ["meta", "metadata"]);
  const metaPage = firstRecord(meta, ["page", "pagination", "page_info", "pageInfo"]);

  return {
    orders: ordersValue,
    nextCursor:
      cursorFromRecord(page) ??
      cursorFromRecord(metaPage) ??
      readString(root, ["cursor", "next_cursor", "nextCursor"]),
  };
}

export function normalizeFaireProduct(
  value: unknown,
): FaireProductSource | null {
  const product = asRecord(value);
  if (!product) {
    return null;
  }

  const productId = readString(product, ["id", "product_id", "productId"]);
  const productName = readString(product, ["name", "title"]);
  if (!productId || !productName) {
    return null;
  }

  const taxonomyType = firstRecord(product, [
    "taxonomy_type",
    "taxonomyType",
  ]);
  const images = firstValue(product, ["images"]);
  const firstImage = Array.isArray(images) ? asRecord(images[0]) : null;
  const rawVariants = firstValue(product, ["variants", "product_variants", "productVariants"]);
  const variantsById = new Map<string, Omit<FaireProductVariantSource, "isDefault">>();

  if (Array.isArray(rawVariants)) {
    for (const [position, rawVariant] of rawVariants.entries()) {
      const variant = asRecord(rawVariant);
      const variantId = readString(variant, ["id", "variant_id", "variantId"]);
      if (!variantId || variantsById.has(variantId)) {
        continue;
      }

      const options = firstValue(variant, ["options"]);
      const optionValues = Array.isArray(options)
        ? options.flatMap((rawOption) => {
            const value = readString(asRecord(rawOption), ["value"]);
            return value ? [value] : [];
          })
        : [];
      const variantName =
        readString(variant, ["name", "title"]) ??
        (optionValues.length > 0
          ? optionValues.join(" / ")
          : `Variant ${position + 1}`);

      variantsById.set(variantId, {
        variantId,
        variantName,
        position,
      });
    }
  }

  const variants: FaireProductVariantSource[] =
    variantsById.size === 0
      ? [
          {
            variantId: `default:${productId}`,
            variantName: "Default",
            position: 0,
            isDefault: true,
          },
        ]
      : Array.from(variantsById.values()).map((variant) => ({
          ...variant,
          isDefault: variantsById.size === 1,
        }));

  return {
    productId,
    productName,
    productStatus: readString(product, [
      "lifecycle_state",
      "lifecycleState",
      "sale_state",
      "saleState",
    ]),
    productType: readString(taxonomyType, ["name"]),
    productImageUrl: readString(firstImage, ["url", "image_url", "imageUrl"]),
    variants,
  };
}

export function parseFaireProductsPage(
  value: unknown,
): ParsedFaireProductsPage {
  if (Array.isArray(value)) {
    return { products: value, nextCursor: null };
  }

  const root = asRecord(value);
  if (!root) {
    throw new TypeError("Faire returned an invalid products payload.");
  }

  const dataRecord = asRecord(root.data);
  const productsValue =
    firstValue(root, ["products", "results", "items"]) ??
    firstValue(dataRecord, ["products", "results", "items"]) ??
    (Array.isArray(root.data) ? root.data : undefined);
  if (!Array.isArray(productsValue)) {
    throw new TypeError(
      "Faire returned a products payload without a products list.",
    );
  }

  const page =
    firstRecord(root, ["page", "pagination", "page_info", "pageInfo"]) ??
    firstRecord(dataRecord, [
      "page",
      "pagination",
      "page_info",
      "pageInfo",
    ]);
  const meta = firstRecord(root, ["meta", "metadata"]);
  const metaPage = firstRecord(meta, [
    "page",
    "pagination",
    "page_info",
    "pageInfo",
  ]);

  return {
    products: productsValue,
    nextCursor:
      cursorFromRecord(page) ??
      cursorFromRecord(metaPage) ??
      cursorFromRecord(meta) ??
      cursorFromRecord(dataRecord) ??
      readString(root, ["cursor", "next_cursor", "nextCursor"]),
  };
}

export function latestOrderWatermark(orders: ImportedOrder[]): string | null {
  let latestTimestamp = Number.NEGATIVE_INFINITY;
  let latest: string | null = null;

  for (const order of orders) {
    if (!order.updatedAt) {
      continue;
    }

    const timestamp = Date.parse(order.updatedAt);
    if (Number.isFinite(timestamp) && timestamp > latestTimestamp) {
      latestTimestamp = timestamp;
      latest = order.updatedAt;
    }
  }

  return latest;
}
