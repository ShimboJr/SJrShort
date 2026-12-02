import { and, eq, isNull } from "drizzle-orm";
import { CACHE_TTLS, REDIS_KEYS } from "@/lib/config";
import { db, links, type LinkRules } from "@/lib/db";
import { constantTimeEqual, sha256Hex } from "@/lib/http/crypto";
import { toCachedLinkEntry } from "@/lib/redirect/cache";
import type { CachedLinkEntry, CachedLinkStatus } from "@/lib/redirect/types";
import { redis } from "@/lib/redis";

export interface ClaimItemInput {
  code: string;
  manageToken: string;
}

export type ClaimItemStatus = "claimed" | "invalid" | "already_owned";

export interface ClaimItemResult {
  code: string;
  status: ClaimItemStatus;
}

export interface ClaimableLinkRow {
  id: number;
  code: string;
  longUrl: string;
  ownerId: string | null;
  manageTokenHash: string | null;
  redirectType: number;
  status: CachedLinkStatus;
  expiresAt: Date | null;
  maxClicks: number | null;
  passwordHash: string | null;
  rules: LinkRules | null;
  fallbackUrl: string | null;
}

export interface ClaimLinksDeps {
  findByCode?: (code: string) => Promise<ClaimableLinkRow | null>;
  claimRow?: (
    linkId: number,
    userId: string,
    expectedTokenHash: string,
  ) => Promise<ClaimableLinkRow | null>;
  refreshCache?: (code: string, entry: CachedLinkEntry) => Promise<void>;
}

async function defaultFindByCode(code: string): Promise<ClaimableLinkRow | null> {
  const rows = await db
    .select({
      id: links.id,
      code: links.code,
      longUrl: links.longUrl,
      ownerId: links.ownerId,
      manageTokenHash: links.manageTokenHash,
      redirectType: links.redirectType,
      status: links.status,
      expiresAt: links.expiresAt,
      maxClicks: links.maxClicks,
      passwordHash: links.passwordHash,
      rules: links.rules,
      fallbackUrl: links.fallbackUrl,
    })
    .from(links)
    .where(eq(links.code, code))
    .limit(1);

  return rows[0] ?? null;
}

async function defaultClaimRow(
  linkId: number,
  userId: string,
  expectedTokenHash: string,
): Promise<ClaimableLinkRow | null> {
  const updated = await db
    .update(links)
    .set({
      ownerId: userId,
      manageTokenHash: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(links.id, linkId),
        isNull(links.ownerId),
        eq(links.manageTokenHash, expectedTokenHash),
      ),
    )
    .returning({
      id: links.id,
      code: links.code,
      longUrl: links.longUrl,
      ownerId: links.ownerId,
      manageTokenHash: links.manageTokenHash,
      redirectType: links.redirectType,
      status: links.status,
      expiresAt: links.expiresAt,
      maxClicks: links.maxClicks,
      passwordHash: links.passwordHash,
      rules: links.rules,
      fallbackUrl: links.fallbackUrl,
    });

  return updated[0] ?? null;
}

async function defaultRefreshCache(
  code: string,
  entry: CachedLinkEntry,
): Promise<void> {
  await redis.set(REDIS_KEYS.link(code), entry, {
    ex: CACHE_TTLS.redisLinkSeconds,
  });
}

/**
 * Claims up to 100 anonymously created links for the authenticated user by
 * verifying `sha256(manageToken) === manage_token_hash` and atomically setting
 * `owner_id` while clearing `manage_token_hash`.
 */
export async function claimAnonymousLinks(
  userId: string,
  items: readonly ClaimItemInput[],
  deps: ClaimLinksDeps = {},
): Promise<ClaimItemResult[]> {
  const findByCode = deps.findByCode ?? defaultFindByCode;
  const claimRow = deps.claimRow ?? defaultClaimRow;
  const refreshCache = deps.refreshCache ?? defaultRefreshCache;

  const results: ClaimItemResult[] = [];

  for (const item of items) {
    const existing = await findByCode(item.code);
    if (!existing) {
      results.push({ code: item.code, status: "invalid" });
      continue;
    }

    if (existing.ownerId !== null) {
      results.push({ code: item.code, status: "already_owned" });
      continue;
    }

    if (!existing.manageTokenHash) {
      results.push({ code: item.code, status: "invalid" });
      continue;
    }

    const tokenHash = await sha256Hex(item.manageToken);
    if (!constantTimeEqual(tokenHash, existing.manageTokenHash)) {
      results.push({ code: item.code, status: "invalid" });
      continue;
    }

    const claimed = await claimRow(existing.id, userId, tokenHash);
    if (!claimed) {
      results.push({ code: item.code, status: "already_owned" });
      continue;
    }

    // Keep Redis write-through consistent with Postgres source of truth.
    try {
      await refreshCache(claimed.code, toCachedLinkEntry(claimed));
    } catch {
      // Non-fatal: Postgres ownership update already succeeded.
    }

    results.push({ code: item.code, status: "claimed" });
  }

  return results;
}

