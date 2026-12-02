import { and, eq, inArray } from "drizzle-orm";
import { generateCode, isReservedCode } from "@/lib/codes";
import {
  ALIAS_REGEX,
  CACHE_TTLS,
  CODE_GENERATION_MAX_RETRIES,
  DEFAULT_REDIRECT_TYPE,
  REDIS_KEYS,
} from "@/lib/config";
import {
  db,
  links,
  linkTags,
  tags,
  type LinkQrStyle,
  type LinkRules,
} from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { randomBase64Url, sha256Hex } from "@/lib/http/crypto";
import { hashLinkPassword, validateLinkPasswordInput } from "@/lib/links/password";
import { toCachedLinkEntry } from "@/lib/redirect/cache";
import { validateLinkRules } from "@/lib/redirect/rules-schema";
import type { CachedLinkEntry } from "@/lib/redirect/types";
import { redis } from "@/lib/redis";
import { writeAuditLog } from "@/lib/safety/audit";
import {
  checkDestinationSafety,
  enqueueLinkRescan,
  type SafetyCheckResult,
} from "@/lib/safety/provider";
import {
  validateDestination,
  type ValidateDestinationResult,
} from "@/lib/url/validate";

export class LinkServiceError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus: number) {
    super(message);
    this.name = "LinkServiceError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface CreateLinkInput {
  longUrl: string;
  ownerId?: string | null;
  alias?: string | null;
  title?: string | null;
  notes?: string | null;
  tagIds?: number[];
  qrStyle?: LinkQrStyle | null;
  expiresAt?: Date | null;
  maxClicks?: number | null;
  fallbackUrl?: string | null;
  password?: string | null;
  rules?: LinkRules | null;
  ipHash: string;
  domainId?: number | null;
  redirectType?: number;
}

export interface CreatedLinkResult {
  id: number;
  code: string;
  shortUrl: string;
  longUrl: string;
  safetyStatus?: "unknown" | "safe" | "flagged" | "malicious";
  createdAt: Date;
  manageToken?: string;
}

export interface InsertLinkRowInput {
  code: string;
  longUrl: string;
  domainId: number | null;
  ownerId: string | null;
  manageTokenHash: string | null;
  title: string | null;
  notes?: string | null;
  qrStyle?: LinkQrStyle | null;
  expiresAt?: Date | null;
  maxClicks?: number | null;
  fallbackUrl?: string | null;
  passwordHash?: string | null;
  rules?: LinkRules | null;
  redirectType: number;
  isCustomAlias: boolean;
  createdIpHash: string;
  safetyStatus?: "unknown" | "safe" | "flagged" | "malicious";
  safetyCheckedAt?: Date | null;
}

export interface InsertedLinkRow {
  id: number;
  code: string;
  longUrl: string;
  redirectType: number;
  status: "active" | "disabled" | "blocked" | "expired" | "archived";
  safetyStatus?: "unknown" | "safe" | "flagged" | "malicious";
  expiresAt: Date | null;
  maxClicks: number | null;
  passwordHash: string | null;
  rules: LinkRules | null;
  fallbackUrl: string | null;
  createdAt: Date;
}

export interface CreateLinkDeps {
  validateUrl?: (url: string) => Promise<ValidateDestinationResult>;
  checkSafety?: (url: string) => Promise<SafetyCheckResult>;
  enqueueRescan?: (linkId: number) => Promise<void>;
  generateShortCode?: () => string;
  insertLink?: (row: InsertLinkRowInput) => Promise<InsertedLinkRow | null>;
  cacheLink?: (code: string, entry: CachedLinkEntry) => Promise<void>;
  baseUrl?: string;
}

async function defaultInsertLink(
  row: InsertLinkRowInput,
): Promise<InsertedLinkRow | null> {
  const inserted = await db
    .insert(links)
    .values({
      code: row.code,
      longUrl: row.longUrl,
      domainId: row.domainId,
      ownerId: row.ownerId,
      manageTokenHash: row.manageTokenHash,
      title: row.title,
      notes: row.notes ?? null,
      qrStyle: row.qrStyle ?? null,
      expiresAt: row.expiresAt ?? null,
      maxClicks: row.maxClicks ?? null,
      fallbackUrl: row.fallbackUrl ?? null,
      passwordHash: row.passwordHash ?? null,
      rules: row.rules ?? null,
      redirectType: row.redirectType,
      isCustomAlias: row.isCustomAlias,
      createdIpHash: row.createdIpHash,
      safetyStatus: row.safetyStatus ?? "unknown",
      safetyCheckedAt: row.safetyCheckedAt ?? null,
    })
    .onConflictDoNothing({ target: links.code })
    .returning({
      id: links.id,
      code: links.code,
      longUrl: links.longUrl,
      redirectType: links.redirectType,
      status: links.status,
      safetyStatus: links.safetyStatus,
      expiresAt: links.expiresAt,
      maxClicks: links.maxClicks,
      passwordHash: links.passwordHash,
      rules: links.rules,
      fallbackUrl: links.fallbackUrl,
      createdAt: links.createdAt,
    });

  const first = inserted[0];
  if (!first) {
    return null;
  }

  return first;
}

async function defaultCacheLink(
  code: string,
  entry: CachedLinkEntry,
): Promise<void> {
  const pipeline = redis.pipeline();
  pipeline.set(REDIS_KEYS.link(code), entry, {
    ex: CACHE_TTLS.redisLinkSeconds,
  });
  pipeline.del(REDIS_KEYS.notFound(code));
  await pipeline.exec();
}

/**
 * Validates and normalizes the destination URL, persists the link in Postgres
 * (with ON CONFLICT DO NOTHING + up to 5 collision retries for random codes),
 * generates a one-time `manageToken` for anonymous links, and writes through
 * to Redis `l:{code}` with a 30-day TTL.
 */
export async function createLink(
  input: CreateLinkInput,
  deps: CreateLinkDeps = {},
): Promise<CreatedLinkResult> {
  const baseUrl = (deps.baseUrl ?? serverEnv.BASE_URL).replace(/\/+$/, "");
  const validateUrl =
    deps.validateUrl ?? ((url: string) => validateDestination(url, { baseUrl }));
  const generateShortCode = deps.generateShortCode ?? (() => generateCode());
  const insertLink = deps.insertLink ?? defaultInsertLink;
  const cacheLink = deps.cacheLink ?? defaultCacheLink;

  const validated = await validateUrl(input.longUrl);
  if (!validated.ok) {
    throw new LinkServiceError(validated.code, validated.message, 400);
  }

  // Run synchronous safety check (heuristics + Web Risk/URLhaus with 1.5s timeout).
  // Skip live external/Redis lookup only when unit tests inject a stub insertLink
  // without an explicit checkSafety mock.
  const safetyResult: SafetyCheckResult = deps.checkSafety
    ? await deps.checkSafety(validated.url)
    : deps.insertLink
      ? { verdict: "safe", reasons: [] }
      : await checkDestinationSafety(validated.url);

  if (safetyResult.verdict === "malicious") {
    if (!deps.insertLink) {
      await writeAuditLog({
        actorId: input.ownerId ?? null,
        action: "safety.creation_rejected",
        targetType: "url",
        targetId: validated.hostname,
        meta: {
          reasons: safetyResult.reasons,
          provider: safetyResult.provider ?? null,
        },
      }).catch(() => {});
    }
    throw new LinkServiceError(
      "UNSAFE_URL",
      "This destination URL was flagged as unsafe and cannot be shortened.",
      400,
    );
  }

  const safetyStatus = safetyResult.verdict;
  const safetyCheckedAt = safetyStatus === "unknown" ? null : new Date();

  const ownerId = input.ownerId ?? null;
  const trimmedAlias = input.alias?.trim() ?? "";
  const isCustomAlias = trimmedAlias.length > 0;

  if (isCustomAlias) {
    if (!ownerId) {
      throw new LinkServiceError(
        "ALIAS_REQUIRES_AUTH",
        "Custom aliases are available to signed-in users only.",
        403,
      );
    }

    if (!ALIAS_REGEX.test(trimmedAlias)) {
      throw new LinkServiceError(
        "INVALID_ALIAS",
        "Custom alias must be 3–32 characters using letters, numbers, hyphens, or underscores.",
        400,
      );
    }

    if (isReservedCode(trimmedAlias)) {
      throw new LinkServiceError(
        "RESERVED_ALIAS",
        "That custom alias is reserved and cannot be used.",
        400,
      );
    }
  }

  const manageToken = ownerId ? undefined : randomBase64Url(32);
  const manageTokenHash = manageToken ? await sha256Hex(manageToken) : null;
  const title = input.title?.trim() ? input.title.trim() : null;
  const notes = input.notes?.trim() ? input.notes.trim() : null;
  const qrStyle = ownerId && input.qrStyle ? input.qrStyle : null;
  const expiresAt = ownerId && input.expiresAt ? input.expiresAt : null;
  const maxClicks = ownerId && input.maxClicks ? input.maxClicks : null;
  let fallbackUrl: string | null = null;
  if (ownerId && input.fallbackUrl?.trim()) {
    const fbCheck = await validateUrl(input.fallbackUrl.trim());
    if (!fbCheck.ok) {
      throw new LinkServiceError(
        fbCheck.code,
        `Fallback URL: ${fbCheck.message}`,
        400,
      );
    }
    fallbackUrl = fbCheck.url;
  }

  let passwordHash: string | null = null;
  if (ownerId && input.password) {
    const pwErr = validateLinkPasswordInput(input.password);
    if (pwErr) {
      throw new LinkServiceError("INVALID_PASSWORD", pwErr, 400);
    }
    passwordHash = await hashLinkPassword(input.password);
  }

  let validatedRules: LinkRules | null = null;
  if (ownerId && input.rules !== undefined && input.rules !== null) {
    const rulesRes = await validateLinkRules(input.rules, { baseUrl });
    if (!rulesRes.ok) {
      throw new LinkServiceError(rulesRes.code, rulesRes.message, 400);
    }
    validatedRules = rulesRes.rules;
  }

  const redirectType = input.redirectType ?? DEFAULT_REDIRECT_TYPE;
  const domainId = input.domainId ?? null;

  let createdRow: InsertedLinkRow | null = null;

  if (isCustomAlias) {
    createdRow = await insertLink({
      code: trimmedAlias,
      longUrl: validated.url,
      domainId,
      ownerId,
      manageTokenHash,
      title,
      notes,
      qrStyle,
      expiresAt,
      maxClicks,
      fallbackUrl,
      passwordHash,
      rules: validatedRules,
      redirectType,
      isCustomAlias: true,
      createdIpHash: input.ipHash,
      safetyStatus,
      safetyCheckedAt,
    });

    if (!createdRow) {
      throw new LinkServiceError(
        "ALIAS_TAKEN",
        "That custom alias is already in use.",
        409,
      );
    }
  } else {
    for (let attempt = 0; attempt < CODE_GENERATION_MAX_RETRIES; attempt++) {
      const code = generateShortCode();
      const row = await insertLink({
        code,
        longUrl: validated.url,
        domainId,
        ownerId,
        manageTokenHash,
        title,
        notes,
        qrStyle,
        expiresAt,
        maxClicks,
        fallbackUrl,
        passwordHash,
        rules: validatedRules,
        redirectType,
        isCustomAlias: false,
        createdIpHash: input.ipHash,
        safetyStatus,
        safetyCheckedAt,
      });

      if (row) {
        createdRow = row;
        break;
      }
    }

    if (!createdRow) {
      throw new LinkServiceError(
        "CODE_GENERATION_FAILED",
        "Could not allocate a unique short code. Please try again.",
        500,
      );
    }
  }

  // Attach owner-scoped tags if supplied for a signed-in creation.
  if (ownerId && input.tagIds && input.tagIds.length > 0 && !deps.insertLink) {
    const uniqueTagIds = [...new Set(input.tagIds)];
    const ownedTags = await db
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.ownerId, ownerId), inArray(tags.id, uniqueTagIds)));
    if (ownedTags.length > 0) {
      await db
        .insert(linkTags)
        .values(ownedTags.map((t) => ({ linkId: createdRow.id, tagId: t.id })))
        .onConflictDoNothing();
    }
  }

  // Record heuristic/flagged reasons in audit log; enqueue async rescan for unknown.
  if (safetyStatus === "flagged" && !deps.insertLink) {
    await writeAuditLog({
      actorId: ownerId,
      action: "safety.creation_flagged",
      targetType: "link",
      targetId: createdRow.id,
      meta: {
        code: createdRow.code,
        reasons: safetyResult.reasons,
        provider: safetyResult.provider ?? null,
      },
    }).catch(() => {});
  } else if (safetyStatus === "unknown") {
    const enqueue = deps.enqueueRescan ?? (deps.insertLink ? undefined : enqueueLinkRescan);
    if (enqueue) {
      await enqueue(createdRow.id).catch(() => {});
    }
  }

  // Write-through to Redis `l:{code}` with 30-day TTL.
  const cacheEntry = toCachedLinkEntry({
    ...createdRow,
    safetyStatus: createdRow.safetyStatus ?? safetyStatus,
  });
  await cacheLink(createdRow.code, cacheEntry);

  const result: CreatedLinkResult = {
    id: createdRow.id,
    code: createdRow.code,
    shortUrl: `${baseUrl}/${createdRow.code}`,
    longUrl: createdRow.longUrl,
    safetyStatus: createdRow.safetyStatus ?? safetyStatus,
    createdAt: createdRow.createdAt,
  };

  if (manageToken) {
    result.manageToken = manageToken;
  }

  return result;
}

