import type { LinkQrStyle } from "@/lib/db/schema";

export const DEFAULT_QR_STYLE: Required<
  Pick<LinkQrStyle, "fgColor" | "bgColor" | "dotStyle" | "cornerStyle" | "size">
> & {
  frameText: string;
  logoDataUrl?: string;
} = {
  fgColor: "#0F172A",
  bgColor: "#FFFFFF",
  dotStyle: "rounded",
  cornerStyle: "extra-rounded",
  size: 512,
  frameText: "",
};

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/**
 * Computes WCAG 2.1 contrast ratio (1..21) between two 6-digit hex colors.
 * QR scanners require at least 3:1 contrast between foreground and background.
 */
export function getContrastRatio(fgHex: string, bgHex: string): number {
  const fg = parseHexRgb(fgHex);
  const bg = parseHexRgb(bgHex);
  if (!fg || !bg) return 1;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

/**
 * Appends `?qr=1` to a short URL so the Edge redirect logs `utm_medium=qr`
 * on the click event without altering the destination URL.
 */
export function buildQrTrackingUrl(shortUrl: string): string {
  try {
    const u = new URL(shortUrl);
    u.searchParams.set("qr", "1");
    return u.toString();
  } catch {
    return shortUrl.includes("?") ? `${shortUrl}&qr=1` : `${shortUrl}?qr=1`;
  }
}

export function resolveQrErrorCorrection(
  style: LinkQrStyle | null | undefined,
): "L" | "M" | "Q" | "H" {
  // Auto-raise error correction to H whenever a centre logo is present.
  if (style?.logoDataUrl || style?.logoUrl) {
    return "H";
  }
  return style?.ecLevel ?? "M";
}

