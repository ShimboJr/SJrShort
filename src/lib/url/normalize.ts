const CONTROL_CHARS_REGEX = /[\u0000-\u001f\u007f]/;
const EXPLICIT_SCHEME_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const HTTP_SCHEME_WITH_SLASHES_REGEX = /^https?:\/\//i;
const HTTP_SCHEME_ONLY_REGEX = /^https?:/i;
const SCHEMELESS_HOST_WITH_PORT_REGEX =
  /^[a-zA-Z0-9\u00a1-\uffff.-]+\.[a-zA-Z0-9\u00a1-\uffff.-]+:\d+(?:[/?#]|$)/;

export class UrlNormalizationError extends Error {
  readonly code: "INVALID_URL" | "INVALID_HOST";

  constructor(code: "INVALID_URL" | "INVALID_HOST", message: string) {
    super(message);
    this.name = "UrlNormalizationError";
    this.code = code;
  }
}

/**
 * Normalizes a destination URL string:
 * - trims surrounding whitespace
 * - prepends `https://` when no scheme is provided (preserving non-http(s)
 *   schemes like `javascript:` / `ftp:` so validation can reject them)
 * - parses with the WHATWG `URL` parser (lowercases host & converts IDN to punycode)
 * - strips a single trailing DNS root dot from the host (rejects malformed dots)
 * - preserves path, query string, fragment, and non-default port
 */
export function normalizeUrl(input: string): string {
  if (typeof input !== "string") {
    throw new UrlNormalizationError("INVALID_URL", "URL must be a string.");
  }

  const trimmed = input.trim();
  if (trimmed.length === 0) {
    throw new UrlNormalizationError("INVALID_URL", "URL cannot be empty.");
  }

  if (CONTROL_CHARS_REGEX.test(trimmed)) {
    throw new UrlNormalizationError(
      "INVALID_URL",
      "URL must not contain control characters.",
    );
  }

  if (trimmed.startsWith("//")) {
    throw new UrlNormalizationError(
      "INVALID_URL",
      "Protocol-relative URLs are not allowed.",
    );
  }

  if (
    HTTP_SCHEME_ONLY_REGEX.test(trimmed) &&
    !HTTP_SCHEME_WITH_SLASHES_REGEX.test(trimmed)
  ) {
    throw new UrlNormalizationError(
      "INVALID_URL",
      "HTTP(S) URLs must include '://'.",
    );
  }

  let candidate = trimmed;
  const hasExplicitScheme = EXPLICIT_SCHEME_REGEX.test(trimmed);

  if (
    !hasExplicitScheme ||
    (!trimmed.includes("://") && SCHEMELESS_HOST_WITH_PORT_REGEX.test(trimmed))
  ) {
    candidate = `https://${trimmed}`;
  }

  // Reject whitespace inside the scheme/authority segment (before path/query/hash).
  const schemeEnd = candidate.indexOf("://");
  if (schemeEnd !== -1) {
    const afterScheme = candidate.slice(schemeEnd + 3);
    const authorityEndMatch = afterScheme.search(/[/?#]/);
    const authority =
      authorityEndMatch === -1
        ? afterScheme
        : afterScheme.slice(0, authorityEndMatch);
    if (/\s/.test(authority)) {
      throw new UrlNormalizationError(
        "INVALID_URL",
        "URL host must not contain whitespace.",
      );
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new UrlNormalizationError("INVALID_URL", "Invalid URL format.");
  }

  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    const rawHost = parsed.hostname;
    if (!rawHost) {
      throw new UrlNormalizationError("INVALID_HOST", "URL must include a host.");
    }

    if (rawHost.startsWith(".") || rawHost.includes("..")) {
      throw new UrlNormalizationError("INVALID_HOST", "Invalid hostname.");
    }

    // Normalize single trailing DNS root dot (e.g. "example.com." -> "example.com").
    if (rawHost.endsWith(".")) {
      const stripped = rawHost.slice(0, -1);
      if (!stripped) {
        throw new UrlNormalizationError("INVALID_HOST", "Invalid hostname.");
      }
      parsed.hostname = stripped;
    }

    // Ensure lowercase host (WHATWG URL already lowercases & punycodes).
    parsed.hostname = parsed.hostname.toLowerCase();
  }

  return parsed.toString();
}

