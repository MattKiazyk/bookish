import { boolean, integer, pgTable, text } from "drizzle-orm/pg-core";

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
