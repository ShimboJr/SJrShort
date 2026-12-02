"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { BrandMark } from "@/components/brand-logo";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center bg-[#F8FAFC] p-6 font-sans text-[#0F172A] dark:bg-[#0B1020] dark:text-[#E5E7EB]">
        <div className="w-full max-w-md rounded-[12px] border border-[#E2E8F0] bg-white p-6 text-center shadow-sm dark:border-[#1F2937] dark:bg-[#111827]">
          <div className="mb-4 flex justify-center">
            <BrandMark size={40} />
          </div>
          <h1 className="text-lg font-bold">Something went wrong</h1>
          <p className="mt-2 text-sm text-[#64748B] dark:text-[#94A3B8]">
            An unexpected error occurred and has been reported.
          </p>
          <button
            type="button"
            onClick={reset}
            className="mt-4 inline-flex h-10 items-center justify-center rounded-[8px] bg-[#4F46E5] px-4 text-sm font-medium text-white hover:bg-[#4338CA]"
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}

