import { serverEnv } from "@/lib/env";

const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export const TURNSTILE_DEV_BYPASS_TOKEN = "dev-bypass";

export type TurnstileVerifyResult =
  | { ok: true; bypassed?: boolean }
  | {
      ok: false;
      code: "TURNSTILE_REQUIRED" | "TURNSTILE_FAILED";
      message: string;
      errorCodes?: string[];
    };

export interface VerifyTurnstileOptions {
  secretKey?: string;
  nodeEnv?: string;
  fetchImpl?: typeof fetch;
}

interface CloudflareVerifyPayload {
  success?: boolean;
  "error-codes"?: string[];
}

/**
 * Verifies a Cloudflare Turnstile token server-side.
 * Allows `"dev-bypass"` ONLY when `NODE_ENV !== "production"`.
 */
export async function verifyTurnstileToken(
  token: string | undefined,
  remoteIp?: string,
  options: VerifyTurnstileOptions = {},
): Promise<TurnstileVerifyResult> {
  const trimmed = token?.trim() ?? "";
  if (!trimmed) {
    return {
      ok: false,
      code: "TURNSTILE_REQUIRED",
      message: "Turnstile verification token is required.",
    };
  }

  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? "development";
  if (nodeEnv !== "production" && trimmed === TURNSTILE_DEV_BYPASS_TOKEN) {
    return { ok: true, bypassed: true };
  }

  const secretKey = options.secretKey ?? serverEnv.TURNSTILE_SECRET_KEY;
  const fetchImpl = options.fetchImpl ?? fetch;

  const formBody = new URLSearchParams();
  formBody.set("secret", secretKey);
  formBody.set("response", trimmed);
  if (remoteIp) {
    formBody.set("remoteip", remoteIp);
  }

  let response: Response;
  try {
    response = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: formBody.toString(),
    });
  } catch {
    return {
      ok: false,
      code: "TURNSTILE_FAILED",
      message: "Failed to verify Turnstile token.",
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      code: "TURNSTILE_FAILED",
      message: "Turnstile verification service error.",
    };
  }

  let payload: CloudflareVerifyPayload;
  try {
    payload = (await response.json()) as CloudflareVerifyPayload;
  } catch {
    return {
      ok: false,
      code: "TURNSTILE_FAILED",
      message: "Invalid response from Turnstile verification service.",
    };
  }

  if (!payload.success) {
    return {
      ok: false,
      code: "TURNSTILE_FAILED",
      message: "Turnstile verification failed. Please try again.",
      errorCodes: payload["error-codes"],
    };
  }

  return { ok: true };
}

