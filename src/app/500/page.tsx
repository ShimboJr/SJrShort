import type { Metadata } from "next";
import Link from "next/link";
import { InterstitialShell } from "@/components/interstitial-shell";

export const metadata: Metadata = {
  title: "500 — Server error",
  robots: { index: false, follow: false },
};

export default function ServerErrorPage() {
  return (
    <InterstitialShell
      variant="500"
      eyebrow="Error 500"
      title="Something went wrong on our end"
      description="Our servers encountered an unexpected error. Please try again shortly or check our system status."
    >
      <div className="flex flex-col justify-center gap-3 sm:flex-row">
        <Link
          href="/"
          className="inline-flex h-11 items-center justify-center rounded-[8px] bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          Back to home
        </Link>
        <Link
          href="/api/health"
          className="inline-flex h-11 items-center justify-center rounded-[8px] border border-border bg-card px-5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
        >
          System status
        </Link>
      </div>
    </InterstitialShell>
  );
}

