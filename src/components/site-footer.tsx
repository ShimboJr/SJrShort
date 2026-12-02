"use client";

import { Globe } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { BrandLogo } from "@/components/brand-logo";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  DEFAULT_LOCALE,
  getMessages,
  SUPPORTED_LOCALES,
  type LocaleCode,
} from "@/lib/i18n/messages";

const FOOTER_COLUMNS = [
  {
    key: "product",
    title: "Product",
    links: [
      { label: "URL Shortener", href: "/" },
      { label: "Features", href: "/#features" },
      { label: "How it works", href: "/#how-it-works" },
      { label: "FAQ", href: "/#faq" },
    ],
  },
  {
    key: "developers",
    title: "Developers",
    links: [
      { label: "API Documentation", href: "/api-docs" },
      { label: "System Status", href: "/api/health" },
      { label: "Sign in for API keys", href: "/signin" },
    ],
  },
  {
    key: "legal",
    title: "Legal",
    links: [
      { label: "Terms of Service", href: "/terms" },
      { label: "Privacy Policy", href: "/privacy" },
      { label: "Acceptable Use", href: "/acceptable-use" },
    ],
  },
  {
    key: "company",
    title: "Company",
    links: [
      { label: "Report Abuse", href: "/report" },
      { label: "Dashboard", href: "/dashboard" },
      { label: "Sign in", href: "/signin" },
    ],
  },
] as const;

export function SiteFooter() {
  const [locale, setLocale] = useState<LocaleCode>(DEFAULT_LOCALE);
  const messages = getMessages(locale);

  return (
    <footer className="border-t border-border bg-card text-foreground">
      <div className="mx-auto w-full max-w-[1200px] px-4 py-12 sm:px-6 lg:px-8">
        {/* Brand intro + Desktop 4-column grid */}
        <div className="mb-8">
          <BrandLogo />
          <p className="mt-2 max-w-sm text-sm text-muted-foreground">
            Fast, reliable URL shortening with edge-speed redirects, QR codes,
            and privacy-first analytics.
          </p>
        </div>

        <div className="hidden gap-8 md:grid md:grid-cols-4">
          {FOOTER_COLUMNS.map((col) => (
            <div key={col.key}>
              <h2 className="text-sm font-semibold text-foreground">
                {col.title}
              </h2>
              <ul className="mt-3 space-y-2">
                {col.links.map((item) => (
                  <li key={item.href + item.label}>
                    <Link
                      href={item.href}
                      className="inline-flex py-1 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {/* Mobile accordion */}
        <div className="md:hidden">
          <Accordion className="border-t border-border">
            {FOOTER_COLUMNS.map((col) => (
              <AccordionItem key={col.key} value={col.key}>
                <AccordionTrigger className="min-h-12 text-sm font-semibold text-foreground">
                  {col.title}
                </AccordionTrigger>
                <AccordionContent>
                  <ul className="space-y-1 pb-2">
                    {col.links.map((item) => (
                      <li key={item.href + item.label}>
                        <Link
                          href={item.href}
                          className="flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground"
                        >
                          {item.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>

        {/* Bottom row */}
        <div className="mt-10 flex flex-col items-start justify-between gap-4 border-t border-border pt-6 text-sm text-muted-foreground sm:flex-row sm:items-center">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <span>
              &copy; {new Date().getFullYear()} {messages.footer.copyright}
            </span>
            <Link
              href="/api/health"
              className="inline-flex items-center gap-2 text-muted-foreground transition-colors hover:text-foreground"
            >
              <span
                className="h-2 w-2 rounded-full bg-success"
                aria-hidden="true"
              />
              <span>{messages.footer.status}</span>
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <label htmlFor="footer-locale-select" className="sr-only">
              {messages.footer.languageLabel}
            </label>
            <select
              id="footer-locale-select"
              value={locale}
              onChange={(e) => setLocale(e.target.value as LocaleCode)}
              aria-label={messages.footer.languageLabel}
              className="h-10 rounded-[8px] border border-border bg-background px-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {SUPPORTED_LOCALES.map((loc) => (
                <option key={loc.code} value={loc.code}>
                  {loc.nativeLabel}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </footer>
  );
}

