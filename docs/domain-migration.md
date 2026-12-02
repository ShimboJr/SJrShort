# SJR Short — Domain Migration Runbook (`*.vercel.app` → `sjrshort.com`)

Follow this checklist **in exact order**. Short codes are host-agnostic, so existing `<project>.vercel.app/<code>` links remain working **forever** with zero extra redirect hops.

---

## Step 1 — Register & Harden `sjrshort.com`
- [ ] Confirm availability and purchase `sjrshort.com` from a reputable registrar (Cloudflare Registrar, Namecheap, Porkbun).
- [ ] Enable **WHOIS privacy**, **auto-renew**, **registrar account 2FA (hardware key/TOTP)**, and **Registrar / Registry Lock** (if offered).

## Step 2 — Attach Domain in Vercel & Wait for SSL
- [ ] In Vercel Project → **Settings → Domains**, add both `sjrshort.com` (primary) and `www.sjrshort.com`.
- [ ] Configure DNS records exactly as shown by Vercel (`A` record for apex `@` → `76.76.21.21` or ALIAS, `CNAME` for `www` → `cname.vercel-dns.com`).
- [ ] **Do NOT** enable Vercel's blanket domain-level redirect on `*.vercel.app` or `www.sjrshort.com`, because that would also redirect `/:code` short links and add an extra hop! Our app-level config (`next.config.ts` + `src/lib/http/canonical-host.ts` + `src/proxy.ts`) handles marketing/dashboard-only 308 redirects.
- [ ] Wait until Vercel reports **Valid Configuration** and valid TLS certificates on both `sjrshort.com` and `www.sjrshort.com`.

## Step 3 — Update `BASE_URL` (Keep `*.vercel.app` Serving Short Links Forever)
- [ ] In Vercel **Production** Environment Variables, set:
  - `BASE_URL=https://sjrshort.com`
- [ ] Keep the `<project>.vercel.app` domain attached to the project **permanently**.
- [ ] Trigger a production redeploy so `BASE_URL` takes effect. New links display `https://sjrshort.com/<code>`; old links work identically on both hosts.

## Step 4 — Canonical 308 Redirects (Already Implemented in Code)
- [ ] Verified in `next.config.ts`, `src/lib/http/canonical-host.ts`, and `src/proxy.ts`:
  - Marketing & dashboard pages (`/`, `/signin`, `/api-docs`, `/report`, `/privacy`, `/terms`, `/acceptable-use`, `/bot`, `/dashboard/**`, `/admin/**`) visited on `www.sjrshort.com` or `*.vercel.app` return **`308 Permanent Redirect`** to `https://sjrshort.com<path><search>`.
  - Short-link paths (`/:code`), `/health-canary`, `/preview/:code`, `/unlock/:code`, `/blocked/:code`, and `/api/*` are **NEVER** redirected across hosts (zero added hops, exact click counts preserved).

## Step 5 — Google Cloud OAuth
- [ ] Open Google Cloud Console → **APIs & Services → Credentials** → OAuth 2.0 Client ID.
- [ ] Add **Authorised JavaScript origin**: `https://sjrshort.com`
- [ ] Add **Authorised redirect URI**: `https://sjrshort.com/api/auth/callback/google`
- [ ] **Keep** the legacy `https://<project>.vercel.app` origin and callback URI during transition until all traffic has migrated.

## Step 6 — Third-Party Integrations & Email Authentication
- [ ] **Cloudflare Turnstile**: Add `sjrshort.com` and `www.sjrshort.com` to the Turnstile widget's allowed hostnames.
- [ ] **Google Web Risk**: If API key has HTTP referrer or domain restrictions, add `sjrshort.com` (server-side keys should use API restriction to Web Risk API only).
- [ ] **Sentry**: Add `https://sjrshort.com` to Project Settings → Allowed Domains.
- [ ] **Brevo Email (`BREVO_API_KEY`)**: Authenticate `sjrshort.com` in Brevo → **Senders, Domains & Dedicated IPs**, publish the **SPF** (`TXT`), **DKIM** (`TXT`), and **DMARC** (`_dmarc.sjrshort.com` `v=DMARC1; p=quarantine; rua=mailto:dmarc@sjrshort.com`) DNS records, and update `EMAIL_FROM="SJR Short <no-reply@sjrshort.com>"`.

## Step 7 — Metadata, OpenAPI, `security.txt` & CSP Verification
All of these dynamically read `BASE_URL` (zero hardcoded hostnames):
- `/sitemap.xml` & `/robots.txt` (`src/app/sitemap.ts`, `src/app/robots.ts`)
- Canonical URLs & OpenGraph metadata (`src/lib/seo.ts`)
- `/.well-known/security.txt` (`src/app/.well-known/security.txt/route.ts`) — update `SECURITY_CONTACT_EMAIL=security@sjrshort.com` and `ABUSE_CONTACT_EMAIL=abuse@sjrshort.com`
- `/api/v1/openapi.json` & `/api-docs` examples
- `Content-Security-Policy` headers (self-origin automatically scopes to `sjrshort.com`)

## Step 8 — Search Console, Safe Browsing & Abuse Mailbox
- [ ] Verify `sjrshort.com` (DNS TXT property) in **Google Search Console** and submit `https://sjrshort.com/sitemap.xml`.
- [ ] Check `sjrshort.com` in **Google Safe Browsing Site Status** (`https://transparencyreport.google.com/safe-browsing/search`) once live.
- [ ] Provision `abuse@sjrshort.com` and `security@sjrshort.com` mailboxes (e.g. Cloudflare Email Routing / Google Workspace / Zoho Mail) and test delivery.

## Step 9 — Adding an Optional Second Vanity Short Domain (e.g. `sjr.ng` / `sjr.sh`)
Because short codes share one global namespace in `links.code`:
1. Attach the vanity domain (e.g. `sjr.sh`) to the Vercel project and configure DNS/SSL.
2. Insert a row into `domains`:
   ```sql
   INSERT INTO public.domains (hostname, is_default, verified_at)
   VALUES ('sjr.sh', false, NOW())
   ON CONFLICT (hostname) DO NOTHING;
   ```
3. Add `sjr.sh` to `BLOCKED_TARGET_HOSTS_LIST` in `src/lib/config.ts` (prevents self-redirect loops).
4. Any existing code (`https://sjr.sh/AbC1234`) immediately resolves the same Edge cache key `l:AbC1234`!

## Step 10 — Post-Migration Verification & Rollback Plan

### Automated Verification
Run the verification script against **both** the new apex and legacy Vercel host:
```bash
pnpm exec tsx scripts/verify-domain.ts \
  --primary https://sjrshort.com \
  --legacy https://<project>.vercel.app \
  --code <existing-short-code> \
  --expect-canonical-redirect
```
Confirm all checks print `[PASS]` for redirects (no cross-host hop), QR `?qr=1`, Google OAuth callback URL, OpenAPI 3.1 spec, security headers, `security.txt`, `sitemap.xml`, and `robots.txt`.

### Rollback Plan (< 2 Minutes)
If any issue occurs on `sjrshort.com`:
1. In Vercel Production Env, revert `BASE_URL` back to `https://<project>.vercel.app` and redeploy (or promote the previous known-good Vercel deployment in 1 click).
2. Because the legacy Google OAuth callback URI and Turnstile hostname were kept intact, sign-in and link creation work immediately with zero data loss.
3. Short links already shared on `sjrshort.com` continue resolving as long as DNS points to Vercel.

