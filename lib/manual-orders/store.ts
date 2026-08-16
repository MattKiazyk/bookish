import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import { getDb } from "@/db";
import {
  manualOrder as manualOrderTable,
  manualOrderItem as manualOrderItemTable,
  productMetadata as productMetadataTable,
  productVariantMetadata as productVariantMetadataTable,
} from "@/db/schema";
import { ensureProductMetadataStore } from "@/lib/product-meta/store";

import type {
  ManualOrder,
  ManualOrderInput,
  ManualOrderItem,
  ManualOrderStatus,
} from "./types";

const CREATE_MANUAL_ORDER_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS manual_order (
  id TEXT PRIMARY KEY NOT NULL,
  display_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  order_date TEXT NOT NULL,
  po_number TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CONSTRAINT manual_order_display_id_unique UNIQUE (display_id),
  CONSTRAINT manual_order_customer_name_nonempty
    CHECK (length(btrim(customer_name)) > 0),
  CONSTRAINT manual_order_status_valid
    CHECK (status IN ('DRAFT', 'NEW', 'PROCESSING', 'BACKORDERED', 'PENDING_RETAILER_CONFIRMATION', 'PRE_TRANSIT', 'IN_TRANSIT', 'DELIVERED', 'CANCELED'))
)`;

const CREATE_MANUAL_ORDER_ITEM_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS manual_order_item (
  id TEXT PRIMARY KEY NOT NULL,
  order_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  variant_id TEXT,
  quantity BIGINT NOT NULL,
  position INTEGER NOT NULL,
  CONSTRAINT manual_order_item_order_id_manual_order_id_fk
    FOREIGN KEY (order_id) REFERENCES manual_order(id) ON DELETE CASCADE,
  CONSTRAINT manual_order_item_product_id_product_metadata_product_id_fk
    FOREIGN KEY (product_id) REFERENCES product_metadata(product_id),
  CONSTRAINT manual_order_item_product_variant_fk
    FOREIGN KEY (product_id, variant_id)
    REFERENCES product_variant_metadata(product_id, variant_id),
  CONSTRAINT manual_order_item_quantity_positive CHECK (quantity > 0),
  CONSTRAINT manual_order_item_position_nonnegative CHECK (position >= 0)
)`;

const ADD_MANUAL_ORDER_ITEM_VARIANT_COLUMN_SQL = `
ALTER TABLE manual_order_item
ADD COLUMN IF NOT EXISTS variant_id TEXT`;

const ADD_MANUAL_ORDER_ITEM_VARIANT_FOREIGN_KEY_SQL = `
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'manual_order_item_product_variant_fk'
      AND conrelid = 'manual_order_item'::regclass
  ) THEN
    ALTER TABLE manual_order_item
      ADD CONSTRAINT manual_order_item_product_variant_fk
      FOREIGN KEY (product_id, variant_id)
      REFERENCES product_variant_metadata(product_id, variant_id);
  END IF;
END $$`;

const BACKFILL_MANUAL_ORDER_ITEM_VARIANTS_SQL = `
WITH eligible_variants AS (
  SELECT
    product_id,
    variant_id,
    row_number() OVER (
      PARTITION BY product_id
      ORDER BY
        CASE WHEN is_default AND NOT is_archived THEN 0 ELSE 1 END,
        position,
        lower(variant_name),
        variant_id
    ) AS choice
  FROM product_variant_metadata
  WHERE NOT is_archived
)
UPDATE manual_order_item AS item
SET variant_id = variant.variant_id
FROM eligible_variants AS variant
WHERE item.variant_id IS NULL
  AND variant.product_id = item.product_id
  AND variant.choice = 1`;

const CREATE_MANUAL_ORDER_INDEXES_SQL = [
  `CREATE INDEX IF NOT EXISTS manual_order_order_date_idx ON manual_order (order_date)`,
  `CREATE INDEX IF NOT EXISTS manual_order_updated_at_idx ON manual_order (updated_at)`,
  `CREATE INDEX IF NOT EXISTS manual_order_item_order_position_idx ON manual_order_item (order_id, position)`,
  `CREATE INDEX IF NOT EXISTS manual_order_item_product_id_idx ON manual_order_item (product_id)`,
  `CREATE INDEX IF NOT EXISTS manual_order_item_product_variant_idx ON manual_order_item (product_id, variant_id)`,
] as const;

type StoredManualOrder = typeof manualOrderTable.$inferSelect;

interface JoinedManualOrderItem extends ManualOrderItem {
  orderId: string;
}

let initializationPromise: Promise<void> | null = null;

async function initializeManualOrderStore(): Promise<void> {
  await ensureProductMetadataStore();
  const database = getDb();
  await database.execute(sql.raw(CREATE_MANUAL_ORDER_TABLE_SQL));
  await database.execute(sql.raw(CREATE_MANUAL_ORDER_ITEM_TABLE_SQL));
  await database.execute(sql.raw(ADD_MANUAL_ORDER_ITEM_VARIANT_COLUMN_SQL));
  await database.execute(
    sql.raw(ADD_MANUAL_ORDER_ITEM_VARIANT_FOREIGN_KEY_SQL),
  );
  await runManualOrderVariantBackfill();
  for (const statement of CREATE_MANUAL_ORDER_INDEXES_SQL) {
    await database.execute(sql.raw(statement));
  }
}

export async function ensureManualOrderStore(): Promise<void> {
  initializationPromise ??= initializeManualOrderStore().catch((error) => {
    initializationPromise = null;
    throw error;
  });
  await initializationPromise;
}

async function runManualOrderVariantBackfill(): Promise<void> {
  await getDb().transaction(async (transaction) => {
    await transaction.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('bookishbirdco_product_variant_sync'))`,
    );
    await transaction.execute(sql.raw(BACKFILL_MANUAL_ORDER_ITEM_VARIANTS_SQL));
  });
}

/**
 * Re-runs the legacy-line backfill after a Faire catalog sync discovers the
 * product's actual variants. Safe to call repeatedly.
 */
export async function backfillManualOrderItemVariants(): Promise<void> {
  await ensureManualOrderStore();
  await runManualOrderVariantBackfill();
}

function normalizedInput(input: ManualOrderInput) {
  return {
    customerName: input.customerName.trim(),
    orderDate: input.orderDate,
    poNumber: input.poNumber?.trim() || null,
    status: input.status,
  };
}

function toManualOrder(
  stored: StoredManualOrder,
  items: ManualOrderItem[],
): ManualOrder {
  return {
    id: stored.id,
    displayId: stored.displayId,
    customerName: stored.customerName,
    orderDate: stored.orderDate,
    poNumber: stored.poNumber,
    status: stored.status as ManualOrderStatus,
    items,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
  };
}

function withoutOrderId(item: JoinedManualOrderItem): ManualOrderItem {
  return {
    id: item.id,
    productId: item.productId,
    variantId: item.variantId,
    quantity: item.quantity,
    position: item.position,
    productName: item.productName,
    variantName: item.variantName,
    variantIsArchived: item.variantIsArchived,
    productStatus: item.productStatus,
    productType: item.productType,
    productImageUrl: item.productImageUrl,
  };
}

async function listJoinedItems(
  orderIds?: readonly string[],
): Promise<JoinedManualOrderItem[]> {
  if (orderIds && orderIds.length === 0) return [];

  const database = getDb();
  const baseQuery = database
    .select({
      orderId: manualOrderItemTable.orderId,
      id: manualOrderItemTable.id,
      productId: manualOrderItemTable.productId,
      variantId: manualOrderItemTable.variantId,
      quantity: manualOrderItemTable.quantity,
      position: manualOrderItemTable.position,
      productName: productMetadataTable.productName,
      variantName: productVariantMetadataTable.variantName,
      variantIsArchived: productVariantMetadataTable.isArchived,
      productStatus: productMetadataTable.productStatus,
      productType: productMetadataTable.productType,
      productImageUrl: productMetadataTable.productImageUrl,
    })
    .from(manualOrderItemTable)
    .innerJoin(
      productMetadataTable,
      eq(manualOrderItemTable.productId, productMetadataTable.productId),
    )
    .leftJoin(
      productVariantMetadataTable,
      and(
        eq(
          manualOrderItemTable.productId,
          productVariantMetadataTable.productId,
        ),
        eq(
          manualOrderItemTable.variantId,
          productVariantMetadataTable.variantId,
        ),
      ),
    )
    .orderBy(
      asc(manualOrderItemTable.orderId),
      asc(manualOrderItemTable.position),
      asc(manualOrderItemTable.id),
    );

  const rows = orderIds
    ? await baseQuery.where(inArray(manualOrderItemTable.orderId, [...orderIds]))
    : await baseQuery;
  return rows.map((row) => ({
    ...row,
    variantIsArchived: row.variantIsArchived ?? false,
  }));
}

export async function listManualOrders(): Promise<ManualOrder[]> {
  await ensureManualOrderStore();
  const database = getDb();
  const storedOrders = await database
    .select()
    .from(manualOrderTable)
    .orderBy(
      desc(manualOrderTable.orderDate),
      desc(manualOrderTable.createdAt),
      desc(manualOrderTable.id),
    );
  const joinedItems = await listJoinedItems(
    storedOrders.map((order) => order.id),
  );
  const itemsByOrderId = new Map<string, ManualOrderItem[]>();
  for (const item of joinedItems) {
    const items = itemsByOrderId.get(item.orderId) ?? [];
    items.push(withoutOrderId(item));
    itemsByOrderId.set(item.orderId, items);
  }

  return storedOrders.map((order) =>
    toManualOrder(order, itemsByOrderId.get(order.id) ?? []),
  );
}

export async function getManualOrder(id: string): Promise<ManualOrder | null> {
  await ensureManualOrderStore();
  const database = getDb();
  const [storedOrder] = await database
    .select()
    .from(manualOrderTable)
    .where(eq(manualOrderTable.id, id))
    .limit(1);
  if (!storedOrder) return null;

  const items = await listJoinedItems([id]);
  return toManualOrder(storedOrder, items.map(withoutOrderId));
}

export async function createManualOrder(
  input: ManualOrderInput,
): Promise<ManualOrder> {
  await ensureManualOrderStore();
  const database = getDb();
  const id = crypto.randomUUID();
  const timestamp = new Date().toISOString();

  await database.transaction(async (transaction) => {
    await transaction.insert(manualOrderTable).values({
      id,
      displayId: `M-${id}`,
      ...normalizedInput(input),
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    if (input.items.length > 0) {
      await transaction.insert(manualOrderItemTable).values(
        input.items.map((item, position) => ({
          id: crypto.randomUUID(),
          orderId: id,
          productId: item.productId,
          variantId: item.variantId,
          quantity: item.quantity,
          position,
        })),
      );
    }
  });

  const order = await getManualOrder(id);
  if (!order) {
    throw new Error("The newly created manual order could not be loaded.");
  }
  return order;
}

export async function updateManualOrder(
  id: string,
  input: ManualOrderInput,
): Promise<ManualOrder | null> {
  await ensureManualOrderStore();
  const database = getDb();
  const timestamp = new Date().toISOString();
  let updated = false;

  await database.transaction(async (transaction) => {
    const rows = await transaction
      .update(manualOrderTable)
      .set({
        ...normalizedInput(input),
        updatedAt: timestamp,
      })
      .where(eq(manualOrderTable.id, id))
      .returning({ id: manualOrderTable.id });
    if (rows.length === 0) return;

    updated = true;
    await transaction
      .delete(manualOrderItemTable)
      .where(eq(manualOrderItemTable.orderId, id));
    if (input.items.length > 0) {
      await transaction.insert(manualOrderItemTable).values(
        input.items.map((item, position) => ({
          id: crypto.randomUUID(),
          orderId: id,
          productId: item.productId,
          variantId: item.variantId,
          quantity: item.quantity,
          position,
        })),
      );
    }
  });

  return updated ? getManualOrder(id) : null;
}

export async function deleteManualOrder(id: string): Promise<boolean> {
  await ensureManualOrderStore();
  const rows = await getDb()
    .delete(manualOrderTable)
    .where(eq(manualOrderTable.id, id))
    .returning({ id: manualOrderTable.id });
  return rows.length > 0;
}
