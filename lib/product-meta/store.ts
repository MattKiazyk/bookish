import { asc, count, eq, sql } from "drizzle-orm";

import seedPayload from "@/data/product-metadata.seed.json";
import { getDb } from "@/db";
import {
  productColorOption as productColorOptionTable,
  productMetadata as productMetadataTable,
  productPropertyConfig as productPropertyConfigTable,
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
} from "./types";
import {
  parseProductMetadataExport,
  ProductMetadataValidationError,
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

let initializationPromise: Promise<void> | null = null;

function chunks<T>(items: T[], size = BATCH_SIZE): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

function toStoredProduct(product: ProductMetadata) {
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

function fromStoredProduct(product: StoredProductMetadata): ProductMetadata {
  return {
    ...product,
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

async function initializeProductMetadataStore(): Promise<void> {
  const database = getDb();
  await database.execute(sql.raw(CREATE_PRODUCT_METADATA_TABLE_SQL));
  await database.execute(sql.raw(ADD_PRODUCT_COLOR_COLUMNS_SQL));
  await database.execute(sql.raw(ADD_PRODUCT_IMAGE_COLUMN_SQL));
  await database.execute(sql.raw(CREATE_PRODUCT_PROPERTY_CONFIG_TABLE_SQL));
  await database.execute(sql.raw(CREATE_PRODUCT_COLOR_OPTION_TABLE_SQL));

  const seed = parseProductMetadataExport(seedPayload as unknown);
  for (const batch of chunks(seed.products)) {
    await database
      .insert(productMetadataTable)
      .values(batch.map(toStoredProduct))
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
  const colors = await database
    .select({
      id: productColorOptionTable.id,
      name: productColorOptionTable.name,
      createdAt: productColorOptionTable.createdAt,
    })
    .from(productColorOptionTable)
    .orderBy(asc(sql`lower(${productColorOptionTable.name})`));
  return colors;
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

export async function listProductMetadata(): Promise<ProductMetadata[]> {
  await ensureProductMetadataStore();
  const database = getDb();
  const [products, configs] = await Promise.all([
    database
      .select()
      .from(productMetadataTable)
      .orderBy(
        asc(sql`lower(${productMetadataTable.productName})`),
        asc(productMetadataTable.productId),
      ),
    listProductPropertyConfigsWithoutInitialization(database),
  ]);

  return products.map((product) =>
    applyProductPropertyConfig(fromStoredProduct(product), configs),
  );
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

  const configs = await listProductPropertyConfigsWithoutInitialization(database);
  return applyProductPropertyConfig(fromStoredProduct(product), configs);
}

export async function updateProductMetadata(
  patch: ProductMetadataPatch,
): Promise<ProductMetadata | null> {
  await ensureProductMetadataStore();
  const database = getDb();
  const [existing] = await database
    .select()
    .from(productMetadataTable)
    .where(eq(productMetadataTable.productId, patch.productId))
    .limit(1);

  if (!existing) {
    return null;
  }

  const [standColor, backingColor, wordsColor] = await canonicalProductColors(
    database,
    [patch.standColor, patch.backingColor, patch.wordsColor],
  );

  await database
    .update(productMetadataTable)
    .set({
      material: patch.material !== undefined ? patch.material : existing.material,
      subtype: patch.subtype !== undefined ? patch.subtype : existing.subtype,
      hasStand: patch.hasStand ?? existing.hasStand,
      hasSticker: patch.hasSticker ?? existing.hasSticker,
      hasBacking: patch.hasBacking ?? existing.hasBacking,
      standColor:
        standColor !== undefined ? standColor : existing.standColor,
      backingColor:
        backingColor !== undefined ? backingColor : existing.backingColor,
      wordsColor:
        wordsColor !== undefined ? wordsColor : existing.wordsColor,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(productMetadataTable.productId, patch.productId));

  return getProductMetadata(patch.productId);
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

export async function importProductMetadata(
  products: ProductMetadata[],
): Promise<number> {
  await ensureProductMetadataStore();
  const database = getDb();

  const requestedColors = products.flatMap((product) => [
    product.standColor,
    product.backingColor,
    product.wordsColor,
  ]);
  await canonicalProductColors(database, requestedColors);

  for (const batch of chunks(products)) {
    await database
      .insert(productMetadataTable)
      .values(batch.map(toStoredProduct))
      .onConflictDoUpdate({
        target: productMetadataTable.productId,
        set: {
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

  const [result] = await database
    .select({ total: count() })
    .from(productMetadataTable);
  return Number(result?.total ?? 0);
}

export async function importProductColors(
  colors: ProductColorOption[],
): Promise<void> {
  await ensureProductMetadataStore();
  for (const color of colors) {
    const database = getDb();
    const normalizedName = normalizedColorName(color.name);
    const [existing] = await database
      .select({ id: productColorOptionTable.id })
      .from(productColorOptionTable)
      .where(eq(productColorOptionTable.normalizedName, normalizedName))
      .limit(1);
    if (!existing) {
      await addProductColor(color.name);
    }
  }
}

export async function importProductPropertyConfigs(
  configs: ProductPropertyConfig[],
): Promise<void> {
  await ensureProductMetadataStore();
  const database = getDb();

  for (const batch of chunks(configs)) {
    await database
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

  for (const batch of chunks(products)) {
    await database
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

  const storedProducts = await listProductMetadata();
  return mergeFaireProductsWithLocalMetadata(
    products,
    storedProducts,
    syncedAt,
  );
}
