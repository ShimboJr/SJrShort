import type { Metadata } from "next";
import Link from "next/link";
import { InterstitialShell } from "@/components/interstitial-shell";

export const metadata: Metadata = {
  title: "429 — Too many requests",
  robots: { index: false, follow: false },
};

export default function RateLimitedPage() {
  return (
    <InterstitialShell
      variant="429"
      eyebrow="Error 429"
      title="Too many requests"
      description="You've reached our temporary rate limit. Please wait a minute and try again, or sign in with Google for higher limits."
    >
      <div className="flex flex-col justify-center gap-3 sm:flex-row">
        <Link
          href="/"
          className="inline-flex h-11 items-center justify-center rounded-[8px] bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          Back to home
        </Link>
        <Link
          href="/signin"
          className="inline-flex h-11 items-center justify-center rounded-[8px] border border-border bg-card px-5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
        >
          Sign in with Google
        </Link>
      </div>
    </InterstitialShell>
  );
}

