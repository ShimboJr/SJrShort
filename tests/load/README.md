# SJR Short — k6 Load Testing Suite

> **WARNING: NEVER run these load tests against production without explicit coordination, a maintenance window, and budget alerts enabled.** Always target an isolated **Preview / Staging deployment** with its own Supabase database and Upstash Redis instance.

## Prerequisites
- [k6](https://k6.io/docs/get-started/installation/) (`brew install k6` or `winget install k6`)
- Preview deployment URL (`BASE_URL=https://<preview>.vercel.app`)
- Optional pre-seeded codes file (`seed-codes.json`: JSON array of 1,000+ short codes)

## Scenarios

| Script | Workload | Key Thresholds |
|---|---|---|
| `redirect-smoke.js` | Quick 15s smoke (5 VUs) | `p(95) < 200ms`, `failed < 1%` |
| `redirect-hot.js` | 90% top-1,000 popular codes, 10% tail; ramps `100 → 1,000 → 3,000 → 5,000` req/s over 10m | `p(95) < 150ms`, `failed < 0.1%` |
| `redirect-miss.js` | 100% unknown codes (`l404` negative cache) + 100% cold DB-fallback codes | `unknown p(95) < 150ms`, `cold p(95) < 350ms` |
| `create-mixed.js` | 95% redirects + 5% link creates (API key or preview Turnstile test key) | `redirect p(95) < 150ms`, `create p(95) < 400ms` |
| `flush-soak.js` | 30m sustained clicks + 60s flush cron monitoring | `streamLag < 60s of click volume`, `backpressure == false` |
| `flush-100k.ts` | Standalone 100,000-event click-stream flush benchmark (`pnpm exec tsx tests/load/flush-100k.ts`) | Verified 475 ev/s avg, 546 ev/s peak |

## Running against a Preview Deployment

```bash
# 1. Smoke test
k6 run -e BASE_URL=https://preview.vercel.app tests/load/redirect-smoke.js

# 2. Hot-path ramp (100 -> 5,000 req/s)
k6 run \
  -e BASE_URL=https://preview.vercel.app \
  -e CODES_FILE=./seed-codes.json \
  tests/load/redirect-hot.js

# 3. Negative cache + cold DB fallback
k6 run \
  -e BASE_URL=https://preview.vercel.app \
  -e COLD_CODES_FILE=./cold-codes.json \
  tests/load/redirect-miss.js

# 4. Mixed 95% redirect / 5% create
k6 run \
  -e BASE_URL=https://preview.vercel.app \
  -e API_KEY=sjr_live_... \
  -e TOTAL_RPS=300 \
  tests/load/create-mixed.js

# 5. 30-minute flush soak
k6 run \
  -e BASE_URL=https://preview.vercel.app \
  -e CODE=AbC1234 \
  -e CLICK_RPS=100 \
  -e CRON_SECRET=... \
  tests/load/flush-soak.js
```

## Load-Generator Saturation & Multi-Region Execution

A single laptop or small VM typically saturates around **1,000–2,000 req/s** over TLS/HTTP2 due to ephemeral port exhaustion, TLS CPU overhead, and home ISP NAT limits—well before Vercel Edge Functions saturate.

To accurately test **3,000–5,000 req/s**:
1. Run 3–5 cloud load-generator instances across regions (e.g. `iad`, `fra`, `sin` on Fly.io or Grafana Cloud k6) with `MAX_RATE=1000` per generator so aggregate arrival rate hits 3,000–5,000 req/s.
2. Raise OS file-descriptor limits (`ulimit -n 65535`) on each generator.
3. Monitor `dropped_iterations` in k6 output—if `dropped_iterations > 0`, the load generator (not SJR Short) was the bottleneck.

## Estimating Upstash Redis Commands & Cost per Million Redirects

On a warm Edge isolate (30s isolate LRU hit):
- **Cache lookup**: `0` Redis commands (served from in-isolate LRU!)
- **Click logging (`after()`)**:
  - `GET salt:{yyyymmdd}` (1 command — can be cached in isolate memory per UTC day to make this **0** commands!)
  - `XADD clicks MAXLEN ~ 1000000 ...` (1 command)
- **Total per warm redirect**: ~**1–2 Redis commands** (`1M–2M` commands per 1M redirects).
- On a cold isolate (Redis hit): `+1` `GET l:{code}` command.
- On Upstash Pay-As-You-Go (\$0.20 per 100k commands): **\$2.00 – \$4.00 per 1M redirects** (or flat-rate on Upstash Fixed plans; see `docs/scaling.md` for the sustained-RPS migration trigger).

