import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.SKIP_ENV_VALIDATION = "1";
});

import { normalizeUrl } from "@/lib/url/normalize";
import { validateDestination, validateDestinationSync } from "@/lib/url/validate";

const BASE_URL = "https://my-app.vercel.app";

describe("normalizeUrl()", () => {
  it("trims whitespace and prepends https:// when scheme is omitted", () => {
    expect(normalizeUrl("  example.com/docs?q=1#top  ")).toBe(
      "https://example.com/docs?q=1#top",
    );
  });

  it("lowercases host while preserving path, query, and fragment case", () => {
    expect(normalizeUrl("HTTPS://ExAmPlE.CoM/CasePath?Key=Val#Frag")).toBe(
      "https://example.com/CasePath?Key=Val#Frag",
    );
  });

  it("converts Unicode IDN hostnames to punycode", () => {
    expect(normalizeUrl("https://münchen.de/straße")).toBe(
      "https://xn--mnchen-3ya.de/stra%C3%9Fe",
    );
    expect(normalizeUrl("例え.jp/test")).toBe("https://xn--r8jz45g.jp/test");
  });

  it("handles schemeless host with explicit port", () => {
    expect(normalizeUrl("example.com:8080/api/v1")).toBe(
      "https://example.com:8080/api/v1",
    );
  });

  it("strips default ports and single trailing DNS root dot", () => {
    expect(normalizeUrl("https://example.com.:443/path")).toBe(
      "https://example.com/path",
    );
    expect(normalizeUrl("http://example.com.:80/path")).toBe(
      "http://example.com/path",
    );
  });
});

describe("validateDestinationSync() — 45+ valid and invalid cases", () => {
  const validCases: Array<[string, string, string]> = [
    ["standard https", "https://example.com", "https://example.com/"],
    ["standard http", "http://example.com/page", "http://example.com/page"],
    ["schemeless domain", "example.com", "https://example.com/"],
    [
      "schemeless with path query hash",
      "example.org/a/b?x=1&y=2#sec",
      "https://example.org/a/b?x=1&y=2#sec",
    ],
    [
      "uppercase scheme and host",
      "HTTPS://WWW.EXAMPLE.COM/HelloWorld",
      "https://www.example.com/HelloWorld",
    ],
    [
      "leading and trailing whitespace",
      "   https://example.com/trimmed   ",
      "https://example.com/trimmed",
    ],
    [
      "trailing DNS dot normalized",
      "https://example.com./foo/bar",
      "https://example.com/foo/bar",
    ],
    [
      "unicode IDN German",
      "https://münchen.de/info",
      "https://xn--mnchen-3ya.de/info",
    ],
    [
      "unicode IDN Japanese schemeless",
      "例え.jp/path",
      "https://xn--r8jz45g.jp/path",
    ],
    [
      "already punycoded IDN",
      "https://xn--bcher-kva.example/shop",
      "https://xn--bcher-kva.example/shop",
    ],
    [
      "non-default https port",
      "https://api.example.com:8443/v2",
      "https://api.example.com:8443/v2",
    ],
    [
      "non-default http port",
      "http://api.example.com:8080/v2",
      "http://api.example.com:8080/v2",
    ],
    [
      "schemeless host with non-default port",
      "api.example.com:9000/status",
      "https://api.example.com:9000/status",
    ],
    [
      "at-sign inside query param is allowed",
      "https://example.com/contact?email=user@example.org",
      "https://example.com/contact?email=user@example.org",
    ],
    [
      "at-sign inside path is allowed",
      "https://example.com/@username/post-1",
      "https://example.com/@username/post-1",
    ],
    [
      "hyphenated multi-level subdomain",
      "https://a-1.b-2.example-site.co.uk/test",
      "https://a-1.b-2.example-site.co.uk/test",
    ],
    [
      "default port stripped",
      "https://example.com:443/clean",
      "https://example.com/clean",
    ],
  ];

  it.each(validCases)("accepts %s (%s)", (_label, input, expectedUrl) => {
    const res = validateDestinationSync(input, BASE_URL);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.url).toBe(expectedUrl);
    }
  });

  const invalidCases: Array<[string, string, string]> = [
    ["empty string", "", "INVALID_URL"],
    ["whitespace only", "    ", "INVALID_URL"],
    ["newline control char", "https://example.com/\nfoo", "INVALID_URL"],
    ["null byte control char", "https://example.com/\u0000foo", "INVALID_URL"],
    ["protocol-relative URL", "//example.com/path", "INVALID_URL"],
    ["http missing slashes", "http:example.com/path", "INVALID_URL"],
    ["https missing slashes", "https:example.com/path", "INVALID_URL"],
    ["space inside host", "https://exam ple.com/path", "INVALID_URL"],
    ["javascript scheme", "javascript:alert(1)", "UNSUPPORTED_SCHEME"],
    ["uppercase javascript scheme", "JAVASCRIPT:void(0)", "UNSUPPORTED_SCHEME"],
    ["data scheme", "data:text/html,<script>alert(1)</script>", "UNSUPPORTED_SCHEME"],
    ["file scheme", "file:///etc/passwd", "UNSUPPORTED_SCHEME"],
    ["ftp scheme", "ftp://files.example.com/archive.zip", "UNSUPPORTED_SCHEME"],
    ["mailto scheme", "mailto:user@example.com", "UNSUPPORTED_SCHEME"],
    ["vbscript scheme", "vbscript:msgbox(1)", "UNSUPPORTED_SCHEME"],
    ["blob scheme", "blob:https://example.com/1234", "UNSUPPORTED_SCHEME"],
    ["custom weird scheme", "chrome-extension://abcdef/index.html", "UNSUPPORTED_SCHEME"],
    ["user:pass credentials", "https://user:pass@example.com/secret", "CREDENTIALS_NOT_ALLOWED"],
    ["username-only credentials", "https://admin@example.com/", "CREDENTIALS_NOT_ALLOWED"],
    ["bare at-sign credentials", "https://@example.com/", "CREDENTIALS_NOT_ALLOWED"],
    ["schemeless username credentials", "user@example.com/path", "CREDENTIALS_NOT_ALLOWED"],
    ["ambiguous user:pass without scheme", "user:pass@example.com/path", "UNSUPPORTED_SCHEME"],
    ["public IPv4 literal", "http://8.8.8.8/dns", "IP_ADDRESS_NOT_ALLOWED"],
    ["loopback IPv4 127.0.0.1", "http://127.0.0.1:3000/", "PRIVATE_HOST_NOT_ALLOWED"],
    ["private IPv4 10.x", "http://10.0.0.5/internal", "PRIVATE_HOST_NOT_ALLOWED"],
    ["private IPv4 172.16.x", "http://172.16.4.2/", "PRIVATE_HOST_NOT_ALLOWED"],
    ["private IPv4 192.168.x", "http://192.168.1.1/router", "PRIVATE_HOST_NOT_ALLOWED"],
    ["link-local AWS metadata IP", "http://169.254.169.254/latest/meta-data/", "PRIVATE_HOST_NOT_ALLOWED"],
    ["unspecified IPv4 0.0.0.0", "http://0.0.0.0/", "PRIVATE_HOST_NOT_ALLOWED"],
    ["hex IPv4 obfuscation", "http://0x7f000001/", "PRIVATE_HOST_NOT_ALLOWED"],
    ["decimal integer IPv4 obfuscation", "http://2130706433/", "PRIVATE_HOST_NOT_ALLOWED"],
    ["octal IPv4 obfuscation", "http://0177.0.0.1/", "PRIVATE_HOST_NOT_ALLOWED"],
    ["IPv6 loopback", "http://[::1]:3000/", "PRIVATE_HOST_NOT_ALLOWED"],
    ["IPv6 ULA private", "http://[fd12:3456:789a::1]/", "PRIVATE_HOST_NOT_ALLOWED"],
    ["IPv6 public literal", "https://[2001:4860:4860::8888]/", "IP_ADDRESS_NOT_ALLOWED"],
    ["localhost", "http://localhost:3000/api", "PRIVATE_HOST_NOT_ALLOWED"],
    ["localhost trailing dot", "http://localhost./api", "PRIVATE_HOST_NOT_ALLOWED"],
    ["subdomain of localhost", "http://app.localhost/test", "PRIVATE_HOST_NOT_ALLOWED"],
    ["dot-local host", "http://printer.local/admin", "PRIVATE_HOST_NOT_ALLOWED"],
    ["dot-internal host", "http://metadata.google.internal/", "PRIVATE_HOST_NOT_ALLOWED"],
    ["single-label intranet host", "http://intranet/dashboard", "PRIVATE_HOST_NOT_ALLOWED"],
    ["own BASE_URL host (redirect loop)", "https://my-app.vercel.app/abc1234", "BLOCKED_HOST"],
    ["own production host", "https://sjrshort.com/abc1234", "BLOCKED_HOST"],
    ["known shortener bit.ly", "https://bit.ly/3xyz", "BLOCKED_HOST"],
    ["known shortener trailing dot bypass", "https://BIT.LY./3xyz", "BLOCKED_HOST"],
    ["known shortener subdomain", "https://sub.tinyurl.com/abc", "BLOCKED_HOST"],
    ["known shortener t.co", "https://t.co/abc123", "BLOCKED_HOST"],
    ["double dots in host", "https://example..com/path", "INVALID_HOST"],
    ["leading dot in host", "https://.example.com/path", "INVALID_HOST"],
    ["numeric-only TLD", "https://example.123/path", "INVALID_URL"],
    [
      "exceeds MAX_URL_LENGTH (2048)",
      `https://example.com/${"a".repeat(2050)}`,
      "URL_TOO_LONG",
    ],
  ];

  it.each(invalidCases)(
    "rejects %s (%s) with %s",
    (_label, input, expectedCode) => {
      const res = validateDestinationSync(input, BASE_URL);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe(expectedCode);
      }
    },
  );
});

describe("validateDestination() async blocked_domains check", () => {
  it("rejects domains flagged by the blocklist checker", async () => {
    const res = await validateDestination("https://sub.phish.example/login", {
      baseUrl: BASE_URL,
      checkBlockedDomain: async (host) => host.endsWith("phish.example"),
    });
    expect(res).toEqual({
      ok: false,
      code: "BLOCKED_DOMAIN",
      message: "This destination domain is blocked.",
    });
  });

  it("accepts clean URLs when not in blocked_domains", async () => {
    const res = await validateDestination("https://docs.example.org/guide", {
      baseUrl: BASE_URL,
      checkBlockedDomain: async () => false,
    });
    expect(res).toEqual({
      ok: true,
      url: "https://docs.example.org/guide",
      hostname: "docs.example.org",
    });
  });
});
