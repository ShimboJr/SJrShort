const SENSITIVE_HEADER_KEYS = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "x-manage-token",
  "x-internal-secret",
  "x-api-key",
  "x-forwarded-for",
  "x-real-ip",
  "cf-connecting-ip",
]);

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1[REDACTED]"],
  [/sjr_live_[A-Za-z0-9]{8,}/g, "sjr_live_[REDACTED]"],
  [/whsec_[A-Za-z0-9]{8,}/g, "whsec_[REDACTED]"],
  [
    /(^|[?&])(token|manageToken|manage_token|secret|password|key|api_key|apikey)=[^&\s#]+/gi,
    "$1$2=[REDACTED]",
  ],
];

export function redactSensitiveText(input: string): string {
  let out = input;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/**
 * Scrubs PII, raw IPs, tokens, API keys, and sensitive headers from Sentry
 * events before transmission. Safe for Browser, Node, and Edge runtimes.
 */
export function scrubSentryEvent<T extends Record<string, unknown>>(
  event: T,
): T {
  const mutable = event as Record<string, unknown>;

  // Never emit raw user IP addresses
  if (mutable.user && typeof mutable.user === "object") {
    const user = { ...(mutable.user as Record<string, unknown>) };
    delete user.ip_address;
    mutable.user = user;
  }

  // Scrub request URL, query string, and headers
  if (mutable.request && typeof mutable.request === "object") {
    const req = { ...(mutable.request as Record<string, unknown>) };
    if (typeof req.url === "string") {
      req.url = redactSensitiveText(req.url);
    }
    if (typeof req.query_string === "string") {
      req.query_string = redactSensitiveText(req.query_string);
    }
    if (req.headers && typeof req.headers === "object") {
      const cleanHeaders: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(
        req.headers as Record<string, unknown>,
      )) {
        cleanHeaders[k] = SENSITIVE_HEADER_KEYS.has(k.toLowerCase())
          ? "[REDACTED]"
          : typeof v === "string"
            ? redactSensitiveText(v)
            : v;
      }
      req.headers = cleanHeaders;
    }
    delete req.cookies;
    mutable.request = req;
  }

  // Scrub top-level message
  if (typeof mutable.message === "string") {
    mutable.message = redactSensitiveText(mutable.message);
  }

  // Scrub exception messages
  if (
    mutable.exception &&
    typeof mutable.exception === "object" &&
    Array.isArray((mutable.exception as { values?: unknown[] }).values)
  ) {
    const exc = mutable.exception as { values: Array<Record<string, unknown>> };
    exc.values = exc.values.map((v) => ({
      ...v,
      ...(typeof v.value === "string"
        ? { value: redactSensitiveText(v.value) }
        : {}),
    }));
  }

  // Scrub breadcrumb messages & URLs
  if (Array.isArray(mutable.breadcrumbs)) {
    mutable.breadcrumbs = mutable.breadcrumbs.map((b) => {
      if (!b || typeof b !== "object") return b;
      const crumb = { ...(b as Record<string, unknown>) };
      if (typeof crumb.message === "string") {
        crumb.message = redactSensitiveText(crumb.message);
      }
      if (crumb.data && typeof crumb.data === "object") {
        const cleanData: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(
          crumb.data as Record<string, unknown>,
        )) {
          cleanData[k] =
            typeof v === "string" ? redactSensitiveText(v) : v;
        }
        crumb.data = cleanData;
      }
      return crumb;
    });
  }

  return event;
}

