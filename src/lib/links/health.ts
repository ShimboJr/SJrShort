import { and, asc, eq, gte, gt, isNotNull, sql } from "drizzle-orm";
import { LINK_HEALTH_CONFIG, REDIS_KEYS } from "@/lib/config";
import { db, links, userPreferences, users } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import {
  getEmailProvider,
  isNotificationsEnabled,
} from "@/lib/notifications/email";
import { redis } from "@/lib/redis";
import {
  safeFetchFollowingRedirects,
  type SafeHttpFetchDeps,
} from "./title-fetcher";

export interface LinkHealthCheckOutcome {
  reachable: boolean;
  statusCode: number | null;
  reason?: string;
}

/**
 * Checks whether a destination URL is reachable using SSRF-safe `HEAD`
 * (falling back to `GET` on 405/501).
 * Treats 2xx/3xx and auth/bot-walled 401/403/429 as reachable to avoid false
 * positives; treats 404/410/5xx/network/timeout/SSRF failures as broken.
 */
export async function checkDestinationHealth(
  url: string,
  deps?: SafeHttpFetchDeps,
): Promise<LinkHealthCheckOutcome> {
  const timeoutMs = deps?.timeoutMs ?? LINK_HEALTH_CONFIG.healthTimeoutMs;

  let res = await safeFetchFollowingRedirects(url, "HEAD", {
    ...deps,
    timeoutMs,
  });

  if (
    res.ok &&
    (res.response.status === 405 || res.response.status === 501)
  ) {
    res = await safeFetchFollowingRedirects(url, "GET", {
      ...deps,
      timeoutMs,
    });
  }

  if (!res.ok) {
    return {
      reachable: false,
      statusCode: res.statusCode ?? null,
      reason: res.message,
    };
  }

  // Drain/cancel body if GET was used
  await res.response.body?.cancel().catch(() => {});

  const status = res.response.status;
  const reachable =
    (status >= 200 && status < 400) ||
    status === 401 ||
    status === 403 ||
    status === 429;

  return {
    reachable,
    statusCode: status,
    reason: reachable ? undefined : `HTTP ${status}`,
  };
}

export interface LinkHealthBatchSummary {
  checked: number;
  healthy: number;
  failed: number;
  markedBroken: number;
  notified: number;
}

/**
 * Daily link health check job:
 * Checks up to `LINK_HEALTH_CONFIG.healthMaxPerRun` active owner links that
 * received clicks in the last 30 days. After 3 consecutive failures, marks
 * `health = 'broken'` and optionally emails the link owner.
 */
export async function runLinkHealthCron(
  options?: { limit?: number; deps?: SafeHttpFetchDeps },
): Promise<LinkHealthBatchSummary> {
  const limit = Math.min(
    options?.limit ?? LINK_HEALTH_CONFIG.healthMaxPerRun,
    LINK_HEALTH_CONFIG.healthMaxPerRun,
  );
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const candidates = await db
    .select({
      id: links.id,
      code: links.code,
      title: links.title,
      longUrl: links.longUrl,
      ownerId: links.ownerId,
      health: links.health,
      healthFailures: links.healthFailures,
    })
    .from(links)
    .where(
      and(
        eq(links.status, "active"),
        isNotNull(links.ownerId),
        gt(links.clickCount, 0),
        gte(links.lastClickAt, thirtyDaysAgo),
      ),
    )
    .orderBy(sql`${links.healthCheckedAt} ASC NULLS FIRST`, asc(links.id))
    .limit(limit);

  let healthy = 0;
  let failed = 0;
  let markedBroken = 0;
  let notified = 0;

  for (const item of candidates) {
    const outcome = await checkDestinationHealth(item.longUrl, options?.deps);
    const now = new Date();

    if (outcome.reachable) {
      healthy += 1;
      await db
        .update(links)
        .set({
          health: "healthy",
          healthFailures: 0,
          healthCheckedAt: now,
        })
        .where(eq(links.id, item.id));
    } else {
      failed += 1;
      const nextFailures = item.healthFailures + 1;
      const becomesBroken =
        nextFailures >= LINK_HEALTH_CONFIG.healthFailureThreshold;
      const wasAlreadyBroken = item.health === "broken";

      await db
        .update(links)
        .set({
          health: becomesBroken ? "broken" : item.health,
          healthFailures: nextFailures,
          healthCheckedAt: now,
        })
        .where(eq(links.id, item.id));

      if (becomesBroken && !wasAlreadyBroken) {
        markedBroken += 1;

        if (isNotificationsEnabled() && item.ownerId) {
          const ownerRows = await db
            .select({
              email: users.email,
              emailEnabled: userPreferences.milestoneEmails,
            })
            .from(users)
            .leftJoin(userPreferences, eq(userPreferences.userId, users.id))
            .where(eq(users.id, item.ownerId))
            .limit(1);

          const owner = ownerRows[0];
          if (owner?.email && owner.emailEnabled !== false) {
            const cleanBase = serverEnv.BASE_URL.replace(/\/+$/, "");
            const dashboardUrl = `${cleanBase}/dashboard`;
            const provider = getEmailProvider();
            await provider
              .send({
                to: owner.email,
                subject: `Broken destination detected for /${item.code}`,
                text: `Your short link ${cleanBase}/${item.code} (${item.longUrl}) failed ${nextFailures} consecutive health checks (${outcome.reason ?? "unreachable"}). Update its destination in your dashboard: ${dashboardUrl}`,
                html: `<p>Your short link <strong>${cleanBase}/${item.code}</strong> failed ${nextFailures} consecutive health checks (${outcome.reason ?? "unreachable"}).</p><p>Destination: <code>${item.longUrl}</code></p><p><a href="${dashboardUrl}">Open Dashboard to fix destination</a></p>`,
              })
              .then(() => {
                notified += 1;
              })
              .catch(() => {});
          }
        }
      }
    }
  }

  await redis
    .set(REDIS_KEYS.linkHealthLastRunAt, new Date().toISOString())
    .catch(() => {});

  return {
    checked: candidates.length,
    healthy,
    failed,
    markedBroken,
    notified,
  };
}

