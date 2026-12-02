import type { LinkRules } from "@/lib/db/schema";

export type CachedLinkStatus =
  | "active"
  | "disabled"
  | "blocked"
  | "expired"
  | "archived";

/**
 * Compact JSON shape stored in Redis at `l:{code}` and cached in the Edge
 * isolate LRU. Keys match AGENTS.md:
 *   id: link bigint id
 *   u:  destination long URL
 *   t:  HTTP redirect status code (301 | 302 | 307 | 308)
 *   s:  link status
 *   e:  expiry timestamp in epoch milliseconds (or null)
 *   m:  max clicks cap (or null)
 *   p:  whether link is password-protected
 *   r:  targeting / A/B redirect rules (or null)
 *   f:  optional fallback URL when expired
 */
export interface CachedLinkEntry {
  id: number;
  u: string;
  t: number;
  s: CachedLinkStatus;
  e: number | null;
  m: number | null;
  p: boolean;
  r: LinkRules | null;
  f?: string | null;
  /** True when `safety_status === 'flagged'` (served via warning interstitial). */
  fl?: boolean;
}

export type ResolveSource =
  | "lru"
  | "redis"
  | "origin"
  | "negative-cache"
  | "miss";

export interface ResolveOutcome {
  entry: CachedLinkEntry | null;
  source: ResolveSource;
}

export interface LinkResolver {
  resolve(code: string): Promise<CachedLinkEntry | null>;
  resolveWithMeta?(code: string): Promise<ResolveOutcome>;
}

