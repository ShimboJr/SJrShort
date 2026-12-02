import { eq } from "drizzle-orm";
import {
  AlertTriangle,
  Calendar,
  ExternalLink,
  Flag,
  Globe,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BrandLogo } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { ALIAS_REGEX } from "@/lib/config";
import { db, links } from "@/lib/db";
import { getSiteBaseUrl } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Link Preview",
  description: "Inspect a short link destination safely before visiting.",
  robots: {
    index: false,
    follow: false,
  },
};

interface PreviewPageProps {
  params: Promise<{ code: string }>;
}

function getSafetyBadge(
  safetyStatus: "unknown" | "safe" | "flagged" | "malicious",
) {
  switch (safetyStatus) {
    case "safe":
      return {
        label: "Safe",
        className: "border-success/30 bg-success/10 text-success",
        icon: ShieldCheck,
      };
    case "flagged":
      return {
        label: "Flagged",
        className: "border-warning/40 bg-warning/15 text-warning",
        icon: AlertTriangle,
      };
    case "malicious":
      return {
        label: "Malicious",
        className: "border-destructive/40 bg-destructive/15 text-destructive",
        icon: ShieldAlert,
      };
    default:
      return {
        label: "Unknown",
        className: "border-border bg-muted text-muted-foreground",
        icon: ShieldQuestion,
      };
  }
}

export default async function PreviewLinkPage({ params }: PreviewPageProps) {
  const { code } = await params;

  if (!ALIAS_REGEX.test(code)) {
    notFound();
  }

  const rows = await db
    .select({
      code: links.code,
      longUrl: links.longUrl,
      title: links.title,
      status: links.status,
      safetyStatus: links.safetyStatus,
      createdAt: links.createdAt,
    })
    .from(links)
    .where(eq(links.code, code))
    .limit(1);

  const link = rows[0];
  if (!link || link.status === "archived") {
    notFound();
  }

  const baseUrl = getSiteBaseUrl();
  const shortUrl = `${baseUrl}/${link.code}`;
  let domain = "";
  try {
    domain = new URL(link.longUrl).hostname;
  } catch {
    domain = "unknown";
  }

  const safety = getSafetyBadge(link.safetyStatus);
  const SafetyIcon = safety.icon;
  const canContinue =
    link.status === "active" && link.safetyStatus !== "malicious";
  const createdLabel = link.createdAt.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="h-16 border-b border-border bg-card/85 backdrop-blur-md">
        <div className="mx-auto flex h-full w-full max-w-[1200px] items-center justify-between px-4 sm:px-6 lg:px-8">
          <BrandLogo />
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1200px] flex-1 items-center justify-center px-4 py-12 sm:px-6 lg:px-8">
        <article className="w-full max-w-2xl rounded-[12px] border border-border bg-card p-6 shadow-xs sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
              Link Preview
            </p>
            <Badge
              variant="outline"
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${safety.className}`}
              data-testid="preview-safety-badge"
            >
              <SafetyIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{safety.label}</span>
            </Badge>
          </div>

          <h1 className="mt-3 break-all font-mono text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {shortUrl}
          </h1>

          {link.title ? (
            <p className="mt-1 text-sm text-muted-foreground">{link.title}</p>
          ) : null}

          <div className="mt-6 rounded-[8px] border border-border bg-background p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Destination URL
            </p>
            <a
              href={canContinue ? link.longUrl : undefined}
              rel="noopener noreferrer nofollow"
              className="mt-1.5 block break-all select-all font-mono text-sm text-foreground underline-offset-4 hover:text-primary hover:underline"
              data-testid="preview-destination-url"
            >
              {link.longUrl}
            </a>
          </div>

          <dl className="mt-5 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div className="flex items-center gap-2.5 rounded-[8px] border border-border bg-background/60 px-3.5 py-2.5">
              <Globe
                className="h-4 w-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Domain</dt>
                <dd className="truncate font-medium text-foreground">
                  {domain}
                </dd>
              </div>
            </div>
            <div className="flex items-center gap-2.5 rounded-[8px] border border-border bg-background/60 px-3.5 py-2.5">
              <Calendar
                className="h-4 w-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <div>
                <dt className="text-xs text-muted-foreground">Created</dt>
                <dd className="font-medium text-foreground">{createdLabel}</dd>
              </div>
            </div>
          </dl>

          {!canContinue ? (
            <div
              role="alert"
              className="mt-5 rounded-[8px] border border-destructive/40 bg-destructive/10 p-3.5 text-sm text-destructive"
            >
              This link is currently{" "}
              {link.safetyStatus === "malicious" ? "blocked as malicious" : link.status}{" "}
              and cannot be visited.
            </div>
          ) : null}

          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            {canContinue ? (
              <a
                href={link.longUrl}
                rel="noopener noreferrer nofollow"
                className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-[8px] bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span>Continue to destination</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            ) : null}
            <Link
              href={`/report?code=${encodeURIComponent(link.code)}`}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-[8px] border border-border bg-card px-5 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Flag className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <span>Report this link</span>
            </Link>
          </div>
        </article>
      </main>
    </div>
  );
}
