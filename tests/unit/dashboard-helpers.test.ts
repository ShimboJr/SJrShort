import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.BASE_URL = "https://sjr.test";
  process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/sjr";
  process.env.UPSTASH_REDIS_REST_URL = "https://mock.upstash.io";
  process.env.UPSTASH_REDIS_REST_TOKEN = "mock-token";
  process.env.AUTH_SECRET = "a".repeat(32);
  process.env.AUTH_GOOGLE_ID = "google-id";
  process.env.AUTH_GOOGLE_SECRET = "google-secret";
  process.env.TURNSTILE_SITE_KEY = "site-key";
  process.env.TURNSTILE_SECRET_KEY = "secret-key";
  process.env.CRON_SECRET = "b".repeat(16);
  process.env.INTERNAL_API_SECRET = "c".repeat(16);
  process.env.HASH_PEPPER = "d".repeat(16);
});

import { extractUtmParams } from "@/lib/analytics/parse";
import { qrStyleSchema } from "@/lib/links/validation";
import {
  buildQrTrackingUrl,
  getContrastRatio,
  resolveQrErrorCorrection,
} from "@/lib/qr/contrast";

describe("P05 QR & Dashboard helpers", () => {
  describe("extractUtmParams (?qr=1 support)", () => {
    it("sets utm_medium to qr when ?qr=1 is present and utm_medium is omitted", () => {
      const url = new URL("https://sjr.test/abc1234?qr=1");
      expect(extractUtmParams(url)).toEqual({
        utm_source: "",
        utm_medium: "qr",
        utm_campaign: "",
      });
    });

    it("preserves explicit utm_medium even when ?qr=1 is present", () => {
      const url = new URL(
        "https://sjr.test/abc1234?qr=1&utm_medium=poster&utm_source=flyer&utm_campaign=launch",
      );
      expect(extractUtmParams(url)).toEqual({
        utm_source: "flyer",
        utm_medium: "poster",
        utm_campaign: "launch",
      });
    });

    it("leaves utm_medium empty when ?qr=1 is not present", () => {
      const url = new URL("https://sjr.test/abc1234?ref=home");
      expect(extractUtmParams(url)).toEqual({
        utm_source: "",
        utm_medium: "",
        utm_campaign: "",
      });
    });
  });

  describe("QR contrast & tracking helpers", () => {
    it("calculates 21:1 contrast for pure black on pure white", () => {
      expect(getContrastRatio("#000000", "#FFFFFF")).toBe(21);
    });

    it("detects low contrast (< 3:1) for light colors on white", () => {
      expect(getContrastRatio("#CBD5E1", "#FFFFFF")).toBeLessThan(3);
      expect(getContrastRatio("#0F172A", "#FFFFFF")).toBeGreaterThan(15);
    });

    it("appends ?qr=1 without clobbering existing query params", () => {
      expect(buildQrTrackingUrl("https://sjr.test/abc1234")).toBe(
        "https://sjr.test/abc1234?qr=1",
      );
      expect(buildQrTrackingUrl("https://sjr.test/abc1234?utm_source=x")).toBe(
        "https://sjr.test/abc1234?utm_source=x&qr=1",
      );
    });

    it("auto-raises error correction level to H when a centre logo is present", () => {
      expect(resolveQrErrorCorrection({ ecLevel: "L" })).toBe("L");
      expect(resolveQrErrorCorrection(undefined)).toBe("M");
      expect(
        resolveQrErrorCorrection({
          ecLevel: "L",
          logoDataUrl: "data:image/png;base64,iVBORw0KGgo=",
        }),
      ).toBe("H");
    });
  });

  describe("qrStyleSchema", () => {
    it("accepts valid QR style payloads", () => {
      const parsed = qrStyleSchema.safeParse({
        fgColor: "#4F46E5",
        bgColor: "#FFFFFF",
        dotStyle: "rounded",
        cornerStyle: "extra-rounded",
        frameText: "Scan me",
        size: 1024,
        ecLevel: "H",
        logoDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      });
      expect(parsed.success).toBe(true);
    });

    it("rejects invalid hex colors, unsupported logo MIME types, and oversized logos", () => {
      expect(
        qrStyleSchema.safeParse({ fgColor: "not-a-hex" }).success,
      ).toBe(false);
      expect(
        qrStyleSchema.safeParse({
          logoDataUrl: "data:text/html;base64,PHNjcmlwdD4=",
        }).success,
      ).toBe(false);
      expect(
        qrStyleSchema.safeParse({
          logoDataUrl: `data:image/png;base64,${"A".repeat(300_005)}`,
        }).success,
      ).toBe(false);
    });
  });
});
