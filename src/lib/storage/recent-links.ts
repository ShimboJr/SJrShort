export const RECENT_LINKS_STORAGE_KEY = "sjr_short_recent_links_v1";
export const CLAIM_BANNER_DISMISSED_KEY = "sjr_short_claim_banner_dismissed_v1";
export const MAX_RECENT_LINKS = 20;

export interface RecentLinkItem {
  code: string;
  shortUrl: string;
  longUrl: string;
  createdAt: string;
  manageToken?: string;
}

function isValidRecentLink(value: unknown): value is RecentLinkItem {
  if (typeof value !== "object" || value === null) return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.code === "string" &&
    typeof obj.shortUrl === "string" &&
    typeof obj.longUrl === "string" &&
    typeof obj.createdAt === "string" &&
    (obj.manageToken === undefined || typeof obj.manageToken === "string")
  );
}

export function loadRecentLinks(): RecentLinkItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_LINKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidRecentLink).slice(0, MAX_RECENT_LINKS);
  } catch {
    return [];
  }
}

export function saveRecentLinks(items: RecentLinkItem[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      RECENT_LINKS_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_RECENT_LINKS)),
    );
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function addRecentLink(item: RecentLinkItem): RecentLinkItem[] {
  const existing = loadRecentLinks().filter((entry) => entry.code !== item.code);
  const next = [item, ...existing].slice(0, MAX_RECENT_LINKS);
  saveRecentLinks(next);
  return next;
}

export function clearRecentLinks(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(RECENT_LINKS_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function isClaimBannerDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(CLAIM_BANNER_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function dismissClaimBanner(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CLAIM_BANNER_DISMISSED_KEY, "1");
  } catch {
    // Ignore storage errors.
  }
}

export function formatRelativeTime(
  isoDate: string,
  nowMs: number = Date.now(),
): string {
  const ts = Date.parse(isoDate);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

