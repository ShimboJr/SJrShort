import Link from "next/link";
import { BrandLogo } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";

export type InterstitialVariant =
  | "expired"
  | "disabled"
  | "blocked"
  | "unlock"
  | "404"
  | "429"
  | "500";

function InterstitialIllustration({
  variant,
}: {
  variant: InterstitialVariant;
}) {
  if (variant === "blocked") {
    return (
      <svg
        width="88"
        height="88"
        viewBox="0 0 88 88"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="mx-auto h-20 w-20"
      >
        <circle cx="44" cy="44" r="40" fill="#EF4444" fillOpacity="0.12" />
        <path
          d="M44 18L66 27V43.5C66 57.2 56.6 68.7 44 72C31.4 68.7 22 57.2 22 43.5V27L44 18Z"
          stroke="#EF4444"
          strokeWidth="3"
          fill="#EF4444"
          fillOpacity="0.08"
          strokeLinejoin="round"
        />
        <path
          d="M44 33V48"
          stroke="#EF4444"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <circle cx="44" cy="56" r="2.2" fill="#EF4444" />
      </svg>
    );
  }

  if (variant === "expired" || variant === "429") {
    return (
      <svg
        width="88"
        height="88"
        viewBox="0 0 88 88"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="mx-auto h-20 w-20"
      >
        <circle cx="44" cy="44" r="40" fill="#F59E0B" fillOpacity="0.12" />
        <circle
          cx="44"
          cy="44"
          r="22"
          stroke="#F59E0B"
          strokeWidth="3"
          fill="#F59E0B"
          fillOpacity="0.08"
        />
        <path
          d="M44 32V44L52 49"
          stroke="#F59E0B"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (variant === "unlock") {
    return (
      <svg
        width="88"
        height="88"
        viewBox="0 0 88 88"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="mx-auto h-20 w-20"
      >
        <circle cx="44" cy="44" r="40" fill="#4F46E5" fillOpacity="0.12" />
        <rect
          x="26"
          y="40"
          width="36"
          height="26"
          rx="6"
          stroke="#4F46E5"
          strokeWidth="3"
          fill="#4F46E5"
          fillOpacity="0.08"
        />
        <path
          d="M33 40V33C33 26.9 37.9 22 44 22C50.1 22 55 26.9 55 33V40"
          stroke="#4F46E5"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <circle cx="44" cy="53" r="3" fill="#4F46E5" />
      </svg>
    );
  }

  if (variant === "500") {
    return (
      <svg
        width="88"
        height="88"
        viewBox="0 0 88 88"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="mx-auto h-20 w-20"
      >
        <circle cx="44" cy="44" r="40" fill="#EF4444" fillOpacity="0.12" />
        <path
          d="M44 22L68 64H20L44 22Z"
          stroke="#EF4444"
          strokeWidth="3"
          fill="#EF4444"
          fillOpacity="0.08"
          strokeLinejoin="round"
        />
        <path
          d="M44 37V50"
          stroke="#EF4444"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <circle cx="44" cy="56.5" r="2" fill="#EF4444" />
      </svg>
    );
  }

  // disabled & 404 broken link illustration
  return (
    <svg
      width="88"
      height="88"
      viewBox="0 0 88 88"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="mx-auto h-20 w-20"
    >
      <circle cx="44" cy="44" r="40" fill="#64748B" fillOpacity="0.12" />
      <path
        d="M36 52L29.5 58.5C26.2 61.8 20.8 61.8 17.5 58.5C14.2 55.2 14.2 49.8 17.5 46.5L26 38"
        stroke="#64748B"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M52 36L58.5 29.5C61.8 26.2 67.2 26.2 70.5 29.5C73.8 32.8 73.8 38.2 70.5 41.5L62 50"
        stroke="#64748B"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M32 32L56 56"
        stroke="#64748B"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray="4 5"
      />
    </svg>
  );
}

interface InterstitialShellProps {
  variant: InterstitialVariant;
  eyebrow?: string;
  title: string;
  description: string;
  children?: React.ReactNode;
}

export function InterstitialShell({
  variant,
  eyebrow,
  title,
  description,
  children,
}: InterstitialShellProps) {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="h-16 border-b border-border bg-card/85 backdrop-blur-md">
        <div className="mx-auto flex h-full w-full max-w-[1200px] items-center justify-between px-4 sm:px-6 lg:px-8">
          <BrandLogo />
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1200px] flex-1 items-center justify-center px-4 py-12 sm:px-6 lg:px-8">
        <div className="w-full max-w-lg rounded-[12px] border border-border bg-card p-7 text-center shadow-xs sm:p-9">
          <InterstitialIllustration variant={variant} />

          {eyebrow ? (
            <p className="mt-5 font-mono text-xs font-semibold tracking-wider text-muted-foreground uppercase">
              {eyebrow}
            </p>
          ) : null}

          <h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {title}
          </h1>

          <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
            {description}
          </p>

          {children ? (
            <div className="mt-6">{children}</div>
          ) : (
            <div className="mt-6 flex justify-center">
              <Link
                href="/"
                className="inline-flex h-11 items-center justify-center rounded-[8px] bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Return to SJR Short
              </Link>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

