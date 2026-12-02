import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "Terms governing use of the SJr Short URL shortening service.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  return (
    <article className="mx-auto w-full max-w-[1200px] px-4 py-12 sm:px-6 md:py-16 lg:px-8">
      <div className="mx-auto max-w-3xl">
        <h1
          className="font-bold tracking-tight text-foreground"
          style={{ fontSize: "clamp(1.75rem, 4vw, 2.5rem)" }}
        >
          Terms of Service
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Last updated: December 2026
        </p>

        <div className="mt-8 space-y-8 text-base leading-relaxed text-muted-foreground">
          <section>
            <h2 className="text-lg font-semibold text-foreground">
              1. Acceptance of Terms
            </h2>
            <p className="mt-2">
              By accessing or using SJr Short, creating short links, or calling
              our API, you agree to be bound by these Terms of Service and our{" "}
              <Link
                href="/acceptable-use"
                className="text-primary underline underline-offset-4"
              >
                Acceptable Use Policy
              </Link>
              . If you do not agree, do not use the service.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-foreground">
              2. Service Description
            </h2>
            <p className="mt-2">
              SJr Short provides public URL shortening, edge redirection, QR
              code generation, link previews, and optional Google-authenticated
              link management and analytics. We may update, rate-limit, or
              discontinue features at any time to maintain reliability and
              security.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-foreground">
              3. Accounts &amp; Responsibility
            </h2>
            <p className="mt-2">
              You are responsible for the destinations you shorten and for
              safeguarding your Google account and any anonymous manage tokens
              or API keys issued to you. We reserve the right to disable or
              block any short link or suspend any account that violates these
              Terms or poses a safety risk.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-foreground">
              4. Prohibited Conduct
            </h2>
            <p className="mt-2">
              You may not use SJr Short to distribute malware, conduct phishing,
              evade security controls, send spam, infringe intellectual
              property, or redirect to unlawful destinations. Repeated abuse may
              result in permanent domain blocking and account suspension.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-foreground">
              5. Disclaimer &amp; Limitation of Liability
            </h2>
            <p className="mt-2">
              SJr Short is provided &ldquo;as is&rdquo; and &ldquo;as
              available&rdquo; without warranties of any kind. We are not
              responsible for third-party content hosted at destination URLs,
              nor for any indirect, incidental, or consequential damages arising
              from use of the service.
            </p>
          </section>
        </div>
      </div>
    </article>
  );
}

