import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gte,
  ilike,
  inArray,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { getSevenDaySparklines } from "@/lib/analytics/query";
import { isReservedCode } from "@/lib/codes";
import { ALIAS_REGEX, CACHE_TTLS, REDIS_KEYS } from "@/lib/config";
import {
  db,
  links,
  linkTags,
  tags,
  type LinkQrStyle,
  type LinkRules,
} from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { toCachedLinkEntry } from "@/lib/redirect/cache";
import { validateLinkRules } from "@/lib/redirect/rules-schema";
import type { CachedLinkStatus } from "@/lib/redirect/types";
import { redis } from "@/lib/redis";
import { writeAuditLog } from "@/lib/safety/audit";
import {
  checkDestinationSafety,
  enqueueLinkRescan,
} from "@/lib/safety/provider";
import { validateDestination } from "@/lib/url/validate";
import { LinkServiceError } from "./create";
import { hashLinkPassword, validateLinkPasswordInput } from "./password";

export interface TagSummary {
  id: number;
  name: string;
}

export interface DashboardLinkDto {
  id: number;
  code: string;
  shortUrl: string;
  longUrl: string;
  title: string | null;
  notes: string | null;
  status: CachedLinkStatus;
  redirectType: number;
  isCustomAlias: boolean;
  aliasChangedAt: string | null;
  clickCount: number;
  lastClickAt: string | null;
  safetyStatus: "unknown" | "safe" | "flagged" | "malicious";
  health: "unknown" | "healthy" | "broken";
  healthFailures: number;
  healthCheckedAt: string | null;
  qrStyle: LinkQrStyle | null;
  expiresAt: string | null;
  maxClicks: number | null;
  fallbackUrl: string | null;
  rules: LinkRules | null;
  hasPassword: boolean;
  createdAt: string;
  updatedAt: string;
  tags: TagSummary[];
  sparkline7d: number[];
}

export type LinkSortField = "createdAt" | "clickCount" | "title";
export type SortOrder = "asc" | "desc";

export interface ListOwnerLinksParams {
  query?: string;
  status?: CachedLinkStatus | "all";
  tagIds?: number[];
  from?: Date | null;
  to?: Date | null;
  sort?: LinkSortField;
  order?: SortOrder;
  cursor?: string | null;
  limit?: number;
}

interface CursorPayload {
  id: number;
  v: string | number;
}

function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(raw: string | null | undefined): CursorPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    ) as Partial<CursorPayload>;
    if (
      typeof parsed.id === "number" &&
      Number.isInteger(parsed.id) &&
      (typeof parsed.v === "string" || typeof parsed.v === "number")
    ) {
      return { id: parsed.id, v: parsed.v };
    }
    return null;
  } catch {
    return null;
  }
}

interface SelectedLinkRow {
  id: number;
  code: string;
  longUrl: string;
  title: string | null;
  notes: string | null;
  status: CachedLinkStatus;
  redirectType: number;
  isCustomAlias: boolean;
  aliasChangedAt: Date | null;
  clickCount: number;
  lastClickAt: Date | null;
  safetyStatus: "unknown" | "safe" | "flagged" | "malicious";
  health: "unknown" | "healthy" | "broken";
  healthFailures: number;
  healthCheckedAt: Date | null;
  qrStyle: LinkQrStyle | null;
  expiresAt: Date | null;
  maxClicks: number | null;
  passwordHash: string | null;
  rules: LinkRules | null;
  fallbackUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const LINK_SELECT_FIELDS = {
  id: links.id,
  code: links.code,
  longUrl: links.longUrl,
  title: links.title,
  notes: links.notes,
  status: links.status,
  redirectType: links.redirectType,
  isCustomAlias: links.isCustomAlias,
  aliasChangedAt: links.aliasChangedAt,
  clickCount: links.clickCount,
  lastClickAt: links.lastClickAt,
  safetyStatus: links.safetyStatus,
  health: links.health,
  healthFailures: links.healthFailures,
  healthCheckedAt: links.healthCheckedAt,
  qrStyle: links.qrStyle,
  expiresAt: links.expiresAt,
  maxClicks: links.maxClicks,
  passwordHash: links.passwordHash,
  rules: links.rules,
  fallbackUrl: links.fallbackUrl,
  createdAt: links.createdAt,
  updatedAt: links.updatedAt,
};

function toDashboardLinkDto(
  row: SelectedLinkRow,
  rowTags: TagSummary[],
  baseUrl: string,
  sparkline7d: number[] = [0, 0, 0, 0, 0, 0, 0],
): DashboardLinkDto {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return {
    id: row.id,
    code: row.code,
    shortUrl: `${cleanBase}/${row.code}`,
    longUrl: row.longUrl,
    title: row.title,
    notes: row.notes,
    status: row.status,
    redirectType: row.redirectType,
    isCustomAlias: row.isCustomAlias,
    aliasChangedAt: row.aliasChangedAt ? row.aliasChangedAt.toISOString() : null,
    clickCount: row.clickCount,
    lastClickAt: row.lastClickAt ? row.lastClickAt.toISOString() : null,
    safetyStatus: row.safetyStatus,
    health: row.health,
    healthFailures: row.healthFailures,
    healthCheckedAt: row.healthCheckedAt
      ? row.healthCheckedAt.toISOString()
      : null,
    qrStyle: row.qrStyle,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    maxClicks: row.maxClicks,
    fallbackUrl: row.fallbackUrl,
    rules: row.rules,
    hasPassword: Boolean(row.passwordHash),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    tags: rowTags,
    sparkline7d,
  };
}

async function fetchTagsForLinks(
  linkIds: number[],
): Promise<Map<number, TagSummary[]>> {
  const map = new Map<number, TagSummary[]>();
  if (linkIds.length === 0) return map;

  const rows = await db
    .select({
      linkId: linkTags.linkId,
      tagId: tags.id,
      tagName: tags.name,
    })
    .from(linkTags)
    .innerJoin(tags, eq(linkTags.tagId, tags.id))
    .where(inArray(linkTags.linkId, linkIds))
    .orderBy(asc(tags.name));

  for (const row of rows) {
    const list = map.get(row.linkId) ?? [];
    list.push({ id: row.tagId, name: row.tagName });
    map.set(row.linkId, list);
  }
  return map;
}

export async function listOwnerLinks(
  userId: string,
  params: ListOwnerLinksParams = {},
): Promise<{
  items: DashboardLinkDto[];
  totalCount: number;
  nextCursor: string | null;
}> {
  const limit = Math.min(100, Math.max(1, params.limit ?? 25));
  const sort: LinkSortField = params.sort ?? "createdAt";
  const order: SortOrder = params.order ?? "desc";

  const baseConditions: SQL[] = [eq(links.ownerId, userId)];

  if (params.status && params.status !== "all") {
    baseConditions.push(eq(links.status, params.status));
  }

  const trimmedQuery = params.query?.trim();
  if (trimmedQuery) {
    const pattern = `%${trimmedQuery}%`;
    const searchCond = or(
      ilike(links.code, pattern),
      ilike(links.title, pattern),
      ilike(links.longUrl, pattern),
    );
    if (searchCond) {
      baseConditions.push(searchCond);
    }
  }

  if (params.tagIds && params.tagIds.length > 0) {
    baseConditions.push(
      exists(
        db
          .select({ linkId: linkTags.linkId })
          .from(linkTags)
          .where(
            and(
              eq(linkTags.linkId, links.id),
              inArray(linkTags.tagId, params.tagIds),
            ),
          ),
      ),
    );
  }

  if (params.from) {
    baseConditions.push(gte(links.createdAt, params.from));
  }
  if (params.to) {
    baseConditions.push(lte(links.createdAt, params.to));
  }

  const pageConditions: SQL[] = [...baseConditions];
  const cursor = decodeCursor(params.cursor);

  if (cursor) {
    if (sort === "createdAt" && typeof cursor.v === "string") {
      const cursorDate = new Date(cursor.v);
      if (!Number.isNaN(cursorDate.getTime())) {
        const cmp =
          order === "desc"
            ? or(
                lt(links.createdAt, cursorDate),
                and(eq(links.createdAt, cursorDate), lt(links.id, cursor.id)),
              )
            : or(
                sql`${links.createdAt} > ${cursorDate}`,
                and(
                  eq(links.createdAt, cursorDate),
                  sql`${links.id} > ${cursor.id}`,
                ),
              );
        if (cmp) pageConditions.push(cmp);
      }
    } else if (sort === "clickCount" && typeof cursor.v === "number") {
      const cmp =
        order === "desc"
          ? or(
              lt(links.clickCount, cursor.v),
              and(eq(links.clickCount, cursor.v), lt(links.id, cursor.id)),
            )
          : or(
              sql`${links.clickCount} > ${cursor.v}`,
              and(
                eq(links.clickCount, cursor.v),
                sql`${links.id} > ${cursor.id}`,
              ),
            );
      if (cmp) pageConditions.push(cmp);
    } else if (sort === "title" && typeof cursor.v === "string") {
      const titleExpr = sql`COALESCE(${links.title}, '')`;
      const cmp =
        order === "desc"
          ? or(
              sql`${titleExpr} < ${cursor.v}`,
              and(sql`${titleExpr} = ${cursor.v}`, lt(links.id, cursor.id)),
            )
          : or(
              sql`${titleExpr} > ${cursor.v}`,
              and(
                sql`${titleExpr} = ${cursor.v}`,
                sql`${links.id} > ${cursor.id}`,
              ),
            );
      if (cmp) pageConditions.push(cmp);
    }
  }

  const orderByClauses =
    sort === "clickCount"
      ? order === "desc"
        ? [desc(links.clickCount), desc(links.id)]
        : [asc(links.clickCount), asc(links.id)]
      : sort === "title"
        ? order === "desc"
          ? [desc(sql`COALESCE(${links.title}, '')`), desc(links.id)]
          : [asc(sql`COALESCE(${links.title}, '')`), asc(links.id)]
        : order === "desc"
          ? [desc(links.createdAt), desc(links.id)]
          : [asc(links.createdAt), asc(links.id)];

  const [countRows, rawRows] = await Promise.all([
    db
      .select({ total: count() })
      .from(links)
      .where(and(...baseConditions)),
    db
      .select(LINK_SELECT_FIELDS)
      .from(links)
      .where(and(...pageConditions))
      .orderBy(...orderByClauses)
      .limit(limit + 1),
  ]);

  const hasMore = rawRows.length > limit;
  const pageRows = hasMore ? rawRows.slice(0, limit) : rawRows;
  const pageIds = pageRows.map((r) => r.id);
  const [tagMap, sparklineMap] = await Promise.all([
    fetchTagsForLinks(pageIds),
    getSevenDaySparklines(pageIds).catch(() => new Map<number, number[]>()),
  ]);

  let nextCursor: string | null = null;
  if (hasMore && pageRows.length > 0) {
    const last = pageRows[pageRows.length - 1];
    const v =
      sort === "clickCount"
        ? last.clickCount
        : sort === "title"
          ? last.title ?? ""
          : last.createdAt.toISOString();
    nextCursor = encodeCursor({ id: last.id, v });
  }

  const baseUrl = serverEnv.BASE_URL;
  return {
    items: pageRows.map((row) =>
      toDashboardLinkDto(
        row,
        tagMap.get(row.id) ?? [],
        baseUrl,
        sparklineMap.get(row.id) ?? [0, 0, 0, 0, 0, 0, 0],
      ),
    ),
    totalCount: Number(countRows[0]?.total ?? 0),
    nextCursor,
  };
}

export async function getOwnerLinkById(
  userId: string,
  linkId: number,
): Promise<DashboardLinkDto | null> {
  const rows = await db
    .select(LINK_SELECT_FIELDS)
    .from(links)
    .where(and(eq(links.id, linkId), eq(links.ownerId, userId)))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  const tagMap = await fetchTagsForLinks([row.id]);
  return toDashboardLinkDto(row, tagMap.get(row.id) ?? [], serverEnv.BASE_URL);
}

export interface UpdateOwnerLinkInput {
  longUrl?: string;
  title?: string | null;
  notes?: string | null;
  status?: "active" | "disabled" | "archived";
  alias?: string;
  tagIds?: number[];
  qrStyle?: LinkQrStyle | null;
  expiresAt?: Date | null;
  maxClicks?: number | null;
  fallbackUrl?: string | null;
  /** String sets/replaces password; `null` clears password; `undefined` leaves unchanged. */
  password?: string | null;
  rules?: LinkRules | null;
}

export async function updateOwnerLink(
  userId: string,
  linkId: number,
  input: UpdateOwnerLinkInput,
): Promise<DashboardLinkDto> {
  const existingRows = await db
    .select(LINK_SELECT_FIELDS)
    .from(links)
    .where(and(eq(links.id, linkId), eq(links.ownerId, userId)))
    .limit(1);

  const existing = existingRows[0];
  if (!existing) {
    throw new LinkServiceError("NOT_FOUND", "Short link not found.", 404);
  }

  let nextLongUrl = existing.longUrl;
  let nextSafetyStatus = existing.safetyStatus;
  let nextSafetyCheckedAt: Date | undefined;
  if (input.longUrl !== undefined) {
    const validated = await validateDestination(input.longUrl, {
      baseUrl: serverEnv.BASE_URL,
    });
    if (!validated.ok) {
      throw new LinkServiceError(validated.code, validated.message, 400);
    }
    if (validated.url !== existing.longUrl) {
      const safety = await checkDestinationSafety(validated.url);
      if (safety.verdict === "malicious") {
        throw new LinkServiceError(
          "UNSAFE_URL",
          "This destination URL was flagged as unsafe and cannot be used.",
          400,
        );
      }
      nextSafetyStatus = safety.verdict;
      nextSafetyCheckedAt =
        safety.verdict === "unknown" ? undefined : new Date();
      if (safety.verdict === "flagged") {
        await writeAuditLog({
          actorId: userId,
          action: "safety.update_flagged",
          targetType: "link",
          targetId: existing.id,
          meta: { code: existing.code, reasons: safety.reasons },
        }).catch(() => {});
      }
    }
    nextLongUrl = validated.url;
  }

  let nextStatus = existing.status;
  if (input.status !== undefined) {
    if (existing.status === "blocked") {
      throw new LinkServiceError(
        "LINK_BLOCKED",
        "Blocked links cannot be reactivated.",
        403,
      );
    }
    nextStatus = input.status;
  }

  let nextCode = existing.code;
  let nextIsCustomAlias = existing.isCustomAlias;
  let nextAliasChangedAt = existing.aliasChangedAt;
  const aliasChanged =
    input.alias !== undefined &&
    input.alias.trim().length > 0 &&
    input.alias.trim() !== existing.code;

  if (aliasChanged) {
    const requestedAlias = input.alias!.trim();
    if (existing.aliasChangedAt !== null) {
      throw new LinkServiceError(
        "ALIAS_CHANGE_LIMIT_REACHED",
        "A link's back-half can only be changed once.",
        400,
      );
    }
    if (!ALIAS_REGEX.test(requestedAlias)) {
      throw new LinkServiceError(
        "INVALID_ALIAS",
        "Custom alias must be 3–32 characters using letters, numbers, hyphens, or underscores.",
        400,
      );
    }
    if (isReservedCode(requestedAlias)) {
      throw new LinkServiceError(
        "RESERVED_ALIAS",
        "That custom alias is reserved and cannot be used.",
        400,
      );
    }
    nextCode = requestedAlias;
    nextIsCustomAlias = true;
    nextAliasChangedAt = new Date();
  }

  const nextTitle =
    input.title !== undefined
      ? input.title?.trim() || null
      : existing.title;
  const nextNotes =
    input.notes !== undefined
      ? input.notes?.trim() || null
      : existing.notes;
  const nextQrStyle =
    input.qrStyle !== undefined ? input.qrStyle : existing.qrStyle;

  const nextExpiresAt =
    input.expiresAt !== undefined ? input.expiresAt : existing.expiresAt;
  const nextMaxClicks =
    input.maxClicks !== undefined ? input.maxClicks : existing.maxClicks;

  let nextFallbackUrl = existing.fallbackUrl;
  if (input.fallbackUrl !== undefined) {
    if (input.fallbackUrl === null || input.fallbackUrl.trim() === "") {
      nextFallbackUrl = null;
    } else {
      const fbCheck = await validateDestination(input.fallbackUrl.trim(), {
        baseUrl: serverEnv.BASE_URL,
      });
      if (!fbCheck.ok) {
        throw new LinkServiceError(
          fbCheck.code,
          `Fallback URL: ${fbCheck.message}`,
          400,
        );
      }
      nextFallbackUrl = fbCheck.url;
    }
  }

  let nextPasswordHash = existing.passwordHash;
  if (input.password !== undefined) {
    if (input.password === null || input.password === "") {
      nextPasswordHash = null;
    } else {
      const pwErr = validateLinkPasswordInput(input.password);
      if (pwErr) {
        throw new LinkServiceError("INVALID_PASSWORD", pwErr, 400);
      }
      nextPasswordHash = await hashLinkPassword(input.password);
    }
  }

  let nextRules = existing.rules;
  if (input.rules !== undefined) {
    const validatedRules = await validateLinkRules(input.rules, {
      baseUrl: serverEnv.BASE_URL,
    });
    if (!validatedRules.ok) {
      throw new LinkServiceError(
        validatedRules.code,
        validatedRules.message,
        400,
      );
    }
    nextRules = validatedRules.rules;
  }

  const destinationChanged = nextLongUrl !== existing.longUrl;

  let updatedRow: SelectedLinkRow;
  try {
    const updated = await db
      .update(links)
      .set({
        code: nextCode,
        longUrl: nextLongUrl,
        title: nextTitle,
        notes: nextNotes,
        status: nextStatus,
        isCustomAlias: nextIsCustomAlias,
        aliasChangedAt: nextAliasChangedAt,
        qrStyle: nextQrStyle,
        expiresAt: nextExpiresAt,
        maxClicks: nextMaxClicks,
        fallbackUrl: nextFallbackUrl,
        passwordHash: nextPasswordHash,
        rules: nextRules,
        safetyStatus: nextSafetyStatus,
        ...(nextSafetyCheckedAt ? { safetyCheckedAt: nextSafetyCheckedAt } : {}),
        ...(destinationChanged ? { health: "unknown", healthFailures: 0 } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(links.id, linkId), eq(links.ownerId, userId)))
      .returning(LINK_SELECT_FIELDS);

    if (!updated[0]) {
      throw new LinkServiceError("NOT_FOUND", "Short link not found.", 404);
    }
    updatedRow = updated[0];
  } catch (err) {
    if (err instanceof LinkServiceError) throw err;
    const pgCode =
      (err as { code?: string; cause?: { code?: string } })?.code ??
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === "23505") {
      throw new LinkServiceError(
        "ALIAS_TAKEN",
        "That custom alias is already in use.",
        409,
      );
    }
    throw err;
  }

  // Replace tag assignments if provided (strictly scoped to tags owned by userId).
  if (input.tagIds !== undefined) {
    const uniqueTagIds = [...new Set(input.tagIds)];
    const validOwnedTags =
      uniqueTagIds.length > 0
        ? await db
            .select({ id: tags.id })
            .from(tags)
            .where(and(eq(tags.ownerId, userId), inArray(tags.id, uniqueTagIds)))
        : [];

    await db.delete(linkTags).where(eq(linkTags.linkId, linkId));
    if (validOwnedTags.length > 0) {
      await db
        .insert(linkTags)
        .values(validOwnedTags.map((t) => ({ linkId, tagId: t.id })))
        .onConflictDoNothing();
    }
  }

  // Write-through to Redis immediately and atomically.
  if (nextSafetyStatus === "unknown" && nextLongUrl !== existing.longUrl) {
    await enqueueLinkRescan(updatedRow.id).catch(() => {});
  }
  const entry = toCachedLinkEntry(updatedRow);
  const pipeline = redis.pipeline();
  if (aliasChanged) {
    pipeline.del(REDIS_KEYS.link(existing.code));
    pipeline.set(REDIS_KEYS.notFound(existing.code), "1", {
      ex: CACHE_TTLS.redisNotFoundSeconds,
    });
  }
  if (existing.maxClicks !== null && nextMaxClicks === null) {
    pipeline.del(REDIS_KEYS.clickCounter(updatedRow.id));
  }
  pipeline.set(REDIS_KEYS.link(updatedRow.code), entry, {
    ex: CACHE_TTLS.redisLinkSeconds,
  });
  pipeline.del(REDIS_KEYS.notFound(updatedRow.code));
  await pipeline.exec();

  const tagMap = await fetchTagsForLinks([updatedRow.id]);
  return toDashboardLinkDto(
    updatedRow,
    tagMap.get(updatedRow.id) ?? [],
    serverEnv.BASE_URL,
  );
}

export type BulkLinkAction =
  | "archive"
  | "unarchive"
  | "delete"
  | "tag"
  | "untag";

export async function bulkMutateOwnerLinks(
  userId: string,
  action: BulkLinkAction,
  ids: number[],
  tagId?: number,
): Promise<{ affected: number }> {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) return { affected: 0 };

  const ownedRows = await db
    .select(LINK_SELECT_FIELDS)
    .from(links)
    .where(and(eq(links.ownerId, userId), inArray(links.id, uniqueIds)));

  if (ownedRows.length === 0) {
    return { affected: 0 };
  }

  const ownedIds = ownedRows.map((r) => r.id);

  if (action === "archive") {
    const archivable = ownedRows.filter((r) => r.status !== "blocked");
    if (archivable.length === 0) return { affected: 0 };
    const archivableIds = archivable.map((r) => r.id);
    const updated = await db
      .update(links)
      .set({ status: "archived", updatedAt: new Date() })
      .where(and(eq(links.ownerId, userId), inArray(links.id, archivableIds)))
      .returning(LINK_SELECT_FIELDS);

    const pipeline = redis.pipeline();
    for (const row of updated) {
      pipeline.set(REDIS_KEYS.link(row.code), toCachedLinkEntry(row), {
        ex: CACHE_TTLS.redisLinkSeconds,
      });
    }
    await pipeline.exec();
    return { affected: updated.length };
  }

  if (action === "unarchive") {
    const restorable = ownedRows.filter((r) => r.status === "archived");
    if (restorable.length === 0) return { affected: 0 };
    const restorableIds = restorable.map((r) => r.id);
    const updated = await db
      .update(links)
      .set({ status: "active", updatedAt: new Date() })
      .where(and(eq(links.ownerId, userId), inArray(links.id, restorableIds)))
      .returning(LINK_SELECT_FIELDS);

    const pipeline = redis.pipeline();
    for (const row of updated) {
      pipeline.set(REDIS_KEYS.link(row.code), toCachedLinkEntry(row), {
        ex: CACHE_TTLS.redisLinkSeconds,
      });
      pipeline.del(REDIS_KEYS.notFound(row.code));
    }
    await pipeline.exec();
    return { affected: updated.length };
  }

  if (action === "delete") {
    await db
      .delete(links)
      .where(and(eq(links.ownerId, userId), inArray(links.id, ownedIds)));

    const pipeline = redis.pipeline();
    for (const row of ownedRows) {
      pipeline.del(REDIS_KEYS.link(row.code));
      pipeline.del(REDIS_KEYS.clickCounter(row.id));
      pipeline.set(REDIS_KEYS.notFound(row.code), "1", {
        ex: CACHE_TTLS.redisNotFoundSeconds,
      });
    }
    await pipeline.exec();
    return { affected: ownedRows.length };
  }

  // Tag / untag require an owned tagId
  if (!tagId) {
    throw new LinkServiceError("INVALID_REQUEST", "tagId is required.", 400);
  }
  const ownedTag = await db
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.id, tagId), eq(tags.ownerId, userId)))
    .limit(1);

  if (!ownedTag[0]) {
    throw new LinkServiceError("NOT_FOUND", "Tag not found.", 404);
  }

  if (action === "tag") {
    await db
      .insert(linkTags)
      .values(ownedIds.map((linkId) => ({ linkId, tagId })))
      .onConflictDoNothing();
    return { affected: ownedIds.length };
  }

  await db
    .delete(linkTags)
    .where(and(eq(linkTags.tagId, tagId), inArray(linkTags.linkId, ownedIds)));
  return { affected: ownedIds.length };
}

export async function checkAliasAvailability(alias: string): Promise<{
  alias: string;
  available: boolean;
  reason?: "invalid_format" | "reserved" | "taken";
}> {
  const trimmed = alias.trim();
  if (!ALIAS_REGEX.test(trimmed)) {
    return { alias: trimmed, available: false, reason: "invalid_format" };
  }
  if (isReservedCode(trimmed)) {
    return { alias: trimmed, available: false, reason: "reserved" };
  }

  const existing = await db
    .select({ id: links.id })
    .from(links)
    .where(eq(links.code, trimmed))
    .limit(1);

  if (existing.length > 0) {
    return { alias: trimmed, available: false, reason: "taken" };
  }

  return { alias: trimmed, available: true };
}

