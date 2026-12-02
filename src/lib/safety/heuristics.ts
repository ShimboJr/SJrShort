import {
  CHAINED_SHORTENER_HOSTS,
  EXECUTABLE_EXTENSIONS,
  LONG_ENCODED_PARAM_LENGTH,
  MAX_SAFE_SUBDOMAIN_LABELS,
  PROTECTED_BRANDS,
  REDIRECT_PARAM_KEYS,
  SUSPICIOUS_TLDS,
} from "./lists";

export interface HeuristicResult {
  verdict: "safe" | "flagged";
  reasons: string[];
}

/**
 * Normalizes common visual homoglyph / leetspeak substitutions in ASCII host
 * labels (e.g. `paypa1` -> `paypal`, `g00gle` -> `google`, `rnicrosoft` -> `microsoft`).
 */
export function normalizeLookalikeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/rn/g, "m")
    .replace(/vv/g, "w")
    .replace(/0/g, "o")
    .replace(/1/g, "l")
    .replace(/3/g, "e")
    .replace(/4/g, "a")
    .replace(/5/g, "s")
    .replace(/7/g, "t")
    .replace(/8/g, "b")
    .replace(/[^a-z]/g, "");
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 99;
  const m = a.length;
  const n = b.length;
  const dp = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) dp[j] = j;

  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const temp = dp[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n]!;
}

function isOfficialBrandHost(
  hostname: string,
  officialDomains: readonly string[],
): boolean {
  return officialDomains.some(
    (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
  );
}

/**
 * Runs cheap, synchronous heuristic safety checks before any external API call.
 * Flags suspicious destinations with human-readable machine codes stored in
 * `audit_log` so they can be served via the warning interstitial or reviewed.
 */
export function runHeuristicChecks(rawUrl: string): HeuristicResult {
  const reasons: string[] = [];

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { verdict: "safe", reasons: [] };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  const labels = hostname.split(".").filter(Boolean);
  const tld = labels[labels.length - 1] ?? "";
  const hasPunycode = labels.some((label) => label.startsWith("xn--"));

  // 1. Punycode / IDN homograph check
  if (hasPunycode) {
    reasons.push("heuristic:punycode_homograph");
  }

  // 2. Brand lookalike check (substring, leetspeak, or edit-distance <= 1)
  const hostWithoutTld = labels.slice(0, -1).join(".");
  const normalizedHostCompact = normalizeLookalikeText(hostWithoutTld);
  const normalizedLabels = labels
    .slice(0, -1)
    .map((l) => normalizeLookalikeText(l));

  for (const brand of PROTECTED_BRANDS) {
    if (isOfficialBrandHost(hostname, brand.officialDomains)) {
      continue;
    }

    let matched = false;
    for (const token of brand.tokens) {
      if (token.length < 4) continue;
      if (normalizedHostCompact.includes(token)) {
        matched = true;
        break;
      }
      for (const lbl of normalizedLabels) {
        if (
          lbl.length >= 5 &&
          token.length >= 5 &&
          Math.abs(lbl.length - token.length) <= 1 &&
          levenshteinDistance(lbl, token) <= 1
        ) {
          matched = true;
          break;
        }
      }
      if (matched) break;
    }

    if (matched) {
      reasons.push(`heuristic:brand_impersonation:${brand.name}`);
      break;
    }
  }

  // 3. Excessive subdomains (e.g. login.verify.secure.account.evil.com)
  if (labels.length > MAX_SAFE_SUBDOMAIN_LABELS) {
    reasons.push("heuristic:excessive_subdomains");
  }

  // 4. Suspicious TLD
  if (SUSPICIOUS_TLDS.has(tld)) {
    reasons.push(`heuristic:suspicious_tld:.${tld}`);
  }

  // 5. Chained URL shortener (host or embedded inside query params)
  if (
    CHAINED_SHORTENER_HOSTS.has(hostname) ||
    labels
      .map((_, i) => labels.slice(i).join("."))
      .some((candidate) => CHAINED_SHORTENER_HOSTS.has(candidate))
  ) {
    reasons.push("heuristic:chained_shortener");
  }

  // 6. Direct executable download extension
  const lowerPath = parsed.pathname.toLowerCase();
  const matchedExt = EXECUTABLE_EXTENSIONS.find((ext) =>
    lowerPath.endsWith(ext),
  );
  if (matchedExt) {
    reasons.push(`heuristic:executable_download:${matchedExt}`);
  }

  // 7. Long encoded redirect parameters or nested shorteners in query params
  for (const [rawKey, rawVal] of parsed.searchParams.entries()) {
    const key = rawKey.toLowerCase();
    const valLower = rawVal.toLowerCase();

    const looksLikeEncodedUrl =
      valLower.includes("http://") ||
      valLower.includes("https://") ||
      valLower.includes("http%3a") ||
      valLower.includes("https%3a") ||
      /^[a-z0-9+/=_-]{100,}$/i.test(rawVal);

    if (
      (REDIRECT_PARAM_KEYS.has(key) &&
        rawVal.length >= LONG_ENCODED_PARAM_LENGTH) ||
      (rawVal.length >= LONG_ENCODED_PARAM_LENGTH && looksLikeEncodedUrl)
    ) {
      reasons.push(`heuristic:long_encoded_redirect_param:${key}`);
      break;
    }

    if (
      looksLikeEncodedUrl &&
      [...CHAINED_SHORTENER_HOSTS].some((shortHost) =>
        valLower.includes(shortHost),
      )
    ) {
      reasons.push("heuristic:chained_shortener_param");
      break;
    }
  }

  const deduped = [...new Set(reasons)];
  return {
    verdict: deduped.length > 0 ? "flagged" : "safe",
    reasons: deduped,
  };
}

