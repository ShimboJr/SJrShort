# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **SJr Short**, please report it responsibly rather than opening a public issue.

- **Security contact:** Configure `SECURITY_CONTACT_EMAIL` (default placeholder: `security@sjrshort.com`) — also published dynamically at `/.well-known/security.txt`.
- **Abuse / phishing / malware reports:** Use the public `/report` form or contact `ABUSE_CONTACT_EMAIL` (default placeholder: `abuse@sjrshort.com`).

### What to Include

- Affected URL, endpoint, or short code.
- Clear reproduction steps or proof-of-concept.
- Estimated impact and any suggested remediation.

### Response Targets

- Initial acknowledgement: within **48 hours**.
- Triage & severity assessment: within **5 business days**.
- Critical abuse (active phishing/malware): targeted takedown within **hours** via automated safety scanning, domain blocklist propagation, and report auto-escalation.

## Security Architecture Highlights

- **Strict destination validation:** Rejects non-`http(s)` schemes, embedded credentials, IP literals, private/loopback/link-local hosts, own hosts, chained shorteners, and blocked domains (with subdomain inheritance).
- **Defense-in-depth abuse prevention:** Cheap synchronous heuristics, Google Web Risk (`uris.search`) + optional URLhaus with 1.5 s fail-open timeout, 6-hour verdict cache, scheduled async rescans, and 3-reporter auto-escalation for phishing/malware.
- **Zero-trust admin isolation:** Admin console (`/admin`) and `/api/v1/admin/*` routes enforce `requireAdmin()` and return `404` (not `403`) to unauthenticated or non-admin users. Every moderation action writes an immutable `audit_log` entry.
- **Privacy by design:** Raw IPs are never stored; click visitor IDs use a rotating daily salt (`sha256(ip + ua + dailySalt)`), and anonymous manage tokens are hashed with SHA-256 and verified in constant time.
- **HTTP hardening:** Strict CSP (allowing Turnstile and Google OAuth only), production HSTS (`max-age=63072000; includeSubDomains; preload`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, minimal `Permissions-Policy`, and `frame-ancestors 'none'`.

