# AGENTS.md — SJr Short (project context; read before every task)

## Product
**SJr Short** is a public, Bitly-class URL shortener.
- Anyone can shorten any URL **without logging in**.
- Users who want a history, analytics and management sign in with **Google (OAuth only; no passwords)**.
- Short links look like `https://<host>/<code>`. Phase 1 host: `<project>.vercel.app`. Phase 2: `sjrshort.com`. **Never hardcode a hostname**; always use `env.BASE_URL` / the request host.
- Target: handle thousands of redirects per second. The redirect path is the most sacred code in the repo.

## Locked stack
- Next.js (App Router, latest stable) + React + **TypeScript strict**, pnpm
- Tailwind CSS v4, shadcn/ui, Lucide icons, Recharts, TanStack Table + Query, react-hook-form + Zod, `qr-code-styling`, `sonner` toasts
- PostgreSQL (Supabase, use the **transaction pooler**) + **Drizzle ORM** + drizzle-kit migrations
- **Upstash Redis** (`@upstash/redis`, `@upstash/ratelimit`) for hot-path cache, rate limits, click stream
- **Auth.js v5** Google provider, JWT sessions, Drizzle adapter (split edge-safe config)
- Cloudflare **Turnstile** for anonymous creation
- Vitest, Playwright, k6, Sentry, GitHub Actions
- Always use latest stable versions at build time and verify APIs against current docs; do not rely on memory for version-specific syntax.

## Architecture rules
1. `GET /:code` is an **Edge Runtime** route. Order: isolate LRU (30s) → Redis `l:{code}` → internal Node resolver (Postgres) → write Redis → redirect. **No Postgres driver in edge code.**
2. Click logging is fire-and-forget (`after()` / `waitUntil`) via `XADD` to Redis stream `clicks`. A redirect must never wait on or fail because of analytics.
3. Postgres is the source of truth. Redis is write-through on create/update/delete/block (delete or overwrite the key immediately; no stale redirects to blocked links).
4. Redirect type is **302** by default. Responses carry `Cache-Control: no-store` and `X-Robots-Tag: noindex`.
5. Redirect resolution lives behind `lib/redirect/resolver.ts` (an interface) so it can later move to a dedicated service.
6. Short codes: 7-char random base62, unique index, `ON CONFLICT DO NOTHING` + retry (max 5). Custom aliases: 3-32 chars `[A-Za-z0-9_-]`, case-sensitive, checked against `RESERVED_CODES`.
7. Anonymous links get a `manage_token` (returned once, only its SHA-256 hash stored) so the creator can delete/claim later.
8. Privacy: **never store raw IPs.** Visitor id = `sha256(ip + userAgent + dailySalt)` truncated. Analytics are cookie-less.

## Repo layout
```
src/
  app/
    (marketing)/        # landing, legal, report, api-docs
    (app)/dashboard/    # authenticated dashboard
    (app)/admin/        # role-gated admin
    [code]/route.ts     # EDGE redirect
    preview/[code]/     # "+" info page (rewrite from /:code+)
    api/                # route handlers (v1/*, cron/*, internal/*)
  components/ui/        # shadcn
  components/           # app components
  lib/
    config.ts           # limits, reserved words, constants
    env.ts              # zod-validated env
    db/ (schema.ts, index.ts, queries/)
    redis.ts
    redirect/ (resolver.ts, cache.ts, rules.ts)
    url/ (validate.ts, normalize.ts)
    codes.ts
    ratelimit.ts
    safety/ (provider.ts, webrisk.ts, blocklist.ts)
    analytics/ (parse.ts, flush.ts)
  styles/
drizzle/                # migrations
tests/ (unit, e2e, load)
```

## Core data model (see P01 for full schema)
`users`, `accounts` (Auth.js), `domains`, `links`, `tags`, `link_tags`, `click_events` (monthly partitions), `link_stats_daily`, `link_stats_dim_daily`, `api_keys`, `abuse_reports`, `blocked_domains`, `audit_log`, `webhooks`.

## Redis keys
- `l:{code}` → JSON `{id,u,t,s,e,m,p,r}` (id, url, redirect type, status, expiry, max clicks, hasPassword, rules); TTL 30 days; deleted/overwritten on any change
- `l404:{code}` → `1`, TTL 60s (negative cache against scanners)
- `cc:{id}` → atomic click counter for links with `max_clicks`
- `clicks` → Redis Stream of click events
- `rl:*` → rate-limit buckets
- `salt:{yyyymmdd}` → daily hashing salt

## Security rules
- Allow only `http`/`https` destinations; reject `javascript:`, `data:`, `file:`, `ftp:`, credentials in URL (`user:pass@`), IP-literal and private/loopback hosts, destinations on our own hosts and other known shorteners, length > 2048.
- Normalize: trim, add `https://` if no scheme, lowercase host, IDN → punycode.
- Validate every input with Zod. Parameterized queries only (Drizzle). CSRF-safe (same-origin checks + SameSite cookies). Strict CSP, HSTS, `nosniff`, `frame-ancestors 'none'` (except the preview embed if added).
- Secrets only in env; never log tokens, API keys or full IPs.

## Performance budgets
- Redirect: p95 < 80 ms at the edge on cache hit, < 300 ms on cache miss.
- Create-link API p95 < 400 ms.
- Dashboard pages: LCP < 2.5 s on a mid-range phone on 4G.

## UI rules (apply to every UI prompt)
- Design tokens (light): bg `#F8FAFC`, surface `#FFFFFF`, border `#E2E8F0`, text `#0F172A`, muted `#64748B`, primary `#4F46E5` (hover `#4338CA`), accent `#06B6D4`, success `#10B981`, warning `#F59E0B`, danger `#EF4444`.
- Dark: bg `#0B1020`, surface `#111827`, border `#1F2937`, text `#E5E7EB`, muted `#94A3B8`, primary `#818CF8`.
- Fonts via `next/font`: Inter (UI), JetBrains Mono (short links, codes).
- **Scale (important):** root font 16px; marketing body 16-18px; dashboard body 14px; control heights 36px (sm) / 40px (md) / 48px (hero); radius 8px controls / 12px cards; container max-width 1200px with `px-4 sm:px-6 lg:px-8`. Use fluid type with `clamp()` for headings only (H1 `clamp(2rem, 5vw, 3.5rem)`). **Never** use fixed pixel widths on containers; no horizontal scroll at any width.
- Responsive: mobile-first; test at 360, 390, 768, 1024, 1280, 1440 px. Tables become card lists below `md`. Tap targets >= 44px on touch.
- Every data view needs loading (skeleton), empty, error and success states. Respect `prefers-reduced-motion`. WCAG AA contrast, visible focus rings, labels on all inputs, `aria-live` for toasts and copy confirmations.
- Dark mode via `class` strategy with system default and a toggle.

## Working agreements for the agent
1. Read this file, then do **only** what the current prompt asks. No extra features.
2. No placeholder/stub code unless the prompt allows it; no `TODO` left behind without listing it in the final summary.
3. Write tests where the prompt asks; always run `pnpm typecheck && pnpm lint && pnpm test` and fix failures before finishing.
4. Keep commits small and conventional (`feat:`, `fix:`, `chore:`).
5. Env vars go through `src/lib/env.ts` (Zod) and `.env.example`.
6. Finish every task with: files created/changed, how to run it, what was verified, and anything deliberately left out.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
