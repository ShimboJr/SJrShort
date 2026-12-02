import http from "k6/http";
import { check, sleep } from "k6";

/**
 * Smoke test for the Edge redirect hot path (`GET /:code`).
 *
 * Usage:
 *   k6 run -e BASE_URL=http://localhost:3000 -e CODE=AbC1234 tests/load/redirect-smoke.js
 *
 * If CODE is omitted, setup() creates a fresh test link using the non-prod
 * Turnstile dev bypass.
 */
export const options = {
  vus: 5,
  duration: "15s",
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<200"],
  },
};

const BASE_URL = (__ENV.BASE_URL || "http://localhost:3000").replace(/\/+$/, "");

export function setup() {
  if (__ENV.CODE) {
    return { code: __ENV.CODE };
  }

  const res = http.post(
    `${BASE_URL}/api/v1/links`,
    JSON.stringify({
      url: "https://example.com/k6-smoke-target",
      turnstileToken: "dev-bypass",
    }),
    {
      headers: { "Content-Type": "application/json" },
    },
  );

  check(res, {
    "setup created short link (201)": (r) => r.status === 201,
  });

  const body = res.json();
  if (!body || !body.code) {
    throw new Error(`Failed to create smoke-test link: status=${res.status} body=${res.body}`);
  }

  return { code: body.code };
}

export default function redirectSmoke(data) {
  const res = http.get(`${BASE_URL}/${data.code}`, {
    redirects: 0,
    headers: {
      "User-Agent": "k6-redirect-smoke/1.0",
    },
  });

  check(res, {
    "status is 302": (r) => r.status === 302,
    "has Location header": (r) => Boolean(r.headers["Location"] || r.headers["location"]),
    "Cache-Control is no-store": (r) =>
      String(r.headers["Cache-Control"] || r.headers["cache-control"] || "").includes(
        "no-store",
      ),
  });

  sleep(0.2);
}
