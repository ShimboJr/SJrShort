import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Acceptable Use Policy",
  description:
    "Safety rules and prohibited content standards for links shortened on SJr Short.",
  alternates: { canonical: "/acceptable-use" },
};

export default function AcceptableUsePage() {
  return (
    <article className="mx-auto w-full max-w-[1200px] px-4 py-12 sm:px-6 md:py-16 lg:px-8">
      <div className="mx-auto max-w-3xl">
        <h1
          className="font-bold tracking-tight text-foreground"
          style={{ fontSize: "clamp(1.75rem, 4vw, 2.5rem)" }}
        >
          Acceptable Use Policy
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Last updated: December 2026
        </p>

        <div className="mt-8 space-y-8 text-base leading-relaxed text-muted-foreground">
          <section>
            <h2 className="text-lg font-semibold text-foreground">
              1. Prohibited Destinations
            </h2>
            <p className="mt-2">
              You may not shorten or distribute links pointing to destinations
              that involve:
            </p>
            <ul className="mt-2 list-disc space-y-2 pl-5">
              <li>Phishing, credential harvesting, or brand impersonation.</li>
              <li>
                Malware, ransomware, exploit kits, or unwanted software
                downloads.
              </li>
              <li>
                Unsolicited bulk messaging (spam), scam campaigns, or deceptive
                redirects.
              </li>
              <li>
                Illegal material, harassment, or infringement of copyright and
                trademark rights.
              </li>
              <li>
                Private network endpoints, loopback addresses, or chained URL
                shorteners designed to obfuscate destinations.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-foreground">
              2. Enforcement
            </h2>
            <p className="mt-2">
              We use automated validation, domain blocklists, and manual review
              to detect and stop abuse. Links found to violate this policy are
              disabled or permanently blocked immediately across our global edge
              cache, and associated accounts or destination domains may be
              suspended or blocked without prior notice.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-foreground">
              3. Reporting Violations
            </h2>
            <p className="mt-2">
              If you believe a short link violates this policy, please submit it
              through our{" "}
              <Link
                href="/report"
                className="text-primary underline underline-offset-4"
              >
                Report abuse
              </Link>{" "}
              page for rapid investigation.
            </p>
          </section>
        </div>
      </div>
    </article>
  );
}

