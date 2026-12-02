import { eq } from "drizzle-orm";
import { CACHE_TTLS, REDIS_KEYS, SAFETY_CONFIG } from "@/lib/config";
import { db, getSqlClient, links, users } from "@/lib/db";
import { sendLinkBlockedNotification } from "@/lib/notifications/email";
import { toCachedLinkEntry } from "@/lib/redirect/cache";
import { redis } from "@/lib/redis";
import { dispatchWebhookEvent } from "@/lib/webhooks/delivery";
import { writeAuditLog } from "./audit";
import { recordWatchedDomain } from "./blocklist";
import { checkDestinationSafety, type SafetyProvider } from "./provider";

export interface RescanResult {
  scanned: number;
  blocked: number;
  flagged: number;
  safe: number;
  unknown: number;
  durationMs: number;
}

/**
 * Rescans a single link immediately and applies verdict updates to Postgres,
 * Redis, audit_log, watched_domains, and owner email notifications.
 */
export async function rescanSingleLink(
  linkId: number,
  options?: {
    provider?: SafetyProvider;
    trigger?: string;
  },
): Promise<{ verdict: "safe" | "flagged" | "malicious" | "unknown"; reasons: string[] } | null> {
  const rows = await db
    .select({
      id: links.id,
      code: links.code,
      longUrl: links.longUrl,
      ownerId: links.ownerId,
      title: links.title,
      redirectType: links.redirectType,
      status: links.status,
      safetyStatus: links.safetyStatus,
      expiresAt: links.expiresAt,
      maxClicks: links.maxClicks,
      passwordHash: links.passwordHash,
      rules: links.rules,
      fallbackUrl: links.fallbackUrl,
    })
    .from(links)
    .where(eq(links.id, linkId))
    .limit(1);

  const link = rows[0];
  if (!link) return null;

  const check = await checkDestinationSafety(link.longUrl, {
    provider: options?.provider,
    bypassCache: true,
  });

  const now = new Date();
  const nextStatus = check.verdict === "malicious" ? "blocked" : link.status;

  await db
    .update(links)
    .set({
      safetyStatus: check.verdict,
      safetyCheckedAt: now,
      status: nextStatus,
      updatedAt: now,
    })
    .where(eq(links.id, link.id));

  // Immediately overwrite Redis entry when status or flagged state changed.
  if (
    check.verdict === "malicious" ||
    check.verdict === "flagged" ||
    link.safetyStatus === "flagged"
  ) {
    const entry = toCachedLinkEntry({
      ...link,
      status: nextStatus,
      safetyStatus: check.verdict,
    });
    await redis
      .set(REDIS_KEYS.link(link.code), entry, {
        ex: CACHE_TTLS.redisLinkSeconds,
      })
      .catch(() => {});
  }

  if (check.verdict === "malicious") {
    await writeAuditLog({
      actorId: null,
      action: "safety.rescan_blocked",
      targetType: "link",
      targetId: link.id,
      meta: {
        code: link.code,
        trigger: options?.trigger ?? "cron",
        reasons: check.reasons,
      },
    });

    try {
      const host = new URL(link.longUrl).hostname;
      await recordWatchedDomain(host, check.reasons.join(", ") || "malicious");
    } catch {
      // Non-fatal.
    }

    if (link.ownerId) {
      void dispatchWebhookEvent(link.ownerId, "link.blocked", {
        link_id: link.id,
        code: link.code,
        reasons: check.reasons,
      });

      const ownerRows = await db
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(eq(users.id, link.ownerId))
        .limit(1);
      const owner = ownerRows[0];
      if (owner) {
        await sendLinkBlockedNotification({
          to: owner.email,
          userName: owner.name,
          code: link.code,
          title: link.title,
          reasons: check.reasons,
        }).catch((err) => {
          console.error("[rescan] owner notification failed:", err);
        });
      }
    }
  } else if (check.verdict === "flagged") {
    await writeAuditLog({
      actorId: null,
      action: "safety.rescan_flagged",
      targetType: "link",
      targetId: link.id,
      meta: {
        code: link.code,
        trigger: options?.trigger ?? "cron",
        reasons: check.reasons,
      },
    });
  }

  return { verdict: check.verdict, reasons: check.reasons };
}

/**
 * Scheduled async rescan job (`/api/cron/rescan-links`):
 * 1. Drains newly enqueued `unknown` link IDs from Redis `safety:rescan:queue`.
 * 2. Scans active links with `safety_status = 'unknown'`.
 * 3. Rescans active links daily for the first 7 days.
 * 4. Rescans active links weekly if `click_count > 100`.
 */
export async function runAsyncRescanBatch(options?: {
  provider?: SafetyProvider;
  limit?: number;
}): Promise<RescanResult> {
  const startedAt = Date.now();
  const limit = options?.limit ?? SAFETY_CONFIG.rescanBatchSize;

  // 1. Pop up to `limit` IDs from Redis rescan queue
  const queuedIds = new Set<number>();
  try {
    const members = await redis.smembers(REDIS_KEYS.rescanQueue);
    const toTake = members.slice(0, limit);
    for (const m of toTake) {
      const id = Number(m);
      if (Number.isSafeInteger(id) && id > 0) {
        queuedIds.add(id);
      }
    }
    if (toTake.length > 0) {
      await redis.srem(
        REDIS_KEYS.rescanQueue,
        ...(toTake as [string, ...string[]]),
      );
    }
  } catch {
    // Fall back to Postgres query below.
  }

  const remaining = Math.max(0, limit - queuedIds.size);
  if (remaining > 0) {
    const sqlClient = getSqlClient();
    const candidates = await sqlClient<Array<{ id: string }>>`
      SELECT id::text AS id
      FROM links
      WHERE status = 'active'
        AND (
          safety_status = 'unknown'
          OR (
            created_at >= now() - interval '7 days'
            AND (safety_checked_at IS NULL OR safety_checked_at < now() - interval '24 hours')
          )
          OR (
            click_count > 100
            AND (safety_checked_at IS NULL OR safety_checked_at < now() - interval '7 days')
          )
        )
      ORDER BY
        CASE WHEN safety_status = 'unknown' THEN 0 ELSE 1 END ASC,
        safety_checked_at ASC NULLS FIRST
      LIMIT ${remaining}
    `;
    for (const row of candidates) {
      queuedIds.add(Number(row.id));
    }
  }

  let scanned = 0;
  let blocked = 0;
  let flagged = 0;
  let safe = 0;
  let unknown = 0;

  for (const id of queuedIds) {
    try {
      const outcome = await rescanSingleLink(id, {
        provider: options?.provider,
        trigger: "cron",
      });
      if (!outcome) continue;
      scanned += 1;
      if (outcome.verdict === "malicious") blocked += 1;
      else if (outcome.verdict === "flagged") flagged += 1;
      else if (outcome.verdict === "safe") safe += 1;
      else unknown += 1;
    } catch (err) {
      console.error(`[rescan] failed for link ${id}:`, err);
    }
  }

  await redis
    .set(REDIS_KEYS.rescanLastRunAt, new Date().toISOString())
    .catch(() => {});

  return {
    scanned,
    blocked,
    flagged,
    safe,
    unknown,
    durationMs: Date.now() - startedAt,
  };
}

