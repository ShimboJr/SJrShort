import type { Metadata } from "next";
import Link from "next/link";
import { InterstitialShell } from "@/components/interstitial-shell";

export const metadata: Metadata = {
  title: "Password required",
  robots: { index: false, follow: false },
};

interface UnlockPageProps {
  params: Promise<{ code: string }>;
}

export default async function UnlockLinkPage({ params }: UnlockPageProps) {
  const { code } = await params;

  return (
    <InterstitialShell
      variant="unlock"
      eyebrow="Protected link"
      title="Enter password to continue"
      description={`Link "${code}" is protected with a password. Password unlocking will be enabled in an upcoming release.`}
    >
      <form className="space-y-3 text-left">
        <div>
          <label
            htmlFor="unlock-password"
            className="block text-xs font-medium text-muted-foreground"
          >
            Link password
          </label>
          <input
            id="unlock-password"
            type="password"
            disabled
            placeholder="Password unlock coming soon"
            className="mt-1.5 h-11 w-full cursor-not-allowed rounded-[8px] border border-input bg-background px-3.5 text-sm opacity-65"
          />
        </div>
        <button
          type="button"
          disabled
          className="h-11 w-full cursor-not-allowed rounded-[8px] bg-primary text-sm font-semibold text-primary-foreground opacity-55"
        >
          Unlock link
        </button>
      </form>
      <div className="mt-4">
        <Link
          href="/"
          className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Back to SJR Short
        </Link>
      </div>
    </InterstitialShell>
  );
}
