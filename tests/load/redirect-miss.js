import http from "k6/http";
import { check } from "k6";
import { Trend } from "k6/metrics";

/**
 * Cache-miss & scanner-protection load test:
 * 1. `unknown_codes`: 100% unknown codes -> validates negative cache `l404:{code}` (60s TTL)
 * 2. `cold_codes`: 100% cold codes (evicted from Redis prior to run) -> validates DB fallback path
 *
 * Usage (PREVIEW ONLY):
 *   k6 run -e BASE_URL=https://preview.vercel.app -e COLD_CODES_FILE=./cold.json tests/load/redirect-miss.js
 */

const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const COLD_CODES = __ENV.COLD_CODES_FILE
  ? JSON.parse(open(__ENV.COLD_CODES_FILE))
  : [];

const unknownLatency = new Trend("unknown_404_duration", true);
const coldLatency = new Trend("cold_miss_duration", true);

export const options = {
  scenarios: {
    unknown_codes: {
      executor: "constant-arrival-rate",
      rate: Number(__ENV.UNKNOWN_RATE || 200),
      timeUnit: "1s",
      duration: __ENV.DURATION || "2m",
      preAllocatedVUs: 50,
      maxVUs: 300,
      exec: "hitUnknownCodes",
    },
    ...(COLD_CODES.length > 0
      ? {
          cold_codes: {
            executor: "per-vu-iterations",
            vus: Math.min(20, COLD_CODES.length),
            iterations: Math.max(1, Math.floor(COLD_CODES.length / 20)),
            exec: "hitColdCodes",
          },
        }
      : {}),
  },
  thresholds: {
    unknown_404_duration: ["p(95)<150"],
    cold_miss_duration: ["p(95)<350"],
  },
};

// Fixed pool of 500 invalid codes repeated so negative cache `l404:{code}` is exercised
const SCANNER_POOL = Array.from(
  { length: 500 },
  (_, i) => `zzzz404${String(i).padStart(4, "0")}`,
);

export function hitUnknownCodes() {
  const code = SCANNER_POOL[Math.floor(Math.random() * SCANNER_POOL.length)];
  const res = http.get(`${BASE_URL}/${code}`, {
    redirects: 0,
    headers: { "User-Agent": "k6-redirect-miss/1.0" },
  });
  unknownLatency.add(res.timings.duration);
  check(res, {
    "unknown code returns 404": (r) => r.status === 404,
  });
}

export function hitColdCodes() {
  const idx = (__VU - 1) * Math.max(1, Math.floor(COLD_CODES.length / 20)) + __ITER;
  const code = COLD_CODES[idx % COLD_CODES.length];
  if (!code) return;

  const res = http.get(`${BASE_URL}/${code}`, {
    redirects: 0,
    headers: { "User-Agent": "k6-redirect-cold/1.0" },
  });
  coldLatency.add(res.timings.duration);
  check(res, {
    "cold code resolves via DB fallback (302)": (r) => r.status === 302,
  });
}

