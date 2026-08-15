CREATE TABLE "product_metadata" (
	"product_id" text PRIMARY KEY NOT NULL,
	"product_name" text NOT NULL,
	"product_status" text,
	"product_type" text,
	"material" text,
	"subtype" text,
	"has_stand" boolean DEFAULT false NOT NULL,
	"has_sticker" boolean DEFAULT false NOT NULL,
	"has_backing" boolean DEFAULT false NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_property_config" (
	"id" text PRIMARY KEY NOT NULL,
	"product_type" text,
	"subtype" text,
	"material" text NOT NULL,
	"max_stand" integer,
	"max_backing" integer,
	"max_words" integer,
	"updated_at" text NOT NULL
);
