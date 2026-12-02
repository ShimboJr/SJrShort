import Link from "next/link";
import { cn } from "@/lib/utils";

interface BrandLogoProps {
  href?: string;
  className?: string;
}

/**
 * SJr Short brand mark: 28px rounded square in primary (#4F46E5) containing a
 * crisp white diagonal arrow that "shortens" into a horizontal dash, paired
 * with the "sjr" (bold) + "short" (primary) wordmark.
 */
export function BrandLogo({ href = "/", className }: BrandLogoProps) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex min-h-11 items-center gap-2.5 rounded-[8px] px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <svg
        width="28"
        height="28"
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="h-7 w-7 shrink-0"
      >
        <rect width="28" height="28" rx="7" fill="#4F46E5" />
        {/* Diagonal shortening arrow */}
        <path
          d="M8 19.5L17.5 10M17.5 10H11.5M17.5 10V16"
          stroke="#FFFFFF"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Compact "short" dash */}
        <path
          d="M15.5 20H20.5"
          stroke="#FFFFFF"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
      <span className="text-lg tracking-tight">
        <span className="font-extrabold text-foreground">sjr</span>
        <span className="font-semibold text-primary">short</span>
      </span>
    </Link>
  );
}

