import { and, eq, inArray } from "drizzle-orm";
import { ALIAS_REGEX } from "@/lib/config";
import { db, links, tags } from "@/lib/db";
import type { DashboardLinkDto } from "@/lib/links/manage";

export interface PublicLinkDto {
  id: number;
  code: string;
  short_url: string;
  long_url: string;
  title: string | null;
  status: string;
  tags: string[];
  created_at: string;
  expires_at: string | null;
  click_count: number;
}

export function toPublicLinkDto(link: DashboardLinkDto): PublicLinkDto {
  return {
    id: link.id,
    code: link.code,
    short_url: link.shortUrl,
    long_url: link.longUrl,
    title: link.title,
    status: link.status,
    tags: link.tags.map((t) => t.name),
    created_at: link.createdAt,
    expires_at: link.expiresAt,
    click_count: link.clickCount,
  };
}

/**
 * Resolves either a numeric link ID (dashboard) OR a short code (public API)
 * strictly scoped to `ownerId`. Returns `null` if not found or owned by someone else.
 */
export async function resolveOwnerLinkId(
  ownerId: string,
  idOrCode: string,
): Promise<{ id: number; code: string } | null> {
  if (/^\d+$/.test(idOrCode)) {
    const numId = Number(idOrCode);
    if (Number.isSafeInteger(numId) && numId > 0) {
      const byId = await db
        .select({ id: links.id, code: links.code })
        .from(links)
        .where(and(eq(links.id, numId), eq(links.ownerId, ownerId)))
        .limit(1);
      if (byId[0]) return byId[0];
    }
  }

  if (ALIAS_REGEX.test(idOrCode)) {
    const byCode = await db
      .select({ id: links.id, code: links.code })
      .from(links)
      .where(and(eq(links.code, idOrCode), eq(links.ownerId, ownerId)))
      .limit(1);
    if (byCode[0]) return byCode[0];
  }

  return null;
}

/**
 * Resolves an array of tag names for an owner, creating any missing tags
 * idempotently and returning their numeric tag IDs.
 */
export async function resolveOrCreateOwnerTagIds(
  ownerId: string,
  rawTagNames: readonly string[] | undefined,
): Promise<number[]> {
  if (!rawTagNames || rawTagNames.length === 0) return [];

  const cleanNames = [
    ...new Set(
      rawTagNames
        .map((n) => n.trim().slice(0, 64))
        .filter((n) => n.length > 0),
    ),
  ].slice(0, 20);

  if (cleanNames.length === 0) return [];

  await db
    .insert(tags)
    .values(cleanNames.map((name) => ({ ownerId, name })))
    .onConflictDoNothing();

  const rows = await db
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.ownerId, ownerId), inArray(tags.name, cleanNames)));

  return rows.map((r) => r.id);
}

