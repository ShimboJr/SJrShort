import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Canary Status OK",
  robots: { index: false, follow: false },
};

export default function StatusOkPage() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center px-4 text-center">
      <div className="rounded-[12px] border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
        STATUS: OPERATIONAL
      </div>
      <h1 className="mt-4 text-xl font-bold text-foreground">
        SJR Short Canary Redirect OK
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Edge redirect routing via <code>/health-canary</code> succeeded.
      </p>
    </main>
  );
}

