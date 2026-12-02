# SJr Short

SJr Short is a public, Bitly-class URL shortener built with Next.js (App Router), TypeScript (strict), Tailwind CSS v4, shadcn/ui, Supabase PostgreSQL (Transaction Pooler) + Drizzle ORM, Upstash Redis, and Auth.js v5 (Google OAuth).

## Getting Started

1. Copy `.env.example` to `.env` and fill in your credentials (`DATABASE_URL`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `CRON_SECRET`, `INTERNAL_API_SECRET`, `HASH_PEPPER`, `TURNSTILE_*`).
2. Install dependencies and run migrations:

```bash
pnpm install
pnpm db:migrate
pnpm dev
```

3. Verification commands:

```bash
pnpm typecheck && pnpm lint && pnpm test
pnpm build
pnpm test:e2e
```

## Click Pipeline & Monthly `click_events` Partitioning

Redirect click events are written asynchronously (`after()`) via `XADD` into the Redis Stream `clicks`, then flushed in batches of up to 5,000 rows into PostgreSQL by `/api/cron/flush-clicks`.

### How `click_events` Partitions Work

`click_events` is range-partitioned by UTC calendar month on `ts` (`PARTITION BY RANGE ("ts")`).

The initial migration (`drizzle/0000_init_schema.sql`) installs the helper function:

```sql
SELECT public.create_click_events_partition('2027-01-01'::date);
```

This idempotently creates `public.click_events_YYYY_MM` for `[YYYY-MM-01 00:00:00+00, next-month-01 00:00:00+00)`.

### Automated Maintenance & Retention

Schedule both cron routes using `Authorization: Bearer ${CRON_SECRET}`:

- **Click flush (every 1–5 min):** `GET` or `POST /api/cron/flush-clicks`
  - Protected by a Redis distributed lock (`clicks:flush:lock`) and Postgres checkpoint (`analytics_flush_checkpoints`) so re-runs are idempotent and crash-safe.
  - Automatically ensures a partition exists for any month encountered in a batch before bulk `INSERT`ing.
  - Updates `click_events`, `link_stats_daily`, `link_stats_dim_daily`, and `links.click_count` / `last_click_at` in one transaction, then advances `clicks:cursor` and calls `XDEL`.
  - Reports `lastFlushAt` and `streamLag` on `GET /api/health` (reports `degraded` / HTTP `503` if `streamLag > 500,000`).
- **Daily maintenance:** `GET` or `POST /api/cron/maintenance`
  - Pre-creates partitions for the current month, next month, and +2 months ahead.
  - Drops raw `click_events_YYYY_MM` partitions strictly older than **24 months** (`link_stats_daily` and `link_stats_dim_daily` daily rollups are kept forever).
  - Evaluates milestone notifications (`100`, `1,000`, `10,000` clicks) and weekly email digests when `ENABLE_NOTIFICATIONS=true`.

### Manual Partition Creation

To manually pre-create partitions for an entire year:

```sql
SELECT public.create_click_events_partition(
  (date_trunc('month', now() AT TIME ZONE 'UTC') + make_interval(months => n))::date
)
FROM generate_series(0, 11) AS n;
```
