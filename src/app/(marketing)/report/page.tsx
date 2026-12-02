import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportAbuseForm } from "@/components/report/report-form";

export const metadata: Metadata = {
  title: "Report abuse",
  description:
    "Report phishing, malware, spam, or abusive short links on SJr Short for rapid review.",
  alternates: { canonical: "/report" },
};

export default function ReportAbusePage() {
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-12 sm:px-6 md:py-16 lg:px-8">
      <div className="mx-auto max-w-2xl">
        <h1
          className="font-bold tracking-tight text-foreground"
          style={{ fontSize: "clamp(1.75rem, 4vw, 2.5rem)" }}
        >
          Report abuse
        </h1>
        <p className="mt-3 text-base leading-relaxed text-muted-foreground">
          Encountered a suspicious, deceptive, or harmful SJr Short link? Submit
          it below and our safety team will review and disable confirmed threats
          immediately across our edge network.
        </p>

        <div className="mt-8">
          <Suspense
            fallback={
              <div className="h-96 animate-pulse rounded-[12px] border border-border bg-card" />
            }
          >
            <ReportAbuseForm />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

