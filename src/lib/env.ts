import { z } from "zod";

const emptyToUndefined = (value: unknown) => {
  if (typeof value === "string" && value.trim() === "") {
    return undefined;
  }
  return value;
};

const httpUrlSchema = z
  .url()
  .refine(
    (url) => url.startsWith("http://") || url.startsWith("https://"),
    "Must start with http:// or https://",
  )
  .transform((url) => url.replace(/\/+$/, ""));

const optionalNonEmptyString = z.preprocess(
  emptyToUndefined,
  z.string().min(1).optional(),
);

const optionalHttpUrl = z.preprocess(emptyToUndefined, httpUrlSchema.optional());

const adminEmailsSchema = z
  .string()
  .optional()
  .default("")
  .transform((raw) =>
    raw
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0),
  )
  .pipe(z.array(z.email()));

export const serverEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  BASE_URL: httpUrlSchema,
  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL is required")
    .refine(
      (url) => url.startsWith("postgres://") || url.startsWith("postgresql://"),
      "DATABASE_URL must be a postgres:// or postgresql:// connection string",
    ),
  UPSTASH_REDIS_REST_URL: httpUrlSchema,
  UPSTASH_REDIS_REST_TOKEN: z
    .string()
    .min(1, "UPSTASH_REDIS_REST_TOKEN is required"),
  AUTH_SECRET: z.string().min(1, "AUTH_SECRET is required"),
  AUTH_GOOGLE_ID: z.string().min(1, "AUTH_GOOGLE_ID is required"),
  AUTH_GOOGLE_SECRET: z.string().min(1, "AUTH_GOOGLE_SECRET is required"),
  ADMIN_EMAILS: adminEmailsSchema,
  TURNSTILE_SITE_KEY: z.string().min(1, "TURNSTILE_SITE_KEY is required"),
  TURNSTILE_SECRET_KEY: z.string().min(1, "TURNSTILE_SECRET_KEY is required"),
  WEBRISK_API_KEY: optionalNonEmptyString,
  URLHAUS_ENABLED: z
    .string()
    .optional()
    .default("false")
    .transform((v) => v.toLowerCase() === "true" || v === "1"),
  URLHAUS_AUTH_KEY: optionalNonEmptyString,
  SECURITY_CONTACT_EMAIL: z.preprocess(
    emptyToUndefined,
    z.string().min(1).optional(),
  ),
  ABUSE_CONTACT_EMAIL: z.preprocess(
    emptyToUndefined,
    z.string().min(1).optional(),
  ),
  CRON_SECRET: z.string().min(1, "CRON_SECRET is required"),
  INTERNAL_API_SECRET: z.string().min(1, "INTERNAL_API_SECRET is required"),
  SENTRY_DSN: optionalHttpUrl,
  HASH_PEPPER: z.string().min(1, "HASH_PEPPER is required"),
  ENABLE_NOTIFICATIONS: z
    .string()
    .optional()
    .default("false")
    .transform((v) => v.toLowerCase() === "true" || v === "1"),
  BREVO_API_KEY: optionalNonEmptyString,
  EMAIL_FROM: z.preprocess(
    emptyToUndefined,
    z.string().min(1).optional(),
  ),
});

export const clientEnvSchema = z.object({
  NEXT_PUBLIC_BASE_URL: optionalHttpUrl,
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: optionalNonEmptyString,
  NEXT_PUBLIC_SENTRY_DSN: optionalHttpUrl,
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;
export type ClientEnv = z.infer<typeof clientEnvSchema>;

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("\n");
}

export function parseServerEnv(
  raw: Record<string, string | undefined>,
): ServerEnv {
  const parsed = serverEnvSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Invalid server environment variables:\n${formatZodIssues(parsed.error)}`,
    );
  }
  return parsed.data;
}

export function parseClientEnv(
  raw: Record<string, string | undefined>,
): ClientEnv {
  const parsed = clientEnvSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Invalid client environment variables:\n${formatZodIssues(parsed.error)}`,
    );
  }
  return parsed.data;
}

const isServer = typeof window === "undefined";
const skipValidation =
  isServer &&
  (process.env.SKIP_ENV_VALIDATION === "1" ||
    process.env.SKIP_ENV_VALIDATION === "true");

export const clientEnv: ClientEnv = parseClientEnv({
  NEXT_PUBLIC_BASE_URL: process.env.NEXT_PUBLIC_BASE_URL,
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
  NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
});

const validatedServerEnv: ServerEnv | null =
  isServer && !skipValidation ? parseServerEnv(process.env) : null;

export const serverEnv: ServerEnv = new Proxy({} as ServerEnv, {
  get(_target, prop) {
    if (!isServer) {
      throw new Error(
        `Attempted to access server-only env var "${String(prop)}" on the client.`,
      );
    }
    if (validatedServerEnv) {
      return validatedServerEnv[prop as keyof ServerEnv];
    }
    // Only reached when SKIP_ENV_VALIDATION is enabled.
    return process.env[prop as string];
  },
});

/**
 * Convenience alias matching AGENTS.md (`env.BASE_URL`).
 * Server-only; throws if accessed from client code.
 */
export const env = serverEnv;

