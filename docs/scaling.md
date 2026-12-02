# SJR Short — Performance, Tuning & Scaling Architecture

## 1. Hot-Path Architecture & Measured Baseline

Every `GET /:code` request executes on the **Edge Runtime** (`src/app/[code]/route.ts`) with zero Postgres imports:

```
Client -> Edge Isolate LRU (30s, 5,000 entries)
       -> Upstash Redis `l:{code}` (30d TTL) / `l404:{code}` (60s negative cache)
       -> Internal Node Resolver `POST /api/internal/resolve` (Supabase PgBouncer)
       -> Fire-and-forget `after()` -> `XADD clicks` (with in-isolate daily salt cache)
```

### Measured Local Production Baseline (Next.js 16 `next start` + Live Supabase & Upstash)
- **Plain link cache hit** (`103 B` Redis JSON): `p50 = 7.40 ms`, `p95 = 46.31 ms`
- **Full smart link cache hit** (`490 B` JSON: geo + device + lang + A/B + UTM): `p50 = 4.89 ms`, `p95 = 14.62 ms`, `p99 = 22.74 ms`
- **100,000-event click flush benchmark** (`tests/load/flush-100k.ts`): **475 events/sec** average, **546 events/sec** peak (~3.5 minutes for 100k events; single 1-minute cron clears >28,000 clicks comfortably).
- **1,000-row CSV bulk import** (`POST /api/v1/links/import`): **~27 seconds** end-to-end (including E2E export & verification) after snapshotting `blocked_domains` once and pipelining Redis per 100-row chunk.
- **Postgres `EXPLAIN (ANALYZE, BUFFERS)`** (top 10 queries after migration `0006_p10_perf_indexes.sql`): **10/10 queries use B-tree / composite / partial indexes** (`0.038 ms – 2.271 ms` execution time).

> **Honest Load-Generator Ceiling:** A single developer workstation / single VM over TLS typically saturates between **1,000 and 2,000 req/s** due to ephemeral TCP ports, TLS CPU, and NAT limits. Testing **3,000–5,000 req/s** requires running `tests/load/redirect-hot.js` across 3–5 cloud load generators in parallel (see `tests/load/README.md`).

---

## 2. Redis Tuning & Pricing Math

### Command Reduction Implemented in P10
- **In-isolate daily salt cache** (`src/lib/analytics/parse.ts`): caches `salt:{yyyymmdd}` per UTC day in isolate memory (max 3 entries), eliminating `GET salt:{yyyymmdd}` on every warm redirect.
- **Result**: A warm Edge redirect now executes **1 Redis command** (`XADD clicks`) instead of 2—a **50% reduction** in Redis command volume and bill.
- **Pipelining**: Link mutations (`createLink`, `updateOwnerLink`, bulk CSV import, domain block propagation) use `redis.pipeline()` to collapse multiple `SET`/`DEL`/`SADD` commands into a single HTTP roundtrip.

### Memory & Eviction Policy
- **Entry size**: Plain link `~103 bytes`; complex smart link `~490 bytes`; hard cap `4,096 bytes` for `rules`. 100,000 cached links consume ~30–60 MB of RAM.
- **Eviction policy**:
  - **Click stream (`clicks`) MUST NOT lose entries silently** → configure Redis with **`noeviction`** (or separate the click stream into a dedicated Redis database with `noeviction`, while the link cache DB uses `allkeys-lru`).
  - `XADD` trims with `MAXLEN ~ 1000000` to cap worst-case stream memory (~400 MB) if crons stall; `/api/health` signals backpressure above `500,000` entries.

### Cost per Million Redirects (Upstash)
- **Warm isolate (LRU hit)**: ~`1.05M` Redis commands per 1M redirects (`XADD` + occasional `GET l:{code}` on LRU miss).
- **Upstash Pay-As-You-Go** (\$0.20 / 100k commands): **~\$2.10 per 1M redirects** (at 10M/month ≈ \$21/mo; at 100M/month ≈ \$210/mo).
- **Recommended Production Plan**:
  - Phase 1 (< 25M redirects/mo): Upstash **Pay-As-You-Go** (global read replicas optional).
  - Phase 2 (25M–150M redirects/mo): Upstash **Fixed 250MB / 1GB Pro** plan (flat rate, predictable billing, zero per-command spikes).

---

## 3. Edge Runtime Tuning
- **Isolate LRU** (`src/lib/redirect/cache.ts`): `5,000` entries, `30 s` TTL (~1–3 MB isolate heap). Keeps write-through invalidation lag ≤ 30 s while absorbing > 90% of hot-link lookups with 0 Redis reads.
- **Zero Node/Postgres APIs**: Edge routes (`/[code]`, `/health-canary`, `proxy.ts`) import only Web Crypto (`crypto.subtle`), `fetch`, and `@upstash/redis` HTTP client.
- **Geo headers**: Reads `x-vercel-ip-country` (Vercel Edge) with fallback to `cf-ipcountry` (Cloudflare) in `src/lib/redirect/rules.ts` and `src/lib/analytics/parse.ts`.

---

## 4. PostgreSQL (Supabase) Tuning
- **Transaction Pooler (PgBouncer port 6543)**: `prepare: false`, `max: 5` connections per serverless instance in production, `idle_timeout: 20s`, `max_lifetime: 30m`, `connect_timeout: 10s`, `statement_timeout: 15s` (`src/lib/db/index.ts`).
- **Top 10 Indexes Verified**:
  - `links_code_uidx` (`code`), `links_owner_created_at_idx`, `links_owner_status_created_idx`, `links_health_cron_idx` (partial index), `api_keys_key_hash_unique`, `webhooks_user_id_idx`, `webhook_deliveries_webhook_created_idx`, `link_stats_daily_pk`, `link_stats_dim_daily_pk`, `abuse_reports_status_created_at_idx`.
- **Autovacuum for `click_events` Monthly Partitions**:
  Apply lower vacuum/analyze thresholds on high-append partitions (run once when creating or tuning active monthly partitions):
  ```sql
  ALTER TABLE public.click_events_2026_12 SET (
    autovacuum_vacuum_scale_factor = 0.05,
    autovacuum_analyze_scale_factor = 0.02,
    autovacuum_vacuum_cost_limit = 1000
  );
  ```

---

## 5. Dedicated Redirect Service Upgrade Path

Because all redirect resolution is isolated behind the `LinkResolver` interface in `src/lib/redirect/resolver.ts`, SJR Short can outgrow serverless per-request pricing without rewriting the product.

### Concrete Migration Triggers
Trigger this upgrade when **any** of the following holds:
1. Sustained redirect traffic exceeds **1,500 req/s** (~3.9B redirects/month) or peak bursts exceed **5,000 req/s**.
2. Monthly Upstash Redis + Vercel Edge Function bill exceeds **\$250–\$400/month**.
3. Redirect `p95` consistently exceeds **80 ms** due to multi-region HTTP Redis RTTs.

### Target Phase-3 Architecture
1. **Dedicated Redirect Service (Go or Rust)** deployed globally on **Fly.io** (e.g., `iad`, `lhr`, `fra`, `sin`, `los`) or **Railway**, with:
   - Local in-memory LRU (e.g. `otter` / `moka`, 100k entries)
   - Persistent TCP connection pool to a managed or self-hosted **Valkey / Redis** cluster (sub-1 ms LAN reads, zero per-command pricing!)
   - Local batcher flushing click events to Valkey Streams every 250 ms (`XADD` pipeline of 500 events per call!)
   - Identical rule evaluation spec (`rules.ts` contract) and HMAC `unlock_<code>` verification.
2. **Keep Next.js on Vercel** for marketing pages, `/dashboard`, `/admin`, `/api/v1/*`, Auth.js, and cron workers.
3. **Routing**: Put Cloudflare (or DNS/edge router) in front of `sjrshort.com` routing `/:code` (matching `^[A-Za-z0-9_-]{3,32}$` excluding reserved routes) to the Go/Rust redirect service and all app/API paths to Next.js.

