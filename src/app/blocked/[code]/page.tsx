import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { InterstitialShell } from "@/components/interstitial-shell";
import { ALIAS_REGEX } from "@/lib/config";
import { db, links } from "@/lib/db";

export const metadata: Metadata = {
  title: "Unsafe link blocked",
  robots: { index: false, follow: false },
};

interface BlockedPageProps {
  params: Promise<{ code: string }>;
}

export default async function BlockedLinkPage({ params }: BlockedPageProps) {
  const { code } = await params;

  let safetyStatus: "unknown" | "safe" | "flagged" | "malicious" = "malicious";
  let destinationUrl: string | null = null;

  if (ALIAS_REGEX.test(code)) {
    const rows = await db
      .select({
        longUrl: links.longUrl,
        safetyStatus: links.safetyStatus,
      })
      .from(links)
      .where(eq(links.code, code))
      .limit(1);

    if (rows[0]) {
      safetyStatus = rows[0].safetyStatus;
      destinationUrl = rows[0].longUrl;
    }
  }

  // Only "flagged" links may display the grey "Continue anyway" escape hatch.
  // "malicious" links NEVER show a bypass link.
  const allowContinueAnyway =
    safetyStatus === "flagged" && Boolean(destinationUrl);

  return (
    <InterstitialShell
      variant="blocked"
      eyebrow="Safety warning"
      title="This link was flagged as unsafe"
      description={
        safetyStatus === "malicious"
          ? "SJR Short has permanently blocked this destination because it was identified as malicious (phishing, malware, or severe abuse)."
          : "This destination has been flagged for review and may lead to deceptive or unwanted content. We recommend returning to safety."
      }
    >
      <div className="rounded-[8px] border border-destructive/30 bg-destructive/10 px-4 py-3 text-left text-xs text-destructive">
        Short code: <code className="font-mono font-semibold">{code}</code>
      </div>

      <div className="mt-6 flex flex-col items-center gap-3">
        <Link
          href="/"
          className="inline-flex h-11 w-full items-center justify-center rounded-[8px] bg-destructive px-5 text-sm font-semibold text-destructive-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-auto"
        >
          Go back
        </Link>

        {allowContinueAnyway && destinationUrl ? (
          <a
            href={destinationUrl}
            rel="noopener noreferrer nofollow"
            data-testid="blocked-continue-anyway"
            className="inline-flex min-h-10 items-center text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            Continue anyway (not recommended)
          </a>
        ) : null}
      </div>
    </InterstitialShell>
  );
}
