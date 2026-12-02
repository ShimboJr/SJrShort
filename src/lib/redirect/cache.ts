import { CACHE_TTLS } from "@/lib/config";
import type { LinkRules } from "@/lib/db/schema";
import type { CachedLinkEntry, CachedLinkStatus } from "./types";

const DEFAULT_MAX_LRU_ENTRIES = 5_000;

interface LruRecord<T> {
  value: T;
  expiresAt: number;
}

/**
 * Bounded in-memory LRU cache with per-entry TTL, safe for Edge isolates.
 * Uses Map insertion order to achieve O(1) get, set, and LRU eviction.
 */
export class IsolateLruCache<T> {
  private readonly store = new Map<string, LruRecord<T>>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(
    maxEntries: number = DEFAULT_MAX_LRU_ENTRIES,
    ttlMs: number = CACHE_TTLS.isolateLruMs,
  ) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  get(key: string, now: number = Date.now()): T | undefined {
    const record = this.store.get(key);
    if (!record) {
      return undefined;
    }

    if (now >= record.expiresAt) {
      this.store.delete(key);
      return undefined;
    }

    // Refresh recency for LRU ordering.
    this.store.delete(key);
    this.store.set(key, record);
    return record.value;
  }

  set(key: string, value: T, now: number = Date.now()): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }

    this.store.set(key, {
      value,
      expiresAt: now + this.ttlMs,
    });
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}

/** Module-level isolate LRU shared across requests in the same Edge isolate. */
export const linkLruCache = new IsolateLruCache<CachedLinkEntry>(
  DEFAULT_MAX_LRU_ENTRIES,
  CACHE_TTLS.isolateLruMs,
);

const VALID_STATUSES = new Set<CachedLinkStatus>([
  "active",
  "disabled",
  "blocked",
  "expired",
  "archived",
]);

export interface LinkRowForCache {
  id: number;
  longUrl: string;
  redirectType: number;
  status: CachedLinkStatus;
  safetyStatus?: "unknown" | "safe" | "flagged" | "malicious" | null;
  expiresAt: Date | null;
  maxClicks: number | null;
  passwordHash: string | null;
  rules: LinkRules | null;
  fallbackUrl: string | null;
}

export function toCachedLinkEntry(row: LinkRowForCache): CachedLinkEntry {
  const entry: CachedLinkEntry = {
    id: row.id,
    u: row.longUrl,
    t: row.redirectType,
    s: row.status,
    e: row.expiresAt ? row.expiresAt.getTime() : null,
    m: row.maxClicks ?? null,
    p: Boolean(row.passwordHash),
    r: row.rules ?? null,
  };
  if (row.fallbackUrl) {
    entry.f = row.fallbackUrl;
  }
  if (row.safetyStatus === "flagged") {
    entry.fl = true;
  }
  return entry;
}

export function parseCachedLinkEntry(raw: unknown): CachedLinkEntry | null {
  if (raw === null || raw === undefined) {
    return null;
  }

  let candidate: unknown = raw;
  if (typeof raw === "string") {
    try {
      candidate = JSON.parse(raw);
    } catch {
      return null;
    }
  }

  if (typeof candidate !== "object" || candidate === null) {
    return null;
  }

  const obj = candidate as Record<string, unknown>;
  if (
    typeof obj.id !== "number" ||
    typeof obj.u !== "string" ||
    typeof obj.t !== "number" ||
    typeof obj.s !== "string" ||
    !VALID_STATUSES.has(obj.s as CachedLinkStatus)
  ) {
    return null;
  }

  return {
    id: obj.id,
    u: obj.u,
    t: obj.t,
    s: obj.s as CachedLinkStatus,
    e: typeof obj.e === "number" ? obj.e : null,
    m: typeof obj.m === "number" ? obj.m : null,
    p: Boolean(obj.p),
    r: (obj.r as LinkRules | null) ?? null,
    f: typeof obj.f === "string" ? obj.f : null,
    ...(obj.fl === true ? { fl: true } : {}),
  };
}

