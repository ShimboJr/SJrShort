import bcrypt from "bcryptjs";
import { LINK_RULES_CONFIG } from "@/lib/config";

const BCRYPT_ROUNDS = 10;

export function validateLinkPasswordInput(password: string): string | null {
  if (password.length < LINK_RULES_CONFIG.minPasswordLength) {
    return `Password must be at least ${LINK_RULES_CONFIG.minPasswordLength} characters.`;
  }
  if (password.length > LINK_RULES_CONFIG.maxPasswordLength) {
    return `Password must be at most ${LINK_RULES_CONFIG.maxPasswordLength} characters.`;
  }
  return null;
}

export async function hashLinkPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyLinkPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  if (!password || !hash) return false;
  try {
    return await bcrypt.compare(password, hash);
  } catch {
    return false;
  }
}

