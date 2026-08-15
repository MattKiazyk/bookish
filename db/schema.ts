import { boolean, integer, pgTable, text } from "drizzle-orm/pg-core";

export const productMetadata = pgTable("product_metadata", {
  productId: text("product_id").primaryKey(),
  productName: text("product_name").notNull(),
  productStatus: text("product_status"),
  productType: text("product_type"),
  material: text("material"),
  subtype: text("subtype"),
  hasStand: boolean("has_stand").notNull().default(false),
  hasSticker: boolean("has_sticker").notNull().default(false),
  hasBacking: boolean("has_backing").notNull().default(false),
  updatedAt: text("updated_at").notNull(),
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
