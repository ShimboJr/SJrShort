export const CODE_LENGTH = 7 as const;

export const CODE_ALPHABET =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz" as const;

export const ALIAS_MIN_LENGTH = 3 as const;
export const ALIAS_MAX_LENGTH = 32 as const;
export const ALIAS_REGEX = /^[A-Za-z0-9_-]{3,32}$/;

export const MAX_URL_LENGTH = 2048 as const;
export const CODE_GENERATION_MAX_RETRIES = 5 as const;

export const DEFAULT_REDIRECT_TYPE = 302 as const;
export const ALLOWED_REDIRECT_TYPES = [301, 302, 307, 308] as const;
export type RedirectType = (typeof ALLOWED_REDIRECT_TYPES)[number];

/**
 * Lowercased reserved route segments and system filenames that cannot be used
 * as short codes or custom aliases. Checked case-insensitively.
 */
export const RESERVED_CODES_LIST = [
  "api",
  "admin",
  "dashboard",
  "login",
  "logout",
  "signin",
  "signout",
  "signup",
  "register",
  "auth",
  "app",
  "preview",
  "report",
  "terms",
  "privacy",
  "acceptable-use",
  "legal",
  "security",
  "abuse",
  "dmca",
  "docs",
  "api-docs",
  "pricing",
  "about",
  "contact",
  "help",
  "support",
  "status",
  "blog",
  "static",
  "assets",
  "_next",
  "favicon.ico",
  "icon.svg",
  "apple-icon.png",
  "opengraph-image",
  "twitter-image",
  "robots.txt",
  "sitemap.xml",
  "manifest.json",
  "manifest.webmanifest",
  "ads.txt",
  ".well-known",
  "well-known",
  "health",
  "qr",
  "link",
  "links",
  "u",
  "s",
  "www",
  "mail",
  "ftp",
  "settings",
  "account",
  "profile",
  "v1",
  "internal",
  "cron",
  "webhooks",
  "bot",
  "unlock",
  "blocked",
  "expired",
  "disabled",
  "health-canary",
  "status-ok",
] as const;

export const RESERVED_CODES: ReadonlySet<string> = new Set(RESERVED_CODES_LIST);

/**
 * Known third-party URL shorteners and SJr Short's own domains that cannot be
 * targeted as destination URLs (prevents redirect loops and chained obfuscation).
 * Always combine with the active deployment host via `getBlockedTargetHosts(baseUrl)`.
 */
export const BLOCKED_TARGET_HOSTS_LIST = [
  "sjrshort.com",
  "www.sjrshort.com",
  "bit.ly",
  "www.bit.ly",
  "tinyurl.com",
  "www.tinyurl.com",
  "t.co",
  "goo.gl",
  "ow.ly",
  "is.gd",
  "buff.ly",
  "rebrand.ly",
  "cutt.ly",
  "shorturl.at",
] as const;

export const BLOCKED_TARGET_HOSTS: ReadonlySet<string> = new Set(
  BLOCKED_TARGET_HOSTS_LIST,
);

/**
 * Returns the full set of blocked target hosts including the active deployment
 * hostname parsed from `baseUrl` (never hardcoding a single host).
 */
export function getBlockedTargetHosts(baseUrl?: string): Set<string> {
  const hosts = new Set<string>(BLOCKED_TARGET_HOSTS);
  if (baseUrl) {
    try {
      const hostname = new URL(baseUrl).hostname.toLowerCase();
      if (hostname) {
        hosts.add(hostname);
      }
    } catch {
      // Ignore malformed URL; env validation guards BASE_URL at boot.
    }
  }
  return hosts;
}

export interface RateLimitWindow {
  readonly requests: number;
  readonly windowSeconds: number;
  readonly windowLabel: `${number} s` | `${number} m` | `${number} h`;
}

/**
 * Rate-limit budgets across anonymous creation, authenticated creation,
 * and high-throughput redirect safety caps.
 */
export const RATE_LIMITS = {
  createAnonymous: {
    perMinute: {
      requests: 5,
      windowSeconds: 60,
      windowLabel: "1 m",
    },
    perHour: {
      requests: 30,
      windowSeconds: 3600,
      windowLabel: "1 h",
    },
  },
  createAuthenticated: {
    perMinute: {
      requests: 20,
      windowSeconds: 60,
      windowLabel: "1 m",
    },
    perHour: {
      requests: 500,
      windowSeconds: 3600,
      windowLabel: "1 h",
    },
  },
  redirect: {
    perMinute: {
      requests: 600,
      windowSeconds: 60,
      windowLabel: "1 m",
    },
    perHour: {
      requests: 10000,
      windowSeconds: 3600,
      windowLabel: "1 h",
    },
  },
} as const satisfies {
  createAnonymous: { perMinute: RateLimitWindow; perHour: RateLimitWindow };
  createAuthenticated: { perMinute: RateLimitWindow; perHour: RateLimitWindow };
  redirect: { perMinute: RateLimitWindow; perHour: RateLimitWindow };
};

export const CACHE_TTLS = {
  isolateLruMs: 30_000,
  redisLinkSeconds: 60 * 60 * 24 * 30, // 30 days
  redisNotFoundSeconds: 60, // 60 seconds negative cache
  statsCacheSeconds: 30, // 30 seconds analytics API cache
  uniqueVisitorsHllSeconds: 60 * 60 * 24 * 45, // 45 days for daily HLL dedupe
  safetyVerdictSeconds: 60 * 60 * 6, // 6 hours verdict cache
} as const;

export const SAFETY_CONFIG = {
  providerTimeoutMs: 1_500,
  autoEscalateReporterThreshold: 3,
  rescanBatchSize: 100,
  domainBlockBatchSize: 500,
} as const;

export const API_KEY_SCOPES = [
  "links:read",
  "links:write",
  "stats:read",
] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const API_KEY_CONFIG = {
  keyPrefix: "sjr_live_",
  randomChars: 32,
  storedPrefixLength: 12,
  maxActiveKeysPerUser: 10,
  rateLimitPerMinute: 60,
  rateLimitPerDay: 5_000,
  idempotencyTtlSeconds: 60 * 60 * 24, // 24 hours
  bulkCreateMaxItems: 100,
} as const;

export const WEBHOOK_EVENTS = [
  "link.created",
  "link.clicked.milestone",
  "link.blocked",
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];

export const WEBHOOK_CONFIG = {
  timeoutMs: 5_000,
  retryDelaysSeconds: [60, 300, 1_800, 7_200, 43_200] as readonly number[], // 1m, 5m, 30m, 2h, 12h
  maxConsecutiveFailures: 20,
  maxWebhooksPerUser: 10,
  milestones: [100, 1_000, 10_000, 100_000] as readonly number[],
} as const;

export const ANALYTICS_CONFIG = {
  flushBatchSize: 5_000,
  flushMaxDurationMs: 25_000,
  flushLockTtlSeconds: 30,
  backpressureStreamLength: 500_000,
  csvRawMaxDays: 30,
  csvMaxRows: 100_000,
  rawPartitionRetentionMonths: 24,
  milestones: [100, 1_000, 10_000, 100_000] as readonly number[],
} as const;

export const LINK_RULES_CONFIG = {
  maxRulesPerType: 10,
  maxSerializedBytes: 4096,
  minPasswordLength: 4,
  maxPasswordLength: 128,
  unlockCookieTtlSeconds: 60 * 60, // 1 hour
  unlockAttemptsPerMinute: 5,
  unlockLockoutBaseSeconds: 30,
  unlockLockoutMaxSeconds: 3600,
} as const;

export const BULK_IMPORT_CONFIG = {
  maxRows: 1_000,
  chunkSize: 100,
  maxFileBytes: 5 * 1024 * 1024, // 5 MB
  rowIdempotencyTtlSeconds: 60 * 60 * 24, // 24 hours
  importsPerHour: 10,
} as const;

export const LINK_HEALTH_CONFIG = {
  titleFetchTimeoutMs: 3_000,
  titleFetchMaxBytes: 512 * 1024, // 512 KB
  titleFetchMaxRedirects: 3,
  healthMaxPerRun: 100,
  healthFailureThreshold: 3,
  healthTimeoutMs: 5_000,
} as const;

export const REDIS_KEYS = {
  link: (code: string) => `l:${code}`,
  notFound: (code: string) => `l404:${code}`,
  clickCounter: (id: string | number | bigint) => `cc:${id.toString()}`,
  clicksStream: "clicks",
  clicksCursor: "clicks:cursor",
  clicksFlushLock: "clicks:flush:lock",
  clicksOpportunisticCooldown: "clicks:flush:cooldown",
  clicksLastFlushAt: "clicks:last_flush_at",
  clicksLastFlushMetrics: "clicks:last_flush_metrics",
  uniqueVisitorsHll: (linkId: string | number | bigint, yyyymmdd: string) =>
    `uv:${linkId.toString()}:${yyyymmdd}`,
  statsCache: (scope: string, key: string) => `stats:${scope}:${key}`,
  rateLimitPrefix: "rl",
  dailySalt: (yyyymmdd: string) => `salt:${yyyymmdd}`,
  blockedDomains: "blocked:domains",
  blockedDomainsSynced: "blocked:domains:synced",
  allowedDomains: "allowed:domains",
  allowedDomainsSynced: "allowed:domains:synced",
  safetyVerdict: (urlHash: string) => `safety:v:${urlHash}`,
  rescanQueue: "safety:rescan:queue",
  rescanLastRunAt: "cron:rescan:last_run_at",
  maintenanceLastRunAt: "cron:maintenance:last_run_at",
  reportDedupe: (linkId: number, ipHash: string, yyyymmdd: string) =>
    `report:dedupe:${linkId}:${ipHash}:${yyyymmdd}`,
  apiKeyLastUsedHash: "apikey:last_used",
  apiKeyUsageDay: (userId: string, yyyymmdd: string) =>
    `apikey:usage:d:${userId}:${yyyymmdd}`,
  apiKeyUsageMonth: (userId: string, yyyymm: string) =>
    `apikey:usage:m:${userId}:${yyyymm}`,
  idempotency: (userId: string, keyHash: string) =>
    `idemp:${userId}:${keyHash}`,
  webhookRetryQueue: "webhooks:retry:zset",
  webhooksLastRunAt: "cron:webhooks:last_run_at",
  unlockFailures: (ipHash: string, code: string) =>
    `unlock:fail:${ipHash}:${code}`,
  unlockLockoutUntil: (ipHash: string, code: string) =>
    `unlock:lock:${ipHash}:${code}`,
  importRowIdempotency: (userId: string, rowHash: string) =>
    `import:row:${userId}:${rowHash}`,
  linkHealthLastRunAt: "cron:link_health:last_run_at",
} as const;

