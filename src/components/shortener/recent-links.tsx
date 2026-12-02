"use client";

import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
  QrCode,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  formatRelativeTime,
  type RecentLinkItem,
} from "@/lib/storage/recent-links";

interface RecentLinksProps {
  items: RecentLinkItem[];
  isSignedIn: boolean;
  claiming: boolean;
  bannerDismissed: boolean;
  onDismissBanner: () => void;
  onClaimLinks: () => void;
  onDeleteLink: (item: RecentLinkItem) => void;
  onClearAll: () => void;
  onOpenQr: (item: RecentLinkItem) => void;
}

export function RecentLinks({
  items,
  isSignedIn,
  claiming,
  bannerDismissed,
  onDismissBanner,
  onClaimLinks,
  onDeleteLink,
  onClearAll,
  onOpenQr,
}: RecentLinksProps) {
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState("");

  if (items.length === 0) {
    return null;
  }

  const claimableCount = items.filter((item) => Boolean(item.manageToken)).length;

  async function handleCopy(item: RecentLinkItem) {
    try {
      await navigator.clipboard.writeText(item.shortUrl);
      setCopiedCode(item.code);
      setLiveStatus(`Copied ${item.shortUrl} to clipboard.`);
      toast.success("Short link copied");
      window.setTimeout(() => {
        setCopiedCode((prev) => (prev === item.code ? null : prev));
      }, 2000);
    } catch {
      toast.error("Could not copy link");
    }
  }

  return (
    <section
      aria-labelledby="recent-links-heading"
      className="mx-auto mt-8 w-full max-w-[760px]"
    >
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      {/* Dismissible claim banner */}
      {!bannerDismissed && claimableCount > 0 ? (
        <div className="mb-4 flex flex-col gap-3 rounded-[12px] border border-primary/25 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-primary/15 text-primary">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <p className="text-sm leading-snug text-foreground">
              Sign in with Google to keep these links forever and see clicks.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {isSignedIn ? (
              <Button
                type="button"
                size="sm"
                disabled={claiming}
                onClick={onClaimLinks}
                className="h-10 gap-2 rounded-[8px] bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
              >
                {claiming ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : null}
                <span>
                  {claiming ? "Claiming..." : `Claim my links (${claimableCount})`}
                </span>
              </Button>
            ) : (
              <Link
                href={`/signin?callbackUrl=${encodeURIComponent("/?claim=1")}`}
                className="inline-flex h-10 items-center justify-center rounded-[8px] bg-primary px-3.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Claim my links
              </Link>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onDismissBanner}
              aria-label="Dismiss sign-in banner"
              className="h-10 w-10 rounded-[8px] text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : null}

      {/* Header row */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2
          id="recent-links-heading"
          className="text-sm font-semibold text-foreground"
        >
          Recent links ({items.length})
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onClearAll}
          className="h-9 rounded-[8px] px-2.5 text-xs text-muted-foreground hover:text-destructive"
        >
          Clear all
        </Button>
      </div>

      {/* Link cards list */}
      <ul className="space-y-2.5" data-testid="recent-links-list">
        {items.map((item) => {
          const isCopied = copiedCode === item.code;
          return (
            <li
              key={item.code}
              className="flex flex-col gap-3 rounded-[12px] border border-border bg-card p-4 shadow-2xs sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <a
                    href={item.shortUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="break-all font-mono text-sm font-semibold text-primary hover:underline"
                  >
                    {item.shortUrl}
                  </a>
                  <span className="text-xs text-muted-foreground">
                    {formatRelativeTime(item.createdAt)}
                  </span>
                </div>
                <p
                  className="mt-1 truncate text-xs text-muted-foreground"
                  title={item.longUrl}
                >
                  {item.longUrl}
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleCopy(item)}
                  aria-label={`Copy ${item.shortUrl}`}
                  className="h-11 gap-1.5 rounded-[8px] border-border px-3 text-xs font-medium"
                >
                  {isCopied ? (
                    <>
                      <Check
                        className="h-3.5 w-3.5 text-success"
                        aria-hidden="true"
                      />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => onOpenQr(item)}
                  aria-label={`QR code for ${item.code}`}
                  className="h-11 w-11 rounded-[8px] border-border"
                >
                  <QrCode className="h-4 w-4" aria-hidden="true" />
                </Button>

                <Link
                  href={`/${item.code}+`}
                  aria-label={`Preview ${item.code}`}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-[8px] border border-border bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </Link>

                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => onDeleteLink(item)}
                  aria-label={`Delete ${item.code}`}
                  className="h-11 w-11 rounded-[8px] border-border text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

