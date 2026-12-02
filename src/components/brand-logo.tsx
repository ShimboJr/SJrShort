import Link from "next/link";
import { useId } from "react";
import { cn } from "@/lib/utils";

interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * SJr Short brand mark: sculpted indigo squircle enclosing two interlocking
 * geometric capsule links forming an unmistakable "S" monogram with a cyan
 * edge-speed accent. Uses `useId()` so multiple marks on the same page never
 * collide on SVG gradient IDs.
 */
export function BrandMark({ size = 30, className }: BrandMarkProps) {
  const uid = useId().replace(/:/g, "");
  const bgId = `sjr-bg-${uid}`;
  const glowId = `sjr-glow-${uid}`;
  const linkId = `sjr-link-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <defs>
        <linearGradient
          id={bgId}
          x1="4"
          y1="2"
          x2="44"
          y2="46"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#6366F1" />
          <stop offset="50%" stopColor="#4F46E5" />
          <stop offset="100%" stopColor="#312E81" />
        </linearGradient>
        <radialGradient
          id={glowId}
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(39 9) rotate(135) scale(32)"
        >
          <stop offset="0%" stopColor="#06B6D4" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#06B6D4" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id={linkId}
          x1="14"
          y1="35.75"
          x2="34"
          y2="27.25"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#22D3EE" />
          <stop offset="55%" stopColor="#A5F3FC" />
          <stop offset="100%" stopColor="#FFFFFF" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="44" height="44" rx="12" fill={`url(#${bgId})`} />
      <rect
        x="2"
        y="2"
        width="44"
        height="44"
        rx="12"
        fill={`url(#${glowId})`}
      />
      <rect
        x="2.6"
        y="2.6"
        width="42.8"
        height="42.8"
        rx="11.4"
        stroke="#FFFFFF"
        strokeOpacity="0.16"
        strokeWidth="1.2"
      />
      <path
        d="M33.25 12.25H18.75A4.25 4.25 0 0 0 18.75 20.75H28.25"
        stroke="#FFFFFF"
        strokeWidth="4.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14.75 35.75H29.25A4.25 4.25 0 0 0 29.25 27.25H19.75"
        stroke={`url(#${linkId})`}
        strokeWidth="4.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface BrandLogoProps {
  href?: string;
  size?: number;
  className?: string;
}

/**
 * Full horizontal SJr Short brand lockup: bespoke interlocking S-Link mark
 * paired with a precision-tracked "SJr Short" wordmark.
 */
export function BrandLogo({
  href = "/",
  size = 30,
  className,
}: BrandLogoProps) {
  return (
    <Link
      href={href}
      className={cn(
        "group inline-flex min-h-11 items-center gap-2.5 rounded-[8px] px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <BrandMark
        size={size}
        className="drop-shadow-xs transition-transform duration-150 group-hover:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
      />
      <span className="inline-flex items-baseline gap-1 text-[18px] leading-none tracking-[-0.025em]">
        <span className="font-bold text-foreground">SJr</span>
        <span className="font-semibold text-primary">Short</span>
      </span>
    </Link>
  );
}
