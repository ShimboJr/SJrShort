import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { generateCode, isReservedCode } from "@/lib/codes";
import {
  ALIAS_REGEX,
  BULK_IMPORT_CONFIG,
  CACHE_TTLS,
  DEFAULT_REDIRECT_TYPE,
  REDIS_KEYS,
} from "@/lib/config";
import { blockedDomains, db, links, linkTags, tags } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";
import { sha256Hex } from "@/lib/http/crypto";
import { getClientIp, hashIp } from "@/lib/http/ip";
import type { ImportRowReport } from "@/lib/links/csv";
import { checkBulkImportRateLimit } from "@/lib/ratelimit";
import { toCachedLinkEntry } from "@/lib/redirect/cache";
import { redis } from "@/lib/redis";
import { getDomainCandidates } from "@/lib/safety/blocklist";
import { runHeuristicChecks } from "@/lib/safety/heuristics";
import { validateDestination } from "@/lib/url/validate";

export const runtime = "nodejs";
export const maxDuration = 60;

const importRowSchema = z.object({
  rowNumber: z.number().int().positive().optional(),
  url: z.string().max(2048),
  alias: z.string().max(64).optional(),
  title: z.string().max(200).optional(),
  tags: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
  expires_at: z.string().max(64).optional(),
});

const bulkImportBodySchema = z
  .object({
    rows: z
      .array(importRowSchema)
      .min(1, "Provide at least one row to import.")
      .max(
        BULK_IMPORT_CONFIG.maxRows,
        `At most ${BULK_IMPORT_CONFIG.maxRows} rows can be imported at once.`,
      ),
  })
  .strict();

interface PreparedRow {
  rowNumber: number;
  rawUrl: string;
  normalizedUrl: string;
  code: string;
  isCustomAlias: boolean;
  title: string | null;
  tagNames: string[];
  expiresAt: Date | null;
  safetyStatus: "unknown" | "flagged";
  idempRedisKey: string;
}

async function resolveAllOwnerTags(
  userId: string,
  allTagNames: Set<string>,
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (allTagNames.size === 0) return map;

  const uniqueNames = [...allTagNames];
  // Insert any missing tags in one statement
  await db
    .insert(tags)
    .values(uniqueNames.map((name) => ({ ownerId: userId, name })))
    .onConflictDoNothing();

  const existing = await db
    .select({ id: tags.id, name: tags.name })
    .from(tags)
    .where(and(eq(tags.ownerId, userId), inArray(tags.name, uniqueNames)));

  for (const row of existing) {
    map.set(row.name.toLowerCase(), row.id);
  }
  return map;
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return apiErrorResponse(
      "FORBIDDEN_ORIGIN",
      "Cross-origin requests are not allowed.",
      403,
    );
  }

  let user;
  try {
    user = await requireUser();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return apiErrorResponse(err.code, err.message, err.httpStatus);
    }
    throw err;
  }

  const rl = await checkBulkImportRateLimit(user.id);
  if (!rl.allowed) {
    return apiErrorResponse(
      "RATE_LIMITED",
      "Too many CSV imports. Please try again later.",
      429,
      { "Retry-After": String(rl.retryAfterSeconds) },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse("INVALID_JSON", "Invalid JSON body.", 400);
  }

  const parsed = bulkImportBodySchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid import payload.",
      400,
    );
  }

  const baseUrl = serverEnv.BASE_URL.replace(/\/+$/, "");
  const ipHash = await hashIp(getClientIp(request));
  const inputRows = parsed.data.rows;

  // Pre-collect unique tag names & snapshot blocked domains once (avoids 1,000 per-row Redis/DB RTTs)
  const allTagNames = new Set<string>();
  for (const r of inputRows) {
    if (r.tags) {
      for (const t of r.tags) {
        if (t.trim()) allTagNames.add(t.trim());
      }
    }
  }
  const [tagMap, blockedRows] = await Promise.all([
    resolveAllOwnerTags(user.id, allTagNames),
    db.select({ domain: blockedDomains.domain }).from(blockedDomains),
  ]);
  const blockedDomainSet = new Set(
    blockedRows.map((b) => b.domain.trim().toLowerCase()),
  );
  const checkBlockedDomainFast = async (hostname: string): Promise<boolean> =>
    getDomainCandidates(hostname).some((c) => blockedDomainSet.has(c));

  const reports: ImportRowReport[] = [];
  const seenRowHashesInBatch = new Set<string>();
  const seenAliasesInBatch = new Set<string>();
  let createdCount = 0;
  let skippedCount = 0;
  let errorCount = 0;

  // Process in chunks of 100
  for (
    let offset = 0;
    offset < inputRows.length;
    offset += BULK_IMPORT_CONFIG.chunkSize
  ) {
    const chunk = inputRows.slice(offset, offset + BULK_IMPORT_CONFIG.chunkSize);

    // 1. Compute per-row idempotency keys & batch-check Redis in one MGET
    const chunkMeta = await Promise.all(
      chunk.map(async (row, idx) => {
        const rowNumber = row.rowNumber ?? offset + idx + 2;
        const canonicalSig = `${row.url.trim()}|${(row.alias ?? "").trim()}|${(row.title ?? "").trim()}|${(row.expires_at ?? "").trim()}`;
        const rowHash = (await sha256Hex(canonicalSig)).slice(0, 24);
        const idempRedisKey = REDIS_KEYS.importRowIdempotency(user.id, rowHash);
        return { row, rowNumber, rowHash, idempRedisKey };
      }),
    );

    const existingIdemp = await redis
      .mget<Array<{ code: string; shortUrl: string } | string | null>>(
        ...chunkMeta.map((m) => m.idempRedisKey),
      )
      .catch(() => chunkMeta.map(() => null));

    const prepared: PreparedRow[] = [];

    for (let i = 0; i < chunkMeta.length; i += 1) {
      const { row, rowNumber, rowHash, idempRedisKey } = chunkMeta[i]!;
      const rawUrl = row.url.trim();
      const rawAlias = row.alias?.trim() || "";

      // Check per-row idempotency (previously imported)
      const cachedHit = existingIdemp[i];
      if (cachedHit) {
        const parsedHit =
          typeof cachedHit === "string"
            ? (JSON.parse(cachedHit) as { code: string; shortUrl: string })
            : cachedHit;
        skippedCount += 1;
        reports.push({
          rowNumber,
          url: rawUrl,
          alias: rawAlias || null,
          status: "skipped",
          code: parsedHit.code,
          shortUrl: parsedHit.shortUrl,
          reason: "Already imported (idempotent skip)",
        });
        continue;
      }

      // Check duplicate row inside same CSV file
      if (seenRowHashesInBatch.has(rowHash)) {
        skippedCount += 1;
        reports.push({
          rowNumber,
          url: rawUrl,
          alias: rawAlias || null,
          status: "skipped",
          reason: "Duplicate row in CSV",
        });
        continue;
      }
      seenRowHashesInBatch.add(rowHash);

      // Validate destination URL against preloaded blocklist snapshot
      const urlCheck = await validateDestination(rawUrl, {
        baseUrl,
        checkBlockedDomain: checkBlockedDomainFast,
      });
      if (!urlCheck.ok) {
        errorCount += 1;
        reports.push({
          rowNumber,
          url: rawUrl,
          alias: rawAlias || null,
          status: "error",
          reason: urlCheck.message,
        });
        continue;
      }

      // Synchronous heuristic safety check (external rescans run via cron)
      const heuristic = runHeuristicChecks(urlCheck.url);

      // Validate optional custom alias
      let code: string;
      let isCustomAlias = false;
      if (rawAlias) {
        if (!ALIAS_REGEX.test(rawAlias)) {
          errorCount += 1;
          reports.push({
            rowNumber,
            url: rawUrl,
            alias: rawAlias,
            status: "error",
            reason:
              "Alias must be 3–32 chars (letters, numbers, hyphens, underscores).",
          });
          continue;
        }
        if (isReservedCode(rawAlias)) {
          errorCount += 1;
          reports.push({
            rowNumber,
            url: rawUrl,
            alias: rawAlias,
            status: "error",
            reason: "Alias is reserved.",
          });
          continue;
        }
        if (seenAliasesInBatch.has(rawAlias)) {
          skippedCount += 1;
          reports.push({
            rowNumber,
            url: rawUrl,
            alias: rawAlias,
            status: "skipped",
            reason: "Duplicate alias in CSV",
          });
          continue;
        }
        seenAliasesInBatch.add(rawAlias);
        code = rawAlias;
        isCustomAlias = true;
      } else {
        code = generateCode();
      }

      // Validate optional expires_at
      let expiresAt: Date | null = null;
      if (row.expires_at?.trim()) {
        const parsedDate = new Date(row.expires_at.trim());
        if (Number.isNaN(parsedDate.getTime())) {
          errorCount += 1;
          reports.push({
            rowNumber,
            url: rawUrl,
            alias: rawAlias || null,
            status: "error",
            reason: "Invalid expires_at date-time.",
          });
          continue;
        }
        expiresAt = parsedDate;
      }

      prepared.push({
        rowNumber,
        rawUrl,
        normalizedUrl: urlCheck.url,
        code,
        isCustomAlias,
        title: row.title?.trim() ? row.title.trim().slice(0, 200) : null,
        tagNames: row.tags ?? [],
        expiresAt,
        safetyStatus: heuristic.verdict === "flagged" ? "flagged" : "unknown",
        idempRedisKey,
      });
    }

    if (prepared.length === 0) continue;

    // 2. Bulk INSERT this 100-row chunk with ON CONFLICT DO NOTHING
    const inserted = await db
      .insert(links)
      .values(
        prepared.map((p) => ({
          code: p.code,
          longUrl: p.normalizedUrl,
          ownerId: user.id,
          title: p.title,
          redirectType: DEFAULT_REDIRECT_TYPE,
          isCustomAlias: p.isCustomAlias,
          expiresAt: p.expiresAt,
          safetyStatus: p.safetyStatus,
          createdIpHash: ipHash,
        })),
      )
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
      });

    const insertedByCode = new Map(inserted.map((r) => [r.code, r]));
    const tagAssignments: Array<{ linkId: number; tagId: number }> = [];
    const redisPipe = redis.pipeline();
    const rescanIds: number[] = [];

    for (const p of prepared) {
      let rowObj = insertedByCode.get(p.code);

      // If a random code collided (rare), retry once individually
      if (!rowObj && !p.isCustomAlias) {
        const retryCode = generateCode();
        const retryInserted = await db
          .insert(links)
          .values({
            code: retryCode,
            longUrl: p.normalizedUrl,
            ownerId: user.id,
            title: p.title,
            redirectType: DEFAULT_REDIRECT_TYPE,
            isCustomAlias: false,
            expiresAt: p.expiresAt,
            safetyStatus: p.safetyStatus,
            createdIpHash: ipHash,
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
          });
        rowObj = retryInserted[0];
      }

      if (!rowObj) {
        errorCount += 1;
        reports.push({
          rowNumber: p.rowNumber,
          url: p.rawUrl,
          alias: p.isCustomAlias ? p.code : null,
          status: "error",
          reason: p.isCustomAlias
            ? `Alias "${p.code}" is already taken.`
            : "Short code collision; please retry.",
        });
        continue;
      }

      const shortUrl = `${baseUrl}/${rowObj.code}`;
      createdCount += 1;
      reports.push({
        rowNumber: p.rowNumber,
        url: p.rawUrl,
        alias: p.isCustomAlias ? rowObj.code : null,
        status: "created",
        code: rowObj.code,
        shortUrl,
      });

      // Collect tag links
      for (const name of p.tagNames) {
        const tagId = tagMap.get(name.toLowerCase());
        if (tagId) {
          tagAssignments.push({ linkId: rowObj.id, tagId });
        }
      }

      // Queue Redis write-through + row idempotency record
      redisPipe.set(REDIS_KEYS.link(rowObj.code), toCachedLinkEntry(rowObj), {
        ex: CACHE_TTLS.redisLinkSeconds,
      });
      redisPipe.del(REDIS_KEYS.notFound(rowObj.code));
      redisPipe.set(
        p.idempRedisKey,
        JSON.stringify({ code: rowObj.code, shortUrl }),
        { ex: BULK_IMPORT_CONFIG.rowIdempotencyTtlSeconds },
      );

      if (p.safetyStatus === "unknown") {
        rescanIds.push(rowObj.id);
      }
    }

    if (tagAssignments.length > 0) {
      await db.insert(linkTags).values(tagAssignments).onConflictDoNothing();
    }

    if (rescanIds.length > 0) {
      const [firstRescan, ...restRescans] = rescanIds.map(String);
      if (firstRescan) {
        redisPipe.sadd(REDIS_KEYS.rescanQueue, firstRescan, ...restRescans);
      }
    }

    await redisPipe.exec().catch(() => {});
  }

  reports.sort((a, b) => a.rowNumber - b.rowNumber);

  return NextResponse.json(
    {
      summary: {
        total: inputRows.length,
        created: createdCount,
        skipped: skippedCount,
        errors: errorCount,
      },
      results: reports,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

