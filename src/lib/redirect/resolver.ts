import { REDIS_KEYS } from "@/lib/config";
import { serverEnv } from "@/lib/env";
import { redis } from "@/lib/redis";
import {
  IsolateLruCache,
  linkLruCache,
  parseCachedLinkEntry,
} from "./cache";
import type { CachedLinkEntry, LinkResolver, ResolveOutcome } from "./types";

export interface EdgeResolverRedis {
  get<T = unknown>(key: string): Promise<T | null>;
}

export interface EdgeResolverDeps {
  lru?: IsolateLruCache<CachedLinkEntry>;
  redisClient?: EdgeResolverRedis;
  fetchImpl?: typeof fetch;
  origin?: string;
  internalSecret?: string;
}

/**
 * Creates a LinkResolver for the Edge redirect hot path:
 *   1. Isolate LRU (30s TTL, max 5,000 entries)
 *   2. Redis `l:{code}`
 *   3. Redis negative cache `l404:{code}`
 *   4. Internal Node resolver `POST /api/internal/resolve` (reads Postgres & repopulates Redis)
 *
 * Strictly Edge-safe: contains zero Node-only APIs and no Postgres driver.
 */
export function createEdgeResolver(deps: EdgeResolverDeps = {}): LinkResolver {
  const lru = deps.lru ?? linkLruCache;
  const redisClient: EdgeResolverRedis = deps.redisClient ?? redis;
  const fetchImpl = deps.fetchImpl ?? fetch;

  async function resolveWithMeta(code: string): Promise<ResolveOutcome> {
    // 1. Isolate LRU hit
    const lruHit = lru.get(code);
    if (lruHit) {
      return { entry: lruHit, source: "lru" };
    }

    // 2. Redis hot cache `l:{code}`
    try {
      const cachedRaw = await redisClient.get(REDIS_KEYS.link(code));
      const cachedEntry = parseCachedLinkEntry(cachedRaw);
      if (cachedEntry) {
        lru.set(code, cachedEntry);
        return { entry: cachedEntry, source: "redis" };
      }

      // 3. Negative cache `l404:{code}`
      const negHit = await redisClient.get(REDIS_KEYS.notFound(code));
      if (negHit !== null && negHit !== undefined) {
        return { entry: null, source: "negative-cache" };
      }
    } catch {
      // Redis error: fall through to origin resolver so redirects stay available.
    }

    // 4. Internal Node resolver (Postgres fallback + Redis repopulation)
    const origin = (deps.origin ?? serverEnv.BASE_URL).replace(/\/+$/, "");
    const secret = deps.internalSecret ?? serverEnv.INTERNAL_API_SECRET;

    const response = await fetchImpl(`${origin}/api/internal/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-secret": secret,
      },
      body: JSON.stringify({ code }),
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(
        `Internal resolver returned HTTP ${response.status} for code lookup.`,
      );
    }

    const payload = (await response.json()) as { entry?: unknown };
    const entry = parseCachedLinkEntry(payload.entry);
    if (entry) {
      lru.set(code, entry);
      return { entry, source: "origin" };
    }

    return { entry: null, source: "miss" };
  }

  return {
    async resolve(code: string): Promise<CachedLinkEntry | null> {
      const outcome = await resolveWithMeta(code);
      return outcome.entry;
    },
    resolveWithMeta,
  };
}

export const defaultEdgeResolver: LinkResolver = createEdgeResolver();

