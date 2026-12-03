CREATE TABLE "download_book_links" (
	"source" text NOT NULL,
	"source_book_id" text NOT NULL,
	"book_id" uuid NOT NULL,
	CONSTRAINT "download_book_links_source_source_book_id_pk" PRIMARY KEY("source","source_book_id")
);
--> statement-breakpoint
CREATE TABLE "download_books" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "download_book_links" ADD CONSTRAINT "download_book_links_book_id_download_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."download_books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "download_book_links_book_idx" ON "download_book_links" USING btree ("book_id");