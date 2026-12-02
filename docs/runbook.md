# SJR Short — Operations Runbook, Alerts & Compliance

## 1. Monitoring & Uptime Checks

Configure **BetterStack** or **UptimeRobot** with two independent monitors (30–60s interval, multi-region):

| Monitor | URL | Expected | Alert Channel |
|---|---|---|---|
| Platform Health | `GET https://<host>/api/health` | `HTTP 200` and JSON `"status":"ok"` | Pager / SMS + Email |
| Edge Redirect Canary | `GET https://<host>/health-canary` (do not follow redirects) | `HTTP 302` with `Location` ending in `/status-ok` and `X-SJR-Canary: ok` | Pager / SMS + Email |

`/api/health` exposes component-level status (`components.redirectEdge`, `components.database`, `components.redis`, `components.analyticsPipeline`) and last-run timestamps for all 5 cron jobs (`crons.*`) for powering a public status page.

---

## 2. Alert Rules & Incident Remediation

| Alert | Threshold | Severity | First-Response Action |
|---|---|---|---|
| **Redirect error rate** | `5xx > 0.5%` over 5m | P1 Critical | Check `/api/health`, Vercel Edge logs (`redirect.sampled_metrics`), Upstash status, and Supabase Pooler status. Verify `INTERNAL_API_SECRET` matches across envs. |
| **Redirect p95 latency** | `p95 > 150 ms` over 5m | P2 High | Check Upstash region latency in `/api/health`; check for isolate cold-start surge or Redis command throttling. |
| **Click stream lag** | `streamLag > 100,000` (warn) / `> 500,000` (backpressure) | P2 High | Check `crons.lastFlushAt`; manually invoke `POST /api/cron/flush-clicks` with `CRON_SECRET`; inspect Postgres lock contention or deadlocks on `link_stats_daily`. |
| **Cron missed** | `flush-clicks` or `webhooks` > 5m stale; daily crons > 26h stale | P2 High | Check Vercel Cron logs & `CRON_SECRET`; verify Vercel plan cron quota (Hobby vs Pro). |
| **Postgres connections** | Pooler utilization `> 80%` | P2 High | Confirm `DATABASE_URL` uses Supabase **Transaction Pooler** (port `6543`, `prepare: false`); check for long-running queries exceeding `statement_timeout` (15s). |
| **Redis memory** | Memory `> 80%` of plan cap | P2 High | Inspect `XLEN clicks`; check for `l404:*` scanner flood; upgrade Redis plan or trim `clicks` after verifying flush. |
| **API 5xx spike** | `> 1%` 5xx over 5m on `/api/v1/*` | P2 High | Inspect Sentry issue stream (scrubbed of PII/tokens) and recent deployment commit. |
| **Abuse report spike** | `> 10` open reports in 1h | P2 High | Open `/admin` → Reports queue; bulk-block malicious domain (propagates to Redis in batches of 500 immediately). |

---

## 3. Vercel Plan & Cron Schedule Notes

`vercel.json` defines 5 cron jobs:
- `* * * * *` → `/api/cron/flush-clicks`, `/api/cron/webhooks`
- `0 * * * *` → `/api/cron/rescan-links`
- `0 3 * * *` → `/api/cron/link-health`
- `0 4 * * *` → `/api/cron/maintenance`

> **Vercel Plan Limit:** Vercel **Hobby** only permits **daily** cron expressions (`max 2` crons in some tiers). On **Vercel Pro**, per-minute crons and `maxDuration: 60` work natively. If running temporarily on Hobby, disable per-minute entries in `vercel.json` and trigger `/api/cron/flush-clicks` and `/api/cron/webhooks` every minute from **Upstash QStash** (free tier) using `Authorization: Bearer ${CRON_SECRET}`.

---

## 4. Environment Separation & Secret Rotation

Maintain strictly separate credentials between **Preview/Staging** and **Production** in Vercel Project Settings:
- Separate Supabase projects (`DATABASE_URL`), separate Upstash Redis databases (`UPSTASH_REDIS_REST_*`), separate `AUTH_SECRET`, `CRON_SECRET`, `INTERNAL_API_SECRET`, `HASH_PEPPER`.
- **Turnstile**: Use Cloudflare's test keys (`1x00000000000000000000AA`) ONLY on Preview/Local; Production MUST use real Turnstile keys restricted to production hostnames.

### Rotation Cadence & `HASH_PEPPER` Warning
- `CRON_SECRET`, `INTERNAL_API_SECRET`, `BREVO_API_KEY`, `WEBRISK_API_KEY`, `URLHAUS_AUTH_KEY`: safe to rotate quarterly with zero user impact.
- `AUTH_SECRET`: rotating signs out active sessions and invalidates active 1-hour `unlock_<code>` cookies; rotate only during planned maintenance or incident response.
- **`HASH_PEPPER` (DO NOT ROTATE SILENTLY!)**: `HASH_PEPPER` is mixed into `api_keys.key_hash`, `webhooks.secret_hash`, and `ip_hash` deduplication keys. Changing `HASH_PEPPER` silently will **immediately break every user's API key (`401 INVALID_API_KEY`)**. If rotation is ever required, deploy a dual-pepper verification window first and require users to re-issue keys before retiring the old pepper.

---

## 5. Postgres Backups & Monthly Restore Drill

1. **Enable PITR**: In Supabase Dashboard → **Database → Backups**, enable **Point-in-Time Recovery (PITR)** (available on Pro + PITR add-on; otherwise daily logical backups).
2. **Monthly Restore Drill** (first Monday of every month, ~15 min):
   - Restore the latest production snapshot/PITR timestamp into a throwaway **staging/restore branch** in Supabase.
   - Verify row counts on `users`, `links`, `api_keys`, `webhooks`, `link_stats_daily`, and latest `click_events_YYYY_MM` partition.
   - Run `SELECT COUNT(*) FROM links WHERE status = 'active';` and verify Drizzle migration table `__drizzle_migrations` matches `drizzle/` HEAD.
   - Record date, RTO (restore time), and operator in the ops log, then delete the throwaway branch.

---

## 6. Legal & Policy Review Checklist *(Not Legal Advice)*

Before public launch, the owner must review and replace any placeholder entity details across `src/app/(marketing)/terms/page.tsx`, `src/app/(marketing)/privacy/page.tsx`, `src/app/(marketing)/acceptable-use/page.tsx`, and `/.well-known/security.txt`:

- [ ] **Legal Entity Name & Jurisdiction**: Replace placeholder operator name / registered address / governing law (Nigeria NDPR / EU GDPR applicability).
- [ ] **Privacy Policy (NDPR & GDPR)**:
  - Verify disclosure of cookie-less click analytics (no raw IPs stored; daily salted truncated SHA-256 `visitor_hash`).
  - Verify 24-month raw `click_events` partition retention (`ANALYTICS_CONFIG.rawPartitionRetentionMonths = 24`) vs indefinite aggregated daily stats.
  - Verify user rights links: Data Export (`/api/v1/me/export` in Dashboard → Settings) and Account Deletion (`/api/v1/me` DELETE).
  - List sub-processors: Vercel (hosting/edge/analytics), Supabase (PostgreSQL), Upstash (Redis), Cloudflare (Turnstile), Google (OAuth & Web Risk), Sentry (error tracking), Brevo (transactional email).
- [ ] **Cookie Notice**: Confirm only strictly necessary cookies are set (`authjs.session-token` for signed-in users, `unlock_<code>` HttpOnly cookie for password-protected links; zero advertising/tracking cookies).
- [ ] **Acceptable Use & Takedown/DMCA**: Set real `ABUSE_CONTACT_EMAIL` and `SECURITY_CONTACT_EMAIL` env vars (e.g. `abuse@sjrshort.com`, `security@sjrshort.com`) and verify `/report` form and `/.well-known/security.txt` display them accurately.

