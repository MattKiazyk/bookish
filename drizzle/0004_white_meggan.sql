CREATE TABLE "product_variant_metadata" (
	"product_id" text NOT NULL,
	"variant_id" text NOT NULL,
	"variant_name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_archived" boolean DEFAULT false NOT NULL,
	"needs_metadata" boolean DEFAULT true NOT NULL,
	"material" text,
	"subtype" text,
	"has_stand" boolean DEFAULT false NOT NULL,
	"has_sticker" boolean DEFAULT false NOT NULL,
	"has_backing" boolean DEFAULT false NOT NULL,
	"stand_color" text,
	"backing_color" text,
	"words_color" text,
	"updated_at" text NOT NULL,
	CONSTRAINT "product_variant_metadata_product_variant_pk" PRIMARY KEY("product_id","variant_id"),
	CONSTRAINT "product_variant_metadata_position_nonnegative" CHECK ("product_variant_metadata"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "manual_order_item" ADD COLUMN "variant_id" text;--> statement-breakpoint
ALTER TABLE "product_variant_metadata" ADD CONSTRAINT "product_variant_metadata_product_id_product_metadata_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product_metadata"("product_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_variant_metadata_product_id_idx" ON "product_variant_metadata" USING btree ("product_id");--> statement-breakpoint
ALTER TABLE "manual_order_item" ADD CONSTRAINT "manual_order_item_product_variant_fk" FOREIGN KEY ("product_id","variant_id") REFERENCES "public"."product_variant_metadata"("product_id","variant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "manual_order_item_product_variant_idx" ON "manual_order_item" USING btree ("product_id","variant_id");