import http from "k6/http";
import { check } from "k6";
import { Trend } from "k6/metrics";

/**
 * Mixed read/write workload: 95% redirects, 5% link creations.
 * Requires either a preview API key (`-e API_KEY=sjr_live_...`) or preview
 * Turnstile test bypass (`TURNSTILE_TEST_TOKEN`).
 *
 * Usage (PREVIEW ONLY):
 *   k6 run -e BASE_URL=https://preview.vercel.app -e API_KEY=sjr_live_... tests/load/create-mixed.js
 */

const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const API_KEY = __ENV.API_KEY || "";
const TURNSTILE_TOKEN = __ENV.TURNSTILE_TEST_TOKEN || "dev-bypass";
const TOTAL_RPS = Number(__ENV.TOTAL_RPS || 200);

const redirectTrend = new Trend("mixed_redirect_duration", true);
const createTrend = new Trend("mixed_create_duration", true);

export const options = {
  scenarios: {
    redirects_95pct: {
      executor: "constant-arrival-rate",
      rate: Math.max(1, Math.round(TOTAL_RPS * 0.95)),
      timeUnit: "1s",
      duration: __ENV.DURATION || "5m",
      preAllocatedVUs: 50,
      maxVUs: 400,
      exec: "runRedirect",
    },
    creates_5pct: {
      executor: "constant-arrival-rate",
      rate: Math.max(1, Math.round(TOTAL_RPS * 0.05)),
      timeUnit: "1s",
      duration: __ENV.DURATION || "5m",
      preAllocatedVUs: 10,
      maxVUs: 100,
      exec: "runCreate",
    },
  },
  thresholds: {
    mixed_redirect_duration: ["p(95)<150"],
    mixed_create_duration: ["p(95)<400"],
    http_req_failed: ["rate<0.01"],
  },
};

export function setup() {
  const headers = {
    "Content-Type": "application/json",
    ...(API_KEY ? { Authorization: `Bearer ${API_KEY}` } : { Origin: BASE_URL }),
  };
  const payload = API_KEY
    ? { url: "https://example.com/k6-mixed-seed" }
    : {
        url: "https://example.com/k6-mixed-seed",
        turnstileToken: TURNSTILE_TOKEN,
      };
  const res = http.post(`${BASE_URL}/api/v1/links`, JSON.stringify(payload), {
    headers,
  });
  const body = res.json();
  if (res.status !== 201 || !body || !body.code) {
    throw new Error(`Setup seed failed (${res.status}): ${res.body}`);
  }
  return { code: body.code };
}

export function runRedirect(data) {
  const res = http.get(`${BASE_URL}/${data.code}`, { redirects: 0 });
  redirectTrend.add(res.timings.duration);
  check(res, { "redirect 302": (r) => r.status === 302 });
}

export function runCreate() {
  const headers = {
    "Content-Type": "application/json",
    ...(API_KEY ? { Authorization: `Bearer ${API_KEY}` } : { Origin: BASE_URL }),
  };
  const payload = API_KEY
    ? {
        url: `https://example.com/k6-mixed/${__VU}/${__ITER}/${Date.now()}`,
        title: `k6 Mixed ${__ITER}`,
      }
    : {
        url: `https://example.com/k6-mixed/${__VU}/${__ITER}/${Date.now()}`,
        turnstileToken: TURNSTILE_TOKEN,
      };

  const res = http.post(`${BASE_URL}/api/v1/links`, JSON.stringify(payload), {
    headers,
  });
  createTrend.add(res.timings.duration);
  check(res, {
    "create 201 or expected 429": (r) => r.status === 201 || r.status === 429,
  });
}

