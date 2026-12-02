import http from "k6/http";
import { check, sleep } from "k6";
import { Gauge, Trend } from "k6/metrics";

/**
 * 30-minute analytics pipeline soak test:
 * - Scenario 1 (`sustained_clicks`): generates continuous clicks on a seeded link
 * - Scenario 2 (`flush_monitor`): triggers `/api/cron/flush-clicks` every 60s
 *   (or polls `/api/health` if cron is scheduled externally) and asserts stream
 *   lag stays under 60 seconds worth of click volume.
 *
 * Usage (PREVIEW ONLY):
 *   k6 run -e BASE_URL=https://preview.vercel.app -e CODE=AbC1234 -e CRON_SECRET=... tests/load/flush-soak.js
 */

const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const CLICK_RPS = Number(__ENV.CLICK_RPS || 100);
const DURATION = __ENV.DURATION || "30m";
const CRON_SECRET = __ENV.CRON_SECRET || "";
const MAX_LAG_EVENTS = CLICK_RPS * 60; // 60s of click volume

const streamLagGauge = new Gauge("clicks_stream_lag");
const flushDurationTrend = new Trend("flush_cron_duration", true);

export const options = {
  scenarios: {
    sustained_clicks: {
      executor: "constant-arrival-rate",
      rate: CLICK_RPS,
      timeUnit: "1s",
      duration: DURATION,
      preAllocatedVUs: 40,
      maxVUs: 200,
      exec: "generateClick",
    },
    flush_monitor: {
      executor: "constant-vus",
      vus: 1,
      duration: DURATION,
      exec: "runFlushAndCheckLag",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    clicks_stream_lag: [`value<${MAX_LAG_EVENTS}`],
  },
};

export function setup() {
  if (__ENV.CODE) {
    return { code: __ENV.CODE };
  }
  const res = http.post(
    `${BASE_URL}/api/v1/links`,
    JSON.stringify({
      url: "https://example.com/k6-soak-target",
      turnstileToken: __ENV.TURNSTILE_TEST_TOKEN || "dev-bypass",
    }),
    { headers: { "Content-Type": "application/json", Origin: BASE_URL } },
  );
  const body = res.json();
  if (res.status !== 201 || !body || !body.code) {
    throw new Error(`Failed to create soak link (${res.status}): ${res.body}`);
  }
  return { code: body.code };
}

export function generateClick(data) {
  const res = http.get(`${BASE_URL}/${data.code}`, {
    redirects: 0,
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0",
      "x-vercel-ip-country": "US",
    },
  });
  check(res, { "click redirect 302": (r) => r.status === 302 });
}

export function runFlushAndCheckLag() {
  sleep(60);

  if (CRON_SECRET) {
    const flushRes = http.post(`${BASE_URL}/api/cron/flush-clicks`, null, {
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
      timeout: "55s",
    });
    flushDurationTrend.add(flushRes.timings.duration);
    check(flushRes, { "flush cron 200": (r) => r.status === 200 });
  }

  const healthRes = http.get(`${BASE_URL}/api/health`);
  if (healthRes.status === 200 || healthRes.status === 503) {
    const health = healthRes.json();
    const lag = Number(health?.streamLag ?? 0);
    streamLagGauge.add(lag);
    check(health, {
      "stream lag < 60s of traffic": () => lag < MAX_LAG_EVENTS,
      "no backpressure": () => health?.analytics?.backpressure !== true,
    });
  }
}

