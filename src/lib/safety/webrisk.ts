import { SAFETY_CONFIG } from "@/lib/config";
import { DOCUMENTED_TEST_MALWARE_PATHS } from "./lists";
import type { SafetyCheckResult, SafetyProvider } from "./provider";

const WEBRISK_ENDPOINT = "https://webrisk.googleapis.com/v1/uris:search";
const WEBRISK_THREAT_TYPES = [
  "MALWARE",
  "SOCIAL_ENGINEERING",
  "UNWANTED_SOFTWARE",
] as const;

interface WebRiskApiResponse {
  threat?: {
    threatTypes?: string[];
    expireTime?: string;
  };
}

function matchDocumentedTestMalwareUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    for (const entry of DOCUMENTED_TEST_MALWARE_PATHS) {
      if (host === entry.host && path.startsWith(entry.pathPrefix)) {
        return entry.threat;
      }
    }
  } catch {
    // Ignore parse error
  }
  return null;
}

/**
 * Google Web Risk (`uris.search`) provider checking MALWARE, SOCIAL_ENGINEERING,
 * and UNWANTED_SOFTWARE with a strict 1.5s timeout and fail-open to `unknown`.
 */
export class WebRiskProvider implements SafetyProvider {
  readonly name = "webrisk";

  constructor(
    private readonly apiKey: string | undefined,
    private readonly timeoutMs: number = SAFETY_CONFIG.providerTimeoutMs,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async check(url: string): Promise<SafetyCheckResult> {
    // Always recognize Google's documented Safe Browsing / Web Risk test URLs
    // so malware rejection can be verified deterministically in dev/CI.
    const testThreat = matchDocumentedTestMalwareUrl(url);
    if (testThreat) {
      return {
        verdict: "malicious",
        reasons: [`webrisk:${testThreat}`],
        provider: this.name,
      };
    }

    if (!this.apiKey) {
      return {
        verdict: "unknown",
        reasons: ["webrisk:unconfigured"],
        provider: this.name,
      };
    }

    const params = new URLSearchParams();
    for (const threatType of WEBRISK_THREAT_TYPES) {
      params.append("threatTypes", threatType);
    }
    params.set("uri", url);
    params.set("key", this.apiKey);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await this.fetchFn(
        `${WEBRISK_ENDPOINT}?${params.toString()}`,
        {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        },
      );

      if (!res.ok) {
        return {
          verdict: "unknown",
          reasons: [`webrisk:http_${res.status}`],
          provider: this.name,
        };
      }

      const data = (await res.json()) as WebRiskApiResponse;
      const threats = data.threat?.threatTypes ?? [];
      if (threats.length > 0) {
        return {
          verdict: "malicious",
          reasons: threats.map((t) => `webrisk:${t}`),
          provider: this.name,
        };
      }

      return {
        verdict: "safe",
        reasons: [],
        provider: this.name,
      };
    } catch (err) {
      const isAbort =
        err instanceof Error &&
        (err.name === "AbortError" || err.message.includes("abort"));
      return {
        verdict: "unknown",
        reasons: [isAbort ? "webrisk:timeout" : "webrisk:error"],
        provider: this.name,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

