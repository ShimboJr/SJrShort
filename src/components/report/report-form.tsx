"use client";

import { CheckCircle2, Flag, Loader2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { TurnstileWidget } from "@/components/shortener/turnstile-widget";
import { Button } from "@/components/ui/button";

const REASONS = [
  { value: "phishing", label: "Phishing or credential theft" },
  { value: "malware", label: "Malware, spyware, or drive-by download" },
  { value: "spam", label: "Spam or unsolicited bulk messaging" },
  { value: "illegal", label: "Illegal content or activity" },
  { value: "copyright", label: "Copyright or trademark infringement" },
  { value: "other", label: "Other safety concern" },
] as const;

export function ReportAbuseForm() {
  const searchParams = useSearchParams();
  const [linkOrCode, setLinkOrCode] = useState(
    () => searchParams.get("code")?.trim() ?? "",
  );
  const [reason, setReason] = useState<string>("phishing");
  const [details, setDetails] = useState("");
  const [reporterEmail, setReporterEmail] = useState("");
  const [turnstileActive, setTurnstileActive] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [resetCounter, setResetCounter] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<number | null>(null);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;

    setTurnstileActive(true);
    const trimmedCode = linkOrCode.trim();
    if (!trimmedCode) {
      setErrorMessage("Please enter the SJr Short link or short code.");
      return;
    }

    setErrorMessage(null);
    setSubmitting(true);

    try {
      const effectiveToken =
        turnstileToken ||
        (process.env.NODE_ENV !== "production" ? "dev-bypass" : "");

      const res = await fetch("/api/v1/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          linkOrCode: trimmedCode,
          reason,
          details: details.trim() || undefined,
          reporterEmail: reporterEmail.trim() || undefined,
          ...(effectiveToken ? { turnstileToken: effectiveToken } : {}),
        }),
      });

      const data = (await res.json()) as {
        id?: number;
        error?: { message?: string };
      };

      if (!res.ok) {
        const msg =
          data.error?.message ?? "Could not submit report. Please try again.";
        setErrorMessage(msg);
        if (res.status >= 500 || res.status === 429) {
          toast.error(msg);
        }
        return;
      }

      setSubmittedId(data.id ?? 0);
      setTurnstileToken("");
      setResetCounter((c) => c + 1);
      toast.success("Abuse report submitted. Thank you for helping keep SJr Short safe.");
    } catch {
      const msg = "Network error while submitting report.";
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  }

  if (submittedId !== null) {
    return (
      <div
        role="status"
        className="rounded-[12px] border border-success/30 bg-card p-6 text-center shadow-xs sm:p-8"
      >
        <CheckCircle2
          className="mx-auto h-10 w-10 text-success"
          aria-hidden="true"
        />
        <h2 className="mt-4 text-xl font-semibold text-foreground">
          Report received
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Reference <code className="font-mono font-medium">#{submittedId}</code>.
          Our safety team reviews all abuse reports promptly and disables
          confirmed malicious links across the edge network.
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setSubmittedId(null);
            setLinkOrCode("");
            setDetails("");
          }}
          className="mt-6 h-11 rounded-[8px]"
        >
          Report another link
        </Button>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      noValidate
      className="space-y-5 rounded-[12px] border border-border bg-card p-6 shadow-xs sm:p-8"
    >
      <div>
        <label
          htmlFor="report-link-input"
          className="block text-sm font-medium text-foreground"
        >
          Short link or code <span className="text-destructive">*</span>
        </label>
        <input
          id="report-link-input"
          name="linkOrCode"
          type="text"
          required
          value={linkOrCode}
          onFocus={() => setTurnstileActive(true)}
          onChange={(e) => {
            setLinkOrCode(e.target.value);
            if (errorMessage) setErrorMessage(null);
          }}
          placeholder="e.g. https://sjrshort.com/AbC1234 or AbC1234"
          className="mt-1.5 h-11 w-full rounded-[8px] border border-input bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>

      <div>
        <label
          htmlFor="report-reason-select"
          className="block text-sm font-medium text-foreground"
        >
          Reason <span className="text-destructive">*</span>
        </label>
        <select
          id="report-reason-select"
          name="reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="mt-1.5 h-11 w-full rounded-[8px] border border-input bg-background px-3 text-sm text-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {REASONS.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label
          htmlFor="report-details-textarea"
          className="block text-sm font-medium text-foreground"
        >
          Additional details{" "}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <textarea
          id="report-details-textarea"
          name="details"
          rows={4}
          maxLength={2000}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          placeholder="Describe where you encountered this link or why it appears harmful."
          className="mt-1.5 w-full rounded-[8px] border border-input bg-background p-3.5 text-sm text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>

      <div>
        <label
          htmlFor="report-email-input"
          className="block text-sm font-medium text-foreground"
        >
          Your email{" "}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <input
          id="report-email-input"
          name="reporterEmail"
          type="email"
          value={reporterEmail}
          onChange={(e) => setReporterEmail(e.target.value)}
          placeholder="you@example.com"
          className="mt-1.5 h-11 w-full rounded-[8px] border border-input bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <p className="mt-1 text-xs text-muted-foreground">
          Only used if we need clarification on your report.
        </p>
      </div>

      <div
        role="alert"
        aria-live="polite"
        className={
          errorMessage ? "text-sm font-medium text-destructive" : "sr-only"
        }
      >
        {errorMessage ?? ""}
      </div>

      <TurnstileWidget
        active={turnstileActive}
        resetCounter={resetCounter}
        onToken={setTurnstileToken}
      />

      <Button
        type="submit"
        disabled={submitting}
        className="h-11 w-full gap-2 rounded-[8px] bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary-hover sm:w-auto sm:px-6"
      >
        {submitting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Submitting…</span>
          </>
        ) : (
          <>
            <Flag className="h-4 w-4" aria-hidden="true" />
            <span>Submit report</span>
          </>
        )}
      </Button>
    </form>
  );
}

