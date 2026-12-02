import { count, eq, inArray } from "drizzle-orm";
import { normalizeEmail } from "@/lib/auth/policy";
import { CACHE_TTLS, REDIS_KEYS } from "@/lib/config";
import {
  apiKeys,
  auditLog,
  clickEvents,
  db,
  links,
  tags,
  users,
  webhooks,
} from "@/lib/db";
import { sha256Hex } from "@/lib/http/crypto";
import { redis } from "@/lib/redis";

const REDIS_PURGE_CHUNK_SIZE = 200;

export interface AccountDeletePreview {
  email: string;
  counts: {
    links: number;
    tags: number;
    apiKeys: number;
    webhooks: number;
    clickEvents: number;
  };
}

export interface OwnedLinkRef {
  id: number;
  code: string;
}

export type DeleteAccountResult =
  | { ok: true; deletedLinksCount: number; purgedCodes: string[] }
  | {
      ok: false;
      code: "EMAIL_CONFIRMATION_MISMATCH" | "USER_NOT_FOUND";
      message: string;
      httpStatus: 400 | 404;
    };

export interface DeleteAccountDeps {
  getOwnedLinks?: (userId: string) => Promise<OwnedLinkRef[]>;
  deleteUserRow?: (userId: string) => Promise<boolean>;
  purgeLinkCaches?: (ownedLinks: readonly OwnedLinkRef[]) => Promise<void>;
  writeAuditEntry?: (entry: {
    targetId: string;
    meta: Record<string, unknown>;
  }) => Promise<void>;
}

export async function getAccountDeletePreview(
  userId: string,
  email: string,
): Promise<AccountDeletePreview> {
  const [userLinks, tagCountRows, apiKeyCountRows, webhookCountRows] =
    await Promise.all([
      db
        .select({ id: links.id })
        .from(links)
        .where(eq(links.ownerId, userId)),
      db
        .select({ total: count() })
        .from(tags)
        .where(eq(tags.ownerId, userId)),
      db
        .select({ total: count() })
        .from(apiKeys)
        .where(eq(apiKeys.userId, userId)),
      db
        .select({ total: count() })
        .from(webhooks)
        .where(eq(webhooks.userId, userId)),
    ]);

  const linkIds = userLinks.map((row) => row.id);
  let clickEventsTotal = 0;

  if (linkIds.length > 0) {
    const clickCountRows = await db
      .select({ total: count() })
      .from(clickEvents)
      .where(inArray(clickEvents.linkId, linkIds));
    clickEventsTotal = Number(clickCountRows[0]?.total ?? 0);
  }

  return {
    email,
    counts: {
      links: linkIds.length,
      tags: Number(tagCountRows[0]?.total ?? 0),
      apiKeys: Number(apiKeyCountRows[0]?.total ?? 0),
      webhooks: Number(webhookCountRows[0]?.total ?? 0),
      clickEvents: clickEventsTotal,
    },
  };
}

async function defaultGetOwnedLinks(userId: string): Promise<OwnedLinkRef[]> {
  return db
    .select({ id: links.id, code: links.code })
    .from(links)
    .where(eq(links.ownerId, userId));
}

async function defaultDeleteUserRow(userId: string): Promise<boolean> {
  const deleted = await db
    .delete(users)
    .where(eq(users.id, userId))
    .returning({ id: users.id });
  return deleted.length > 0;
}

async function defaultPurgeLinkCaches(
  ownedLinks: readonly OwnedLinkRef[],
): Promise<void> {
  if (ownedLinks.length === 0) return;

  for (let i = 0; i < ownedLinks.length; i += REDIS_PURGE_CHUNK_SIZE) {
    const chunk = ownedLinks.slice(i, i + REDIS_PURGE_CHUNK_SIZE);
    const pipeline = redis.pipeline();
    for (const item of chunk) {
      pipeline.del(REDIS_KEYS.link(item.code));
      pipeline.del(REDIS_KEYS.clickCounter(item.id));
      pipeline.set(REDIS_KEYS.notFound(item.code), "1", {
        ex: CACHE_TTLS.redisNotFoundSeconds,
      });
    }
    await pipeline.exec();
  }
}

async function defaultWriteAuditEntry(entry: {
  targetId: string;
  meta: Record<string, unknown>;
}): Promise<void> {
  await db.insert(auditLog).values({
    actorId: null,
    action: "account.deleted",
    targetType: "user",
    targetId: entry.targetId,
    meta: entry.meta,
  });
}

/**
 * Permanently deletes a user account after confirming the typed email:
 * 1. Verifies `confirmEmail` matches the authenticated user's email.
 * 2. Collects all owned link codes before cascading delete.
 * 3. Deletes the `users` row (ON DELETE CASCADE removes links, accounts, tags,
 *    api_keys, webhooks, click_events, and daily rollups).
 * 4. Purges all Redis `l:{code}` and `cc:{id}` keys and writes `l404:{code}`.
 * 5. Writes a durable `audit_log` entry (storing only an email hash, not PII).
 */
export async function deleteUserAccount(
  params: {
    userId: string;
    userEmail: string;
    confirmEmail: string;
  },
  deps: DeleteAccountDeps = {},
): Promise<DeleteAccountResult> {
  const expectedEmail = normalizeEmail(params.userEmail);
  const providedEmail = normalizeEmail(params.confirmEmail);

  if (!expectedEmail || expectedEmail !== providedEmail) {
    return {
      ok: false,
      code: "EMAIL_CONFIRMATION_MISMATCH",
      message: "Confirmation email does not match your account email.",
      httpStatus: 400,
    };
  }

  const getOwnedLinks = deps.getOwnedLinks ?? defaultGetOwnedLinks;
  const deleteUserRow = deps.deleteUserRow ?? defaultDeleteUserRow;
  const purgeLinkCaches = deps.purgeLinkCaches ?? defaultPurgeLinkCaches;
  const writeAuditEntry = deps.writeAuditEntry ?? defaultWriteAuditEntry;

  const ownedLinks = await getOwnedLinks(params.userId);
  const deleted = await deleteUserRow(params.userId);

  if (!deleted) {
    return {
      ok: false,
      code: "USER_NOT_FOUND",
      message: "Account not found.",
      httpStatus: 404,
    };
  }

  await purgeLinkCaches(ownedLinks);

  const emailHash = await sha256Hex(expectedEmail);
  await writeAuditEntry({
    targetId: params.userId,
    meta: {
      emailHash,
      deletedLinksCount: ownedLinks.length,
    },
  });

  return {
    ok: true,
    deletedLinksCount: ownedLinks.length,
    purgedCodes: ownedLinks.map((l) => l.code),
  };
}

