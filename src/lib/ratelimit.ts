import { Ratelimit } from "@upstash/ratelimit";
import type { Actor } from "@/lib/auth/actor";
import { API_KEY_CONFIG, RATE_LIMITS, REDIS_KEYS } from "@/lib/config";
import { getRedis } from "@/lib/redis";

export interface RateLimitCheckOutcome {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Unix epoch milliseconds when the window resets. */
  reset: number;
  retryAfterSeconds: number;
}

export interface RateLimiterLike {
  limit(identifier: string): Promise<{
    success: boolean;
    limit: number;
    remaining: number;
    reset: number;
  }>;
}

interface CreateLimiters {
  anonMinute: RateLimiterLike;
  anonHour: RateLimiterLike;
  userMinute: RateLimiterLike;
  userHour: RateLimiterLike;
  exportHour: RateLimiterLike;
  reportHour: RateLimiterLike;
  aliasCheckMinute: RateLimiterLike;
  claimHour: RateLimiterLike;
  apiKeyMinute: RateLimiterLike;
  apiKeyDay: RateLimiterLike;
  keyCreateHour: RateLimiterLike;
}

let cachedLimiters: CreateLimiters | undefined;

function getCreateLimiters(): CreateLimiters {
  if (!cachedLimiters) {
    const client = getRedis();
    cachedLimiters = {
      anonMinute: new Ratelimit({
        redis: client,
        limiter: Ratelimit.slidingWindow(
          RATE_LIMITS.createAnonymous.perMinute.requests,
          RATE_LIMITS.createAnonymous.perMinute.windowLabel,
        ),
        prefix: `${REDIS_KEYS.rateLimitPrefix}:create:anon:m`,
      }),
      anonHour: new Ratelimit({
        redis: client,
        limiter: Ratelimit.slidingWindow(
          RATE_LIMITS.createAnonymous.perHour.requests,
          RATE_LIMITS.createAnonymous.perHour.windowLabel,
        ),
        prefix: `${REDIS_KEYS.rateLimitPrefix}:create:anon:h`,
      }),
      userMinute: new Ratelimit({
        redis: client,
        limiter: Ratelimit.slidingWindow(
          RATE_LIMITS.createAuthenticated.perMinute.requests,
          RATE_LIMITS.createAuthenticated.perMinute.windowLabel,
        ),
        prefix: `${REDIS_KEYS.rateLimitPrefix}:create:user:m`,
      }),
      userHour: new Ratelimit({
        redis: client,
        limiter: Ratelimit.slidingWindow(
          RATE_LIMITS.createAuthenticated.perHour.requests,
          RATE_LIMITS.createAuthenticated.perHour.windowLabel,
        ),
        prefix: `${REDIS_KEYS.rateLimitPrefix}:create:user:h`,
      }),
      exportHour: new Ratelimit({
        redis: client,
        limiter: Ratelimit.slidingWindow(1, "1 h"),
        prefix: `${REDIS_KEYS.rateLimitPrefix}:export:user:h`,
      }),
      reportHour: new Ratelimit({
        redis: client,
        limiter: Ratelimit.slidingWindow(10, "1 h"),
        prefix: `${REDIS_KEYS.rateLimitPrefix}:report:ip:h`,
      }),
      aliasCheckMinute: new Ratelimit({
        redis: client,
        limiter: Ratelimit.slidingWindow(60, "1 m"),
        prefix: `${REDIS_KEYS.rateLimitPrefix}:alias:user:m`,
      }),
      claimHour: new Ratelimit({
        redis: client,
        limiter: Ratelimit.slidingWindow(20, "1 h"),
        prefix: `${REDIS_KEYS.rateLimitPrefix}:claim:user:h`,
      }),
      apiKeyMinute: new Ratelimit({
        redis: client,
        limiter: Ratelimit.slidingWindow(
          API_KEY_CONFIG.rateLimitPerMinute,
          "1 m",
        ),
        prefix: `${REDIS_KEYS.rateLimitPrefix}:apikey:m`,
      }),
      apiKeyDay: new Ratelimit({
        redis: client,
        limiter: Ratelimit.slidingWindow(
          API_KEY_CONFIG.rateLimitPerDay,
          "24 h",
        ),
        prefix: `${REDIS_KEYS.rateLimitPrefix}:apikey:d`,
      }),
      keyCreateHour: new Ratelimit({
        redis: client,
        limiter: Ratelimit.slidingWindow(20, "1 h"),
        prefix: `${REDIS_KEYS.rateLimitPrefix}:keycreate:user:h`,
      }),
    };
  }
  return cachedLimiters;
}

/**
 * Enforces both per-minute and per-hour sliding-window rate limits for link
 * creation. Anonymous callers are keyed by `ipHash` (never raw IP); signed-in
 * callers are keyed by `userId`.
 */
export async function checkCreateRateLimit(
  actor: Actor,
  ipHash: string,
  deps?: {
    minuteLimiter?: RateLimiterLike;
    hourLimiter?: RateLimiterLike;
    now?: number;
  },
): Promise<RateLimitCheckOutcome> {
  const now = deps?.now ?? Date.now();
  const limiters =
    deps?.minuteLimiter && deps?.hourLimiter ? null : getCreateLimiters();

  const identifier = actor.type === "user" ? actor.userId : ipHash;
  const minuteLimiter =
    deps?.minuteLimiter ??
    (actor.type === "user" ? limiters!.userMinute : limiters!.anonMinute);
  const hourLimiter =
    deps?.hourLimiter ??
    (actor.type === "user" ? limiters!.userHour : limiters!.anonHour);

  const [minuteRes, hourRes] = await Promise.all([
    minuteLimiter.limit(identifier),
    hourLimiter.limit(identifier),
  ]);

  if (!minuteRes.success || !hourRes.success) {
    const blocked = !minuteRes.success
      ? !hourRes.success && hourRes.reset > minuteRes.reset
        ? hourRes
        : minuteRes
      : hourRes;

    return {
      allowed: false,
      limit: blocked.limit,
      remaining: 0,
      reset: blocked.reset,
      retryAfterSeconds: Math.max(1, Math.ceil((blocked.reset - now) / 1000)),
    };
  }

  return {
    allowed: true,
    limit: minuteRes.limit,
    remaining: Math.min(minuteRes.remaining, hourRes.remaining),
    reset: minuteRes.reset,
    retryAfterSeconds: 0,
  };
}

/**
 * Enforces the 1-per-hour account data export rate limit per user.
 */
export async function checkExportRateLimit(
  userId: string,
  deps?: {
    limiter?: RateLimiterLike;
    now?: number;
  },
): Promise<RateLimitCheckOutcome> {
  const now = deps?.now ?? Date.now();
  const limiter = deps?.limiter ?? getCreateLimiters().exportHour;
  const res = await limiter.limit(userId);

  if (!res.success) {
    return {
      allowed: false,
      limit: res.limit,
      remaining: 0,
      reset: res.reset,
      retryAfterSeconds: Math.max(1, Math.ceil((res.reset - now) / 1000)),
    };
  }

  return {
    allowed: true,
    limit: res.limit,
    remaining: res.remaining,
    reset: res.reset,
    retryAfterSeconds: 0,
  };
}

/**
 * Enforces an abuse-report rate limit (10 reports/hour per hashed IP).
 */
export async function checkReportRateLimit(
  ipHash: string,
  deps?: {
    limiter?: RateLimiterLike;
    now?: number;
  },
): Promise<RateLimitCheckOutcome> {
  const now = deps?.now ?? Date.now();
  const limiter = deps?.limiter ?? getCreateLimiters().reportHour;
  const res = await limiter.limit(ipHash);

  if (!res.success) {
    return {
      allowed: false,
      limit: res.limit,
      remaining: 0,
      reset: res.reset,
      retryAfterSeconds: Math.max(1, Math.ceil((res.reset - now) / 1000)),
    };
  }

  return {
    allowed: true,
    limit: res.limit,
    remaining: res.remaining,
    reset: res.reset,
    retryAfterSeconds: 0,
  };
}

/**
 * Enforces an alias availability check rate limit (60 checks/min per user).
 */
export async function checkAliasRateLimit(
  userId: string,
  deps?: {
    limiter?: RateLimiterLike;
    now?: number;
  },
): Promise<RateLimitCheckOutcome> {
  const now = deps?.now ?? Date.now();
  const limiter = deps?.limiter ?? getCreateLimiters().aliasCheckMinute;
  const res = await limiter.limit(userId);

  if (!res.success) {
    return {
      allowed: false,
      limit: res.limit,
      remaining: 0,
      reset: res.reset,
      retryAfterSeconds: Math.max(1, Math.ceil((res.reset - now) / 1000)),
    };
  }

  return {
    allowed: true,
    limit: res.limit,
    remaining: res.remaining,
    reset: res.reset,
    retryAfterSeconds: 0,
  };
}

/**
 * Enforces per-key public API rate limits (60/min and 5,000/day by default).
 */
export async function checkApiKeyRateLimit(
  apiKeyId: number | string,
  deps?: {
    minuteLimiter?: RateLimiterLike;
    dayLimiter?: RateLimiterLike;
    now?: number;
  },
): Promise<RateLimitCheckOutcome> {
  const now = deps?.now ?? Date.now();
  const limiters =
    deps?.minuteLimiter && deps?.dayLimiter ? null : getCreateLimiters();

  const id = String(apiKeyId);
  const minuteLimiter = deps?.minuteLimiter ?? limiters!.apiKeyMinute;
  const dayLimiter = deps?.dayLimiter ?? limiters!.apiKeyDay;

  const [minRes, dayRes] = await Promise.all([
    minuteLimiter.limit(id),
    dayLimiter.limit(id),
  ]);

  if (!minRes.success || !dayRes.success) {
    const blocked = !minRes.success
      ? !dayRes.success && dayRes.reset > minRes.reset
        ? dayRes
        : minRes
      : dayRes;

    return {
      allowed: false,
      limit: blocked.limit,
      remaining: 0,
      reset: blocked.reset,
      retryAfterSeconds: Math.max(1, Math.ceil((blocked.reset - now) / 1000)),
    };
  }

  return {
    allowed: true,
    limit: minRes.limit,
    remaining: Math.min(minRes.remaining, dayRes.remaining),
    reset: minRes.reset,
    retryAfterSeconds: 0,
  };
}

export async function checkKeyCreateRateLimit(
  userId: string,
  deps?: { limiter?: RateLimiterLike; now?: number },
): Promise<RateLimitCheckOutcome> {
  const now = deps?.now ?? Date.now();
  const limiter = deps?.limiter ?? getCreateLimiters().keyCreateHour;
  const res = await limiter.limit(userId);
  if (!res.success) {
    return {
      allowed: false,
      limit: res.limit,
      remaining: 0,
      reset: res.reset,
      retryAfterSeconds: Math.max(1, Math.ceil((res.reset - now) / 1000)),
    };
  }
  return {
    allowed: true,
    limit: res.limit,
    remaining: res.remaining,
    reset: res.reset,
    retryAfterSeconds: 0,
  };
}

/**
 * Enforces a link-claim rate limit (20 batch claim calls/hour per user).
 */
export async function checkClaimRateLimit(
  userId: string,
  deps?: {
    limiter?: RateLimiterLike;
    now?: number;
  },
): Promise<RateLimitCheckOutcome> {
  const now = deps?.now ?? Date.now();
  const limiter = deps?.limiter ?? getCreateLimiters().claimHour;
  const res = await limiter.limit(userId);

  if (!res.success) {
    return {
      allowed: false,
      limit: res.limit,
      remaining: 0,
      reset: res.reset,
      retryAfterSeconds: Math.max(1, Math.ceil((res.reset - now) / 1000)),
    };
  }

  return {
    allowed: true,
    limit: res.limit,
    remaining: res.remaining,
    reset: res.reset,
    retryAfterSeconds: 0,
  };
}

