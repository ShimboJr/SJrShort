import { customAlphabet } from "nanoid";
import { CODE_ALPHABET, CODE_LENGTH, RESERVED_CODES } from "@/lib/config";

const generateRawCode = customAlphabet(CODE_ALPHABET, CODE_LENGTH);

const MAX_RESERVED_REROLLS = 16;

/**
 * Checks whether a code or custom alias collides with a reserved route or
 * system filename. Comparison is case-insensitive.
 */
export function isReservedCode(code: string): boolean {
  const normalized = code.trim().toLowerCase();
  if (normalized.length === 0) {
    return true;
  }
  return RESERVED_CODES.has(normalized);
}

/**
 * Generates a cryptographically random base62 short code of length
 * `CODE_LENGTH` (7 by default), guaranteeing it never returns a reserved code.
 * Edge-compatible (uses Web Crypto via nanoid).
 */
export function generateCode(length: number = CODE_LENGTH): string {
  const generator =
    length === CODE_LENGTH
      ? generateRawCode
      : customAlphabet(CODE_ALPHABET, length);

  for (let attempt = 0; attempt < MAX_RESERVED_REROLLS; attempt++) {
    const code = generator();
    if (!isReservedCode(code)) {
      return code;
    }
  }

  throw new Error(
    `Failed to generate a non-reserved short code after ${MAX_RESERVED_REROLLS} attempts.`,
  );
}

