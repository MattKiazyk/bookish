import type {
  ProductColorCreate,
  ProductColorOption,
  ProductMetadata,
  ProductMetadataExport,
  ProductMetadataPatch,
  ProductPropertyConfig,
  ProductPropertyConfigPatch,
  ProductVariantMetadata,
} from "./types";

const PRODUCT_ID_PATTERN = /^p_[A-Za-z0-9_-]+$/;
const VARIANT_ID_PATTERN = /^(?:po_[A-Za-z0-9_-]+|default:p_[A-Za-z0-9_-]+)$/;
const PRODUCT_ID_MAX_LENGTH = 128;
const VARIANT_ID_MAX_LENGTH = 256;
const PRODUCT_NAME_MAX_LENGTH = 512;
const PRODUCT_IMAGE_URL_MAX_LENGTH = 2048;
const SHORT_TEXT_MAX_LENGTH = 128;
const TIMESTAMP_MAX_LENGTH = 64;
const CONFIG_ID_MAX_LENGTH = 128;
const CONFIG_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:_-]*$/;
const COLOR_ID_MAX_LENGTH = 128;
const COLOR_NAME_MAX_LENGTH = 64;
const COLOR_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
export const MAX_PRODUCT_METADATA_IMPORTS = 10_000;
export const MAX_PRODUCT_VARIANT_METADATA_IMPORTS = 50_000;

const PRODUCT_FIELDS = new Set([
  "productId",
  "productName",
  "productStatus",
  "productType",
  "productImageUrl",
  "variants",
]);

const VARIANT_FIELDS = new Set([
  "productId",
  "variantId",
  "variantName",
  "position",
  "isDefault",
  "isArchived",
  "needsMetadata",
  "material",
  "subtype",
  "hasStand",
  "hasSticker",
  "hasBacking",
  "standColor",
  "backingColor",
  "wordsColor",
  "maxStand",
  "maxBacking",
  "maxWords",
  "updatedAt",
]);

const LEGACY_PRODUCT_FIELDS = new Set([
  "productId",
  "productName",
  "productStatus",
  "productType",
  "productImageUrl",
  "material",
  "subtype",
  "hasStand",
  "hasSticker",
  "hasBacking",
  "standColor",
  "backingColor",
  "wordsColor",
  "maxStand",
  "maxBacking",
  "maxWords",
  "updatedAt",
]);

const PATCH_FIELDS = new Set([
  "productId",
  "variantId",
  "material",
  "subtype",
  "hasStand",
  "hasSticker",
  "hasBacking",
  "standColor",
  "backingColor",
  "wordsColor",
]);

const CONFIG_FIELDS = new Set([
  "id",
  "productType",
  "subtype",
  "material",
  "maxStand",
  "maxBacking",
  "maxWords",
  "updatedAt",
]);

const CONFIG_PATCH_FIELDS = new Set([
  "id",
  "maxStand",
  "maxBacking",
  "maxWords",
]);

const COLOR_FIELDS = new Set(["id", "name", "createdAt"]);
const COLOR_CREATE_FIELDS = new Set(["name"]);

export interface LegacyProductMetadataSeedProduct {
  productId: string;
  productName: string;
  productStatus: string | null;
  productType: string | null;
  productImageUrl: string | null;
  material: string | null;
  subtype: string | null;
  hasStand: boolean;
  hasSticker: boolean;
  hasBacking: boolean;
  standColor: string | null;
  backingColor: string | null;
  wordsColor: string | null;
  updatedAt: string;
}

export class ProductMetadataValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ProductMetadataValidationError";
    this.code = code;
  }
}

function invalid(message: string): never {
  throw new ProductMetadataValidationError("INVALID_PRODUCT_METADATA", message);
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    invalid(`${label} must be a JSON object.`);
  }

  return value as Record<string, unknown>;
}

function rejectUnknownFields(
  record: Record<string, unknown>,
  allowed: Set<string>,
  label: string,
): void {
  const unknownField = Object.keys(record).find((field) => !allowed.has(field));
  if (unknownField) {
    invalid(`${label} contains an unsupported field: ${unknownField}.`);
  }
}

function readProductId(value: unknown, label: string): string {
  if (typeof value !== "string") {
    invalid(`${label} must be a string.`);
  }

  const productId = value.trim();
  if (
    productId.length > PRODUCT_ID_MAX_LENGTH ||
    !PRODUCT_ID_PATTERN.test(productId)
  ) {
    invalid(`${label} must be a valid Faire product ID beginning with p_.`);
  }

  return productId;
}

function readVariantId(value: unknown, label: string): string {
  if (typeof value !== "string") {
    invalid(`${label} must be a string.`);
  }

  const variantId = value.trim();
  if (
    variantId.length > VARIANT_ID_MAX_LENGTH ||
    !VARIANT_ID_PATTERN.test(variantId)
  ) {
    invalid(
      `${label} must be a Faire variant ID beginning with po_ or a valid synthetic default ID.`,
    );
  }
  return variantId;
}

function readRequiredString(
  value: unknown,
  label: string,
  maxLength: number,
): string {
  if (typeof value !== "string") {
    invalid(`${label} must be a string.`);
  }

  const text = value.trim();
  if (!text || text.length > maxLength) {
    invalid(`${label} must be between 1 and ${maxLength} characters.`);
  }

  return text;
}

function readNullableString(value: unknown, label: string): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== "string") {
    invalid(`${label} must be a string or null.`);
  }

  const text = value.trim();
  if (text.length > SHORT_TEXT_MAX_LENGTH) {
    invalid(`${label} cannot be longer than ${SHORT_TEXT_MAX_LENGTH} characters.`);
  }

  return text || null;
}

function readNullableFaireImageUrl(value: unknown, label: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > PRODUCT_IMAGE_URL_MAX_LENGTH) {
    invalid(`${label} must be a valid Faire image URL or null.`);
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    invalid(`${label} must be a valid Faire image URL or null.`);
  }

  const hostname = url.hostname.toLocaleLowerCase("en-US");
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    (hostname !== "faire.com" && !hostname.endsWith(".faire.com"))
  ) {
    invalid(`${label} must use a secure Faire-hosted image URL.`);
  }

  return url.toString();
}

function readColorName(value: unknown, label: string): string {
  const name = readRequiredString(value, label, COLOR_NAME_MAX_LENGTH);
  if (/\p{C}/u.test(name)) {
    invalid(`${label} contains unsupported characters.`);
  }
  return name;
}

function readBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") {
    invalid(`${label} must be true or false.`);
  }
  return value;
}

function readNonnegativeInteger(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    invalid(`${label} must be a nonnegative whole number.`);
  }
  return value as number;
}

function readNullableNonnegativeInteger(
  value: unknown,
  label: string,
): number | null {
  if (value === null) {
    return null;
  }
  return readNonnegativeInteger(value, label);
}

function readTimestamp(value: unknown, label: string): string {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > TIMESTAMP_MAX_LENGTH ||
    !ISO_TIMESTAMP_PATTERN.test(value)
  ) {
    invalid(`${label} must be an ISO-8601 timestamp.`);
  }

  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) {
    invalid(`${label} must be an ISO-8601 timestamp.`);
  }

  return new Date(milliseconds).toISOString();
}

function readVariant(
  value: unknown,
  index: number,
  productId: string,
): ProductVariantMetadata {
  const label = `products[].variants[${index}]`;
  const record = requireRecord(value, label);
  rejectUnknownFields(record, VARIANT_FIELDS, label);
  const variantProductId = readProductId(record.productId, `${label}.productId`);
  if (variantProductId !== productId) {
    invalid(`${label}.productId must match its parent product.`);
  }

  return {
    productId: variantProductId,
    variantId: readVariantId(record.variantId, `${label}.variantId`),
    variantName: readRequiredString(
      record.variantName,
      `${label}.variantName`,
      PRODUCT_NAME_MAX_LENGTH,
    ),
    position: readNonnegativeInteger(record.position, `${label}.position`),
    isDefault: readBoolean(record.isDefault, `${label}.isDefault`),
    isArchived: readBoolean(record.isArchived, `${label}.isArchived`),
    needsMetadata: readBoolean(
      record.needsMetadata,
      `${label}.needsMetadata`,
    ),
    material: readNullableString(record.material, `${label}.material`),
    subtype: readNullableString(record.subtype, `${label}.subtype`),
    hasStand: readBoolean(record.hasStand, `${label}.hasStand`),
    hasSticker: readBoolean(record.hasSticker, `${label}.hasSticker`),
    hasBacking: readBoolean(record.hasBacking, `${label}.hasBacking`),
    standColor: readNullableString(record.standColor, `${label}.standColor`),
    backingColor: readNullableString(
      record.backingColor,
      `${label}.backingColor`,
    ),
    wordsColor: readNullableString(record.wordsColor, `${label}.wordsColor`),
    maxStand: readNullableNonnegativeInteger(
      record.maxStand,
      `${label}.maxStand`,
    ),
    maxBacking: readNullableNonnegativeInteger(
      record.maxBacking,
      `${label}.maxBacking`,
    ),
    maxWords: readNullableNonnegativeInteger(
      record.maxWords,
      `${label}.maxWords`,
    ),
    updatedAt: readTimestamp(record.updatedAt, `${label}.updatedAt`),
  };
}

function readProduct(value: unknown, index: number): ProductMetadata {
  const label = `products[${index}]`;
  const record = requireRecord(value, label);
  rejectUnknownFields(record, PRODUCT_FIELDS, label);
  const productId = readProductId(record.productId, `${label}.productId`);
  if (!Array.isArray(record.variants)) {
    invalid(`${label}.variants must be an array.`);
  }

  return {
    productId,
    productName: readRequiredString(
      record.productName,
      `${label}.productName`,
      PRODUCT_NAME_MAX_LENGTH,
    ),
    productStatus: readNullableString(
      record.productStatus,
      `${label}.productStatus`,
    ),
    productType: readNullableString(record.productType, `${label}.productType`),
    productImageUrl: readNullableFaireImageUrl(
      record.productImageUrl,
      `${label}.productImageUrl`,
    ),
    variants: record.variants.map((variant, variantIndex) =>
      readVariant(variant, variantIndex, productId),
    ),
  };
}

function readColor(value: unknown, index: number): ProductColorOption {
  const label = `colors[${index}]`;
  const record = requireRecord(value, label);
  rejectUnknownFields(record, COLOR_FIELDS, label);
  const id = readRequiredString(record.id, `${label}.id`, COLOR_ID_MAX_LENGTH);
  if (!COLOR_ID_PATTERN.test(id)) {
    invalid(`${label}.id must be a lowercase color identifier.`);
  }

  return {
    id,
    name: readColorName(record.name, `${label}.name`),
    createdAt: readTimestamp(record.createdAt, `${label}.createdAt`),
  };
}

function readConfigId(value: unknown, label: string): string {
  if (typeof value !== "string") {
    invalid(`${label} must be a string.`);
  }

  const id = value.trim();
  if (!id || id.length > CONFIG_ID_MAX_LENGTH || !CONFIG_ID_PATTERN.test(id)) {
    invalid(`${label} must be a valid configuration ID.`);
  }
  return id;
}

function readConfig(value: unknown, index: number): ProductPropertyConfig {
  const label = `configs[${index}]`;
  const record = requireRecord(value, label);
  rejectUnknownFields(record, CONFIG_FIELDS, label);

  const productType = readNullableString(
    record.productType ?? null,
    `${label}.productType`,
  );
  const subtype = readNullableString(
    record.subtype ?? null,
    `${label}.subtype`,
  );
  if ((productType === null) === (subtype === null)) {
    invalid(`${label} must match either a product type or a subtype.`);
  }

  return {
    id: readConfigId(record.id, `${label}.id`),
    productType,
    subtype,
    material: readRequiredString(
      record.material,
      `${label}.material`,
      SHORT_TEXT_MAX_LENGTH,
    ),
    maxStand: readNullableNonnegativeInteger(
      record.maxStand,
      `${label}.maxStand`,
    ),
    maxBacking: readNullableNonnegativeInteger(
      record.maxBacking,
      `${label}.maxBacking`,
    ),
    maxWords: readNullableNonnegativeInteger(
      record.maxWords,
      `${label}.maxWords`,
    ),
    updatedAt: readTimestamp(record.updatedAt, `${label}.updatedAt`),
  };
}

function validateConfigAndColorUniqueness(
  configs: ProductPropertyConfig[],
  colors: ProductColorOption[],
): void {
  const configIds = new Set<string>();
  const configMatchers = new Set<string>();
  for (const config of configs) {
    const normalizedId = config.id.toLocaleLowerCase("en-US");
    if (configIds.has(normalizedId)) {
      invalid(`The import file contains duplicate configuration ID ${config.id}.`);
    }
    configIds.add(normalizedId);

    const matcher = [
      config.productType?.trim().toLocaleLowerCase("en-US") ?? "",
      config.subtype?.trim().toLocaleLowerCase("en-US") ?? "",
      config.material.trim().toLocaleLowerCase("en-US"),
    ].join("|");
    if (configMatchers.has(matcher)) {
      invalid("The import file contains duplicate property configuration rules.");
    }
    configMatchers.add(matcher);
  }

  const colorIds = new Set<string>();
  const colorNames = new Set<string>();
  for (const color of colors) {
    if (colorIds.has(color.id)) {
      invalid(`The import file contains duplicate color ID ${color.id}.`);
    }
    colorIds.add(color.id);

    const normalizedName = color.name.toLocaleLowerCase("en-US");
    if (colorNames.has(normalizedName)) {
      invalid(`The import file contains duplicate color ${color.name}.`);
    }
    colorNames.add(normalizedName);
  }
}

export function parseProductMetadataExport(
  value: unknown,
): ProductMetadataExport {
  const record = requireRecord(value, "The import file");
  rejectUnknownFields(
    record,
    new Set(["schemaVersion", "exportedAt", "products", "configs", "colors"]),
    "The import file",
  );

  if (record.schemaVersion !== 4) {
    invalid("The import file uses an unsupported schema version.");
  }
  if (!Array.isArray(record.products)) {
    invalid("The import file must contain a products array.");
  }
  if (record.products.length > MAX_PRODUCT_METADATA_IMPORTS) {
    invalid(
      `The import file cannot contain more than ${MAX_PRODUCT_METADATA_IMPORTS.toLocaleString()} products.`,
    );
  }
  if (!Array.isArray(record.configs)) {
    invalid("The import file must contain a configs array.");
  }
  if (!Array.isArray(record.colors)) {
    invalid("The import file must contain a colors array.");
  }

  const products = record.products.map(readProduct);
  const configs = record.configs.map(readConfig);
  const colors = record.colors.map(readColor);
  const productIds = new Set<string>();
  let variantCount = 0;
  for (const product of products) {
    if (productIds.has(product.productId)) {
      invalid(`The import file contains duplicate product ID ${product.productId}.`);
    }
    productIds.add(product.productId);

    const variantIds = new Set<string>();
    for (const variant of product.variants) {
      if (variantIds.has(variant.variantId)) {
        invalid(
          `The import file contains duplicate variant ID ${variant.variantId} for ${product.productId}.`,
        );
      }
      variantIds.add(variant.variantId);
      variantCount += 1;
    }
  }
  if (variantCount > MAX_PRODUCT_VARIANT_METADATA_IMPORTS) {
    invalid(
      `The import file cannot contain more than ${MAX_PRODUCT_VARIANT_METADATA_IMPORTS.toLocaleString()} variants.`,
    );
  }
  validateConfigAndColorUniqueness(configs, colors);

  return {
    schemaVersion: 4,
    exportedAt: readTimestamp(record.exportedAt, "exportedAt"),
    products,
    configs,
    colors,
  };
}

/** Strict parser used only for the checked-in v1 legacy seed. */
export function parseLegacyProductMetadataSeed(
  value: unknown,
): LegacyProductMetadataSeedProduct[] {
  const root = requireRecord(value, "The legacy seed");
  rejectUnknownFields(root, new Set(["schemaVersion", "exportedAt", "products"]), "The legacy seed");
  if (root.schemaVersion !== 1 || !Array.isArray(root.products)) {
    invalid("The checked-in legacy seed must use schema version 1.");
  }
  if (root.products.length > MAX_PRODUCT_METADATA_IMPORTS) {
    invalid("The checked-in legacy seed contains too many products.");
  }

  const productIds = new Set<string>();
  return root.products.map((value, index) => {
    const label = `products[${index}]`;
    const record = requireRecord(value, label);
    rejectUnknownFields(record, LEGACY_PRODUCT_FIELDS, label);
    const productId = readProductId(record.productId, `${label}.productId`);
    if (productIds.has(productId)) {
      invalid(`The legacy seed contains duplicate product ID ${productId}.`);
    }
    productIds.add(productId);

    return {
      productId,
      productName: readRequiredString(
        record.productName,
        `${label}.productName`,
        PRODUCT_NAME_MAX_LENGTH,
      ),
      productStatus: readNullableString(
        record.productStatus,
        `${label}.productStatus`,
      ),
      productType: readNullableString(
        record.productType,
        `${label}.productType`,
      ),
      productImageUrl: readNullableFaireImageUrl(
        record.productImageUrl,
        `${label}.productImageUrl`,
      ),
      material: readNullableString(record.material, `${label}.material`),
      subtype: readNullableString(record.subtype ?? null, `${label}.subtype`),
      hasStand: readBoolean(record.hasStand, `${label}.hasStand`),
      hasSticker: readBoolean(record.hasSticker, `${label}.hasSticker`),
      hasBacking: readBoolean(record.hasBacking, `${label}.hasBacking`),
      standColor: readNullableString(
        record.standColor ?? null,
        `${label}.standColor`,
      ),
      backingColor: readNullableString(
        record.backingColor ?? null,
        `${label}.backingColor`,
      ),
      wordsColor: readNullableString(
        record.wordsColor ?? null,
        `${label}.wordsColor`,
      ),
      updatedAt: readTimestamp(record.updatedAt, `${label}.updatedAt`),
    };
  });
}

export function parseProductMetadataPatch(
  value: unknown,
): ProductMetadataPatch {
  const record = requireRecord(value, "The product update");
  rejectUnknownFields(record, PATCH_FIELDS, "The product update");
  const productId = readProductId(record.productId, "productId");
  const variantId = readVariantId(record.variantId, "variantId");
  const patch: ProductMetadataPatch = { productId, variantId };

  if (record.material !== undefined) {
    patch.material = readNullableString(record.material, "material");
  }
  if (record.subtype !== undefined) {
    patch.subtype = readNullableString(record.subtype, "subtype");
  }
  if (record.hasStand !== undefined) {
    patch.hasStand = readBoolean(record.hasStand, "hasStand");
  }
  if (record.hasSticker !== undefined) {
    patch.hasSticker = readBoolean(record.hasSticker, "hasSticker");
  }
  if (record.hasBacking !== undefined) {
    patch.hasBacking = readBoolean(record.hasBacking, "hasBacking");
  }
  if (record.standColor !== undefined) {
    patch.standColor =
      record.standColor === null
        ? null
        : readColorName(record.standColor, "standColor");
  }
  if (record.backingColor !== undefined) {
    patch.backingColor =
      record.backingColor === null
        ? null
        : readColorName(record.backingColor, "backingColor");
  }
  if (record.wordsColor !== undefined) {
    patch.wordsColor =
      record.wordsColor === null
        ? null
        : readColorName(record.wordsColor, "wordsColor");
  }
  if (Object.keys(patch).length === 2) {
    invalid("The product update must include at least one editable field.");
  }

  return patch;
}

export function parseProductColorCreate(value: unknown): ProductColorCreate {
  const record = requireRecord(value, "The color");
  rejectUnknownFields(record, COLOR_CREATE_FIELDS, "The color");
  return { name: readColorName(record.name, "name") };
}

export function parseProductPropertyConfigPatch(
  value: unknown,
): ProductPropertyConfigPatch {
  const record = requireRecord(value, "The property configuration update");
  rejectUnknownFields(
    record,
    CONFIG_PATCH_FIELDS,
    "The property configuration update",
  );

  for (const field of ["maxStand", "maxBacking", "maxWords"] as const) {
    if (!Object.hasOwn(record, field)) {
      invalid(`The property configuration update must include ${field}.`);
    }
  }

  return {
    id: readConfigId(record.id, "id"),
    maxStand: readNullableNonnegativeInteger(record.maxStand, "maxStand"),
    maxBacking: readNullableNonnegativeInteger(
      record.maxBacking,
      "maxBacking",
    ),
    maxWords: readNullableNonnegativeInteger(record.maxWords, "maxWords"),
  };
}
