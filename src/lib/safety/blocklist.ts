import { eq, inArray, sql } from "drizzle-orm";
import { CACHE_TTLS, REDIS_KEYS, SAFETY_CONFIG } from "@/lib/config";
import {
  allowedDomains,
  blockedDomains,
  db,
  getSqlClient,
  watchedDomains,
} from "@/lib/db";
import { toCachedLinkEntry } from "@/lib/redirect/cache";
import { redis } from "@/lib/redis";
import { writeAuditLog } from "./audit";

const BLOCKLIST_SYNC_TTL_SECONDS = 300; // 5 minutes
const DOMAIN_FORMAT_REGEX =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * Normalizes a raw domain input (handles pasted URLs, uppercase, leading dots).
 */
export function normalizeDomainInput(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  let host = trimmed;
  if (trimmed.includes("://")) {
    try {
      host = new URL(trimmed).hostname.toLowerCase();
    } catch {
      return null;
    }
  } else {
    host = trimmed.split("/")[0]?.split(":")[0] ?? "";
  }

  host = host.replace(/^\.+|\.+$/g, "");
  return DOMAIN_FORMAT_REGEX.test(host) ? host : null;
}

/**
 * Returns the hostname plus all parent domain candidates down to 2 labels.
 * Example: "a.b.evil.com" -> ["a.b.evil.com", "b.evil.com", "evil.com"]
 */
export function getDomainCandidates(hostname: string): string[] {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!normalized) return [];

  const parts = normalized.split(".");
  if (parts.length < 2) {
    return [normalized];
  }

  const candidates: string[] = [];
  for (let i = 0; i <= parts.length - 2; i++) {
    candidates.push(parts.slice(i).join("."));
  }
  return candidates;
}

export interface DomainBlocklistDeps {
  checkRedisSynced?: () => Promise<boolean>;
  checkRedisMembers?: (candidates: string[]) => Promise<boolean>;
  loadAllFromDb?: () => Promise<string[]>;
  checkDbDirectly?: (candidates: string[]) => Promise<boolean>;
  writeRedisCache?: (domains: string[]) => Promise<void>;
}

async function defaultCheckRedisSynced(): Promise<boolean> {
  const synced = await redis.get<string | number>(
    REDIS_KEYS.blockedDomainsSynced,
  );
  return synced !== null && synced !== undefined;
}

async function defaultCheckRedisMembers(candidates: string[]): Promise<boolean> {
  if (candidates.length === 0) return false;
  const results = await redis.smismember(REDIS_KEYS.blockedDomains, candidates);
  return results.some((hit) => hit === 1);
}

async function defaultLoadAllFromDb(): Promise<string[]> {
  const rows = await db
    .select({ domain: blockedDomains.domain })
    .from(blockedDomains);
  return rows.map((row) => row.domain.trim().toLowerCase()).filter(Boolean);
}

async function defaultCheckDbDirectly(candidates: string[]): Promise<boolean> {
  if (candidates.length === 0) return false;
  const rows = await db
    .select({ domain: blockedDomains.domain })
    .from(blockedDomains)
    .where(inArray(blockedDomains.domain, candidates))
    .limit(1);
  return rows.length > 0;
}

async function defaultWriteRedisCache(domains: string[]): Promise<void> {
  const pipeline = redis.pipeline();
  pipeline.del(REDIS_KEYS.blockedDomains);
  if (domains.length > 0) {
    pipeline.sadd(REDIS_KEYS.blockedDomains, ...(domains as [string, ...string[]]));
  }
  pipeline.set(REDIS_KEYS.blockedDomainsSynced, "1", {
    ex: BLOCKLIST_SYNC_TTL_SECONDS,
  });
  await pipeline.exec();
}

/**
 * Checks whether a hostname (or any of its parent domains) is listed in the
 * `blocked_domains` table. Reads Redis set `blocked:domains` first and falls
 * back to PostgreSQL on cache miss or Redis error.
 */
export async function isDomainBlocked(
  hostname: string,
  deps: DomainBlocklistDeps = {},
): Promise<boolean> {
  const candidates = getDomainCandidates(hostname);
  if (candidates.length === 0) return false;

  const checkRedisSynced = deps.checkRedisSynced ?? defaultCheckRedisSynced;
  const checkRedisMembers = deps.checkRedisMembers ?? defaultCheckRedisMembers;
  const loadAllFromDb = deps.loadAllFromDb ?? defaultLoadAllFromDb;
  const checkDbDirectly = deps.checkDbDirectly ?? defaultCheckDbDirectly;
  const writeRedisCache = deps.writeRedisCache ?? defaultWriteRedisCache;

  try {
    const isSynced = await checkRedisSynced();
    if (isSynced) {
      return await checkRedisMembers(candidates);
    }

    // Cache cold: load from Postgres and repopulate Redis set.
    const allBlocked = await loadAllFromDb();
    try {
      await writeRedisCache(allBlocked);
    } catch {
      // Non-fatal: DB check result below is authoritative.
    }
    const blockedSet = new Set(allBlocked);
    return candidates.some((candidate) => blockedSet.has(candidate));
  } catch {
    // Redis unavailable: fall back directly to Postgres.
    return await checkDbDirectly(candidates);
  }
}

/**
 * Checks whether a hostname (or any of its parent domains) is in the
 * admin-managed `allowed_domains` allowlist (must never be auto-blocked).
 */
export async function isDomainAllowed(hostname: string): Promise<boolean> {
  const candidates = getDomainCandidates(hostname);
  if (candidates.length === 0) return false;

  try {
    const synced = await redis.get<string | number>(
      REDIS_KEYS.allowedDomainsSynced,
    );
    if (synced !== null && synced !== undefined) {
      const hits = await redis.smismember(REDIS_KEYS.allowedDomains, candidates);
      return hits.some((h) => h === 1);
    }

    const rows = await db
      .select({ domain: allowedDomains.domain })
      .from(allowedDomains);
    const list = rows.map((r) => r.domain.trim().toLowerCase()).filter(Boolean);

    try {
      const pipeline = redis.pipeline();
      pipeline.del(REDIS_KEYS.allowedDomains);
      if (list.length > 0) {
        pipeline.sadd(REDIS_KEYS.allowedDomains, ...(list as [string, ...string[]]));
      }
      pipeline.set(REDIS_KEYS.allowedDomainsSynced, "1", {
        ex: BLOCKLIST_SYNC_TTL_SECONDS,
      });
      await pipeline.exec();
    } catch {
      // Non-fatal.
    }

    const allowSet = new Set(list);
    return candidates.some((c) => allowSet.has(c));
  } catch {
    const rows = await db
      .select({ domain: allowedDomains.domain })
      .from(allowedDomains)
      .where(inArray(allowedDomains.domain, candidates))
      .limit(1);
    return rows.length > 0;
  }
}

export interface BlockDomainResult {
  domain: string;
  affectedLinks: number;
  skippedAllowlisted?: boolean;
}

/**
 * Blocks a domain (and all of its subdomains):
 * 1. Guards against blocking allowlisted domains.
 * 2. Inserts into `blocked_domains` and adds to Redis set `blocked:domains`.
 * 3. Bulk-marks all existing links targeting `domain` or `*.domain` as `blocked`
 *    and overwrites their Redis `l:{code}` entries in batches of 500.
 * 4. Writes an immutable entry to `audit_log`.
 */
export async function blockDomainAndPropagate(params: {
  domain: string;
  reason: string;
  actorId?: string | null;
  note?: string | null;
}): Promise<BlockDomainResult> {
  const normalized = normalizeDomainInput(params.domain);
  if (!normalized) {
    throw new Error("Invalid domain name.");
  }

  // Never auto-block or silently block an allowlisted domain.
  if (await isDomainAllowed(normalized)) {
    return {
      domain: normalized,
      affectedLinks: 0,
      skippedAllowlisted: true,
    };
  }

  const reason = params.reason.trim() || "Blocked by administrator";

  await db
    .insert(blockedDomains)
    .values({
      domain: normalized,
      reason,
      createdBy: params.actorId ?? null,
    })
    .onConflictDoUpdate({
      target: blockedDomains.domain,
      set: {
        reason,
        createdBy: params.actorId ?? null,
      },
    });

  // Immediately update Redis `blocked:domains` set so new link creations fail at once.
  try {
    const allBlocked = await defaultLoadAllFromDb();
    await defaultWriteRedisCache(allBlocked);
  } catch {
    await redis.sadd(REDIS_KEYS.blockedDomains, normalized).catch(() => {});
  }

  // Find and bulk-block all existing links whose destination host is `domain` or `*.domain`.
  // Extract hostname from canonical `http(s)://host(:port)?(/...)?`.
  const sqlClient = getSqlClient();
  const escapedSuffix = `%.${normalized}`;
  const matchedLinks = await sqlClient<
    Array<{
      id: string;
      code: string;
      long_url: string;
      redirect_type: number;
      expires_at: Date | string | null;
      max_clicks: number | null;
      password_hash: string | null;
      rules: unknown;
      fallback_url: string | null;
    }>
  >`
    UPDATE links
    SET
      status = 'blocked',
      safety_status = 'malicious',
      safety_checked_at = now(),
      updated_at = now()
    WHERE LOWER(split_part(split_part(regexp_replace(long_url, '^https?://', '', 'i'), '/', 1), ':', 1)) = ${normalized}
       OR LOWER(split_part(split_part(regexp_replace(long_url, '^https?://', '', 'i'), '/', 1), ':', 1)) LIKE ${escapedSuffix}
    RETURNING
      id::text AS id,
      code,
      long_url,
      redirect_type,
      expires_at,
      max_clicks,
      password_hash,
      rules,
      fallback_url
  `;

  // Overwrite Redis entries immediately in batches of 500 so edge redirects stop serving within seconds.
  const batchSize = SAFETY_CONFIG.domainBlockBatchSize;
  for (let i = 0; i < matchedLinks.length; i += batchSize) {
    const slice = matchedLinks.slice(i, i + batchSize);
    const pipeline = redis.pipeline();
    for (const row of slice) {
      const expiresDate = row.expires_at
        ? row.expires_at instanceof Date
          ? row.expires_at
          : new Date(row.expires_at)
        : null;
      const entry = toCachedLinkEntry({
        id: Number(row.id),
        longUrl: row.long_url,
        redirectType: row.redirect_type,
        status: "blocked",
        safetyStatus: "malicious",
        expiresAt: expiresDate,
        maxClicks: row.max_clicks,
        passwordHash: row.password_hash,
        rules: (row.rules as null) ?? null,
        fallbackUrl: row.fallback_url,
      });
      pipeline.set(REDIS_KEYS.link(row.code), entry, {
        ex: CACHE_TTLS.redisLinkSeconds,
      });
      pipeline.del(REDIS_KEYS.notFound(row.code));
    }
    await pipeline.exec();
  }

  await writeAuditLog({
    actorId: params.actorId ?? null,
    action: "domain.block",
    targetType: "domain",
    targetId: normalized,
    meta: {
      reason,
      note: params.note ?? null,
      affectedLinks: matchedLinks.length,
    },
  });

  return {
    domain: normalized,
    affectedLinks: matchedLinks.length,
  };
}

export async function unblockDomain(params: {
  domain: string;
  actorId?: string | null;
  note?: string | null;
}): Promise<boolean> {
  const normalized = normalizeDomainInput(params.domain);
  if (!normalized) return false;

  const deleted = await db
    .delete(blockedDomains)
    .where(eq(blockedDomains.domain, normalized))
    .returning({ domain: blockedDomains.domain });

  if (deleted.length === 0) return false;

  try {
    const allBlocked = await defaultLoadAllFromDb();
    await defaultWriteRedisCache(allBlocked);
  } catch {
    await redis.srem(REDIS_KEYS.blockedDomains, normalized).catch(() => {});
  }

  await writeAuditLog({
    actorId: params.actorId ?? null,
    action: "domain.unblock",
    targetType: "domain",
    targetId: normalized,
    meta: { note: params.note ?? null },
  });

  return true;
}

export async function addAllowedDomain(params: {
  domain: string;
  reason: string;
  actorId?: string | null;
}): Promise<string> {
  const normalized = normalizeDomainInput(params.domain);
  if (!normalized) {
    throw new Error("Invalid domain name.");
  }

  const reason = params.reason.trim() || "Admin allowlist";
  await db
    .insert(allowedDomains)
    .values({
      domain: normalized,
      reason,
      createdBy: params.actorId ?? null,
    })
    .onConflictDoUpdate({
      target: allowedDomains.domain,
      set: { reason, createdBy: params.actorId ?? null },
    });

  // Invalidate allowlist cache so next check reloads immediately.
  await redis.del(REDIS_KEYS.allowedDomainsSynced).catch(() => {});

  await writeAuditLog({
    actorId: params.actorId ?? null,
    action: "allowlist.add",
    targetType: "domain",
    targetId: normalized,
    meta: { reason },
  });

  return normalized;
}

export async function removeAllowedDomain(params: {
  domain: string;
  actorId?: string | null;
}): Promise<boolean> {
  const normalized = normalizeDomainInput(params.domain);
  if (!normalized) return false;

  const deleted = await db
    .delete(allowedDomains)
    .where(eq(allowedDomains.domain, normalized))
    .returning({ domain: allowedDomains.domain });

  if (deleted.length === 0) return false;

  await redis.del(REDIS_KEYS.allowedDomainsSynced).catch(() => {});

  await writeAuditLog({
    actorId: params.actorId ?? null,
    action: "allowlist.remove",
    targetType: "domain",
    targetId: normalized,
  });

  return true;
}

export async function recordWatchedDomain(
  hostname: string,
  reason: string,
): Promise<void> {
  const normalized = normalizeDomainInput(hostname);
  if (!normalized) return;
  if (await isDomainAllowed(normalized)) return;

  await db
    .insert(watchedDomains)
    .values({
      domain: normalized,
      reason,
      hitCount: 1,
      lastSeenAt: new Date(),
    })
    .onConflictDoUpdate({
      target: watchedDomains.domain,
      set: {
        reason,
        hitCount: sql`${watchedDomains.hitCount} + 1`,
        lastSeenAt: new Date(),
      },
    });
}
