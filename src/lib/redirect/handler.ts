import { recordClickEvent } from "@/lib/analytics/parse";
import {
  ALIAS_REGEX,
  ALLOWED_REDIRECT_TYPES,
  DEFAULT_REDIRECT_TYPE,
  REDIS_KEYS,
} from "@/lib/config";
import { serverEnv } from "@/lib/env";
import { recordRedirectSampledMetric } from "@/lib/observability/logger";
import { redis } from "@/lib/redis";
import { createEdgeResolver } from "./resolver";
import {
  buildDeepLinkBridgeHtml,
  evaluateRulesForRequest,
  type RuleEvaluationResult,
} from "./rules";
import type { CachedLinkEntry, LinkResolver } from "./types";
import {
  getUnlockCookieName,
  parseCookieHeader,
  verifyUnlockCookie,
} from "./unlock-cookie";

const ALLOWED_REDIRECT_SET = new Set<number>(ALLOWED_REDIRECT_TYPES);

export interface ClickCounterRedis {
  incr(key: string): Promise<number>;
  get<T = number | string>(key: string): Promise<T | null>;
}

export interface RedirectHandlerDeps {
  method: "GET" | "HEAD";
  resolver?: LinkResolver;
  counterRedis?: ClickCounterRedis;
  scheduleAfter?: (task: () => void | Promise<void>) => void;
  recordClick?: (
    entry: CachedLinkEntry,
    request: Request,
    extra?: { abVariantIndex?: number },
  ) => Promise<void>;
  unlockSecret?: string;
  now?: number;
}

function redirectResponse(
  location: string,
  status: number = DEFAULT_REDIRECT_TYPE,
): Response {
  return new Response(null, {
    status,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

function deepLinkBridgeResponse(appUri: string, fallbackUrl: string): Response {
  const html = buildDeepLinkBridgeHtml(appUri, fallbackUrl);
  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

function notFoundResponse(): Response {
  return new Response("Not Found", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

function normalizeRedirectStatus(status: number): number {
  return ALLOWED_REDIRECT_SET.has(status) ? status : DEFAULT_REDIRECT_TYPE;
}

/**
 * Core Edge redirect handler shared by `GET` and `HEAD` in `src/app/[code]/route.ts`.
 * Strictly Edge-safe: zero Postgres drivers, zero network calls for rules or cookies.
 *
 * Evaluation order:
 *   1. Lifecycle status (`disabled`, `blocked`/`flagged`, `archived`)
 *   2. Expiry (`expires_at`) & schedule window (`rules.schedule`)
 *   3. Password gate (Web Crypto HMAC cookie verification — no DB)
 *   4. Click cap (`INCR cc:{id}` only when `m` is set; HEAD never increments)
 *   5. Geo -> Device -> Language -> A/B -> Deep Link -> Append UTM -> Default URL
 *   6. Fire-and-forget click stream push (`XADD clicks`) with A/B variant tag
 */
export async function handleRedirectRequest(
  request: Request,
  code: string,
  deps: RedirectHandlerDeps,
): Promise<Response> {
  // 1. Cheap regex reject before touching LRU, Redis, or origin.
  if (!ALIAS_REGEX.test(code)) {
    return notFoundResponse();
  }

  const requestUrl = new URL(request.url);
  const resolver =
    deps.resolver ?? createEdgeResolver({ origin: requestUrl.origin });
  const counterRedis: ClickCounterRedis = deps.counterRedis ?? redis;
  const recordClick =
    deps.recordClick ??
    ((
      entry: CachedLinkEntry,
      req: Request,
      extra?: { abVariantIndex?: number },
    ) =>
      recordClickEvent(entry, req, {
        abVariantIndex: extra?.abVariantIndex,
      }));
  const now = deps.now ?? Date.now();

  let entry: CachedLinkEntry | null;
  try {
    entry = await resolver.resolve(code);
  } catch {
    recordRedirectSampledMetric(503, "5xx", now);
    return new Response("Service Unavailable", {
      status: 503,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
      },
    });
  }

  if (!entry) {
    recordRedirectSampledMetric(404, "404", now);
    return notFoundResponse();
  }

  // 2. Lifecycle status
  if (entry.s === "disabled") {
    return redirectResponse("/disabled", 302);
  }

  if (entry.s === "blocked" || entry.fl === true) {
    return redirectResponse(`/blocked/${encodeURIComponent(code)}`, 302);
  }

  if (entry.s === "archived") {
    return notFoundResponse();
  }

  const expiredLocation = entry.f || "/expired";
  if (entry.s === "expired" || (entry.e !== null && now >= entry.e)) {
    return redirectResponse(expiredLocation, 302);
  }

  // Evaluate pure rules early for schedule window (no DB, no network, ~0.01ms)
  const ruleEval: RuleEvaluationResult = evaluateRulesForRequest(
    entry,
    request,
    { now },
  );

  if (ruleEval.action === "expired") {
    return redirectResponse(ruleEval.destination, 302);
  }

  // 3. Password gate — verify HMAC-signed HttpOnly cookie using Web Crypto
  if (entry.p) {
    const cookieName = getUnlockCookieName(code);
    const cookieValue = parseCookieHeader(
      request.headers.get("cookie"),
      cookieName,
    );
    const secret = deps.unlockSecret ?? serverEnv.AUTH_SECRET;
    const isUnlocked = await verifyUnlockCookie(
      cookieValue,
      code,
      entry.id,
      secret,
      Math.floor(now / 1000),
    );
    if (!isUnlocked) {
      recordRedirectSampledMetric(302, "locked", now);
      return redirectResponse(`/unlock/${encodeURIComponent(code)}`, 302);
    }
  }

  // 4. Max-clicks cap (`cc:{id}`). HEAD must NOT increment or count as a click.
  if (entry.m !== null) {
    const counterKey = REDIS_KEYS.clickCounter(entry.id);
    try {
      if (deps.method === "GET") {
        const count = await counterRedis.incr(counterKey);
        if (count > entry.m) {
          return redirectResponse(expiredLocation, 302);
        }
      } else {
        const current = await counterRedis.get<number | string>(counterKey);
        const numericCount = current === null ? 0 : Number(current);
        if (Number.isFinite(numericCount) && numericCount >= entry.m) {
          return redirectResponse(expiredLocation, 302);
        }
      }
    } catch {
      // Fail open on transient counter error rather than breaking active redirects.
    }
  }

  // 5. Fire-and-forget click event logging for GET only (never HEAD).
  if (deps.method === "GET") {
    const logTask = async () => {
      try {
        await recordClick(entry, request, {
          abVariantIndex: ruleEval.abVariantIndex,
        });
      } catch {
        // Analytics failure must never affect the redirect.
      }
    };

    if (deps.scheduleAfter) {
      deps.scheduleAfter(logTask);
    } else {
      void logTask();
    }
  }

  // 6. Deep link HTML bridge (mobile OS with configured app URI) or normal redirect
  if (ruleEval.action === "deeplink" && ruleEval.deepLinkUri) {
    recordRedirectSampledMetric(200, "deeplink", now);
    return deepLinkBridgeResponse(
      ruleEval.deepLinkUri,
      ruleEval.deepLinkFallback ?? ruleEval.destination,
    );
  }

  const status = normalizeRedirectStatus(entry.t);
  recordRedirectSampledMetric(status, "redirect", now);
  return redirectResponse(ruleEval.destination, status);
}
