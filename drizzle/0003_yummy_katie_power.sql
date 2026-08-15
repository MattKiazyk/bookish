CREATE TABLE "manual_order" (
	"id" text PRIMARY KEY NOT NULL,
	"display_id" text NOT NULL,
	"customer_name" text NOT NULL,
	"order_date" text NOT NULL,
	"po_number" text,
	"status" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "manual_order_display_id_unique" UNIQUE("display_id"),
	CONSTRAINT "manual_order_customer_name_nonempty" CHECK (length(btrim("manual_order"."customer_name")) > 0),
	CONSTRAINT "manual_order_status_valid" CHECK ("manual_order"."status" IN ('DRAFT', 'NEW', 'PROCESSING', 'BACKORDERED', 'PENDING_RETAILER_CONFIRMATION', 'PRE_TRANSIT', 'IN_TRANSIT', 'DELIVERED', 'CANCELED'))
);
--> statement-breakpoint
CREATE TABLE "manual_order_item" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"product_id" text NOT NULL,
	"quantity" bigint NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "manual_order_item_quantity_positive" CHECK ("manual_order_item"."quantity" > 0),
	CONSTRAINT "manual_order_item_position_nonnegative" CHECK ("manual_order_item"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "manual_order_item" ADD CONSTRAINT "manual_order_item_order_id_manual_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."manual_order"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_order_item" ADD CONSTRAINT "manual_order_item_product_id_product_metadata_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product_metadata"("product_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "manual_order_order_date_idx" ON "manual_order" USING btree ("order_date");--> statement-breakpoint
CREATE INDEX "manual_order_updated_at_idx" ON "manual_order" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "manual_order_item_order_position_idx" ON "manual_order_item" USING btree ("order_id","position");--> statement-breakpoint
CREATE INDEX "manual_order_item_product_id_idx" ON "manual_order_item" USING btree ("product_id");