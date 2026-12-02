# SJr Short — Production Launch Checklist & First-72-Hours Plan

## 1. Pre-Launch Gates (All Must Be Green)

- [ ] **Abuse & Safety (P07)**:
  - Google Web Risk API key (`WEBRISK_API_KEY`) active and verified rejecting Google's documented malware/phishing test URLs (`400 UNSAFE_URL`).
  - Optional `URLHAUS_ENABLED=true` + `URLHAUS_AUTH_KEY` tested if enabled.
  - Domain block propagation verified in `/admin` → Blocklist (blocks subdomains and overwrites Redis immediately).
  - `/report` abuse form tested with Turnstile and `ABUSE_CONTACT_EMAIL` inbox verified.
- [ ] **Performance & Load Thresholds (P10)**:
  - Preview load test thresholds met (`redirect-hot.js` p95 < 150ms, error rate < 0.1%; `redirect-miss.js` 404 negative cache working; `flush-soak.js` lag < 60s).
  - All 10 top Postgres queries verified hitting indexes (`0006_p10_perf_indexes.sql` applied).
- [ ] **Backups & Disaster Recovery**:
  - Supabase PITR / automated daily backups verified enabled.
  - One restore drill completed into a staging project and documented.
- [ ] **Observability & Alerts**:
  - Sentry receiving test browser + server + edge errors with PII/token scrubbing confirmed (`sjr_live_*`, `Cookie`, `Authorization` redacted).
  - BetterStack / UptimeRobot monitors green on `/api/health` and `/health-canary`.
  - All 5 cron schedules active (Vercel Pro or QStash fallback) and reporting timestamps in `/api/health`.
- [ ] **Security & Accounts**:
  - Production `AUTH_SECRET`, `CRON_SECRET`, `INTERNAL_API_SECRET`, `HASH_PEPPER` are unique 256-bit random values, distinct from Preview.
  - `ADMIN_EMAILS` restricted strictly to named operators with **Google 2FA / hardware keys** enabled.
  - Rate limits reviewed (`5/min` anon create, `20/min` auth create, `60/min` & `5,000/day` API key, `5/min` + exponential lockout on `/api/unlock`).
  - `pnpm audit --prod --audit-level=high` and Gitleaks CI pass with 0 findings.
- [ ] **Legal, Accessibility & SEO**:
  - Terms, Privacy (NDPR/GDPR), Acceptable Use, and `/.well-known/security.txt` reviewed by owner with real entity & contact details.
  - Playwright axe-core accessibility audit passes with 0 critical/serious violations on all public & dashboard pages.
  - Lighthouse CI meets budgets (Performance ≥ 90, Accessibility ≥ 95, SEO ≥ 95).
  - `docs/runbook.md` shared with all on-call operators.

---

## 2. Soft-Launch Rollout Plan

### Week 1 — Invite-Only Soft Launch
- Share production URL with 20–50 trusted beta users (developers, marketers, internal links).
- Exercise every real-world workflow: anonymous creation, Google Sign-In, custom aliases, QR codes, smart rules (geo/device/A-B/password/click-cap), CSV import, Public REST API keys, and signed webhooks.
- Observe real traffic in Sentry, Vercel Speed Insights, Upstash Redis dashboard (commands/s, memory), and Supabase Pooler metrics.
- Tune any noisy alerts or rate limits before opening broadly.

### Week 2 — Public Launch
- Complete `docs/domain-migration.md` if moving to `sjrshort.com` and run `scripts/verify-domain.ts` across both hosts.
- Announce publicly and monitor actively under the First-72-Hours schedule below.

---

## 3. First 72 Hours Monitoring Plan

| Window | Cadence | What to Check |
|---|---|---|
| **Hours 0 – 6** | Continuous / every 30m | `/api/health` (`streamLag`, DB/Redis latency), Sentry new issues, Vercel Edge 5xx & p95 latency, `/admin` abuse report queue, Upstash command rate |
| **Hours 6 – 24** | Every 2 hours | Cron execution freshness (`flush-clicks`, `webhooks`, `rescan-links`, `link-health`, `maintenance`), click-count accuracy in dashboard analytics, Redis memory trend |
| **Hours 24 – 72** | Twice daily (AM/PM) | Supabase Pooler peak connections, `watched_domains` / `abuse_reports` trends, API key usage & 429 rates, Safe Browsing status check |

---

## 4. Incident Playbook: Domain Flagged by Google Safe Browsing / Blocklist

Because URL shorteners are prime abuse targets, treat any domain-level warning as a **P1 incident**:

1. **Identify & Neutralize Source Immediately (< 15 minutes)**:
   - Check Google Search Console → **Security Issues** and `abuse@` inbox for the specific offending path(s) (`https://sjrshort.com/<code>`).
   - Open `/admin` → Links/Blocklist: immediately **block the offending link(s) AND their destination domain(s)** (overwrites Redis `l:{code}` immediately and returns `302 /blocked/:code` with `noindex`).
   - Audit all other links created by the same `owner_id` or `created_ip_hash` and suspend abusive accounts (`status = 'suspended'`).
2. **Tighten Defenses (< 1 hour)**:
   - Confirm `WEBRISK_API_KEY` and `URLHAUS_ENABLED=true` are active and not timing out.
   - Temporarily lower anonymous creation rate limits if an automated spam wave is underway.
   - Verify no malicious link remains active via `POST /api/cron/rescan-links`.
3. **Request Delisting**:
   - **Google Safe Browsing**: Submit a review in Google Search Console → **Security Issues → Request Review** explaining the exact offending short code(s) removed, the destination domain blocklisted, and the automated Web Risk + heuristic scanning in place.
   - **Microsoft SmartScreen**: Submit false-positive/remediation review via Microsoft Security Intelligence portal.
   - **Meta / X / Spamhaus**: Submit delisting tickets with remediation evidence if flagged there.
4. **Post-Mortem**:
   - Add the abuse pattern to `src/lib/safety/lists.ts` (heuristics / protected brands / suspicious TLDs) and document lessons in the incident log.

