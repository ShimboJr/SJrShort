import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.SKIP_ENV_VALIDATION = "1";
});

import { extractCodeFromReportInput } from "@/lib/reports/create";
import { formatRelativeTime } from "@/lib/storage/recent-links";

describe("extractCodeFromReportInput()", () => {
  it("extracts bare codes, preview codes, and full URLs", () => {
    expect(extractCodeFromReportInput("AbC1234")).toBe("AbC1234");
    expect(extractCodeFromReportInput("AbC1234+")).toBe("AbC1234");
    expect(extractCodeFromReportInput("https://sjrshort.com/AbC1234")).toBe(
      "AbC1234",
    );
    expect(extractCodeFromReportInput("https://sjrshort.com/AbC1234+")).toBe(
      "AbC1234",
    );
    expect(
      extractCodeFromReportInput("https://sjrshort.com/preview/AbC1234"),
    ).toBe("AbC1234");
    expect(extractCodeFromReportInput("sjrshort.com/my-alias_1")).toBe(
      "my-alias_1",
    );
  });

  it("rejects empty or invalid inputs", () => {
    expect(extractCodeFromReportInput("")).toBeNull();
    expect(extractCodeFromReportInput("ab")).toBeNull();
    expect(extractCodeFromReportInput("https://sjrshort.com/")).toBeNull();
  });
});

describe("formatRelativeTime()", () => {
  it("formats recent timestamps cleanly", () => {
    const now = Date.parse("2026-12-02T12:00:00.000Z");
    expect(formatRelativeTime("2026-12-02T11:59:40.000Z", now)).toBe(
      "Just now",
    );
    expect(formatRelativeTime("2026-12-02T11:55:00.000Z", now)).toBe("5m ago");
    expect(formatRelativeTime("2026-12-02T09:00:00.000Z", now)).toBe("3h ago");
    expect(formatRelativeTime("2026-11-28T12:00:00.000Z", now)).toBe("4d ago");
  });
});

