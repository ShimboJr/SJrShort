import dns from "node:dns/promises";
import net from "node:net";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
]);

const BLOCKED_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".localdomain",
  ".home.arpa",
];

export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, "");

  if (net.isIPv4(clean)) {
    const parts = clean.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts as [number, number, number, number];
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8 RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
    if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (net.isIPv6(clean)) {
    if (
      clean === "::" ||
      clean === "::1" ||
      clean === "0:0:0:0:0:0:0:1" ||
      clean === "0:0:0:0:0:0:0:0"
    ) {
      return true;
    }
    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1)
    if (clean.startsWith("::ffff:")) {
      const mapped = clean.slice("::ffff:".length);
      return net.isIPv4(mapped) ? isPrivateOrReservedIp(mapped) : true;
    }
    // Unique local (fc00::/7) and link-local (fe80::/10) and multicast (ff00::/8)
    if (
      clean.startsWith("fc") ||
      clean.startsWith("fd") ||
      clean.startsWith("fe8") ||
      clean.startsWith("fe9") ||
      clean.startsWith("fea") ||
      clean.startsWith("feb") ||
      clean.startsWith("ff")
    ) {
      return true;
    }
    return false;
  }

  return true;
}

export type DnsLookupFn = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

const defaultDnsLookup: DnsLookupFn = (hostname) =>
  dns.lookup(hostname, { all: true });

export interface SsrfCheckResult {
  ok: true;
  url: string;
  hostname: string;
  resolvedIps: string[];
}

export interface SsrfCheckFailure {
  ok: false;
  code:
    | "INVALID_WEBHOOK_URL"
    | "WEBHOOK_HTTPS_REQUIRED"
    | "WEBHOOK_CREDENTIALS_NOT_ALLOWED"
    | "WEBHOOK_SSRF_BLOCKED"
    | "WEBHOOK_DNS_FAILED";
  message: string;
}

/**
 * Validates a webhook destination URL against SSRF:
 * - Strictly requires `https:` scheme
 * - Rejects embedded credentials, IP literals, localhost / `.local` / `.internal`
 * - Resolves DNS and rejects any private, loopback, link-local, or reserved IP
 */
export async function validateWebhookDestination(
  rawUrl: string,
  deps?: { lookup?: DnsLookupFn },
): Promise<SsrfCheckResult | SsrfCheckFailure> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    return {
      ok: false,
      code: "INVALID_WEBHOOK_URL",
      message: "Webhook URL must be a valid HTTPS URL (max 2,048 characters).",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      code: "INVALID_WEBHOOK_URL",
      message: "Invalid webhook URL.",
    };
  }

  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      code: "WEBHOOK_HTTPS_REQUIRED",
      message: "Webhook URLs must use https://.",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      code: "WEBHOOK_CREDENTIALS_NOT_ALLOWED",
      message: "Webhook URLs must not contain embedded credentials.",
    };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  const bareHost = hostname.replace(/^\[|\]$/g, "");

  if (
    !bareHost ||
    net.isIP(bareHost) !== 0 ||
    BLOCKED_HOSTNAMES.has(bareHost) ||
    BLOCKED_SUFFIXES.some((s) => bareHost.endsWith(s)) ||
    !bareHost.includes(".")
  ) {
    return {
      ok: false,
      code: "WEBHOOK_SSRF_BLOCKED",
      message:
        "Webhook URLs cannot target IP literals, localhost, or private/internal hosts.",
    };
  }

  const lookup = deps?.lookup ?? defaultDnsLookup;
  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookup(bareHost);
  } catch {
    return {
      ok: false,
      code: "WEBHOOK_DNS_FAILED",
      message: "Could not resolve webhook hostname via DNS.",
    };
  }

  if (!records || records.length === 0) {
    return {
      ok: false,
      code: "WEBHOOK_DNS_FAILED",
      message: "Webhook hostname did not resolve to any IP address.",
    };
  }

  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      return {
        ok: false,
        code: "WEBHOOK_SSRF_BLOCKED",
        message:
          "Webhook hostname resolved to a private, loopback, or link-local IP address.",
      };
    }
  }

  return {
    ok: true,
    url: parsed.toString(),
    hostname: bareHost,
    resolvedIps: records.map((r) => r.address),
  };
}

