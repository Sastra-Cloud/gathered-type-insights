import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/** One tracked thing in one source: a GA4 property, a YouTube channel, a Facebook Page. */
export const properties = pgTable("properties", {
  id: text("id").primaryKey(),
  source: text("source").notNull(),
  externalId: text("external_id").notNull(),
  name: text("name").notNull(),
  url: text("url"),
  brand: text("brand"),
  demo: boolean("demo").notNull().default(false),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const metricsDaily = pgTable(
  "metrics_daily",
  {
    propertyId: text("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    metric: text("metric").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    value: doublePrecision("value").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.propertyId, table.metric, table.day] }),
    index("metrics_daily_day_idx").on(table.day),
  ],
);

export const breakdownsDaily = pgTable(
  "breakdowns_daily",
  {
    propertyId: text("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    dimension: text("dimension").notNull(),
    metric: text("metric").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    key: text("key").notNull(),
    label: text("label"),
    value: doublePrecision("value").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.propertyId, table.dimension, table.metric, table.day, table.key] }),
    index("breakdowns_daily_day_idx").on(table.day),
  ],
);

export const downloadBooks = pgTable("download_books", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
});

export const downloadBookLinks = pgTable("download_book_links", {
  source: text("source").notNull(),
  sourceBookId: text("source_book_id").notNull(),
  bookId: uuid("book_id").notNull().references(() => downloadBooks.id, { onDelete: "cascade" }),
}, (table) => [
  primaryKey({ columns: [table.source, table.sourceBookId] }),
  index("download_book_links_book_idx").on(table.bookId),
]);

export const collectionRuns = pgTable(
  "collection_runs",
  {
    id: serial("id").primaryKey(),
    source: text("source").notNull(),
    status: text("status").notNull(),
    trigger: text("trigger").notNull(),
    fromDay: date("from_day", { mode: "string" }),
    toDay: date("to_day", { mode: "string" }),
    properties: integer("properties").notNull().default(0),
    rows: integer("rows").notNull().default(0),
    warnings: jsonb("warnings").$type<string[]>().notNull().default([]),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [index("collection_runs_source_idx").on(table.source, table.startedAt)],
);

/* ---- Accounts (Better Auth). Property names are the library's; only table and column names are ours. ---- */

export const user = pgTable("auth_user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  role: text("role"),
  theme: text("theme"),
  banned: boolean("banned"),
  banReason: text("ban_reason"),
  banExpires: timestamp("ban_expires", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const session = pgTable(
  "auth_session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    impersonatedBy: text("impersonated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("auth_session_user_idx").on(table.userId)],
);

export const account = pgTable(
  "auth_account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    /** A salted scrypt hash, never the password. */
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("auth_account_user_idx").on(table.userId)],
);

export const verification = pgTable("auth_verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Sign-in attempt counters, kept in the database so a restart does not reset them. */
export const rateLimit = pgTable("auth_rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

/** One row. Admins edit it on the Account page. Defaults match a monthly backup that keeps a year. */
export const backupSettings = pgTable(
  "backup_settings",
  {
    id: integer("id").primaryKey().default(1),
    frequency: text("frequency").notNull().default("monthly"),
    retention: integer("retention").notNull().default(12),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("backup_settings_singleton", sql`${table.id} = 1`),
    check("backup_settings_frequency", sql`${table.frequency} in ('off', 'daily', 'weekly', 'monthly')`),
    check("backup_settings_retention", sql`${table.retention} between 1 and 365`),
  ],
);

export const backupRuns = pgTable(
  "backup_runs",
  {
    id: serial("id").primaryKey(),
    status: text("status").notNull(),
    trigger: text("trigger").notNull(),
    objectKey: text("object_key"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    error: text("error"),
    warning: text("warning"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    index("backup_runs_started_idx").on(table.startedAt),
    check("backup_runs_status", sql`${table.status} in ('running', 'success', 'failed')`),
    check("backup_runs_trigger", sql`${table.trigger} in ('schedule', 'manual')`),
  ],
);

/** Applies equally to existing accounts and unknown sign-in addresses. */
export const signInFailures = pgTable("sign_in_failures", {
  emailKey: text("email_key").primaryKey(),
  failures: integer("failures").notNull(),
  pausedUntil: timestamp("paused_until", { withTimezone: true }),
  /** Rows untouched for a day are deleted, so guesses at made-up addresses cannot pile up. */
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
