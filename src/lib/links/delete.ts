import { and, eq, isNull } from "drizzle-orm";
import { CACHE_TTLS, REDIS_KEYS } from "@/lib/config";
import { db, links } from "@/lib/db";
import { constantTimeEqual, sha256Hex } from "@/lib/http/crypto";
import { redis } from "@/lib/redis";

export interface DeletableLinkRow {
  id: number;
  code: string;
  ownerId: string | null;
  manageTokenHash: string | null;
}

export type DeleteLinkResult =
  | { ok: true; code: string }
  | {
      ok: false;
      code: "NOT_FOUND" | "UNAUTHORIZED" | "FORBIDDEN" | "INVALID_MANAGE_TOKEN";
      message: string;
      httpStatus: 401 | 403 | 404;
    };

export interface DeleteLinkDeps {
  findByCode?: (code: string) => Promise<DeletableLinkRow | null>;
  deleteUnownedRow?: (linkId: number) => Promise<boolean>;
  deleteOwnedRow?: (linkId: number) => Promise<boolean>;
  purgeCache?: (code: string, linkId: number) => Promise<void>;
}

async function defaultFindByCode(code: string): Promise<DeletableLinkRow | null> {
  const rows = await db
    .select({
      id: links.id,
      code: links.code,
      ownerId: links.ownerId,
      manageTokenHash: links.manageTokenHash,
    })
    .from(links)
    .where(eq(links.code, code))
    .limit(1);

  return rows[0] ?? null;
}

async function defaultDeleteUnownedRow(linkId: number): Promise<boolean> {
  const deleted = await db
    .delete(links)
    .where(and(eq(links.id, linkId), isNull(links.ownerId)))
    .returning({ id: links.id });
  return deleted.length > 0;
}

async function defaultDeleteOwnedRow(linkId: number): Promise<boolean> {
  const deleted = await db
    .delete(links)
    .where(eq(links.id, linkId))
    .returning({ id: links.id });
  return deleted.length > 0;
}

async function defaultPurgeCache(code: string, linkId: number): Promise<void> {
  const pipeline = redis.pipeline();
  pipeline.del(REDIS_KEYS.link(code));
  pipeline.del(REDIS_KEYS.clickCounter(linkId));
  pipeline.set(REDIS_KEYS.notFound(code), "1", {
    ex: CACHE_TTLS.redisNotFoundSeconds,
  });
  await pipeline.exec();
}

/**
 * Deletes an unowned link using `x-manage-token`, or an owned link when
 * requested by its authenticated owner (or an admin). Immediately deletes
 * Redis `l:{code}` and writes `l404:{code}` (60s) to prevent stale redirects.
 */
export async function deleteLink(
  params: {
    code: string;
    manageToken?: string | null;
    actorUserId?: string | null;
    actorRole?: "user" | "admin";
  },
  deps: DeleteLinkDeps = {},
): Promise<DeleteLinkResult> {
  const findByCode = deps.findByCode ?? defaultFindByCode;
  const deleteUnownedRow = deps.deleteUnownedRow ?? defaultDeleteUnownedRow;
  const deleteOwnedRow = deps.deleteOwnedRow ?? defaultDeleteOwnedRow;
  const purgeCache = deps.purgeCache ?? defaultPurgeCache;

  const manageToken = params.manageToken?.trim() ?? "";
  const hasManageToken = manageToken.length > 0;
  const hasSessionUser = Boolean(params.actorUserId);

  if (!hasManageToken && !hasSessionUser) {
    return {
      ok: false,
      code: "UNAUTHORIZED",
      message: "Provide x-manage-token or sign in to delete a link.",
      httpStatus: 401,
    };
  }

  const DUMMY_TOKEN_HASH =
    "0000000000000000000000000000000000000000000000000000000000000000";

  const existing = await findByCode(params.code);
  if (!existing) {
    // Perform constant-time-ish dummy work on missing codes when a manage token
    // is supplied to resist timing-based enumeration.
    if (hasManageToken) {
      const dummyProvided = await sha256Hex(manageToken);
      constantTimeEqual(dummyProvided, DUMMY_TOKEN_HASH);
    }
    return {
      ok: false,
      code: "NOT_FOUND",
      message: "Short link not found.",
      httpStatus: 404,
    };
  }

  if (hasManageToken) {
    const providedHash = await sha256Hex(manageToken);
    const matchesToken = existing.manageTokenHash
      ? constantTimeEqual(providedHash, existing.manageTokenHash)
      : constantTimeEqual(providedHash, DUMMY_TOKEN_HASH) && false;

    if (existing.ownerId !== null) {
      return {
        ok: false,
        code: "FORBIDDEN",
        message: "This link is already claimed by an account.",
        httpStatus: 403,
      };
    }

    if (!existing.manageTokenHash || !matchesToken) {
      return {
        ok: false,
        code: "INVALID_MANAGE_TOKEN",
        message: "Invalid manage token.",
        httpStatus: 403,
      };
    }

    const removed = await deleteUnownedRow(existing.id);
    if (!removed) {
      return {
        ok: false,
        code: "NOT_FOUND",
        message: "Short link not found.",
        httpStatus: 404,
      };
    }

    await purgeCache(existing.code, existing.id);
    return { ok: true, code: existing.code };
  }

  // Authenticated owner or admin delete path
  const isOwner = existing.ownerId !== null && existing.ownerId === params.actorUserId;
  const isAdmin = params.actorRole === "admin";
  if (!isOwner && !isAdmin) {
    return {
      ok: false,
      code: "FORBIDDEN",
      message: "You do not have permission to delete this link.",
      httpStatus: 403,
    };
  }

  const removed = await deleteOwnedRow(existing.id);
  if (!removed) {
    return {
      ok: false,
      code: "NOT_FOUND",
      message: "Short link not found.",
      httpStatus: 404,
    };
  }

  await purgeCache(existing.code, existing.id);
  return { ok: true, code: existing.code };
}

