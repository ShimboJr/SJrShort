import { getBlockedTargetHosts, MAX_URL_LENGTH } from "@/lib/config";
import { getDomainCandidates, isDomainBlocked } from "@/lib/safety/blocklist";
import { normalizeUrl, UrlNormalizationError } from "./normalize";

export type UrlValidationErrorCode =
  | "INVALID_URL"
  | "URL_TOO_LONG"
  | "UNSUPPORTED_SCHEME"
  | "CREDENTIALS_NOT_ALLOWED"
  | "INVALID_HOST"
  | "IP_ADDRESS_NOT_ALLOWED"
  | "PRIVATE_HOST_NOT_ALLOWED"
  | "BLOCKED_HOST"
  | "BLOCKED_DOMAIN";

export type ValidateDestinationResult =
  | { ok: true; url: string; hostname: string }
  | { ok: false; code: UrlValidationErrorCode; message: string };

export interface ValidateDestinationOptions {
  /** Base URL of this deployment (defaults to process.env.BASE_URL). */
  baseUrl?: string;
  /** Optional custom async domain blocklist checker (defaults to Redis + DB). */
  checkBlockedDomain?: (hostname: string) => Promise<boolean>;
}

const IPV4_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HOST_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const NUMERIC_ONLY_REGEX = /^\d+$/;

const LOCAL_EXACT_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "broadcasthost",
]);

const LOCAL_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".localdomain",
  ".home.arpa",
];

function isPrivateOrReservedIpv4(octets: [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8 (this network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIpv6(rawHost: string): boolean {
  const bare = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    bare === "::" ||
    bare === "::1" ||
    bare === "0:0:0:0:0:0:0:1" ||
    bare === "0:0:0:0:0:0:0:0" ||
    bare.startsWith("fc") ||
    bare.startsWith("fd") ||
    bare.startsWith("fe8") ||
    bare.startsWith("fe9") ||
    bare.startsWith("fea") ||
    bare.startsWith("feb") ||
    bare.startsWith("::ffff:")
  );
}

function hasRawCredentials(rawUrl: string): boolean {
  const schemeSep = rawUrl.indexOf("://");
  const afterScheme = schemeSep === -1 ? rawUrl : rawUrl.slice(schemeSep + 3);
  const authorityEnd = afterScheme.search(/[/?#]/);
  const authority =
    authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd);
  return authority.includes("@");
}

function validateHostnameSyntax(hostname: string): boolean {
  if (hostname.length === 0 || hostname.length > 253) {
    return false;
  }
  const labels = hostname.split(".");
  if (labels.length < 2) {
    return false;
  }
  for (const label of labels) {
    if (!HOST_LABEL_REGEX.test(label)) {
      return false;
    }
  }
  const tld = labels[labels.length - 1];
  if (tld.length < 2 || NUMERIC_ONLY_REGEX.test(tld)) {
    return false;
  }
  return true;
}

/**
 * Performs all synchronous normalization and security checks (everything except
 * the async `blocked_domains` Redis/DB lookup).
 */
export function validateDestinationSync(
  input: string,
  baseUrl?: string,
): ValidateDestinationResult {
  if (typeof input !== "string") {
    return {
      ok: false,
      code: "INVALID_URL",
      message: "Destination URL must be a string.",
    };
  }

  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      code: "INVALID_URL",
      message: "Destination URL is required.",
    };
  }

  if (trimmed.length > MAX_URL_LENGTH) {
    return {
      ok: false,
      code: "URL_TOO_LONG",
      message: `Destination URL must be at most ${MAX_URL_LENGTH} characters.`,
    };
  }

  let normalized: string;
  try {
    normalized = normalizeUrl(trimmed);
  } catch (err) {
    if (err instanceof UrlNormalizationError) {
      return { ok: false, code: err.code, message: err.message };
    }
    return {
      ok: false,
      code: "INVALID_URL",
      message: "Invalid destination URL.",
    };
  }

  if (normalized.length > MAX_URL_LENGTH) {
    return {
      ok: false,
      code: "URL_TOO_LONG",
      message: `Destination URL must be at most ${MAX_URL_LENGTH} characters.`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return {
      ok: false,
      code: "INVALID_URL",
      message: "Invalid destination URL.",
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      code: "UNSUPPORTED_SCHEME",
      message: "Only http and https URLs are supported.",
    };
  }

  if (parsed.username !== "" || parsed.password !== "" || hasRawCredentials(trimmed)) {
    return {
      ok: false,
      code: "CREDENTIALS_NOT_ALLOWED",
      message: "Destination URLs must not contain credentials.",
    };
  }

  const hostname = parsed.hostname.toLowerCase();

  // IPv6 literals
  if (hostname.startsWith("[") || hostname.includes(":")) {
    if (isPrivateOrReservedIpv6(hostname)) {
      return {
        ok: false,
        code: "PRIVATE_HOST_NOT_ALLOWED",
        message: "Private, loopback, and link-local IP addresses are not allowed.",
      };
    }
    return {
      ok: false,
      code: "IP_ADDRESS_NOT_ALLOWED",
      message: "IP address destinations are not allowed.",
    };
  }

  // IPv4 literals (WHATWG URL already normalizes octal/hex/integer IPv4s to dotted-quad)
  const ipv4Match = IPV4_REGEX.exec(hostname);
  if (ipv4Match) {
    const octets: [number, number, number, number] = [
      Number(ipv4Match[1]),
      Number(ipv4Match[2]),
      Number(ipv4Match[3]),
      Number(ipv4Match[4]),
    ];
    if (octets.every((n) => n >= 0 && n <= 255)) {
      if (isPrivateOrReservedIpv4(octets)) {
        return {
          ok: false,
          code: "PRIVATE_HOST_NOT_ALLOWED",
          message: "Private, loopback, and link-local IP addresses are not allowed.",
        };
      }
      return {
        ok: false,
        code: "IP_ADDRESS_NOT_ALLOWED",
        message: "IP address destinations are not allowed.",
      };
    }
  }

  // Local / internal hosts and single-label hosts without a public dot
  if (
    LOCAL_EXACT_HOSTS.has(hostname) ||
    LOCAL_SUFFIXES.some((suffix) => hostname.endsWith(suffix)) ||
    !hostname.includes(".")
  ) {
    return {
      ok: false,
      code: "PRIVATE_HOST_NOT_ALLOWED",
      message: "Local and internal hosts are not allowed.",
    };
  }

  if (!validateHostnameSyntax(hostname)) {
    return {
      ok: false,
      code: "INVALID_HOST",
      message: "Destination URL has an invalid hostname.",
    };
  }

  // Own hosts + known third-party shorteners
  const effectiveBaseUrl = baseUrl ?? process.env.BASE_URL;
  const blockedHosts = getBlockedTargetHosts(effectiveBaseUrl);
  const candidates = getDomainCandidates(hostname);
  if (
    blockedHosts.has(hostname) ||
    candidates.some((candidate) => blockedHosts.has(candidate))
  ) {
    return {
      ok: false,
      code: "BLOCKED_HOST",
      message: "Shortening links to this host is not allowed.",
    };
  }

  return { ok: true, url: normalized, hostname };
}

/**
 * Full destination URL validation: normalizes, validates scheme/host/IP/private/
 * own-host/shortener rules, and checks the `blocked_domains` list (Redis set
 * `blocked:domains` first, falling back to PostgreSQL).
 */
export async function validateDestination(
  input: string,
  options: ValidateDestinationOptions = {},
): Promise<ValidateDestinationResult> {
  const syncResult = validateDestinationSync(input, options.baseUrl);
  if (!syncResult.ok) {
    return syncResult;
  }

  const checkBlockedDomain = options.checkBlockedDomain ?? isDomainBlocked;
  const blocked = await checkBlockedDomain(syncResult.hostname);
  if (blocked) {
    return {
      ok: false,
      code: "BLOCKED_DOMAIN",
      message: "This destination domain is blocked.",
    };
  }

  return syncResult;
}

