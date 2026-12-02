import {
  BarChart3,
  ClipboardPaste,
  Code2,
  QrCode,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Zap,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { ShortenerExperience } from "@/components/shortener/shortener-experience";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { getSiteBaseUrl } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Shorten links. Share anywhere.",
  description:
    "Shorten any long URL instantly — no account needed. Edge-speed redirects, downloadable QR codes, safe link previews, and privacy-first analytics.",
  alternates: {
    canonical: "/",
  },
};

const HOW_IT_WORKS_STEPS = [
  {
    step: "01",
    title: "Paste",
    description:
      "Drop any long http or https link into the box above. We validate and normalise it automatically.",
    icon: ClipboardPaste,
  },
  {
    step: "02",
    title: "Shorten",
    description:
      "Get a compact 7-character short URL in milliseconds, cached at the edge for instant global redirects.",
    icon: Sparkles,
  },
  {
    step: "03",
    title: "Share",
    description:
      "Copy with one tap, download a crisp PNG or SVG QR code, or share straight to WhatsApp, X, or email.",
    icon: Share2,
  },
] as const;

const FEATURES = [
  {
    title: "Lightning-fast redirects",
    description:
      "Served from global edge isolates and Redis hot cache so visitors reach your destination in milliseconds.",
    icon: Zap,
  },
  {
    title: "Instant QR codes",
    description:
      "Generate crisp vector SVG and high-resolution PNG QR codes for print, slides, and packaging in one click.",
    icon: QrCode,
  },
  {
    title: "Click analytics",
    description:
      "Cookie-less, privacy-friendly click totals, referrers, devices, and locations when you sign in.",
    icon: BarChart3,
  },
  {
    title: "Custom back-halves",
    description:
      "Create memorable, branded short slugs like /launch-2026 to boost trust and click-through rates.",
    icon: SlidersHorizontal,
  },
  {
    title: "Safe by design",
    description:
      "Every destination is validated against unsafe schemes, private networks, known abuse domains, and community reports.",
    icon: ShieldCheck,
  },
  {
    title: "Developer API",
    description:
      "Automate link creation, management, and reporting cleanly from scripts, CI pipelines, and backend services.",
    icon: Code2,
  },
] as const;

const FAQ_ITEMS = [
  {
    id: "is-it-free",
    question: "Is SJR Short free to use?",
    answer:
      "Yes. Anyone can shorten URLs, generate PNG/SVG QR codes, and preview destinations completely free without creating an account. Signing in with Google unlocks saved history, custom back-halves, and click analytics.",
  },
  {
    id: "do-links-expire",
    question: "Do short links expire?",
    answer:
      "Standard links do not expire unless you configure an expiration date or click limit, delete the link, or it is removed for violating our Acceptable Use Policy.",
  },
  {
    id: "can-i-edit",
    question: "Can I edit a link after creating it?",
    answer:
      "Links created while signed in (or anonymous links you claim into your Google account) can be managed, disabled, or deleted from your dashboard. Anonymous links cannot be edited without signing in and claiming them first.",
  },
  {
    id: "malicious-links",
    question: "How do you handle malicious or phishing links?",
    answer:
      "We block dangerous URI schemes, private/loopback addresses, redirect loops, and known abusive domains at creation time. Links flagged by safety checks or abuse reports are intercepted with a clear warning interstitial or blocked outright.",
  },
  {
    id: "privacy-tracking",
    question: "Do you track me or store personal IP addresses?",
    answer:
      "No. Redirect analytics are cookie-less and never store raw IP addresses. Unique visitor counts use a daily rotating, salted SHA-256 hash that cannot be reversed back to an individual visitor.",
  },
  {
    id: "delete-link",
    question: "Can I delete a link I created without an account?",
    answer:
      "Yes. Every anonymous link receives a one-time manage token saved locally in your browser's Recent links list. Click the delete icon next to any recent link to permanently remove it and purge its redirect cache.",
  },
  {
    id: "api-availability",
    question: "Is there a developer API?",
    answer:
      "Yes. Our JSON REST API lets you shorten and manage links programmatically. Visit the API documentation page for request examples and rate limits.",
  },
  {
    id: "report-abuse",
    question: "How do I report a suspicious or abusive link?",
    answer:
      "Add a '+' to the end of any SJR Short link to inspect its destination safely without redirecting, or submit the short code directly on our Report abuse page for rapid review.",
  },
] as const;

export default function HomePage() {
  const baseUrl = getSiteBaseUrl();

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "SJR Short",
    url: baseUrl,
    applicationCategory: "UtilitiesApplication",
    operatingSystem: "Any",
    description:
      "Public, high-throughput URL shortener with edge-speed redirects, QR codes, and privacy-first analytics.",
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      {/* 1–5. Hero + Shortener Card + Result Card + QR Modal + Recent Links */}
      <section className="relative overflow-hidden py-16 md:py-24">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[520px]"
          style={{
            background:
              "radial-gradient(60% 60% at 50% 15%, rgba(79, 70, 229, 0.08) 0%, rgba(79, 70, 229, 0) 100%)",
          }}
        />

        <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-3xl text-center">
            <h1
              className="font-extrabold tracking-tight text-foreground"
              style={{
                fontSize: "clamp(2rem, 5vw, 3.5rem)",
                lineHeight: 1.08,
                letterSpacing: "-0.03em",
              }}
            >
              Shorten links. Share anywhere.
              <span className="mt-1 block font-semibold text-primary">
                No account needed.
              </span>
            </h1>

            <p className="mx-auto mt-5 max-w-[640px] text-base leading-relaxed text-muted-foreground sm:text-lg">
              Turn unruly URLs into fast, trustworthy short links and crisp QR
              codes in seconds — backed by edge redirects and privacy-first
              safety checks.
            </p>
          </div>

          <div className="mt-10">
            <ShortenerExperience />
          </div>
        </div>
      </section>

      {/* 6. How it works */}
      <section
        id="how-it-works"
        aria-labelledby="how-it-works-heading"
        className="border-t border-border bg-card/50 py-16 md:py-20"
      >
        <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <h2
              id="how-it-works-heading"
              className="font-bold tracking-tight text-foreground"
              style={{ fontSize: "clamp(1.5rem, 3vw, 2.25rem)" }}
            >
              How it works
            </h2>
            <p className="mt-3 text-base text-muted-foreground">
              Three steps from long URL to share-ready link.
            </p>
          </div>

          <div className="mt-12 grid gap-6 md:grid-cols-3">
            {HOW_IT_WORKS_STEPS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.step}
                  className="rounded-[12px] border border-border bg-card p-6 shadow-2xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="flex h-11 w-11 items-center justify-center rounded-[10px] bg-primary/10 text-primary">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="font-mono text-xs font-semibold text-muted-foreground">
                      {item.step}
                    </span>
                  </div>
                  <h3 className="mt-5 text-lg font-semibold text-foreground">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    {item.description}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 7. Features grid */}
      <section
        id="features"
        aria-labelledby="features-heading"
        className="border-t border-border py-16 md:py-20"
      >
        <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <h2
              id="features-heading"
              className="font-bold tracking-tight text-foreground"
              style={{ fontSize: "clamp(1.5rem, 3vw, 2.25rem)" }}
            >
              Built for speed, clarity, and trust
            </h2>
            <p className="mt-3 text-base text-muted-foreground">
              Everything you need for everyday sharing and production-scale
              campaigns.
            </p>
          </div>

          <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <article
                  key={feature.title}
                  className="rounded-[12px] border border-border bg-card p-6 shadow-2xs transition-colors hover:border-primary/35"
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-[8px] bg-primary/10 text-primary">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 text-base font-semibold text-foreground">
                    {feature.title}
                  </h3>
                  <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-muted-foreground">
                    {feature.description}
                  </p>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* 8. FAQ */}
      <section
        id="faq"
        aria-labelledby="faq-heading"
        className="border-t border-border bg-card/50 py-16 md:py-20"
      >
        <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <h2
              id="faq-heading"
              className="font-bold tracking-tight text-foreground"
              style={{ fontSize: "clamp(1.5rem, 3vw, 2.25rem)" }}
            >
              Frequently asked questions
            </h2>
            <p className="mt-3 text-base text-muted-foreground">
              Straight answers on links, privacy, safety, and the API.
            </p>
          </div>

          <div className="mx-auto mt-10 max-w-3xl rounded-[12px] border border-border bg-card px-5 py-2 shadow-2xs sm:px-6">
            <Accordion>
              {FAQ_ITEMS.map((item) => (
                <AccordionItem key={item.id} value={item.id}>
                  <AccordionTrigger className="min-h-13 py-4 text-left text-base font-medium text-foreground">
                    {item.question}
                  </AccordionTrigger>
                  <AccordionContent className="pb-4 text-sm leading-relaxed text-muted-foreground">
                    {item.answer}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </div>
      </section>

      {/* 9. Final CTA band */}
      <section
        aria-labelledby="final-cta-heading"
        className="border-t border-border py-16 md:py-20"
      >
        <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 lg:px-8">
          <div className="rounded-[12px] border border-primary/20 bg-primary/5 px-6 py-12 text-center sm:px-12">
            <h2
              id="final-cta-heading"
              className="font-bold tracking-tight text-foreground"
              style={{ fontSize: "clamp(1.5rem, 3.2vw, 2.25rem)" }}
            >
              Ready to track clicks and customise your links?
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-base text-muted-foreground">
              Sign in with Google to save your link history, create custom
              aliases, and unlock analytics — or integrate directly with our
              REST API.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link
                href="/signin"
                className="inline-flex h-12 w-full items-center justify-center rounded-[8px] bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-auto"
              >
                Sign in with Google
              </Link>
              <Link
                href="/api-docs"
                className="inline-flex h-12 w-full items-center justify-center rounded-[8px] border border-border bg-card px-6 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-auto"
              >
                Read the API docs
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

