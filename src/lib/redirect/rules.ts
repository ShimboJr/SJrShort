import type { CachedLinkEntry } from "./types";

/**
 * Evaluates targeting / A-B redirect rules for a cached link entry.
 * Rule matching (geo, device, OS, language, A/B splits) is implemented in P09;
 * currently returns the entry's default destination URL.
 */
export function applyRules(entry: CachedLinkEntry, _request: Request): string {
  void _request;
  return entry.u;
}

