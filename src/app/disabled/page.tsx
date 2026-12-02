import type { Metadata } from "next";
import Link from "next/link";
import { InterstitialShell } from "@/components/interstitial-shell";

export const metadata: Metadata = {
  title: "Link disabled",
  robots: { index: false, follow: false },
};

export default function DisabledLinkPage() {
  return (
    <InterstitialShell
      variant="disabled"
      eyebrow="Link unavailable"
      title="This short link is disabled"
      description="The owner of this link has paused or disabled redirection for now."
    >
      <div className="flex flex-col justify-center gap-3 sm:flex-row">
        <Link
          href="/"
          className="inline-flex h-11 items-center justify-center rounded-[8px] bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          Go to SJr Short
        </Link>
      </div>
    </InterstitialShell>
  );
}
