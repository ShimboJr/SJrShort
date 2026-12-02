import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How SJr Short handles link metadata, cookie-less click analytics, and Google account data.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <article className="mx-auto w-full max-w-[1200px] px-4 py-12 sm:px-6 md:py-16 lg:px-8">
      <div className="mx-auto max-w-3xl">
        <h1
          className="font-bold tracking-tight text-foreground"
          style={{ fontSize: "clamp(1.75rem, 4vw, 2.5rem)" }}
        >
          Privacy Policy
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Last updated: December 2026
        </p>

        <div className="mt-8 space-y-8 text-base leading-relaxed text-muted-foreground">
          <section>
            <h2 className="text-lg font-semibold text-foreground">
              1. Privacy-First Redirects
            </h2>
            <p className="mt-2">
              Redirect analytics on SJr Short are cookie-less. We do not set
              tracking cookies when visitors follow a short link, and we never
              store raw IP addresses in our database or logs. To estimate unique
              daily visitors, we compute a truncated SHA-256 hash using a daily
              rotating server salt that cannot be reversed to identify an
              individual.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-foreground">
              2. Information We Collect
            </h2>
            <ul className="mt-2 list-disc space-y-2 pl-5">
              <li>
                <strong className="text-foreground">Short link data:</strong>{" "}
                the destination URL, short code, creation timestamp, and
                optional title or configuration you provide.
              </li>
              <li>
                <strong className="text-foreground">Aggregated click metrics:</strong>{" "}
                coarse region/country from network headers, browser/device
                category, referring domain, incoming UTM parameters, and
                non-reversible daily visitor hashes.
              </li>
              <li>
                <strong className="text-foreground">Google account data (optional):</strong>{" "}
                if you choose to sign in with Google, we store your name, email
                address, and profile image URL to manage your account and owned
                links.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-foreground">
              3. Local Browser Storage
            </h2>
            <p className="mt-2">
              For visitors who shorten links without signing in, your browser
              stores up to 20 recent short links and their one-time manage
              tokens in <code className="font-mono text-sm">localStorage</code>{" "}
              so you can copy, delete, or later claim them. You can clear this
              list at any time.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-foreground">
              4. Data Export &amp; Deletion
            </h2>
            <p className="mt-2">
              Signed-in users can export their profile, links, tags, and 90-day
              click aggregates in JSON format, or permanently delete their
              account and cascade-delete all owned links and cached redirect
              entries at any time.
            </p>
          </section>
        </div>
      </div>
    </article>
  );
}

