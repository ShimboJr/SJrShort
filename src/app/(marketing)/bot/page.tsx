import { Bot, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { serverEnv } from "@/lib/env";

export const metadata: Metadata = {
  title: "SJRShortBot — Automated Link Title & Health Checker",
  description:
    "Information about SJRShortBot/1.0, how SJR Short fetches page titles and monitors broken destinations, and how to reach our team.",
};

export default function BotInfoPage() {
  const baseUrl = serverEnv.BASE_URL.replace(/\/+$/, "");
  const contact =
    serverEnv.ABUSE_CONTACT_EMAIL ??
    serverEnv.SECURITY_CONTACT_EMAIL ??
    "abuse@sjrshort.com";

  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
      <div className="flex items-center gap-3">
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-[12px] bg-primary/10 text-primary">
          <Bot className="h-6 w-6" aria-hidden="true" />
        </span>
        <div>
          <p className="font-mono text-xs font-medium text-primary">
            SJRShortBot/1.0
          </p>
          <h1
            className="font-bold tracking-tight text-foreground"
            style={{ fontSize: "clamp(1.75rem, 4vw, 2.5rem)" }}
          >
            About SJRShortBot
          </h1>
        </div>
      </div>

      <p className="mt-4 text-base leading-relaxed text-muted-foreground">
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-sm text-foreground">
          SJRShortBot/1.0 (+{baseUrl}/bot)
        </code>{" "}
        is the lightweight, non-crawling fetcher operated by SJR Short. It never
        spiders websites or follows page links — it only inspects specific URLs
        explicitly shortened by SJR Short users.
      </p>

      <div className="mt-8 space-y-6">
        <section className="rounded-[12px] border border-border bg-card p-6">
          <h2 className="text-base font-semibold text-foreground">
            What SJRShortBot fetches
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-muted-foreground">
            <li>
              <strong className="text-foreground">One-time page title prefill:</strong>{" "}
              When a signed-in user creates a short link without specifying a
              title, SJRShortBot performs a single{" "}
              <code className="font-mono text-xs">GET</code> request (3 s
              timeout, capped at 512 KB, stopping at{" "}
              <code className="font-mono text-xs">&lt;/head&gt;</code>) to read{" "}
              <code className="font-mono text-xs">og:title</code> or{" "}
              <code className="font-mono text-xs">&lt;title&gt;</code>.
            </li>
            <li>
              <strong className="text-foreground">Daily link health check:</strong>{" "}
              For active short links receiving clicks, SJRShortBot sends at most
              one <code className="font-mono text-xs">HEAD</code> request per
              day to notify the link owner if the destination starts returning{" "}
              <code className="font-mono text-xs">404</code> /{" "}
              <code className="font-mono text-xs">5xx</code> errors.
            </li>
          </ul>
        </section>

        <section className="rounded-[12px] border border-border bg-card p-6">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary" aria-hidden="true" />
            <h2 className="text-base font-semibold text-foreground">
              Safety &amp; network limits
            </h2>
          </div>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-muted-foreground">
            <li>Only <code className="font-mono text-xs">http</code> and <code className="font-mono text-xs">https</code> public hosts are ever contacted.</li>
            <li>Maximum 3 redirects followed; DNS is verified on every hop.</li>
            <li>Never executes JavaScript, stores cookies, or downloads media assets.</li>
          </ul>
        </section>

        <section className="rounded-[12px] border border-border bg-card p-6">
          <h2 className="text-base font-semibold text-foreground">
            Questions or opt-out
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            You may block the{" "}
            <code className="font-mono text-xs">SJRShortBot/1.0</code>{" "}
            User-Agent at your edge or web server at any time. To report abuse
            or contact our team, email{" "}
            <a
              href={`mailto:${contact}`}
              className="font-medium text-primary underline underline-offset-4"
            >
              {contact}
            </a>{" "}
            or use our{" "}
            <Link
              href="/report"
              className="font-medium text-primary underline underline-offset-4"
            >
              abuse report form
            </Link>
            .
          </p>
        </section>
      </div>
    </div>
  );
}

