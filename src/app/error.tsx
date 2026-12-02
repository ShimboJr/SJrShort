"use client";

import { InterstitialShell } from "@/components/interstitial-shell";
import { Button } from "@/components/ui/button";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <InterstitialShell
      variant="500"
      eyebrow="Error 500"
      title="Something went wrong"
      description="An unexpected error occurred while processing your request. Please try again in a moment."
    >
      <div className="flex justify-center gap-3">
        <Button
          type="button"
          onClick={reset}
          className="h-11 rounded-[8px] bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
        >
          Try again
        </Button>
      </div>
    </InterstitialShell>
  );
}

