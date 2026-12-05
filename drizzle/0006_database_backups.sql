CREATE TABLE "backup_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"trigger" text NOT NULL,
	"object_key" text,
	"size_bytes" bigint,
	"error" text,
	"warning" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "backup_runs_status" CHECK ("backup_runs"."status" in ('running', 'success', 'failed')),
	CONSTRAINT "backup_runs_trigger" CHECK ("backup_runs"."trigger" in ('schedule', 'manual'))
);
--> statement-breakpoint
CREATE TABLE "backup_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"frequency" text DEFAULT 'monthly' NOT NULL,
	"retention" integer DEFAULT 12 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backup_settings_singleton" CHECK ("backup_settings"."id" = 1),
	CONSTRAINT "backup_settings_frequency" CHECK ("backup_settings"."frequency" in ('off', 'daily', 'weekly', 'monthly')),
	CONSTRAINT "backup_settings_retention" CHECK ("backup_settings"."retention" between 1 and 365)
);
--> statement-breakpoint
CREATE INDEX "backup_runs_started_idx" ON "backup_runs" USING btree ("started_at");
--> statement-breakpoint
INSERT INTO "backup_settings" ("id", "frequency", "retention") VALUES (1, 'monthly', 12) ON CONFLICT ("id") DO NOTHING;