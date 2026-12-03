CREATE TABLE "breakdowns_daily" (
	"property_id" text NOT NULL,
	"dimension" text NOT NULL,
	"metric" text NOT NULL,
	"day" date NOT NULL,
	"key" text NOT NULL,
	"label" text,
	"value" double precision NOT NULL,
	CONSTRAINT "breakdowns_daily_property_id_dimension_metric_day_key_pk" PRIMARY KEY("property_id","dimension","metric","day","key")
);
--> statement-breakpoint
CREATE TABLE "collection_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"status" text NOT NULL,
	"trigger" text NOT NULL,
	"from_day" date,
	"to_day" date,
	"properties" integer DEFAULT 0 NOT NULL,
	"rows" integer DEFAULT 0 NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "metrics_daily" (
	"property_id" text NOT NULL,
	"metric" text NOT NULL,
	"day" date NOT NULL,
	"value" double precision NOT NULL,
	CONSTRAINT "metrics_daily_property_id_metric_day_pk" PRIMARY KEY("property_id","metric","day")
);
--> statement-breakpoint
CREATE TABLE "properties" (
	"id" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"external_id" text NOT NULL,
	"name" text NOT NULL,
	"url" text,
	"brand" text,
	"demo" boolean DEFAULT false NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "breakdowns_daily" ADD CONSTRAINT "breakdowns_daily_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metrics_daily" ADD CONSTRAINT "metrics_daily_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "breakdowns_daily_day_idx" ON "breakdowns_daily" USING btree ("day");--> statement-breakpoint
CREATE INDEX "collection_runs_source_idx" ON "collection_runs" USING btree ("source","started_at");--> statement-breakpoint
CREATE INDEX "metrics_daily_day_idx" ON "metrics_daily" USING btree ("day");