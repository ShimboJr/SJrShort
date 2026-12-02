import { z } from "zod";
import { LINK_RULES_CONFIG } from "@/lib/config";
import type { LinkRules } from "@/lib/db/schema";
import { validateDestination, type ValidateDestinationOptions } from "@/lib/url/validate";

const ISO_COUNTRY_REGEX = /^[A-Z]{2}$/;
const BCP47_LANG_REGEX = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/;
const APP_URI_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]{1,31}:\/\/[^\s<>"'`]+$/;
const BLOCKED_DEEP_LINK_SCHEMES = new Set([
  "javascript",
  "data",
  "vbscript",
  "file",
  "blob",
  "about",
]);

function isValidIsoTimestamp(value: string): boolean {
  const ms = Date.parse(value);
  return Number.isFinite(ms);
}

export function isValidDeepLinkUri(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (!APP_URI_REGEX.test(trimmed)) return false;
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx <= 0) return false;
  const scheme = trimmed.slice(0, colonIdx).toLowerCase();
  if (BLOCKED_DEEP_LINK_SCHEMES.has(scheme)) return false;
  return true;
}

const optionalUrlString = z
  .string()
  .trim()
  .max(2048)
  .optional()
  .transform((v) => (v === "" ? undefined : v));

const optionalIsoString = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v === "" ? undefined : v))
  .refine(
    (v) => v === undefined || isValidIsoTimestamp(v),
    "Must be a valid ISO-8601 date-time.",
  );

const optionalUtmValue = z
  .string()
  .trim()
  .max(128, "UTM parameter must be at most 128 characters.")
  .optional()
  .transform((v) => (v === "" ? undefined : v));

const optionalDeepLinkUri = z
  .string()
  .trim()
  .max(2048)
  .optional()
  .transform((v) => (v === "" ? undefined : v))
  .refine(
    (v) => v === undefined || isValidDeepLinkUri(v),
    "Deep link URI must use a valid app scheme (e.g. myapp://open/item).",
  );

export const linkRulesSchema = z
  .object({
    schedule: z
      .object({
        start: optionalIsoString,
        end: optionalIsoString,
      })
      .strict()
      .optional(),
    devices: z
      .object({
        ios: optionalUrlString,
        android: optionalUrlString,
        desktop: optionalUrlString,
      })
      .strict()
      .optional(),
    geo: z
      .array(
        z
          .object({
            countries: z
              .array(
                z
                  .string()
                  .trim()
                  .transform((c) => c.toUpperCase())
                  .refine(
                    (c) => ISO_COUNTRY_REGEX.test(c),
                    "Country codes must be 2-letter ISO codes (e.g. NG, US).",
                  ),
              )
              .min(1, "Select at least one country.")
              .max(50),
            url: z.string().trim().min(1, "Geo rule URL is required.").max(2048),
          })
          .strict(),
      )
      .max(
        LINK_RULES_CONFIG.maxRulesPerType,
        `At most ${LINK_RULES_CONFIG.maxRulesPerType} geo rules are allowed.`,
      )
      .optional(),
    languages: z
      .array(
        z
          .object({
            langs: z
              .array(
                z
                  .string()
                  .trim()
                  .refine(
                    (l) => BCP47_LANG_REGEX.test(l),
                    "Language tags must be valid codes like en, fr, or fr-CA.",
                  ),
              )
              .min(1, "Add at least one language code.")
              .max(20),
            url: z
              .string()
              .trim()
              .min(1, "Language rule URL is required.")
              .max(2048),
          })
          .strict(),
      )
      .max(
        LINK_RULES_CONFIG.maxRulesPerType,
        `At most ${LINK_RULES_CONFIG.maxRulesPerType} language rules are allowed.`,
      )
      .optional(),
    ab: z
      .array(
        z
          .object({
            url: z
              .string()
              .trim()
              .min(1, "A/B variant URL is required.")
              .max(2048),
            weight: z
              .number()
              .int("Weights must be whole numbers.")
              .min(1, "Each A/B variant weight must be at least 1%.")
              .max(100, "Each A/B variant weight must be at most 100%."),
          })
          .strict(),
      )
      .max(
        LINK_RULES_CONFIG.maxRulesPerType,
        `At most ${LINK_RULES_CONFIG.maxRulesPerType} A/B variants are allowed.`,
      )
      .optional(),
    deepLink: z
      .object({
        ios: optionalDeepLinkUri,
        android: optionalDeepLinkUri,
        fallback: z
          .string()
          .trim()
          .min(1, "Deep link fallback URL is required.")
          .max(2048),
      })
      .strict()
      .optional(),
    appendUtm: z
      .object({
        source: optionalUtmValue,
        medium: optionalUtmValue,
        campaign: optionalUtmValue,
        term: optionalUtmValue,
        content: optionalUtmValue,
      })
      .strict()
      .optional(),
  })
  .strict();

export type LinkRulesValidationResult =
  | { ok: true; rules: LinkRules | null; byteSize: number }
  | { ok: false; code: string; message: string };

/**
 * Validates, normalizes, and size-checks a link's smart routing rules:
 * - Max 10 rules per type
 * - No duplicate countries, languages, or A/B destination URLs
 * - A/B weights must sum to exactly 100
 * - Every destination URL validated via `validateDestination`
 * - Serialized JSON size <= 4 KB so Redis cache entries stay fast & compact
 */
export async function validateLinkRules(
  raw: unknown,
  urlOpts?: ValidateDestinationOptions,
): Promise<LinkRulesValidationResult> {
  if (raw === null || raw === undefined) {
    return { ok: true, rules: null, byteSize: 0 };
  }

  const parsed = linkRulesSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      code: "INVALID_RULES",
      message: parsed.error.issues[0]?.message ?? "Invalid routing rules.",
    };
  }

  const input = parsed.data;
  const normalized: LinkRules = {};

  // 1. Schedule window
  if (input.schedule && (input.schedule.start || input.schedule.end)) {
    const startMs = input.schedule.start
      ? Date.parse(input.schedule.start)
      : null;
    const endMs = input.schedule.end ? Date.parse(input.schedule.end) : null;
    if (startMs !== null && endMs !== null && endMs <= startMs) {
      return {
        ok: false,
        code: "INVALID_RULES",
        message: "Schedule end date must be after the start date.",
      };
    }
    normalized.schedule = {
      ...(input.schedule.start
        ? { start: new Date(startMs!).toISOString() }
        : {}),
      ...(input.schedule.end ? { end: new Date(endMs!).toISOString() } : {}),
    };
  }

  // 2. Device targets
  if (
    input.devices &&
    (input.devices.ios || input.devices.android || input.devices.desktop)
  ) {
    const devices: NonNullable<LinkRules["devices"]> = {};
    for (const key of ["ios", "android", "desktop"] as const) {
      const candidate = input.devices[key];
      if (!candidate) continue;
      const check = await validateDestination(candidate, urlOpts);
      if (!check.ok) {
        return {
          ok: false,
          code: check.code,
          message: `Device (${key}) URL: ${check.message}`,
        };
      }
      devices[key] = check.url;
    }
    if (Object.keys(devices).length > 0) {
      normalized.devices = devices;
    }
  }

  // 3. Geo rules (no duplicate countries)
  if (input.geo && input.geo.length > 0) {
    const seenCountries = new Set<string>();
    const geoRules: NonNullable<LinkRules["geo"]> = [];
    for (let i = 0; i < input.geo.length; i += 1) {
      const rule = input.geo[i]!;
      const uniqueCountries: string[] = [];
      for (const country of rule.countries) {
        if (seenCountries.has(country)) {
          return {
            ok: false,
            code: "INVALID_RULES",
            message: `Duplicate country "${country}" in geo rules.`,
          };
        }
        seenCountries.add(country);
        uniqueCountries.push(country);
      }
      const check = await validateDestination(rule.url, urlOpts);
      if (!check.ok) {
        return {
          ok: false,
          code: check.code,
          message: `Geo rule #${i + 1} URL: ${check.message}`,
        };
      }
      geoRules.push({ countries: uniqueCountries, url: check.url });
    }
    normalized.geo = geoRules;
  }

  // 4. Language rules (no duplicate normalized language tags)
  if (input.languages && input.languages.length > 0) {
    const seenLangs = new Set<string>();
    const langRules: NonNullable<LinkRules["languages"]> = [];
    for (let i = 0; i < input.languages.length; i += 1) {
      const rule = input.languages[i]!;
      const normalizedLangs: string[] = [];
      for (const rawLang of rule.langs) {
        const lower = rawLang.toLowerCase();
        if (seenLangs.has(lower)) {
          return {
            ok: false,
            code: "INVALID_RULES",
            message: `Duplicate language "${rawLang}" in language rules.`,
          };
        }
        seenLangs.add(lower);
        // Preserve standard casing like fr-CA
        const parts = rawLang.split("-");
        const formatted =
          parts.length === 2
            ? `${parts[0]!.toLowerCase()}-${parts[1]!.toUpperCase()}`
            : parts[0]!.toLowerCase();
        normalizedLangs.push(formatted);
      }
      const check = await validateDestination(rule.url, urlOpts);
      if (!check.ok) {
        return {
          ok: false,
          code: check.code,
          message: `Language rule #${i + 1} URL: ${check.message}`,
        };
      }
      langRules.push({ langs: normalizedLangs, url: check.url });
    }
    normalized.languages = langRules;
  }

  // 5. A/B variants (weights must sum to 100, no duplicate URLs)
  if (input.ab && input.ab.length > 0) {
    if (input.ab.length < 2) {
      return {
        ok: false,
        code: "INVALID_RULES",
        message: "A/B testing requires at least 2 variants.",
      };
    }
    const weightSum = input.ab.reduce((acc, item) => acc + item.weight, 0);
    if (weightSum !== 100) {
      return {
        ok: false,
        code: "INVALID_RULES",
        message: `A/B variant weights must sum to 100 (currently ${weightSum}).`,
      };
    }
    const seenUrls = new Set<string>();
    const variants: NonNullable<LinkRules["ab"]> = [];
    for (let i = 0; i < input.ab.length; i += 1) {
      const variant = input.ab[i]!;
      const check = await validateDestination(variant.url, urlOpts);
      if (!check.ok) {
        return {
          ok: false,
          code: check.code,
          message: `A/B variant #${i + 1} URL: ${check.message}`,
        };
      }
      if (seenUrls.has(check.url)) {
        return {
          ok: false,
          code: "INVALID_RULES",
          message: `Duplicate URL in A/B variants: ${check.url}`,
        };
      }
      seenUrls.add(check.url);
      variants.push({ url: check.url, weight: variant.weight });
    }
    normalized.ab = variants;
  }

  // 6. Deep link
  if (input.deepLink) {
    if (!input.deepLink.ios && !input.deepLink.android) {
      return {
        ok: false,
        code: "INVALID_RULES",
        message: "Deep linking requires at least an iOS or Android app URI.",
      };
    }
    const fallbackCheck = await validateDestination(
      input.deepLink.fallback,
      urlOpts,
    );
    if (!fallbackCheck.ok) {
      return {
        ok: false,
        code: fallbackCheck.code,
        message: `Deep link fallback URL: ${fallbackCheck.message}`,
      };
    }
    normalized.deepLink = {
      ...(input.deepLink.ios ? { ios: input.deepLink.ios } : {}),
      ...(input.deepLink.android ? { android: input.deepLink.android } : {}),
      fallback: fallbackCheck.url,
    };
  }

  // 7. Append UTM
  if (input.appendUtm) {
    const utm: NonNullable<LinkRules["appendUtm"]> = {};
    if (input.appendUtm.source) utm.source = input.appendUtm.source;
    if (input.appendUtm.medium) utm.medium = input.appendUtm.medium;
    if (input.appendUtm.campaign) utm.campaign = input.appendUtm.campaign;
    if (input.appendUtm.term) utm.term = input.appendUtm.term;
    if (input.appendUtm.content) utm.content = input.appendUtm.content;
    if (Object.keys(utm).length > 0) {
      normalized.appendUtm = utm;
    }
  }

  if (Object.keys(normalized).length === 0) {
    return { ok: true, rules: null, byteSize: 0 };
  }

  const serialized = JSON.stringify(normalized);
  const byteSize = new TextEncoder().encode(serialized).byteLength;
  if (byteSize > LINK_RULES_CONFIG.maxSerializedBytes) {
    return {
      ok: false,
      code: "RULES_TOO_LARGE",
      message: `Rule set exceeds the ${LINK_RULES_CONFIG.maxSerializedBytes}-byte cache budget (${byteSize} bytes).`,
    };
  }

  return { ok: true, rules: normalized, byteSize };
}

