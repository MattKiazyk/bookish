CREATE TABLE "product_color_option" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"created_at" text NOT NULL,
	CONSTRAINT "product_color_option_normalized_name_unique" UNIQUE("normalized_name")
);
--> statement-breakpoint
ALTER TABLE "product_metadata" ADD COLUMN "stand_color" text;--> statement-breakpoint
ALTER TABLE "product_metadata" ADD COLUMN "backing_color" text;--> statement-breakpoint
ALTER TABLE "product_metadata" ADD COLUMN "words_color" text;