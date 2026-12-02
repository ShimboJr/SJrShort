import http from "k6/http";
import { check } from "k6";
import { Counter, Trend } from "k6/metrics";

/**
 * Hot-path redirect load test (Zipf-like 90/10 traffic).
 * - 90% of requests target 1,000 popular codes
 * - 10% target random codes from the remaining seeded pool
 * - Uses `ramping-arrival-rate`: 100 -> 1,000 -> 3,000 -> 5,000 req/s over 10m
 * - Thresholds: p95 < 150ms end-to-end from load generator, error rate < 0.1%
 *
 * Usage (PREVIEW ONLY):
 *   k6 run -e BASE_URL=https://preview.vercel.app -e CODES_FILE=./seed-codes.json tests/load/redirect-hot.js
 */

const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const MAX_RATE = Number(__ENV.MAX_RATE || 5000);
const PRE_ALLOCATED_VUS = Number(__ENV.PRE_ALLOCATED_VUS || 200);
const MAX_VUS = Number(__ENV.MAX_VUS || 2000);

const redirectDuration = new Trend("redirect_duration", true);
const redirectErrors = new Counter("redirect_errors");

export const options = {
  scenarios: {
    hot_redirects: {
      executor: "ramping-arrival-rate",
      startRate: Math.min(100, MAX_RATE),
      timeUnit: "1s",
      preAllocatedVUs: PRE_ALLOCATED_VUS,
      maxVUs: MAX_VUS,
      stages: [
        { duration: "1m", target: Math.min(100, MAX_RATE) },
        { duration: "2m", target: Math.min(1000, MAX_RATE) },
        { duration: "3m", target: Math.min(3000, MAX_RATE) },
        { duration: "3m", target: MAX_RATE },
        { duration: "1m", target: Math.min(100, MAX_RATE) },
      ],
    },
  },
  thresholds: {
    http_req_duration: ["p(95)<150"],
    redirect_duration: ["p(95)<150"],
    http_req_failed: ["rate<0.001"],
  },
};

const LOADED_CODES = __ENV.CODES_FILE
  ? JSON.parse(open(__ENV.CODES_FILE))
  : null;

export function setup() {
  if (Array.isArray(LOADED_CODES) && LOADED_CODES.length > 0) {
    return { codes: LOADED_CODES };
  }

  if (__ENV.CODES) {
    return {
      codes: __ENV.CODES.split(",")
        .map((c) => c.trim())
        .filter(Boolean),
    };
  }

  // Fallback: seed 20 codes via preview API if no pre-seeded file is provided
  const seeded = [];
  for (let i = 0; i < 20; i += 1) {
    const res = http.post(
      `${BASE_URL}/api/v1/links`,
      JSON.stringify({
        url: `https://example.com/k6-hot-${i}`,
        turnstileToken: __ENV.TURNSTILE_TEST_TOKEN || "dev-bypass",
      }),
      { headers: { "Content-Type": "application/json", Origin: BASE_URL } },
    );
    if (res.status === 201) {
      const body = res.json();
      if (body && body.code) seeded.push(body.code);
    }
  }
  if (seeded.length === 0) {
    throw new Error(
      "No codes available. Provide -e CODES_FILE=./codes.json or -e CODES=abc1234,def5678",
    );
  }
  return { codes: seeded };
}

export default function redirectHot(data) {
  const pool = data.codes;
  const hotBoundary = Math.min(1000, pool.length);

  // 90% hot (top 1,000 popular codes), 10% tail/random
  let code;
  if (Math.random() < 0.9 || pool.length <= hotBoundary) {
    code = pool[Math.floor(Math.random() * hotBoundary)];
  } else {
    const tailLen = pool.length - hotBoundary;
    code = pool[hotBoundary + Math.floor(Math.random() * tailLen)];
  }

  const res = http.get(`${BASE_URL}/${code}`, {
    redirects: 0,
    headers: {
      "User-Agent": "k6-redirect-hot/1.0",
    },
  });

  redirectDuration.add(res.timings.duration);

  const ok = check(res, {
    "status is 302": (r) => r.status === 302,
    "Location header present": (r) =>
      Boolean(r.headers["Location"] || r.headers["location"]),
    "Cache-Control no-store": (r) =>
      String(
        r.headers["Cache-Control"] || r.headers["cache-control"] || "",
      ).includes("no-store"),
  });

  if (!ok) {
    redirectErrors.add(1);
  }
}

