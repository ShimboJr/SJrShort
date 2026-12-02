import crypto from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import {
  API_KEY_CONFIG,
  API_KEY_SCOPES,
  CODE_ALPHABET,
  REDIS_KEYS,
  type ApiKeyScope,
} from "@/lib/config";
import { apiKeys, db, users } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { sha256Hex } from "@/lib/http/crypto";
import { redis } from "@/lib/redis";

const VALID_SCOPE_SET = new Set<string>(API_KEY_SCOPES);

function generateBase62(length: number): string {
  const bytes = crypto.randomBytes(length * 2);
  let out = "";
  const maxValid = Math.floor(256 / CODE_ALPHABET.length) * CODE_ALPHABET.length;
  for (let i = 0; i < bytes.length && out.length < length; i += 1) {
    const b = bytes[i]!;
    if (b < maxValid) {
      out += CODE_ALPHABET[b % CODE_ALPHABET.length];
    }
  }
  while (out.length < length) {
    out += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return out;
}

/**
 * Generates a new API key in the format `sjr_live_<32 random base62 chars>`.
 * Returns the full plaintext key (shown once), the stored 12-char prefix, and
 * the peppered SHA-256 hash stored in PostgreSQL.
 */
export async function generateApiKeyParts(pepper?: string): Promise<{
  plaintext: string;
  prefix: string;
  keyHash: string;
}> {
  const plaintext = `${API_KEY_CONFIG.keyPrefix}${generateBase62(API_KEY_CONFIG.randomChars)}`;
  const prefix = plaintext.slice(0, API_KEY_CONFIG.storedPrefixLength);
  const keyHash = await hashApiKey(plaintext, pepper);
  return { plaintext, prefix, keyHash };
}

export async function hashApiKey(
  rawKey: string,
  pepper: string = serverEnv.HASH_PEPPER,
): Promise<string> {
  return sha256Hex(`${rawKey}:${pepper}`);
}

export function normalizeScopes(raw: readonly string[]): ApiKeyScope[] {
  const out: ApiKeyScope[] = [];
  for (const s of raw) {
    if (VALID_SCOPE_SET.has(s) && !out.includes(s as ApiKeyScope)) {
      out.push(s as ApiKeyScope);
    }
  }
  return out;
}

export interface ApiKeySummary {
  id: number;
  name: string;
  prefix: string;
  scopes: ApiKeyScope[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface ApiKeyUsageStats {
  requestsToday: number;
  requestsThisMonth: number;
  limits: {
    perMinute: number;
    perDay: number;
  };
}

function formatUtcDay(date: Date = new Date()): string {
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}${String(date.getUTCDate()).padStart(2, "0")}`;
}

function formatUtcMonth(date: Date = new Date()): string {
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export async function createUserApiKey(
  userId: string,
  input: { name: string; scopes: ApiKeyScope[] },
): Promise<{
  item: ApiKeySummary;
  key: string;
}> {
  const activeRows = await db
    .select({ id: apiKeys.id })
    .from(apiKeys)
    .where(and(eq(apiKeys.userId, userId), isNull(apiKeys.revokedAt)));

  if (activeRows.length >= API_KEY_CONFIG.maxActiveKeysPerUser) {
    throw new Error(
      `Maximum of ${API_KEY_CONFIG.maxActiveKeysPerUser} active API keys reached. Revoke an existing key first.`,
    );
  }

  const scopes = normalizeScopes(input.scopes);
  if (scopes.length === 0) {
    throw new Error("Select at least one API key scope.");
  }

  const { plaintext, prefix, keyHash } = await generateApiKeyParts();

  const inserted = await db
    .insert(apiKeys)
    .values({
      userId,
      name: input.name.trim(),
      prefix,
      keyHash,
      scopes,
    })
    .returning();

  const row = inserted[0]!;
  return {
    item: {
      id: row.id,
      name: row.name,
      prefix: row.prefix,
      scopes: normalizeScopes(row.scopes),
      lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
      revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    },
    key: plaintext,
  };
}

export async function listUserApiKeys(userId: string): Promise<{
  items: ApiKeySummary[];
  usage: ApiKeyUsageStats;
}> {
  const now = new Date();
  const [rows, pendingLastUsed, todayCount, monthCount] = await Promise.all([
    db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.userId, userId))
      .orderBy(desc(apiKeys.createdAt)),
    redis
      .hgetall<Record<string, string>>(REDIS_KEYS.apiKeyLastUsedHash)
      .catch(() => null),
    redis
      .get<number | string>(REDIS_KEYS.apiKeyUsageDay(userId, formatUtcDay(now)))
      .catch(() => 0),
    redis
      .get<number | string>(
        REDIS_KEYS.apiKeyUsageMonth(userId, formatUtcMonth(now)),
      )
      .catch(() => 0),
  ]);

  return {
    items: rows.map((row) => {
      const pending = pendingLastUsed?.[String(row.id)];
      const dbIso = row.lastUsedAt ? row.lastUsedAt.toISOString() : null;
      const lastUsedAt =
        pending && (!dbIso || pending > dbIso) ? pending : dbIso;
      return {
        id: row.id,
        name: row.name,
        prefix: row.prefix,
        scopes: normalizeScopes(row.scopes),
        lastUsedAt,
        revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
      };
    }),
    usage: {
      requestsToday: Number(todayCount) || 0,
      requestsThisMonth: Number(monthCount) || 0,
      limits: {
        perMinute: API_KEY_CONFIG.rateLimitPerMinute,
        perDay: API_KEY_CONFIG.rateLimitPerDay,
      },
    },
  };
}

export async function revokeUserApiKey(
  userId: string,
  keyId: number,
): Promise<boolean> {
  const updated = await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(apiKeys.id, keyId),
        eq(apiKeys.userId, userId),
        isNull(apiKeys.revokedAt),
      ),
    )
    .returning({ id: apiKeys.id });

  return updated.length > 0;
}

export interface VerifiedApiKey {
  keyId: number;
  userId: string;
  email: string;
  role: "user" | "admin";
  scopes: ApiKeyScope[];
  prefix: string;
}

/**
 * Verifies a Bearer API key against PostgreSQL (`key_hash`), rejects revoked
 * keys or suspended users, and records `last_used_at` + usage counters
 * asynchronously in Redis (never updating Postgres synchronously per request).
 */
export async function verifyApiKey(
  rawKey: string,
): Promise<VerifiedApiKey | null> {
  if (
    !rawKey.startsWith(API_KEY_CONFIG.keyPrefix) ||
    rawKey.length < API_KEY_CONFIG.keyPrefix.length + 16 ||
    rawKey.length > 128
  ) {
    return null;
  }

  const keyHash = await hashApiKey(rawKey);
  const rows = await db
    .select({
      keyId: apiKeys.id,
      userId: apiKeys.userId,
      scopes: apiKeys.scopes,
      prefix: apiKeys.prefix,
      revokedAt: apiKeys.revokedAt,
      userEmail: users.email,
      userRole: users.role,
      userStatus: users.status,
      userDeletedAt: users.deletedAt,
    })
    .from(apiKeys)
    .innerJoin(users, eq(apiKeys.userId, users.id))
    .where(eq(apiKeys.keyHash, keyHash))
    .limit(1);

  const row = rows[0];
  if (
    !row ||
    row.revokedAt !== null ||
    row.userStatus !== "active" ||
    row.userDeletedAt !== null
  ) {
    return null;
  }

  // Fire-and-forget Redis batching for `last_used_at` and usage counters.
  const now = new Date();
  const dayKey = REDIS_KEYS.apiKeyUsageDay(row.userId, formatUtcDay(now));
  const monthKey = REDIS_KEYS.apiKeyUsageMonth(row.userId, formatUtcMonth(now));
  try {
    const pipe = redis.pipeline();
    pipe.hset(REDIS_KEYS.apiKeyLastUsedHash, {
      [String(row.keyId)]: now.toISOString(),
    });
    pipe.incr(dayKey);
    pipe.expire(dayKey, 60 * 60 * 48);
    pipe.incr(monthKey);
    pipe.expire(monthKey, 60 * 60 * 24 * 35);
    void pipe.exec().catch(() => {});
  } catch {
    // Non-fatal.
  }

  return {
    keyId: row.keyId,
    userId: row.userId,
    email: row.userEmail,
    role: row.userRole === "admin" ? "admin" : "user",
    scopes: normalizeScopes(row.scopes),
    prefix: row.prefix,
  };
}

/**
 * Batch-flushes pending `last_used_at` timestamps from Redis into `api_keys`.
 */
export async function flushApiKeyLastUsed(): Promise<number> {
  const entries = await redis
    .hgetall<Record<string, string>>(REDIS_KEYS.apiKeyLastUsedHash)
    .catch(() => null);
  if (!entries) return 0;

  const keys = Object.keys(entries);
  if (keys.length === 0) return 0;

  let updated = 0;
  for (const rawId of keys) {
    const id = Number(rawId);
    const iso = entries[rawId];
    if (!Number.isSafeInteger(id) || !iso) continue;
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) continue;

    await db
      .update(apiKeys)
      .set({ lastUsedAt: dt })
      .where(eq(apiKeys.id, id))
      .catch(() => {});
    updated += 1;
  }

  await redis.hdel(REDIS_KEYS.apiKeyLastUsedHash, ...keys).catch(() => {});
  return updated;
}

