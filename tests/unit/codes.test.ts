import { describe, expect, it } from "vitest";
import { generateCode, isReservedCode } from "@/lib/codes";
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  RESERVED_CODES_LIST,
} from "@/lib/config";

const ALPHABET_SET = new Set(CODE_ALPHABET.split(""));

describe("generateCode()", () => {
  it("generates codes of the configured default length", () => {
    for (let i = 0; i < 200; i++) {
      const code = generateCode();
      expect(code).toHaveLength(CODE_LENGTH);
    }
  });

  it("supports an explicit custom length", () => {
    expect(generateCode(10)).toHaveLength(10);
    expect(generateCode(12)).toHaveLength(12);
  });

  it("uses only characters from the base62 CODE_ALPHABET", () => {
    for (let i = 0; i < 500; i++) {
      const code = generateCode();
      for (const ch of code) {
        expect(ALPHABET_SET.has(ch)).toBe(true);
      }
    }
  });

  it("never returns a reserved code and produces high-entropy unique values", () => {
    const sampleSize = 5_000;
    const seen = new Set<string>();

    for (let i = 0; i < sampleSize; i++) {
      const code = generateCode();
      expect(isReservedCode(code)).toBe(false);
      seen.add(code);
    }

    // With 62^7 (~3.52 trillion) possibilities, 5,000 codes should all be unique.
    expect(seen.size).toBe(sampleSize);
  });
});

describe("isReservedCode()", () => {
  it("flags every code in RESERVED_CODES_LIST as reserved", () => {
    for (const reserved of RESERVED_CODES_LIST) {
      expect(isReservedCode(reserved)).toBe(true);
    }
  });

  it("matches reserved codes case-insensitively and trims whitespace", () => {
    expect(isReservedCode("API")).toBe(true);
    expect(isReservedCode("Admin")).toBe(true);
    expect(isReservedCode("DashBoard")).toBe(true);
    expect(isReservedCode("  health  ")).toBe(true);
    expect(isReservedCode("ROBOTS.TXT")).toBe(true);
    expect(isReservedCode("_NEXT")).toBe(true);
  });

  it("treats empty or whitespace-only strings as reserved", () => {
    expect(isReservedCode("")).toBe(true);
    expect(isReservedCode("   ")).toBe(true);
  });

  it("allows valid non-reserved short codes and custom aliases", () => {
    expect(isReservedCode("aB3xY9z")).toBe(false);
    expect(isReservedCode("launch-2026")).toBe(false);
    expect(isReservedCode("my_promo_link")).toBe(false);
    expect(isReservedCode("sjr1234")).toBe(false);
  });
});

