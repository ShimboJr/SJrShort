import type { Metadata } from "next";
import Link from "next/link";
import { InterstitialShell } from "@/components/interstitial-shell";

export const metadata: Metadata = {
  title: "Link expired",
  robots: { index: false, follow: false },
};

export default function ExpiredLinkPage() {
  return (
    <InterstitialShell
      variant="expired"
      eyebrow="Link expired"
      title="This short link has expired"
      description="The link has passed its expiration date or reached its maximum number of clicks."
    >
      <div className="flex flex-col justify-center gap-3 sm:flex-row">
        <Link
          href="/"
          className="inline-flex h-11 items-center justify-center rounded-[8px] bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          Shorten a new link
        </Link>
      </div>
    </InterstitialShell>
  );
}
