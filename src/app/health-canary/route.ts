export const runtime = "edge";

/**
 * Dedicated uptime-monitor canary short link (`/health-canary`).
 * Executes on the Edge Runtime and always issues a 302 redirect to `/status-ok`
 * with `Cache-Control: no-store` and `X-Robots-Tag: noindex`, matching real
 * redirect headers without inflating user analytics.
 */
export function GET(request: Request) {
  const target = new URL("/status-ok", request.url).toString();
  return new Response(null, {
    status: 302,
    headers: {
      Location: target,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      "X-SJR-Canary": "ok",
    },
  });
}

export function HEAD(request: Request) {
  return GET(request);
}

