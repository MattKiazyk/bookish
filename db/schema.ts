import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
} from "drizzle-orm/pg-core";

export const productMetadata = pgTable("product_metadata", {
  productId: text("product_id").primaryKey(),
  productName: text("product_name").notNull(),
  productStatus: text("product_status"),
  productType: text("product_type"),
  productImageUrl: text("product_image_url"),
  material: text("material"),
  subtype: text("subtype"),
  hasStand: boolean("has_stand").notNull().default(false),
  hasSticker: boolean("has_sticker").notNull().default(false),
  hasBacking: boolean("has_backing").notNull().default(false),
  standColor: text("stand_color"),
  backingColor: text("backing_color"),
  wordsColor: text("words_color"),
  updatedAt: text("updated_at").notNull(),
});

export const productVariantMetadata = pgTable(
  "product_variant_metadata",
  {
    productId: text("product_id")
      .notNull()
      .references(() => productMetadata.productId, { onDelete: "cascade" }),
    variantId: text("variant_id").notNull(),
    variantName: text("variant_name").notNull(),
    position: integer("position").notNull().default(0),
    isDefault: boolean("is_default").notNull().default(false),
    isArchived: boolean("is_archived").notNull().default(false),
    needsMetadata: boolean("needs_metadata").notNull().default(true),
    material: text("material"),
    subtype: text("subtype"),
    hasStand: boolean("has_stand").notNull().default(false),
    hasSticker: boolean("has_sticker").notNull().default(false),
    hasBacking: boolean("has_backing").notNull().default(false),
    standColor: text("stand_color"),
    backingColor: text("backing_color"),
    wordsColor: text("words_color"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({
      name: "product_variant_metadata_product_variant_pk",
      columns: [table.productId, table.variantId],
    }),
    index("product_variant_metadata_product_id_idx").on(table.productId),
    check(
      "product_variant_metadata_position_nonnegative",
      sql`${table.position} >= 0`,
    ),
  ],
);

export const productColorOption = pgTable("product_color_option", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull().unique(),
  createdAt: text("created_at").notNull(),
});

export const productPropertyConfig = pgTable("product_property_config", {
  id: text("id").primaryKey(),
  productType: text("product_type"),
  subtype: text("subtype"),
  material: text("material").notNull(),
  maxStand: integer("max_stand"),
  maxBacking: integer("max_backing"),
  maxWords: integer("max_words"),
  updatedAt: text("updated_at").notNull(),
});

export const manualOrder = pgTable(
  "manual_order",
  {
    id: text("id").primaryKey(),
    displayId: text("display_id").notNull().unique(),
    customerName: text("customer_name").notNull(),
    orderDate: text("order_date").notNull(),
    poNumber: text("po_number"),
    status: text("status").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("manual_order_order_date_idx").on(table.orderDate),
    index("manual_order_updated_at_idx").on(table.updatedAt),
    check(
      "manual_order_customer_name_nonempty",
      sql`length(btrim(${table.customerName})) > 0`,
    ),
    check(
      "manual_order_status_valid",
      sql`${table.status} IN ('DRAFT', 'NEW', 'PROCESSING', 'BACKORDERED', 'PENDING_RETAILER_CONFIRMATION', 'PRE_TRANSIT', 'IN_TRANSIT', 'DELIVERED', 'CANCELED')`,
    ),
  ],
);

export const manualOrderItem = pgTable(
  "manual_order_item",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => manualOrder.id, { onDelete: "cascade" }),
    productId: text("product_id")
      .notNull()
      .references(() => productMetadata.productId),
    variantId: text("variant_id"),
    quantity: bigint("quantity", { mode: "number" }).notNull(),
    position: integer("position").notNull(),
  },
  (table) => [
    index("manual_order_item_order_position_idx").on(
      table.orderId,
      table.position,
    ),
    index("manual_order_item_product_id_idx").on(table.productId),
    index("manual_order_item_product_variant_idx").on(
      table.productId,
      table.variantId,
    ),
    foreignKey({
      name: "manual_order_item_product_variant_fk",
      columns: [table.productId, table.variantId],
      foreignColumns: [
        productVariantMetadata.productId,
        productVariantMetadata.variantId,
      ],
    }),
    check("manual_order_item_quantity_positive", sql`${table.quantity} > 0`),
    check("manual_order_item_position_nonnegative", sql`${table.position} >= 0`),
  ],
);
