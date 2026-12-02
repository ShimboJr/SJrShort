import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  char,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

// ============================================================================
// Enums
// ============================================================================

export const userRoleEnum = pgEnum("user_role", ["user", "admin"]);
export const userStatusEnum = pgEnum("user_status", ["active", "suspended"]);

export const linkStatusEnum = pgEnum("link_status", [
  "active",
  "disabled",
  "blocked",
  "expired",
  "archived",
]);

export const safetyStatusEnum = pgEnum("safety_status", [
  "unknown",
  "safe",
  "flagged",
  "malicious",
]);

export const linkHealthEnum = pgEnum("link_health", [
  "unknown",
  "healthy",
  "broken",
]);

export const deviceTypeEnum = pgEnum("device_type", [
  "desktop",
  "mobile",
  "tablet",
  "bot",
  "other",
]);

export const statsDimEnum = pgEnum("stats_dim", [
  "country",
  "region",
  "city",
  "referrer",
  "device",
  "os",
  "browser",
]);

export const abuseReasonEnum = pgEnum("abuse_reason", [
  "phishing",
  "malware",
  "spam",
  "illegal",
  "copyright",
  "other",
]);

export const abuseStatusEnum = pgEnum("abuse_status", [
  "open",
  "actioned",
  "dismissed",
]);

// ============================================================================
// JSONB Payload Types
// ============================================================================

export interface LinkGeoRule {
  countries: string[];
  url: string;
}

export interface LinkLanguageRule {
  langs: string[];
  url: string;
}

export interface LinkAbVariant {
  url: string;
  weight: number;
}

export interface LinkRules {
  schedule?: {
    start?: string;
    end?: string;
  };
  devices?: {
    ios?: string;
    android?: string;
    desktop?: string;
  };
  geo?: LinkGeoRule[];
  languages?: LinkLanguageRule[];
  ab?: LinkAbVariant[];
  deepLink?: {
    ios?: string;
    android?: string;
    fallback: string;
  };
  appendUtm?: LinkUtm;
}

export interface LinkUtm {
  source?: string;
  medium?: string;
  campaign?: string;
  term?: string;
  content?: string;
}

export interface LinkQrStyle {
  fgColor?: string;
  bgColor?: string;
  dotStyle?: "square" | "dots" | "rounded" | "classy" | "extra-rounded";
  cornerStyle?: "square" | "dot" | "extra-rounded";
  logoUrl?: string;
  logoDataUrl?: string;
  frameText?: string;
  size?: number;
  ecLevel?: "L" | "M" | "Q" | "H";
}

export type AuthAccountType = "oauth" | "oidc" | "email" | "webauthn";

// ============================================================================
// Users & Auth.js Adapter Tables
// ============================================================================

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  emailVerified: timestamp("email_verified", { withTimezone: true, mode: "date" }),
  name: text("name"),
  image: text("image"),
  role: userRoleEnum("role").notNull().default("user"),
  status: userStatusEnum("status").notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const accounts = pgTable(
  "accounts",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<AuthAccountType>().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (table) => [
    primaryKey({
      name: "accounts_provider_account_pk",
      columns: [table.provider, table.providerAccountId],
    }),
    index("accounts_user_id_idx").on(table.userId),
  ],
);

export const verificationTokens = pgTable(
  "verification_tokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    primaryKey({
      name: "verification_tokens_pk",
      columns: [table.identifier, table.token],
    }),
  ],
);

// ============================================================================
// Domains
// ============================================================================

export const domains = pgTable("domains", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  hostname: text("hostname").notNull().unique(),
  isDefault: boolean("is_default").notNull().default(false),
  ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ============================================================================
// Links
// Note: `code` uses COLLATE "C" (case-sensitive binary collation) enforced in
// the SQL migration so `AbC1234` and `abc1234` are distinct and fast to index.
// ============================================================================

export const links = pgTable(
  "links",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    code: varchar("code", { length: 32 }).notNull(),
    longUrl: text("long_url").notNull(),
    domainId: bigint("domain_id", { mode: "number" }).references(
      () => domains.id,
      { onDelete: "set null" },
    ),
    ownerId: uuid("owner_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    manageTokenHash: text("manage_token_hash"),
    title: text("title"),
    notes: text("notes"),
    status: linkStatusEnum("status").notNull().default("active"),
    redirectType: smallint("redirect_type").notNull().default(302),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    maxClicks: integer("max_clicks"),
    passwordHash: text("password_hash"),
    fallbackUrl: text("fallback_url"),
    rules: jsonb("rules").$type<LinkRules | null>(),
    utm: jsonb("utm").$type<LinkUtm | null>(),
    qrStyle: jsonb("qr_style").$type<LinkQrStyle | null>(),
    isCustomAlias: boolean("is_custom_alias").notNull().default(false),
    aliasChangedAt: timestamp("alias_changed_at", { withTimezone: true }),
    clickCount: bigint("click_count", { mode: "number" }).notNull().default(0),
    lastClickAt: timestamp("last_click_at", { withTimezone: true }),
    safetyStatus: safetyStatusEnum("safety_status")
      .notNull()
      .default("unknown"),
    safetyCheckedAt: timestamp("safety_checked_at", { withTimezone: true }),
    health: linkHealthEnum("health").notNull().default("unknown"),
    healthFailures: integer("health_failures").notNull().default(0),
    healthCheckedAt: timestamp("health_checked_at", { withTimezone: true }),
    createdIpHash: text("created_ip_hash"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("links_code_uidx").on(table.code),
    index("links_owner_created_at_idx").on(table.ownerId, table.createdAt.desc()),
    index("links_owner_status_created_idx").on(
      table.ownerId,
      table.status,
      table.createdAt.desc(),
    ),
    index("links_status_idx").on(table.status),
    index("links_health_cron_idx")
      .on(table.healthCheckedAt, table.id)
      .where(
        sql`${table.status} = 'active' AND ${table.ownerId} IS NOT NULL AND ${table.clickCount} > 0`,
      ),
    index("links_long_url_md5_idx").on(sql`md5(${table.longUrl})`),
  ],
);

// ============================================================================
// Tags & Link Tags
// ============================================================================

export const tags = pgTable(
  "tags",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("tags_owner_name_uidx").on(table.ownerId, table.name),
  ],
);

export const linkTags = pgTable(
  "link_tags",
  {
    linkId: bigint("link_id", { mode: "number" })
      .notNull()
      .references(() => links.id, { onDelete: "cascade" }),
    tagId: bigint("tag_id", { mode: "number" })
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({
      name: "link_tags_pk",
      columns: [table.linkId, table.tagId],
    }),
    index("link_tags_tag_id_idx").on(table.tagId),
  ],
);

// ============================================================================
// Analytics — Click Events (Monthly Range-Partitioned on `ts`) & Daily Rollups
// ============================================================================

export const clickEvents = pgTable(
  "click_events",
  {
    id: bigint("id", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    linkId: bigint("link_id", { mode: "number" })
      .notNull()
      .references(() => links.id, { onDelete: "cascade" }),
    ts: timestamp("ts", { withTimezone: true }).notNull().defaultNow(),
    country: char("country", { length: 2 }),
    region: text("region"),
    city: text("city"),
    device: deviceTypeEnum("device").notNull().default("other"),
    os: text("os"),
    browser: text("browser"),
    referrerHost: text("referrer_host"),
    visitorHash: text("visitor_hash").notNull(),
    isBot: boolean("is_bot").notNull().default(false),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
  },
  (table) => [
    primaryKey({
      name: "click_events_pk",
      columns: [table.id, table.ts],
    }),
    index("click_events_link_id_ts_idx").on(table.linkId, table.ts),
  ],
);

export const linkStatsDaily = pgTable(
  "link_stats_daily",
  {
    linkId: bigint("link_id", { mode: "number" })
      .notNull()
      .references(() => links.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    clicks: bigint("clicks", { mode: "number" }).notNull().default(0),
    uniqueVisitors: bigint("unique_visitors", { mode: "number" })
      .notNull()
      .default(0),
    botClicks: bigint("bot_clicks", { mode: "number" }).notNull().default(0),
  },
  (table) => [
    primaryKey({
      name: "link_stats_daily_pk",
      columns: [table.linkId, table.day],
    }),
  ],
);

export const linkStatsDimDaily = pgTable(
  "link_stats_dim_daily",
  {
    linkId: bigint("link_id", { mode: "number" })
      .notNull()
      .references(() => links.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    dim: statsDimEnum("dim").notNull(),
    value: text("value").notNull(),
    clicks: bigint("clicks", { mode: "number" }).notNull().default(0),
  },
  (table) => [
    primaryKey({
      name: "link_stats_dim_daily_pk",
      columns: [table.linkId, table.day, table.dim, table.value],
    }),
  ],
);

// ============================================================================
// API Keys, Abuse Reports, Blocked Domains, Audit Log, Webhooks
// ============================================================================

export const apiKeys = pgTable(
  "api_keys",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    prefix: varchar("prefix", { length: 16 }).notNull(),
    keyHash: text("key_hash").notNull().unique(),
    scopes: text("scopes")
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("api_keys_user_id_idx").on(table.userId)],
);

export const abuseReports = pgTable(
  "abuse_reports",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    linkId: bigint("link_id", { mode: "number" })
      .notNull()
      .references(() => links.id, { onDelete: "cascade" }),
    reason: abuseReasonEnum("reason").notNull(),
    details: text("details"),
    reporterEmail: text("reporter_email"),
    reporterIpHash: text("reporter_ip_hash").notNull(),
    status: abuseStatusEnum("status").notNull().default("open"),
    resolvedBy: uuid("resolved_by").references(() => users.id, {
      onDelete: "set null",
    }),
    resolutionNote: text("resolution_note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (table) => [
    index("abuse_reports_status_created_at_idx").on(
      table.status,
      table.createdAt.desc(),
    ),
    index("abuse_reports_link_id_idx").on(table.linkId),
  ],
);

export const blockedDomains = pgTable("blocked_domains", {
  domain: text("domain").primaryKey(),
  reason: text("reason").notNull(),
  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const allowedDomains = pgTable("allowed_domains", {
  domain: text("domain").primaryKey(),
  reason: text("reason").notNull(),
  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const watchedDomains = pgTable("watched_domains", {
  domain: text("domain").primaryKey(),
  reason: text("reason").notNull(),
  hitCount: integer("hit_count").notNull().default(1),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const auditLog = pgTable(
  "audit_log",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    actorId: uuid("actor_id").references(() => users.id, {
      onDelete: "set null",
    }),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown> | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("audit_log_actor_created_at_idx").on(
      table.actorId,
      table.createdAt.desc(),
    ),
    index("audit_log_target_idx").on(table.targetType, table.targetId),
  ],
);

export const webhooks = pgTable(
  "webhooks",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    secretHash: text("secret_hash").notNull(),
    secretEncrypted: text("secret_encrypted"),
    events: text("events")
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),
    active: boolean("active").notNull().default(true),
    failureCount: integer("failure_count").notNull().default(0),
    disabledReason: text("disabled_reason"),
    lastTriggeredAt: timestamp("last_triggered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("webhooks_user_id_idx").on(table.userId)],
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    webhookId: bigint("webhook_id", { mode: "number" })
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    attempt: integer("attempt").notNull().default(1),
    statusCode: integer("status_code"),
    success: boolean("success").notNull().default(false),
    errorMessage: text("error_message"),
    durationMs: integer("duration_ms"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("webhook_deliveries_webhook_created_idx").on(
      table.webhookId,
      table.createdAt.desc(),
    ),
  ],
);

// ============================================================================
// User Preferences, Milestones & Analytics Flush Checkpoints (P06)
// ============================================================================

export const userPreferences = pgTable("user_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  milestoneEmails: boolean("milestone_emails").notNull().default(false),
  weeklyDigest: boolean("weekly_digest").notNull().default(false),
  lastWeeklyDigestAt: timestamp("last_weekly_digest_at", {
    withTimezone: true,
  }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const linkMilestones = pgTable(
  "link_milestones",
  {
    linkId: bigint("link_id", { mode: "number" })
      .notNull()
      .references(() => links.id, { onDelete: "cascade" }),
    milestone: integer("milestone").notNull(),
    notifiedAt: timestamp("notified_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "link_milestones_pk",
      columns: [table.linkId, table.milestone],
    }),
  ],
);

export const analyticsFlushCheckpoints = pgTable(
  "analytics_flush_checkpoints",
  {
    streamKey: text("stream_key").primaryKey(),
    lastStreamId: text("last_stream_id").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
);

