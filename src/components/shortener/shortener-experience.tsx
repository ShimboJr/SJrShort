"use client";

import {
  Check,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Lock,
  QrCode,
  RotateCcw,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  addRecentLink,
  clearRecentLinks,
  dismissClaimBanner,
  isClaimBannerDismissed,
  loadRecentLinks,
  saveRecentLinks,
  type RecentLinkItem,
} from "@/lib/storage/recent-links";
import { QrModal } from "./qr-modal";
import { RecentLinks } from "./recent-links";
import { ShareButton } from "./share-button";
import { TurnstileWidget } from "./turnstile-widget";

interface CreateLinkResponse {
  id: number;
  code: string;
  shortUrl: string;
  longUrl: string;
  createdAt: string;
  manageToken?: string;
}

interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
  };
}

const DELETE_UNDO_WINDOW_MS = 1800;

export function ShortenerExperience() {
  const [urlInput, setUrlInput] = useState("");
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [turnstileActive, setTurnstileActive] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [turnstileResetCounter, setTurnstileResetCounter] = useState(0);
  const [retryCountdown, setRetryCountdown] = useState(0);

  const [result, setResult] = useState<RecentLinkItem | null>(null);
  const [copiedResult, setCopiedResult] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  const [recentLinks, setRecentLinks] = useState<RecentLinkItem[]>([]);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [isSignedIn, setIsSignedIn] = useState(false);
  const [claiming, setClaiming] = useState(false);

  const [qrTarget, setQrTarget] = useState<{
    code: string;
    shortUrl: string;
  } | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingDeleteTimersRef = useRef<Map<string, number>>(new Map());
  const autoClaimTriggeredRef = useRef(false);
  const turnstileTokenRef = useRef("");
  const turnstileWaitersRef = useRef<Array<(token: string) => void>>([]);

  const handleTurnstileToken = useCallback((token: string) => {
    turnstileTokenRef.current = token;
    setTurnstileToken(token);
    if (token) {
      setTurnstileError(null);
      const waiters = turnstileWaitersRef.current.splice(0);
      for (const resolve of waiters) {
        resolve(token);
      }
    }
  }, []);

  const handleTurnstileError = useCallback((errorCode?: string) => {
    setTurnstileError(errorCode ?? "VERIFICATION_ERROR");
    const waiters = turnstileWaitersRef.current.splice(0);
    for (const resolve of waiters) {
      resolve("");
    }
  }, []);

  const waitForTurnstileToken = useCallback(
    (timeoutMs = 8000): Promise<string> => {
      if (turnstileTokenRef.current) {
        return Promise.resolve(turnstileTokenRef.current);
      }
      return new Promise((resolve) => {
        const timer = window.setTimeout(() => {
          turnstileWaitersRef.current = turnstileWaitersRef.current.filter(
            (fn) => fn !== wrapped,
          );
          resolve(turnstileTokenRef.current);
        }, timeoutMs);

        const wrapped = (token: string) => {
          window.clearTimeout(timer);
          resolve(token);
        };
        turnstileWaitersRef.current.push(wrapped);
      });
    },
    [],
  );

  // Hydrate client-only recent links & banner dismissal asynchronously to avoid
  // synchronous setState inside effect and keep SSR HTML hydration clean.
  useEffect(() => {
    const frameId = window.requestAnimationFrame(() => {
      setRecentLinks(loadRecentLinks());
      setBannerDismissed(isClaimBannerDismissed());
    });
    return () => window.cancelAnimationFrame(frameId);
  }, []);

  // Countdown timer for 429 Retry-After
  useEffect(() => {
    if (retryCountdown <= 0) return;
    const timer = window.setInterval(() => {
      setRetryCountdown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryCountdown]);

  const handleClaimLinks = useCallback(async () => {
    const stored = loadRecentLinks();
    const claimable = stored.filter(
      (item): item is RecentLinkItem & { manageToken: string } =>
        Boolean(item.manageToken),
    );
    if (claimable.length === 0) return;

    setClaiming(true);
    try {
      const res = await fetch("/api/v1/links/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: claimable.map((item) => ({
            code: item.code,
            manageToken: item.manageToken,
          })),
        }),
      });

      if (!res.ok) {
        toast.error("Could not claim links. Please try again.");
        return;
      }

      const data = (await res.json()) as {
        results: Array<{ code: string; status: string }>;
      };

      const claimedCodes = new Set(
        data.results
          .filter((r) => r.status === "claimed" || r.status === "already_owned")
          .map((r) => r.code),
      );
      const claimedCount = data.results.filter(
        (r) => r.status === "claimed",
      ).length;

      const remaining = loadRecentLinks().filter(
        (item) => !claimedCodes.has(item.code),
      );
      saveRecentLinks(remaining);
      setRecentLinks(remaining);

      if (claimedCount > 0) {
        toast.success(
          `Claimed ${claimedCount} ${claimedCount === 1 ? "link" : "links"} to your account.`,
        );
      } else {
        toast.info("No unclaimed links remained to transfer.");
      }
    } catch {
      toast.error("Network error while claiming links.");
    } finally {
      setClaiming(false);
    }
  }, []);

  // Check session + trigger automatic claim when returning from `/signin?callbackUrl=/?claim=1`
  useEffect(() => {
    let active = true;
    fetch("/api/auth/session", { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { user?: { id?: string } } | null) => {
        if (!active) return;
        const signedIn = Boolean(data?.user?.id);
        setIsSignedIn(signedIn);

        if (signedIn && !autoClaimTriggeredRef.current) {
          const params = new URLSearchParams(window.location.search);
          if (params.get("claim") === "1") {
            autoClaimTriggeredRef.current = true;
            void handleClaimLinks();
            params.delete("claim");
            const cleanSearch = params.toString();
            const cleanUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ""}`;
            window.history.replaceState({}, "", cleanUrl);
          }
        }
      })
      .catch(() => {
        // Ignore session fetch error.
      });

    return () => {
      active = false;
    };
  }, [handleClaimLinks]);

  function validateQuickClientInput(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) {
      return "Please paste a URL to shorten.";
    }
    if (trimmed.length > 2048) {
      return "URL must be at most 2,048 characters.";
    }
    if (/^(javascript|data|file|ftp|vbscript|mailto):/i.test(trimmed)) {
      return "Only http and https URLs are supported.";
    }
    if (/\s/.test(trimmed)) {
      return "URL cannot contain spaces.";
    }
    return null;
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting || retryCountdown > 0) return;

    setTurnstileActive(true);
    const trimmed = urlInput.trim();
    setUrlInput(trimmed);

    const quickError = validateQuickClientInput(trimmed);
    if (quickError) {
      setInlineError(quickError);
      setLiveAnnouncement(quickError);
      return;
    }

    setInlineError(null);
    setSubmitting(true);

    try {
      let effectiveToken =
        turnstileTokenRef.current ||
        turnstileToken ||
        (process.env.NODE_ENV !== "production" ? "dev-bypass" : "");

      // Anonymous visitors in production: wait for Turnstile to finish solving
      // instead of firing an empty token if the user clicked Shorten quickly.
      if (!isSignedIn && !effectiveToken && !turnstileError) {
        effectiveToken = await waitForTurnstileToken(8000);
      }

      if (!isSignedIn && !effectiveToken) {
        const msg =
          turnstileError === "MISSING_SITE_KEY"
            ? "Security verification is not configured on this deployment."
            : "Please complete the human verification check below (or disable content blockers) and try again.";
        setInlineError(msg);
        setLiveAnnouncement(msg);
        return;
      }

      const res = await fetch("/api/v1/links", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url: trimmed,
          ...(effectiveToken ? { turnstileToken: effectiveToken } : {}),
        }),
      });

      if (res.status === 429) {
        const retryHeader = Number(res.headers.get("Retry-After") ?? "60");
        const seconds =
          Number.isFinite(retryHeader) && retryHeader > 0
            ? Math.ceil(retryHeader)
            : 60;
        setRetryCountdown(seconds);
        const msg = `Too many requests. Please wait ${seconds}s before trying again.`;
        setInlineError(msg);
        setLiveAnnouncement(msg);
        toast.error(msg);
        return;
      }

      const payload = (await res.json()) as CreateLinkResponse & ApiErrorPayload;

      if (!res.ok) {
        const errMessage =
          payload.error?.message ?? "Could not shorten this URL. Please try again.";
        if (res.status >= 500) {
          toast.error(errMessage);
        } else {
          setInlineError(errMessage);
          setLiveAnnouncement(errMessage);
        }
        return;
      }

      const created: RecentLinkItem = {
        code: payload.code,
        shortUrl: payload.shortUrl,
        longUrl: payload.longUrl,
        createdAt: payload.createdAt,
        ...(payload.manageToken ? { manageToken: payload.manageToken } : {}),
      };

      setResult(created);
      setCopiedResult(false);
      setRecentLinks(addRecentLink(created));
      setLiveAnnouncement(`Short link created: ${created.shortUrl}`);
      turnstileTokenRef.current = "";
      setTurnstileToken("");
      setTurnstileResetCounter((c) => c + 1);
    } catch {
      const msg = "Network error. Please check your connection and try again.";
      toast.error(msg);
      setInlineError(msg);
      setLiveAnnouncement(msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyResult() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.shortUrl);
      setCopiedResult(true);
      setLiveAnnouncement(`Copied ${result.shortUrl} to clipboard.`);
      window.setTimeout(() => {
        setCopiedResult(false);
      }, 2000);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }

  function handleShortenAnother() {
    setResult(null);
    setUrlInput("");
    setInlineError(null);
    setCopiedResult(false);
    window.setTimeout(() => {
      inputRef.current?.focus();
    }, 50);
  }

  function handleDeleteRecent(item: RecentLinkItem) {
    const previousIndex = recentLinks.findIndex((x) => x.code === item.code);
    const updated = recentLinks.filter((x) => x.code !== item.code);
    setRecentLinks(updated);
    saveRecentLinks(updated);
    if (result?.code === item.code) {
      setResult(null);
    }

    const commitDelete = async () => {
      pendingDeleteTimersRef.current.delete(item.code);
      if (!item.manageToken) return;
      try {
        const res = await fetch(`/api/v1/links/${encodeURIComponent(item.code)}`, {
          method: "DELETE",
          headers: {
            "x-manage-token": item.manageToken,
          },
        });
        if (!res.ok && res.status !== 404) {
          toast.error("Failed to delete link from server.");
        }
      } catch {
        toast.error("Network error while deleting link.");
      }
    };

    const timerId = window.setTimeout(() => {
      void commitDelete();
    }, DELETE_UNDO_WINDOW_MS);
    pendingDeleteTimersRef.current.set(item.code, timerId);

    toast("Link deleted", {
      description: item.shortUrl,
      duration: DELETE_UNDO_WINDOW_MS + 1000,
      action: {
        label: "Undo",
        onClick: () => {
          const activeTimer = pendingDeleteTimersRef.current.get(item.code);
          if (activeTimer !== undefined) {
            window.clearTimeout(activeTimer);
            pendingDeleteTimersRef.current.delete(item.code);
            setRecentLinks((current) => {
              if (current.some((x) => x.code === item.code)) return current;
              const restored = [...current];
              const insertAt =
                previousIndex >= 0 && previousIndex <= restored.length
                  ? previousIndex
                  : 0;
              restored.splice(insertAt, 0, item);
              saveRecentLinks(restored);
              return restored;
            });
            toast.success("Deletion undone");
          }
        },
      },
    });
  }

  function handleClearAll() {
    for (const timerId of pendingDeleteTimersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    pendingDeleteTimersRef.current.clear();
    clearRecentLinks();
    setRecentLinks([]);
    toast("Cleared recent links from this browser");
  }

  function handleDismissBanner() {
    dismissClaimBanner();
    setBannerDismissed(true);
  }

  return (
    <div className="w-full">
      {/* Screen-reader live region for copy / error / creation announcements */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* Main Shortener / Result Card */}
      <div className="mx-auto w-full max-w-[760px] rounded-[12px] border border-border bg-card p-5 shadow-md transition-all duration-200 sm:p-6">
        {result ? (
          <div
            data-testid="shortener-result-card"
            className="animate-in fade-in-0 slide-in-from-bottom-1 duration-200"
          >
            <p className="text-xs font-medium tracking-wide text-success uppercase">
              Your short link is ready
            </p>
            <div className="mt-2">
              <a
                href={result.shortUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="short-url-output"
                className="break-all font-mono text-[22px] leading-snug font-bold tracking-tight text-foreground underline-offset-4 hover:text-primary hover:underline sm:text-[28px]"
              >
                {result.shortUrl}
              </a>
            </div>

            {/* Action buttons */}
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <Button
                type="button"
                onClick={() => void handleCopyResult()}
                data-testid="copy-short-url-btn"
                className="h-11 min-w-[116px] gap-2 rounded-[8px] bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
              >
                {copiedResult ? (
                  <>
                    <Check className="h-4 w-4" aria-hidden="true" />
                    <span>Copied ✓</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setQrTarget({ code: result.code, shortUrl: result.shortUrl })
                }
                data-testid="open-qr-btn"
                className="h-11 gap-2 rounded-[8px] border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-muted"
              >
                <QrCode className="h-4 w-4" aria-hidden="true" />
                <span>QR code</span>
              </Button>

              <ShareButton shortUrl={result.shortUrl} />

              <Link
                href={`/${result.code}+`}
                data-testid="preview-link-btn"
                className="inline-flex h-11 items-center gap-2 rounded-[8px] border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                <span>Preview</span>
              </Link>
            </div>

            {/* Destination + Shorten another */}
            <div className="mt-5 flex flex-col items-start justify-between gap-2 border-t border-border pt-4 text-sm sm:flex-row sm:items-center">
              <p
                className="min-w-0 flex-1 truncate text-muted-foreground"
                title={result.longUrl}
              >
                <span className="font-medium text-foreground">Original:</span>{" "}
                {result.longUrl}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleShortenAnother}
                className="h-10 shrink-0 gap-1.5 rounded-[8px] px-3 text-sm font-medium text-primary hover:bg-primary/10 hover:text-primary"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Shorten another</span>
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} noValidate>
            <label htmlFor="shorten-url-input" className="sr-only">
              Long URL to shorten
            </label>
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="relative flex-1">
                <Link2
                  className="pointer-events-none absolute top-1/2 left-3.5 h-5 w-5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  ref={inputRef}
                  id="shorten-url-input"
                  name="url"
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  value={urlInput}
                  onFocus={() => setTurnstileActive(true)}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    if (inlineError) setInlineError(null);
                  }}
                  onPaste={(e) => {
                    const pasted = e.clipboardData.getData("text");
                    if (pasted) {
                      e.preventDefault();
                      setTurnstileActive(true);
                      setUrlInput(pasted.trim());
                      if (inlineError) setInlineError(null);
                    }
                  }}
                  placeholder="Paste your long link here…"
                  aria-invalid={Boolean(inlineError)}
                  aria-describedby={
                    inlineError ? "shorten-url-error" : "shorten-url-helpers"
                  }
                  className="h-12 w-full rounded-[8px] border border-input bg-background pr-4 pl-11 text-base text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              <Button
                type="submit"
                disabled={submitting || retryCountdown > 0}
                className="h-12 shrink-0 gap-2 rounded-[8px] bg-primary px-6 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover disabled:opacity-60 sm:min-w-[132px]"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Shortening…</span>
                  </>
                ) : retryCountdown > 0 ? (
                  <span>Wait {retryCountdown}s</span>
                ) : (
                  <span>Shorten</span>
                )}
              </Button>
            </div>

            {/* Inline validation / rate-limit message */}
            <div
              id="shorten-url-error"
              role="alert"
              aria-live="polite"
              className={
                inlineError
                  ? "mt-2.5 text-left text-sm font-medium text-destructive"
                  : "sr-only"
              }
            >
              {retryCountdown > 0
                ? `Too many requests. Please wait ${retryCountdown}s before trying again.`
                : inlineError ?? ""}
            </div>

            {/* Helper line with locked teaser chips */}
            <div
              id="shorten-url-helpers"
              className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-muted-foreground"
            >
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Link
                      href="/signin"
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-xs font-medium text-slate-600 transition-colors hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-muted-foreground"
                    />
                  }
                >
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  <span>Custom back-half</span>
                </TooltipTrigger>
                <TooltipContent>Sign in to customise</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Link
                      href="/signin"
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-xs font-medium text-slate-600 transition-colors hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-muted-foreground"
                    />
                  }
                >
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  <span>Track clicks</span>
                </TooltipTrigger>
                <TooltipContent>Sign in to customise</TooltipContent>
              </Tooltip>
            </div>

            <TurnstileWidget
              active={turnstileActive}
              resetCounter={turnstileResetCounter}
              onToken={handleTurnstileToken}
              onError={handleTurnstileError}
            />
          </form>
        )}
      </div>

      {/* Recent links (client-side localStorage) */}
      <RecentLinks
        items={recentLinks}
        isSignedIn={isSignedIn}
        claiming={claiming}
        bannerDismissed={bannerDismissed}
        onDismissBanner={handleDismissBanner}
        onClaimLinks={() => void handleClaimLinks()}
        onDeleteLink={handleDeleteRecent}
        onClearAll={handleClearAll}
        onOpenQr={(item) =>
          setQrTarget({ code: item.code, shortUrl: item.shortUrl })
        }
      />

      {/* QR Code Modal */}
      <QrModal
        open={Boolean(qrTarget)}
        onOpenChange={(open) => {
          if (!open) setQrTarget(null);
        }}
        code={qrTarget?.code ?? ""}
        shortUrl={qrTarget?.shortUrl ?? ""}
      />
    </div>
  );
}

