import { and, asc, count, eq, inArray, sql } from "drizzle-orm";

import seedPayload from "@/data/product-metadata.seed.json";
import { getDb } from "@/db";
import {
  productColorOption as productColorOptionTable,
  productMetadata as productMetadataTable,
  productPropertyConfig as productPropertyConfigTable,
  productVariantMetadata as productVariantMetadataTable,
} from "@/db/schema";
import type { FaireProductSource } from "@/lib/faire/types";

import {
  applyProductPropertyConfig,
  SEEDED_PRODUCT_COLORS,
  SEEDED_PRODUCT_PROPERTY_CONFIGS,
} from "./config";
import { mergeFaireProductsWithLocalMetadata } from "./merge";
import type {
  ProductColorOption,
  ProductMetadata,
  ProductMetadataPatch,
  ProductPropertyConfig,
  ProductPropertyConfigPatch,
  ProductVariantMetadata,
} from "./types";
import {
  parseLegacyProductMetadataSeed,
  ProductMetadataValidationError,
  type LegacyProductMetadataSeedProduct,
} from "./validation";

const CREATE_PRODUCT_METADATA_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS product_metadata (
  product_id TEXT PRIMARY KEY NOT NULL,
  product_name TEXT NOT NULL,
  product_status TEXT,
  product_type TEXT,
  product_image_url TEXT,
  material TEXT,
  subtype TEXT,
  has_stand BOOLEAN NOT NULL DEFAULT FALSE,
  has_sticker BOOLEAN NOT NULL DEFAULT FALSE,
  has_backing BOOLEAN NOT NULL DEFAULT FALSE,
  stand_color TEXT,
  backing_color TEXT,
  words_color TEXT,
  updated_at TEXT NOT NULL
)`;

const ADD_PRODUCT_COLOR_COLUMNS_SQL = `
ALTER TABLE product_metadata
  ADD COLUMN IF NOT EXISTS stand_color TEXT,
  ADD COLUMN IF NOT EXISTS backing_color TEXT,
  ADD COLUMN IF NOT EXISTS words_color TEXT`;

const ADD_PRODUCT_IMAGE_COLUMN_SQL = `
ALTER TABLE product_metadata
  ADD COLUMN IF NOT EXISTS product_image_url TEXT`;

const CREATE_PRODUCT_VARIANT_METADATA_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS product_variant_metadata (
  product_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  variant_name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  needs_metadata BOOLEAN NOT NULL DEFAULT TRUE,
  material TEXT,
  subtype TEXT,
  has_stand BOOLEAN NOT NULL DEFAULT FALSE,
  has_sticker BOOLEAN NOT NULL DEFAULT FALSE,
  has_backing BOOLEAN NOT NULL DEFAULT FALSE,
  stand_color TEXT,
  backing_color TEXT,
  words_color TEXT,
  updated_at TEXT NOT NULL,
  CONSTRAINT product_variant_metadata_product_variant_pk
    PRIMARY KEY (product_id, variant_id),
  CONSTRAINT product_variant_metadata_product_id_product_metadata_product_id_fk
    FOREIGN KEY (product_id) REFERENCES product_metadata(product_id)
    ON DELETE CASCADE,
  CONSTRAINT product_variant_metadata_position_nonnegative
    CHECK (position >= 0)
)`;

const CREATE_PRODUCT_VARIANT_METADATA_PRODUCT_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS product_variant_metadata_product_id_idx
  ON product_variant_metadata (product_id)`;

const CREATE_PRODUCT_PROPERTY_CONFIG_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS product_property_config (
  id TEXT PRIMARY KEY NOT NULL,
  product_type TEXT,
  subtype TEXT,
  material TEXT NOT NULL,
  max_stand INTEGER,
  max_backing INTEGER,
  max_words INTEGER,
  updated_at TEXT NOT NULL
)`;

const CREATE_PRODUCT_COLOR_OPTION_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS product_color_option (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
)`;

const BACKFILL_STREET_SUBTYPE_SQL = `
UPDATE product_metadata
SET subtype = 'street'
WHERE NULLIF(BTRIM(subtype), '') IS NULL
  AND LOWER(BTRIM(COALESCE(product_type, ''))) = 'sign'
  AND POSITION('acrylic shelf sign w/ stand' IN LOWER(product_name)) > 0`;

const BATCH_SIZE = 50;

type Database = ReturnType<typeof getDb>;
type StoredProductMetadata = typeof productMetadataTable.$inferSelect;
type StoredProductVariantMetadata =
  typeof productVariantMetadataTable.$inferSelect;

let initializationPromise: Promise<void> | null = null;

function chunks<T>(items: T[], size = BATCH_SIZE): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

function toStoredLegacyProduct(product: LegacyProductMetadataSeedProduct) {
  return {
    productId: product.productId,
    productName: product.productName,
    productStatus: product.productStatus,
    productType: product.productType,
    productImageUrl: product.productImageUrl,
    material: product.material,
    subtype: product.subtype,
    hasStand: product.hasStand,
    hasSticker: product.hasSticker,
    hasBacking: product.hasBacking,
    standColor: product.standColor,
    backingColor: product.backingColor,
    wordsColor: product.wordsColor,
    updatedAt: product.updatedAt,
  };
}

function fromStoredVariant(
  variant: StoredProductVariantMetadata,
): ProductVariantMetadata {
  return {
    ...variant,
    maxStand: null,
    maxBacking: null,
    maxWords: null,
  };
}

function compareConfigs(
  left: ProductPropertyConfig,
  right: ProductPropertyConfig,
): number {
  if (Boolean(left.subtype) !== Boolean(right.subtype)) {
    return left.subtype ? -1 : 1;
  }

  return (
    (left.subtype ?? left.productType ?? "").localeCompare(
      right.subtype ?? right.productType ?? "",
      "en-US",
      { sensitivity: "base" },
    ) ||
    left.material.localeCompare(right.material, "en-US", {
      sensitivity: "base",
    }) ||
    left.id.localeCompare(right.id, "en-US")
  );
}

function compareVariants(
  left: ProductVariantMetadata,
  right: ProductVariantMetadata,
): number {
  if (left.isArchived !== right.isArchived) {
    return left.isArchived ? 1 : -1;
  }

  return (
    left.position - right.position ||
    left.variantName.localeCompare(right.variantName, "en-US", {
      sensitivity: "base",
    }) ||
    left.variantId.localeCompare(right.variantId, "en-US")
  );
}

async function initializeProductMetadataStore(): Promise<void> {
  const database = getDb();
  await database.execute(sql.raw(CREATE_PRODUCT_METADATA_TABLE_SQL));
  await database.execute(sql.raw(ADD_PRODUCT_COLOR_COLUMNS_SQL));
  await database.execute(sql.raw(ADD_PRODUCT_IMAGE_COLUMN_SQL));
  await database.execute(sql.raw(CREATE_PRODUCT_VARIANT_METADATA_TABLE_SQL));
  await database.execute(
    sql.raw(CREATE_PRODUCT_VARIANT_METADATA_PRODUCT_INDEX_SQL),
  );
  await database.execute(sql.raw(CREATE_PRODUCT_PROPERTY_CONFIG_TABLE_SQL));
  await database.execute(sql.raw(CREATE_PRODUCT_COLOR_OPTION_TABLE_SQL));

  const seedProducts = parseLegacyProductMetadataSeed(seedPayload as unknown);
  for (const batch of chunks(seedProducts)) {
    await database
      .insert(productMetadataTable)
      .values(batch.map(toStoredLegacyProduct))
      .onConflictDoNothing({ target: productMetadataTable.productId });
  }

  for (const batch of chunks(SEEDED_PRODUCT_PROPERTY_CONFIGS)) {
    await database
      .insert(productPropertyConfigTable)
      .values(batch)
      .onConflictDoNothing({ target: productPropertyConfigTable.id });
  }

  await database
    .insert(productColorOptionTable)
    .values(
      SEEDED_PRODUCT_COLORS.map((color) => ({
        ...color,
        normalizedName: normalizedColorName(color.name),
      })),
    )
    .onConflictDoNothing({ target: productColorOptionTable.normalizedName });

  await database.execute(sql.raw(BACKFILL_STREET_SUBTYPE_SQL));
}

function normalizedColorName(name: string): string {
  return name.trim().toLocaleLowerCase("en-US");
}

function colorId(name: string): string {
  const slug = name
    .normalize("NFKD")
    .toLocaleLowerCase("en-US")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || `color-${crypto.randomUUID()}`;
}

async function listProductColorsWithoutInitialization(
  database: Database,
): Promise<ProductColorOption[]> {
  return database
    .select({
      id: productColorOptionTable.id,
      name: productColorOptionTable.name,
      createdAt: productColorOptionTable.createdAt,
    })
    .from(productColorOptionTable)
    .orderBy(asc(sql`lower(${productColorOptionTable.name})`));
}

async function canonicalProductColors(
  database: Database,
  values: Array<string | null | undefined>,
): Promise<Array<string | null | undefined>> {
  const colors = await listProductColorsWithoutInitialization(database);
  const byName = new Map(
    colors.map((color) => [normalizedColorName(color.name), color.name]),
  );

  return values.map((value) => {
    if (value === null || value === undefined) return value;
    const canonical = byName.get(normalizedColorName(value));
    if (!canonical) {
      throw new ProductMetadataValidationError(
        "INVALID_PRODUCT_METADATA",
        `${value} is not in the configured color list. Add it in Config first.`,
      );
    }
    return canonical;
  });
}

export async function ensureProductMetadataStore(): Promise<void> {
  initializationPromise ??= initializeProductMetadataStore().catch((error) => {
    initializationPromise = null;
    throw error;
  });
  await initializationPromise;
}

async function listProductPropertyConfigsWithoutInitialization(
  database: Database,
): Promise<ProductPropertyConfig[]> {
  const configs = await database.select().from(productPropertyConfigTable);
  return configs.sort(compareConfigs);
}

export async function listProductPropertyConfigs(): Promise<
  ProductPropertyConfig[]
> {
  await ensureProductMetadataStore();
  return listProductPropertyConfigsWithoutInitialization(getDb());
}

export async function listProductColors(): Promise<ProductColorOption[]> {
  await ensureProductMetadataStore();
  return listProductColorsWithoutInitialization(getDb());
}

export async function addProductColor(name: string): Promise<ProductColorOption> {
  await ensureProductMetadataStore();
  const database = getDb();
  const normalizedName = normalizedColorName(name);
  const [existing] = await database
    .select()
    .from(productColorOptionTable)
    .where(eq(productColorOptionTable.normalizedName, normalizedName))
    .limit(1);
  if (existing) {
    throw new ProductMetadataValidationError(
      "INVALID_PRODUCT_METADATA",
      `${existing.name} is already in the color list.`,
    );
  }

  let id = colorId(name);
  const [idCollision] = await database
    .select({ id: productColorOptionTable.id })
    .from(productColorOptionTable)
    .where(eq(productColorOptionTable.id, id))
    .limit(1);
  if (idCollision) id = `${id}-${crypto.randomUUID().slice(0, 8)}`;

  const [color] = await database
    .insert(productColorOptionTable)
    .values({
      id,
      name: name.trim(),
      normalizedName,
      createdAt: new Date().toISOString(),
    })
    .returning({
      id: productColorOptionTable.id,
      name: productColorOptionTable.name,
      createdAt: productColorOptionTable.createdAt,
    });
  return color;
}

function buildProducts(
  storedProducts: StoredProductMetadata[],
  storedVariants: StoredProductVariantMetadata[],
  configs: ProductPropertyConfig[],
): ProductMetadata[] {
  const variantsByProductId = new Map<string, ProductVariantMetadata[]>();
  for (const storedVariant of storedVariants) {
    const variants = variantsByProductId.get(storedVariant.productId) ?? [];
    variants.push(fromStoredVariant(storedVariant));
    variantsByProductId.set(storedVariant.productId, variants);
  }

  return storedProducts.map((storedProduct) => ({
    productId: storedProduct.productId,
    productName: storedProduct.productName,
    productStatus: storedProduct.productStatus,
    productType: storedProduct.productType,
    productImageUrl: storedProduct.productImageUrl,
    variants: (variantsByProductId.get(storedProduct.productId) ?? [])
      .map((variant) =>
        applyProductPropertyConfig(variant, storedProduct.productType, configs),
      )
      .sort(compareVariants),
  }));
}

export async function listProductMetadata(): Promise<ProductMetadata[]> {
  await ensureProductMetadataStore();
  const database = getDb();
  const [products, variants, configs] = await Promise.all([
    database
      .select()
      .from(productMetadataTable)
      .orderBy(
        asc(sql`lower(${productMetadataTable.productName})`),
        asc(productMetadataTable.productId),
      ),
    database.select().from(productVariantMetadataTable),
    listProductPropertyConfigsWithoutInitialization(database),
  ]);

  return buildProducts(products, variants, configs);
}

export async function getProductMetadata(
  productId: string,
): Promise<ProductMetadata | null> {
  await ensureProductMetadataStore();
  const database = getDb();
  const [product] = await database
    .select()
    .from(productMetadataTable)
    .where(eq(productMetadataTable.productId, productId))
    .limit(1);

  if (!product) {
    return null;
  }

  const [variants, configs] = await Promise.all([
    database
      .select()
      .from(productVariantMetadataTable)
      .where(eq(productVariantMetadataTable.productId, productId)),
    listProductPropertyConfigsWithoutInitialization(database),
  ]);
  return buildProducts([product], variants, configs)[0] ?? null;
}

export async function getProductVariantMetadata(
  productId: string,
  variantId: string,
): Promise<ProductVariantMetadata | null> {
  const product = await getProductMetadata(productId);
  return (
    product?.variants.find((variant) => variant.variantId === variantId) ?? null
  );
}

export async function updateProductMetadata(
  patch: ProductMetadataPatch,
): Promise<ProductVariantMetadata | null> {
  await ensureProductMetadataStore();
  const database = getDb();
  const [existing] = await database
    .select()
    .from(productVariantMetadataTable)
    .where(
      and(
        eq(productVariantMetadataTable.productId, patch.productId),
        eq(productVariantMetadataTable.variantId, patch.variantId),
      ),
    )
    .limit(1);

  if (!existing) {
    return null;
  }

  const [standColor, backingColor, wordsColor] = await canonicalProductColors(
    database,
    [patch.standColor, patch.backingColor, patch.wordsColor],
  );

  await database
    .update(productVariantMetadataTable)
    .set({
      material: patch.material !== undefined ? patch.material : existing.material,
      subtype: patch.subtype !== undefined ? patch.subtype : existing.subtype,
      hasStand: patch.hasStand ?? existing.hasStand,
      hasSticker: patch.hasSticker ?? existing.hasSticker,
      hasBacking: patch.hasBacking ?? existing.hasBacking,
      standColor: standColor !== undefined ? standColor : existing.standColor,
      backingColor:
        backingColor !== undefined ? backingColor : existing.backingColor,
      wordsColor: wordsColor !== undefined ? wordsColor : existing.wordsColor,
      needsMetadata: false,
      updatedAt: new Date().toISOString(),
    })
    .where(
      and(
        eq(productVariantMetadataTable.productId, patch.productId),
        eq(productVariantMetadataTable.variantId, patch.variantId),
      ),
    );

  return getProductVariantMetadata(patch.productId, patch.variantId);
}

export async function getProductPropertyConfig(
  id: string,
): Promise<ProductPropertyConfig | null> {
  await ensureProductMetadataStore();
  const [config] = await getDb()
    .select()
    .from(productPropertyConfigTable)
    .where(eq(productPropertyConfigTable.id, id))
    .limit(1);
  return config ?? null;
}

export async function updateProductPropertyConfig(
  patch: ProductPropertyConfigPatch,
): Promise<ProductPropertyConfig | null> {
  await ensureProductMetadataStore();
  const database = getDb();
  const [existing] = await database
    .select()
    .from(productPropertyConfigTable)
    .where(eq(productPropertyConfigTable.id, patch.id))
    .limit(1);

  if (!existing) {
    return null;
  }

  const [config] = await database
    .update(productPropertyConfigTable)
    .set({
      maxStand: patch.maxStand,
      maxBacking: patch.maxBacking,
      maxWords: patch.maxWords,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(productPropertyConfigTable.id, patch.id))
    .returning();
  return config ?? null;
}

function canonicalColorsByName(
  colors: readonly Pick<ProductColorOption, "name">[],
): Map<string, string> {
  const result = new Map<string, string>();
  for (const color of colors) {
    const normalizedName = normalizedColorName(color.name);
    if (!result.has(normalizedName)) {
      result.set(normalizedName, color.name);
    }
  }
  return result;
}

export function canonicalizeImportedProductMetadataColors(
  products: readonly ProductMetadata[],
  colors: readonly Pick<ProductColorOption, "name">[],
): ProductMetadata[] {
  const canonicalByName = canonicalColorsByName(colors);
  const canonical = (value: string | null): string | null => {
    if (value === null) return null;
    const canonicalValue = canonicalByName.get(normalizedColorName(value));
    if (!canonicalValue) {
      throw new ProductMetadataValidationError(
        "INVALID_PRODUCT_METADATA",
        `${value} is not in the configured color list. Add it in Config first.`,
      );
    }
    return canonicalValue;
  };

  return products.map((product) => ({
    ...product,
    variants: product.variants.map((variant) => ({
      ...variant,
      standColor: canonical(variant.standColor),
      backingColor: canonical(variant.backingColor),
      wordsColor: canonical(variant.wordsColor),
    })),
  }));
}

/**
 * Imports every portable metadata section in one transaction. All parent and
 * color references are validated before the first write; source fields update
 * only when inserting a restored archived variant, never on conflicts.
 */
export async function importProductMetadataExport(
  products: ProductMetadata[],
  configs: ProductPropertyConfig[],
  colors: ProductColorOption[],
): Promise<number> {
  await ensureProductMetadataStore();
  const database = getDb();

  return database.transaction(async (transaction) => {
    await transaction.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('bookishbirdco_product_variant_sync'))`,
    );
    const productIds = [...new Set(products.map((product) => product.productId))];
    const existingProductIds = new Set<string>();
    for (const batch of chunks(productIds)) {
      const rows = await transaction
        .select({ productId: productMetadataTable.productId })
        .from(productMetadataTable)
        .where(inArray(productMetadataTable.productId, batch))
        .for("share");
      for (const row of rows) existingProductIds.add(row.productId);
    }
    const missingProductId = productIds.find(
      (productId) => !existingProductIds.has(productId),
    );
    if (missingProductId) {
      throw new ProductMetadataValidationError(
        "INVALID_PRODUCT_METADATA",
        `${missingProductId} is not in the current Faire product catalog.`,
      );
    }

    const existingColors = await transaction
      .select({
        id: productColorOptionTable.id,
        name: productColorOptionTable.name,
        normalizedName: productColorOptionTable.normalizedName,
        createdAt: productColorOptionTable.createdAt,
      })
      .from(productColorOptionTable);
    const prevalidatedColors = [...existingColors, ...colors];
    canonicalizeImportedProductMetadataColors(products, prevalidatedColors);

    const knownColorNames = new Set(
      existingColors.map((color) => color.normalizedName),
    );
    const usedColorIds = new Set(existingColors.map((color) => color.id));
    const colorsToInsert = colors.flatMap((color) => {
      const normalizedName = normalizedColorName(color.name);
      if (knownColorNames.has(normalizedName)) return [];

      let id = color.id;
      while (usedColorIds.has(id)) {
        id = `${color.id}-${crypto.randomUUID().slice(0, 8)}`;
      }
      knownColorNames.add(normalizedName);
      usedColorIds.add(id);
      return [{ ...color, id, normalizedName }];
    });
    for (const batch of chunks(colorsToInsert)) {
      await transaction
        .insert(productColorOptionTable)
        .values(batch)
        .onConflictDoNothing({
          target: productColorOptionTable.normalizedName,
        });
    }

    // Re-read after conflict handling so concurrent imports use the database's
    // canonical casing rather than whichever request happened to lose.
    const persistedColors = await transaction
      .select({ name: productColorOptionTable.name })
      .from(productColorOptionTable);
    const canonicalProducts = canonicalizeImportedProductMetadataColors(
      products,
      persistedColors,
    );
    const variants = canonicalProducts.flatMap((product) => product.variants);
    for (const batch of chunks(variants)) {
      await transaction
        .insert(productVariantMetadataTable)
        .values(
          batch.map((variant) => ({
            productId: variant.productId,
            variantId: variant.variantId,
            variantName: variant.variantName,
            position: variant.position,
            isDefault: variant.isDefault,
            isArchived: variant.isArchived,
            needsMetadata: variant.needsMetadata,
            material: variant.material,
            subtype: variant.subtype,
            hasStand: variant.hasStand,
            hasSticker: variant.hasSticker,
            hasBacking: variant.hasBacking,
            standColor: variant.standColor,
            backingColor: variant.backingColor,
            wordsColor: variant.wordsColor,
            updatedAt: variant.updatedAt,
          })),
        )
        .onConflictDoUpdate({
          target: [
            productVariantMetadataTable.productId,
            productVariantMetadataTable.variantId,
          ],
          set: {
            needsMetadata: sql`excluded.needs_metadata`,
            material: sql`excluded.material`,
            subtype: sql`excluded.subtype`,
            hasStand: sql`excluded.has_stand`,
            hasSticker: sql`excluded.has_sticker`,
            hasBacking: sql`excluded.has_backing`,
            standColor: sql`excluded.stand_color`,
            backingColor: sql`excluded.backing_color`,
            wordsColor: sql`excluded.words_color`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    }

    for (const batch of chunks(configs)) {
      await transaction
        .insert(productPropertyConfigTable)
        .values(batch)
        .onConflictDoUpdate({
          target: productPropertyConfigTable.id,
          set: {
            productType: sql`excluded.product_type`,
            subtype: sql`excluded.subtype`,
            material: sql`excluded.material`,
            maxStand: sql`excluded.max_stand`,
            maxBacking: sql`excluded.max_backing`,
            maxWords: sql`excluded.max_words`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    }

    const [result] = await transaction
      .select({ total: count() })
      .from(productVariantMetadataTable);
    return Number(result?.total ?? 0);
  });
}

function legacyVariantValues(
  product: StoredProductMetadata,
  sourceVariant: FaireProductSource["variants"][number],
) {
  return {
    productId: product.productId,
    variantId: sourceVariant.variantId,
    variantName: sourceVariant.variantName,
    position: sourceVariant.position,
    isDefault: sourceVariant.isDefault,
    isArchived: false,
    needsMetadata: false,
    material: product.material,
    subtype: product.subtype,
    hasStand: product.hasStand,
    hasSticker: product.hasSticker,
    hasBacking: product.hasBacking,
    standColor: product.standColor,
    backingColor: product.backingColor,
    wordsColor: product.wordsColor,
    updatedAt: product.updatedAt,
  };
}

function blankVariantValues(
  productId: string,
  sourceVariant: FaireProductSource["variants"][number],
  syncedAt: string,
) {
  return {
    productId,
    variantId: sourceVariant.variantId,
    variantName: sourceVariant.variantName,
    position: sourceVariant.position,
    isDefault: sourceVariant.isDefault,
    isArchived: false,
    needsMetadata: true,
    material: null,
    subtype: null,
    hasStand: false,
    hasSticker: false,
    hasBacking: false,
    standColor: null,
    backingColor: null,
    wordsColor: null,
    updatedAt: syncedAt,
  };
}

export async function syncFaireProductSources(
  products: FaireProductSource[],
): Promise<ProductMetadata[]> {
  if (products.length === 0) {
    return [];
  }

  await ensureProductMetadataStore();
  const database = getDb();
  const syncedAt = new Date().toISOString();
  const productIds = products.map((product) => product.productId);
  await database.transaction(async (transaction) => {
    await transaction.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('bookishbirdco_product_variant_sync'))`,
    );
    const existingProducts: StoredProductMetadata[] = [];
    const existingVariants: StoredProductVariantMetadata[] = [];

    // Lock existing parent rows so concurrent syncs cannot make conflicting
    // first-sync copy decisions for the same product.
    for (const batch of chunks(productIds)) {
      const batchProducts = await transaction
        .select()
        .from(productMetadataTable)
        .where(inArray(productMetadataTable.productId, batch))
        .for("update");
      const batchVariants = await transaction
        .select()
        .from(productVariantMetadataTable)
        .where(inArray(productVariantMetadataTable.productId, batch));
      existingProducts.push(...batchProducts);
      existingVariants.push(...batchVariants);
    }

    const existingProductsById = new Map(
      existingProducts.map((product) => [product.productId, product]),
    );
    const existingVariantCountByProductId = new Map<string, number>();
    for (const variant of existingVariants) {
      existingVariantCountByProductId.set(
        variant.productId,
        (existingVariantCountByProductId.get(variant.productId) ?? 0) + 1,
      );
    }

    for (const batch of chunks(products)) {
      await transaction
        .insert(productMetadataTable)
        .values(
          batch.map((product) => ({
            productId: product.productId,
            productName: product.productName,
            productStatus: product.productStatus,
            productType: product.productType,
            productImageUrl: product.productImageUrl,
            material: null,
            subtype: null,
            hasStand: false,
            hasSticker: false,
            hasBacking: false,
            standColor: null,
            backingColor: null,
            wordsColor: null,
            updatedAt: syncedAt,
          })),
        )
        .onConflictDoUpdate({
          target: productMetadataTable.productId,
          set: {
            productName: sql`excluded.product_name`,
            productStatus: sql`excluded.product_status`,
            productType: sql`excluded.product_type`,
            productImageUrl: sql`excluded.product_image_url`,
          },
        });
    }

    for (const batch of chunks(productIds)) {
      await transaction
        .update(productVariantMetadataTable)
        .set({ isArchived: true, isDefault: false })
        .where(inArray(productVariantMetadataTable.productId, batch));
    }

    const variantsToUpsert = products.flatMap((product) => {
      const legacyProduct = existingProductsById.get(product.productId);
      const shouldCopyLegacy =
        Boolean(legacyProduct) &&
        (existingVariantCountByProductId.get(product.productId) ?? 0) === 0;

      return product.variants.map((sourceVariant) =>
        shouldCopyLegacy && legacyProduct
          ? legacyVariantValues(legacyProduct, sourceVariant)
          : blankVariantValues(product.productId, sourceVariant, syncedAt),
      );
    });

    for (const batch of chunks(variantsToUpsert)) {
      await transaction
        .insert(productVariantMetadataTable)
        .values(batch)
        .onConflictDoUpdate({
          target: [
            productVariantMetadataTable.productId,
            productVariantMetadataTable.variantId,
          ],
          set: {
            variantName: sql`excluded.variant_name`,
            position: sql`excluded.position`,
            isDefault: sql`excluded.is_default`,
            isArchived: false,
          },
        });
    }
  });

  const storedProducts = await listProductMetadata();
  const mergedProducts = mergeFaireProductsWithLocalMetadata(
    products,
    storedProducts,
    syncedAt,
  );

  // The manual-order store dynamically imports this module, so keep the
  // reverse dependency dynamic and run it only after variants exist.
  const manualOrderStore = await import("@/lib/manual-orders/store");
  await manualOrderStore.backfillManualOrderItemVariants();

  return mergedProducts;
}
