import { recordClickEvent } from "@/lib/analytics/parse";
import {
  ALIAS_REGEX,
  ALLOWED_REDIRECT_TYPES,
  DEFAULT_REDIRECT_TYPE,
  REDIS_KEYS,
} from "@/lib/config";
import { redis } from "@/lib/redis";
import { createEdgeResolver } from "./resolver";
import { applyRules } from "./rules";
import type { CachedLinkEntry, LinkResolver } from "./types";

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
  recordClick?: (entry: CachedLinkEntry, request: Request) => Promise<void>;
  now?: number;
}

function redirectResponse(location: string, status: number = DEFAULT_REDIRECT_TYPE): Response {
  return new Response(null, {
    status,
    headers: {
      Location: location,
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
 * Strictly Edge-safe and fully dependency-injectable for unit & integration tests.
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
    ((entry: CachedLinkEntry, req: Request) => recordClickEvent(entry, req));
  const now = deps.now ?? Date.now();

  let entry: CachedLinkEntry | null;
  try {
    entry = await resolver.resolve(code);
  } catch {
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
    return notFoundResponse();
  }

  // 2. Evaluate lifecycle status.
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

  // 3. Password gate (UI & verification implemented in P09).
  if (entry.p) {
    return redirectResponse(`/unlock/${encodeURIComponent(code)}`, 302);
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

  // 5. Apply targeting rules (hook for P09; currently returns default URL).
  const destination = applyRules(entry, request);
  const status = normalizeRedirectStatus(entry.t);

  // 6. Fire-and-forget click event logging for GET only (never HEAD).
  if (deps.method === "GET") {
    const logTask = async () => {
      try {
        await recordClick(entry, request);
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

  return redirectResponse(destination, status);
}

