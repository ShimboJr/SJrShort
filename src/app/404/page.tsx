import type { Metadata } from "next";
import Link from "next/link";
import { InterstitialShell } from "@/components/interstitial-shell";

export const metadata: Metadata = {
  title: "404 — Not found",
  robots: { index: false, follow: false },
};

export default function Custom404Page() {
  return (
    <InterstitialShell
      variant="404"
      eyebrow="Error 404"
      title="Link or page not found"
      description="The short link or page you requested doesn't exist or may have been removed."
    >
      <Link
        href="/"
        className="inline-flex h-11 items-center justify-center rounded-[8px] bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
      >
        Back to home
      </Link>
    </InterstitialShell>
  );
}

