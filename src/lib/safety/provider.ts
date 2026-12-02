import { CACHE_TTLS, REDIS_KEYS, SAFETY_CONFIG } from "@/lib/config";
import { serverEnv } from "@/lib/env";
import { sha256Hex } from "@/lib/http/crypto";
import { redis } from "@/lib/redis";
import { isDomainAllowed } from "./blocklist";
import { runHeuristicChecks } from "./heuristics";
import { WebRiskProvider } from "./webrisk";

export type SafetyVerdict = "safe" | "flagged" | "malicious" | "unknown";

export interface SafetyCheckResult {
  verdict: SafetyVerdict;
  reasons: string[];
  provider?: string;
  cached?: boolean;
}

export interface SafetyProvider {
  readonly name: string;
  check(url: string): Promise<SafetyCheckResult>;
}

const URLHAUS_ENDPOINT = "https://urlhaus-api.abuse.ch/v1/url/";

interface UrlhausApiResponse {
  query_status?: string;
  url_status?: string;
  threat?: string;
  tags?: string[] | null;
}

/**
 * Optional abuse.ch URLhaus provider (1.5s timeout, fail-open to `unknown`).
 */
export class UrlhausProvider implements SafetyProvider {
  readonly name = "urlhaus";

  constructor(
    private readonly authKey?: string,
    private readonly timeoutMs: number = SAFETY_CONFIG.providerTimeoutMs,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async check(url: string): Promise<SafetyCheckResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      };
      if (this.authKey) {
        headers["Auth-Key"] = this.authKey;
      }

      const res = await this.fetchFn(URLHAUS_ENDPOINT, {
        method: "POST",
        headers,
        body: new URLSearchParams({ url }).toString(),
        signal: controller.signal,
      });

      if (!res.ok) {
        return {
          verdict: "unknown",
          reasons: [`urlhaus:http_${res.status}`],
          provider: this.name,
        };
      }

      const data = (await res.json()) as UrlhausApiResponse;
      if (data.query_status === "ok") {
        const threat = data.threat || "malware_download";
        const verdict: SafetyVerdict =
          data.url_status === "offline" ? "flagged" : "malicious";
        return {
          verdict,
          reasons: [`urlhaus:${threat}`],
          provider: this.name,
        };
      }

      if (data.query_status === "no_results") {
        return {
          verdict: "safe",
          reasons: [],
          provider: this.name,
        };
      }

      return {
        verdict: "unknown",
        reasons: [`urlhaus:${data.query_status ?? "unknown"}`],
        provider: this.name,
      };
    } catch (err) {
      const isAbort =
        err instanceof Error &&
        (err.name === "AbortError" || err.message.includes("abort"));
      return {
        verdict: "unknown",
        reasons: [isAbort ? "urlhaus:timeout" : "urlhaus:error"],
        provider: this.name,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export class HeuristicSafetyProvider implements SafetyProvider {
  readonly name = "heuristics";

  async check(url: string): Promise<SafetyCheckResult> {
    const result = runHeuristicChecks(url);
    return {
      verdict: result.verdict,
      reasons: result.reasons,
      provider: this.name,
    };
  }
}

const VERDICT_RANK: Record<SafetyVerdict, number> = {
  safe: 0,
  unknown: 1,
  flagged: 2,
  malicious: 3,
};

/**
 * Composes multiple `SafetyProvider` instances — worst verdict wins:
 * `malicious` > `flagged` > `unknown` > `safe`.
 */
export class CompositeSafetyProvider implements SafetyProvider {
  readonly name = "composite";

  constructor(private readonly providers: readonly SafetyProvider[]) {}

  async check(url: string): Promise<SafetyCheckResult> {
    if (this.providers.length === 0) {
      return { verdict: "unknown", reasons: [], provider: this.name };
    }

    const settled = await Promise.all(
      this.providers.map(async (provider) => {
        try {
          return await provider.check(url);
        } catch {
          return {
            verdict: "unknown" as const,
            reasons: [`${provider.name}:exception`],
            provider: provider.name,
          };
        }
      }),
    );

    let worst: SafetyVerdict = "safe";
    const reasons: string[] = [];

    for (const res of settled) {
      if (VERDICT_RANK[res.verdict] > VERDICT_RANK[worst]) {
        worst = res.verdict;
      }
      for (const reason of res.reasons) {
        if (!reasons.includes(reason)) {
          reasons.push(reason);
        }
      }
    }

    return {
      verdict: worst,
      reasons,
      provider: this.name,
    };
  }
}

export function buildDefaultSafetyProvider(): CompositeSafetyProvider {
  const providers: SafetyProvider[] = [
    new HeuristicSafetyProvider(),
    new WebRiskProvider(serverEnv.WEBRISK_API_KEY),
  ];

  if (serverEnv.URLHAUS_ENABLED) {
    providers.push(new UrlhausProvider(serverEnv.URLHAUS_AUTH_KEY));
  }

  return new CompositeSafetyProvider(providers);
}

/**
 * Computes the cache key hash for a destination URL's canonical host + path.
 */
export async function computeSafetyCacheHash(url: string): Promise<string> {
  try {
    const parsed = new URL(url);
    const keySource = `${parsed.hostname.toLowerCase()}${parsed.pathname}`;
    return (await sha256Hex(keySource)).slice(0, 32);
  } catch {
    return (await sha256Hex(url)).slice(0, 32);
  }
}

export interface SafetyCacheClient {
  get<T = string>(key: string): Promise<T | null>;
  set(key: string, value: string, opts?: { ex?: number }): Promise<string | null>;
}

/**
 * Evaluates a destination URL through:
 * 1. Allowlist short-circuit (`allowed_domains` -> `safe`).
 * 2. 6-hour Redis cache keyed by `sha256(host + path)`.
 * 3. `CompositeSafetyProvider` (heuristics + Web Risk + optional URLhaus).
 */
export async function checkDestinationSafety(
  url: string,
  options?: {
    provider?: SafetyProvider;
    cacheClient?: SafetyCacheClient;
    checkAllowedDomain?: (hostname: string) => Promise<boolean>;
    bypassCache?: boolean;
  },
): Promise<SafetyCheckResult> {
  const checkAllowed = options?.checkAllowedDomain ?? isDomainAllowed;
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    if (hostname && (await checkAllowed(hostname))) {
      return {
        verdict: "safe",
        reasons: ["allowlisted_domain"],
        provider: "allowlist",
      };
    }
  } catch {
    // Continue to providers.
  }

  const cacheClient =
    options?.cacheClient ?? (redis as unknown as SafetyCacheClient);
  const hash = await computeSafetyCacheHash(url);
  const cacheKey = REDIS_KEYS.safetyVerdict(hash);

  if (!options?.bypassCache) {
    try {
      const cached = await cacheClient.get<string | SafetyCheckResult>(cacheKey);
      if (cached) {
        const parsed =
          typeof cached === "string"
            ? (JSON.parse(cached) as SafetyCheckResult)
            : cached;
        if (parsed && typeof parsed.verdict === "string") {
          return { ...parsed, cached: true };
        }
      }
    } catch {
      // Cache failure falls through to live provider check.
    }
  }

  const provider = options?.provider ?? buildDefaultSafetyProvider();
  const result = await provider.check(url);

  // Cache definitive verdicts (`safe`, `flagged`, `malicious`) for 6 hours.
  // Do NOT cache transient `unknown` verdicts so async rescans retry cleanly.
  if (result.verdict !== "unknown") {
    try {
      await cacheClient.set(cacheKey, JSON.stringify(result), {
        ex: CACHE_TTLS.safetyVerdictSeconds,
      });
    } catch {
      // Non-fatal.
    }
  }

  return { ...result, cached: false };
}

/**
 * Enqueues a link ID into Redis for the async rescan worker when creation-time
 * safety check returned `unknown`.
 */
export async function enqueueLinkRescan(linkId: number): Promise<void> {
  try {
    await redis.sadd(REDIS_KEYS.rescanQueue, String(linkId));
  } catch {
    // Non-fatal: cron rescan also sweeps `safety_status = 'unknown'` in Postgres.
  }
}

