import type { Metadata } from "next";
import Link from "next/link";
import { InterstitialShell } from "@/components/interstitial-shell";
import { UnlockLinkForm } from "@/components/unlock-link-form";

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
      description={`Link "${code}" is password-protected. Enter the password below to unlock access.`}
    >
      <UnlockLinkForm code={code} />
      <div className="mt-4">
        <Link
          href="/"
          className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Back to SJr Short
        </Link>
      </div>
    </InterstitialShell>
  );
}
