import { eq, inArray } from "drizzle-orm";
import {
  ANALYTICS_CONFIG,
  CACHE_TTLS,
  REDIS_KEYS,
  SAFETY_CONFIG,
} from "@/lib/config";
import {
  abuseReports,
  allowedDomains,
  blockedDomains,
  db,
  getSqlClient,
  links,
  users,
  watchedDomains,
} from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { toCachedLinkEntry } from "@/lib/redirect/cache";
import { redis } from "@/lib/redis";
import { writeAuditLog } from "@/lib/safety/audit";
import { blockDomainAndPropagate } from "@/lib/safety/blocklist";

function toIso(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
}

export interface AdminOverviewData {
  kpis: {
    linksToday: number;
    links7d: number;
    clicksToday: number;
    clicks7d: number;
    openReports: number;
    blockedLinks: number;
    flaggedLinks: number;
    newUsers7d: number;
    totalUsers: number;
    watchedDomains: number;
  };
  health: {
    postgres: { status: "ok" | "error"; latencyMs: number };
    redis: { status: "ok" | "error"; latencyMs: number };
    streamLag: number;
    backpressure: boolean;
    crons: {
      flushClicksLastAt: string | null;
      rescanLinksLastAt: string | null;
      maintenanceLastAt: string | null;
    };
  };
}

export async function getAdminOverview(): Promise<AdminOverviewData> {
  const sqlClient = getSqlClient();

  const dbStart = performance.now();
  let dbOk = true;
  let dbLatencyMs = 0;

  const redisStart = performance.now();
  let redisOk = true;
  let redisLatencyMs = 0;
  let streamLag = 0;
  let flushClicksLastAt: string | null = null;
  let rescanLinksLastAt: string | null = null;
  let maintenanceLastAt: string | null = null;

  const [kpiResult] = await Promise.all([
    sqlClient<
      Array<{
        links_today: string;
        links_7d: string;
        clicks_today: string;
        clicks_7d: string;
        open_reports: string;
        blocked_links: string;
        flagged_links: string;
        new_users_7d: string;
        total_users: string;
        watched_domains: string;
      }>
    >`
      SELECT
        (SELECT COUNT(*)::text FROM links WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC')) AS links_today,
        (SELECT COUNT(*)::text FROM links WHERE created_at >= now() - interval '7 days') AS links_7d,
        (SELECT COALESCE(SUM(clicks), 0)::text FROM link_stats_daily WHERE day = (now() AT TIME ZONE 'UTC')::date) AS clicks_today,
        (SELECT COALESCE(SUM(clicks), 0)::text FROM link_stats_daily WHERE day >= ((now() AT TIME ZONE 'UTC')::date - interval '6 days')) AS clicks_7d,
        (SELECT COUNT(*)::text FROM abuse_reports WHERE status = 'open') AS open_reports,
        (SELECT COUNT(*)::text FROM links WHERE status = 'blocked') AS blocked_links,
        (SELECT COUNT(*)::text FROM links WHERE safety_status = 'flagged') AS flagged_links,
        (SELECT COUNT(*)::text FROM users WHERE created_at >= now() - interval '7 days' AND deleted_at IS NULL) AS new_users_7d,
        (SELECT COUNT(*)::text FROM users WHERE deleted_at IS NULL) AS total_users,
        (SELECT COUNT(*)::text FROM watched_domains) AS watched_domains
    `
      .then((rows) => {
        dbLatencyMs = Math.round((performance.now() - dbStart) * 100) / 100;
        return rows[0];
      })
      .catch(() => {
        dbOk = false;
        dbLatencyMs = Math.round((performance.now() - dbStart) * 100) / 100;
        return undefined;
      }),
    (async () => {
      try {
        const [pong, lag, flushAt, rescanAt, maintAt] = await Promise.all([
          redis.ping(),
          redis.xlen(REDIS_KEYS.clicksStream).catch(() => 0),
          redis.get<string>(REDIS_KEYS.clicksLastFlushAt).catch(() => null),
          redis.get<string>(REDIS_KEYS.rescanLastRunAt).catch(() => null),
          redis.get<string>(REDIS_KEYS.maintenanceLastRunAt).catch(() => null),
        ]);
        redisOk = pong === "PONG";
        streamLag = Number(lag) || 0;
        flushClicksLastAt = typeof flushAt === "string" ? flushAt : null;
        rescanLinksLastAt = typeof rescanAt === "string" ? rescanAt : null;
        maintenanceLastAt = typeof maintAt === "string" ? maintAt : null;
      } catch {
        redisOk = false;
      } finally {
        redisLatencyMs =
          Math.round((performance.now() - redisStart) * 100) / 100;
      }
    })(),
  ]);

  return {
    kpis: {
      linksToday: Number(kpiResult?.links_today ?? 0),
      links7d: Number(kpiResult?.links_7d ?? 0),
      clicksToday: Number(kpiResult?.clicks_today ?? 0),
      clicks7d: Number(kpiResult?.clicks_7d ?? 0),
      openReports: Number(kpiResult?.open_reports ?? 0),
      blockedLinks: Number(kpiResult?.blocked_links ?? 0),
      flaggedLinks: Number(kpiResult?.flagged_links ?? 0),
      newUsers7d: Number(kpiResult?.new_users_7d ?? 0),
      totalUsers: Number(kpiResult?.total_users ?? 0),
      watchedDomains: Number(kpiResult?.watched_domains ?? 0),
    },
    health: {
      postgres: { status: dbOk ? "ok" : "error", latencyMs: dbLatencyMs },
      redis: { status: redisOk ? "ok" : "error", latencyMs: redisLatencyMs },
      streamLag,
      backpressure: streamLag > ANALYTICS_CONFIG.backpressureStreamLength,
      crons: {
        flushClicksLastAt,
        rescanLinksLastAt,
        maintenanceLastAt,
      },
    },
  };
}

export async function listAdminReports(params: {
  status?: string;
  reason?: string;
  limit?: number;
}) {
  const sqlClient = getSqlClient();
  const status =
    params.status && ["open", "actioned", "dismissed"].includes(params.status)
      ? params.status
      : null;
  const reason =
    params.reason &&
    ["phishing", "malware", "spam", "illegal", "copyright", "other"].includes(
      params.reason,
    )
      ? params.reason
      : null;
  const limit = Math.min(200, Math.max(1, params.limit ?? 100));

  const rows = await sqlClient<
    Array<{
      id: string;
      link_id: string;
      code: string;
      long_url: string;
      link_status: string;
      safety_status: string;
      click_count: string;
      owner_id: string | null;
      owner_email: string | null;
      owner_status: string | null;
      reason: string;
      details: string | null;
      reporter_email: string | null;
      status: string;
      resolution_note: string | null;
      created_at: Date | string;
      resolved_at: Date | string | null;
      open_reports_on_link: string;
    }>
  >`
    SELECT
      r.id::text AS id,
      r.link_id::text AS link_id,
      l.code,
      l.long_url,
      l.status::text AS link_status,
      l.safety_status::text AS safety_status,
      l.click_count::text AS click_count,
      l.owner_id::text AS owner_id,
      u.email AS owner_email,
      u.status::text AS owner_status,
      r.reason::text AS reason,
      r.details,
      r.reporter_email,
      r.status::text AS status,
      r.resolution_note,
      r.created_at,
      r.resolved_at,
      (
        SELECT COUNT(DISTINCT ar.reporter_ip_hash)::text
        FROM abuse_reports ar
        WHERE ar.link_id = r.link_id AND ar.status = 'open'
      ) AS open_reports_on_link
    FROM abuse_reports r
    INNER JOIN links l ON l.id = r.link_id
    LEFT JOIN users u ON u.id = l.owner_id
    WHERE (${status}::text IS NULL OR r.status::text = ${status})
      AND (${reason}::text IS NULL OR r.reason::text = ${reason})
    ORDER BY
      CASE WHEN r.status = 'open' THEN 0 ELSE 1 END ASC,
      r.created_at DESC
    LIMIT ${limit}
  `;

  const cleanBase = serverEnv.BASE_URL.replace(/\/+$/, "");
  return rows.map((r) => ({
    id: Number(r.id),
    linkId: Number(r.link_id),
    code: r.code,
    shortUrl: `${cleanBase}/${r.code}`,
    longUrl: r.long_url,
    linkStatus: r.link_status,
    safetyStatus: r.safety_status,
    clickCount: Number(r.click_count),
    ownerId: r.owner_id,
    ownerEmail: r.owner_email,
    ownerStatus: r.owner_status,
    reason: r.reason,
    details: r.details,
    reporterEmail: r.reporter_email,
    status: r.status,
    resolutionNote: r.resolution_note,
    createdAt: toIso(r.created_at)!,
    resolvedAt: toIso(r.resolved_at),
    openReportersOnLink: Number(r.open_reports_on_link),
  }));
}

export async function adminSetLinkStatus(params: {
  linkId: number;
  status: "active" | "disabled" | "blocked";
  safetyStatus?: "safe" | "flagged" | "malicious" | "unknown";
  actorId: string;
  note?: string | null;
}): Promise<{ id: number; code: string; status: string } | null> {
  const existingRows = await db
    .select({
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
    })
    .from(links)
    .where(eq(links.id, params.linkId))
    .limit(1);

  const existing = existingRows[0];
  if (!existing) return null;

  const nextSafety =
    params.safetyStatus ??
    (params.status === "blocked"
      ? "malicious"
      : params.status === "active" && existing.status === "blocked"
        ? "safe"
        : existing.safetyStatus);

  const now = new Date();
  await db
    .update(links)
    .set({
      status: params.status,
      safetyStatus: nextSafety,
      safetyCheckedAt: now,
      updatedAt: now,
    })
    .where(eq(links.id, existing.id));

  const entry = toCachedLinkEntry({
    ...existing,
    status: params.status,
    safetyStatus: nextSafety,
  });
  await redis
    .set(REDIS_KEYS.link(existing.code), entry, {
      ex: CACHE_TTLS.redisLinkSeconds,
    })
    .catch(() => {});

  await writeAuditLog({
    actorId: params.actorId,
    action: `admin.link.${params.status}`,
    targetType: "link",
    targetId: existing.id,
    meta: {
      code: existing.code,
      previousStatus: existing.status,
      nextStatus: params.status,
      note: params.note ?? null,
    },
  });

  return { id: existing.id, code: existing.code, status: params.status };
}

export async function adminDeleteLink(params: {
  linkId: number;
  actorId: string;
  note?: string | null;
}): Promise<boolean> {
  const existingRows = await db
    .select({ id: links.id, code: links.code, longUrl: links.longUrl })
    .from(links)
    .where(eq(links.id, params.linkId))
    .limit(1);

  const existing = existingRows[0];
  if (!existing) return false;

  await db.delete(links).where(eq(links.id, existing.id));

  const pipeline = redis.pipeline();
  pipeline.del(REDIS_KEYS.link(existing.code));
  pipeline.del(REDIS_KEYS.clickCounter(existing.id));
  pipeline.set(REDIS_KEYS.notFound(existing.code), "1", {
    ex: CACHE_TTLS.redisNotFoundSeconds,
  });
  await pipeline.exec().catch(() => {});

  await writeAuditLog({
    actorId: params.actorId,
    action: "admin.link.delete",
    targetType: "link",
    targetId: existing.id,
    meta: {
      code: existing.code,
      note: params.note ?? null,
    },
  });

  return true;
}

/**
 * Suspends or restores a user. Suspending a user immediately disables ALL of
 * their links in Postgres and overwrites/purges their Redis entries in batches of 500.
 */
export async function adminSetUserStatus(params: {
  targetUserId: string;
  status: "active" | "suspended";
  actorId: string;
  note?: string | null;
}): Promise<{ id: string; status: string; disabledLinks: number } | null> {
  const existingRows = await db
    .select({ id: users.id, email: users.email, status: users.status })
    .from(users)
    .where(eq(users.id, params.targetUserId))
    .limit(1);

  const target = existingRows[0];
  if (!target) return null;

  await db
    .update(users)
    .set({ status: params.status })
    .where(eq(users.id, target.id));

  let disabledLinks = 0;

  if (params.status === "suspended") {
    const ownedLinks = await db
      .update(links)
      .set({ status: "disabled", updatedAt: new Date() })
      .where(eq(links.ownerId, target.id))
      .returning({
        id: links.id,
        code: links.code,
        longUrl: links.longUrl,
        redirectType: links.redirectType,
        safetyStatus: links.safetyStatus,
        expiresAt: links.expiresAt,
        maxClicks: links.maxClicks,
        passwordHash: links.passwordHash,
        rules: links.rules,
        fallbackUrl: links.fallbackUrl,
      });

    disabledLinks = ownedLinks.length;
    const batchSize = SAFETY_CONFIG.domainBlockBatchSize;
    for (let i = 0; i < ownedLinks.length; i += batchSize) {
      const slice = ownedLinks.slice(i, i + batchSize);
      const pipeline = redis.pipeline();
      for (const row of slice) {
        const entry = toCachedLinkEntry({
          ...row,
          status: "disabled",
        });
        pipeline.set(REDIS_KEYS.link(row.code), entry, {
          ex: CACHE_TTLS.redisLinkSeconds,
        });
      }
      await pipeline.exec().catch(() => {});
    }
  }

  await writeAuditLog({
    actorId: params.actorId,
    action: params.status === "suspended" ? "admin.user.suspend" : "admin.user.restore",
    targetType: "user",
    targetId: target.id,
    meta: {
      email: target.email,
      disabledLinks,
      note: params.note ?? null,
    },
  });

  return { id: target.id, status: params.status, disabledLinks };
}

export async function actionAbuseReport(params: {
  reportId: number;
  action: "block_link" | "block_domain" | "suspend_owner" | "dismiss";
  note: string;
  actorId: string;
}): Promise<{ ok: true; summary: string } | { ok: false; code: string; message: string; httpStatus: number }> {
  const rows = await db
    .select({
      reportId: abuseReports.id,
      reportStatus: abuseReports.status,
      reason: abuseReports.reason,
      linkId: links.id,
      code: links.code,
      longUrl: links.longUrl,
      ownerId: links.ownerId,
    })
    .from(abuseReports)
    .innerJoin(links, eq(abuseReports.linkId, links.id))
    .where(eq(abuseReports.id, params.reportId))
    .limit(1);

  const item = rows[0];
  if (!item) {
    return {
      ok: false,
      code: "NOT_FOUND",
      message: "Report not found.",
      httpStatus: 404,
    };
  }

  const now = new Date();

  if (params.action === "dismiss") {
    await db
      .update(abuseReports)
      .set({
        status: "dismissed",
        resolvedBy: params.actorId,
        resolvedAt: now,
        resolutionNote: params.note,
      })
      .where(eq(abuseReports.id, item.reportId));

    await writeAuditLog({
      actorId: params.actorId,
      action: "admin.report.dismiss",
      targetType: "abuse_report",
      targetId: item.reportId,
      meta: { code: item.code, note: params.note },
    });

    return { ok: true, summary: `Dismissed report #${item.reportId}.` };
  }

  if (params.action === "block_link") {
    await adminSetLinkStatus({
      linkId: item.linkId,
      status: "blocked",
      safetyStatus: "malicious",
      actorId: params.actorId,
      note: params.note,
    });

    await db
      .update(abuseReports)
      .set({
        status: "actioned",
        resolvedBy: params.actorId,
        resolvedAt: now,
        resolutionNote: params.note,
      })
      .where(eq(abuseReports.linkId, item.linkId));

    await writeAuditLog({
      actorId: params.actorId,
      action: "admin.report.block_link",
      targetType: "abuse_report",
      targetId: item.reportId,
      meta: { linkId: item.linkId, code: item.code, note: params.note },
    });

    return { ok: true, summary: `Blocked link ${item.code}.` };
  }

  if (params.action === "block_domain") {
    let hostname = "";
    try {
      hostname = new URL(item.longUrl).hostname.toLowerCase();
    } catch {
      return {
        ok: false,
        code: "INVALID_DOMAIN",
        message: "Could not parse destination domain.",
        httpStatus: 400,
      };
    }

    const res = await blockDomainAndPropagate({
      domain: hostname,
      reason: `Report #${item.reportId} (${item.reason}): ${params.note}`,
      actorId: params.actorId,
      note: params.note,
    });

    if (res.skippedAllowlisted) {
      return {
        ok: false,
        code: "DOMAIN_ALLOWLISTED",
        message: `${res.domain} is on the allowlist. Remove it from the allowlist first or block the individual link instead.`,
        httpStatus: 409,
      };
    }

    await db
      .update(abuseReports)
      .set({
        status: "actioned",
        resolvedBy: params.actorId,
        resolvedAt: now,
        resolutionNote: params.note,
      })
      .where(eq(abuseReports.linkId, item.linkId));

    await writeAuditLog({
      actorId: params.actorId,
      action: "admin.report.block_domain",
      targetType: "abuse_report",
      targetId: item.reportId,
      meta: {
        domain: res.domain,
        affectedLinks: res.affectedLinks,
        note: params.note,
      },
    });

    return {
      ok: true,
      summary: `Blocked ${res.domain} and disabled ${res.affectedLinks} matching link(s).`,
    };
  }

  // suspend_owner
  if (!item.ownerId) {
    return {
      ok: false,
      code: "NO_OWNER",
      message: "This link was created anonymously and has no owner account to suspend.",
      httpStatus: 400,
    };
  }

  if (item.ownerId === params.actorId) {
    return {
      ok: false,
      code: "CANNOT_SELF_SUSPEND",
      message: "You cannot suspend your own administrator account.",
      httpStatus: 400,
    };
  }

  const suspended = await adminSetUserStatus({
    targetUserId: item.ownerId,
    status: "suspended",
    actorId: params.actorId,
    note: params.note,
  });

  await db
    .update(abuseReports)
    .set({
      status: "actioned",
      resolvedBy: params.actorId,
      resolvedAt: now,
      resolutionNote: params.note,
    })
    .where(eq(abuseReports.id, item.reportId));

  await writeAuditLog({
    actorId: params.actorId,
    action: "admin.report.suspend_owner",
    targetType: "abuse_report",
    targetId: item.reportId,
    meta: {
      ownerId: item.ownerId,
      disabledLinks: suspended?.disabledLinks ?? 0,
      note: params.note,
    },
  });

  return {
    ok: true,
    summary: `Suspended owner and disabled ${suspended?.disabledLinks ?? 0} link(s).`,
  };
}

export async function listAdminLinks(params: {
  query?: string;
  status?: string;
  limit?: number;
}) {
  const sqlClient = getSqlClient();
  const q = params.query?.trim() ? `%${params.query.trim()}%` : null;
  const status =
    params.status &&
    ["active", "disabled", "blocked", "expired", "archived"].includes(
      params.status,
    )
      ? params.status
      : null;
  const limit = Math.min(200, Math.max(1, params.limit ?? 100));

  const rows = await sqlClient<
    Array<{
      id: string;
      code: string;
      long_url: string;
      title: string | null;
      status: string;
      safety_status: string;
      click_count: string;
      owner_email: string | null;
      created_at: Date | string;
    }>
  >`
    SELECT
      l.id::text AS id,
      l.code,
      l.long_url,
      l.title,
      l.status::text AS status,
      l.safety_status::text AS safety_status,
      l.click_count::text AS click_count,
      u.email AS owner_email,
      l.created_at
    FROM links l
    LEFT JOIN users u ON u.id = l.owner_id
    WHERE (${status}::text IS NULL OR l.status::text = ${status})
      AND (
        ${q}::text IS NULL
        OR l.code ILIKE ${q}
        OR l.long_url ILIKE ${q}
        OR COALESCE(u.email, '') ILIKE ${q}
      )
    ORDER BY l.created_at DESC
    LIMIT ${limit}
  `;

  const cleanBase = serverEnv.BASE_URL.replace(/\/+$/, "");
  return rows.map((r) => ({
    id: Number(r.id),
    code: r.code,
    shortUrl: `${cleanBase}/${r.code}`,
    longUrl: r.long_url,
    title: r.title,
    status: r.status,
    safetyStatus: r.safety_status,
    clickCount: Number(r.click_count),
    ownerEmail: r.owner_email,
    createdAt: toIso(r.created_at)!,
  }));
}

export async function listAdminUsers(params: {
  query?: string;
  status?: string;
  limit?: number;
}) {
  const sqlClient = getSqlClient();
  const q = params.query?.trim() ? `%${params.query.trim()}%` : null;
  const status =
    params.status && ["active", "suspended"].includes(params.status)
      ? params.status
      : null;
  const limit = Math.min(200, Math.max(1, params.limit ?? 100));

  const rows = await sqlClient<
    Array<{
      id: string;
      email: string;
      name: string | null;
      role: string;
      status: string;
      created_at: Date | string;
      link_count: string;
    }>
  >`
    SELECT
      u.id::text AS id,
      u.email,
      u.name,
      u.role::text AS role,
      u.status::text AS status,
      u.created_at,
      COUNT(l.id)::text AS link_count
    FROM users u
    LEFT JOIN links l ON l.owner_id = u.id
    WHERE u.deleted_at IS NULL
      AND (${status}::text IS NULL OR u.status::text = ${status})
      AND (
        ${q}::text IS NULL
        OR u.email ILIKE ${q}
        OR COALESCE(u.name, '') ILIKE ${q}
      )
    GROUP BY u.id
    ORDER BY u.created_at DESC
    LIMIT ${limit}
  `;

  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    role: r.role,
    status: r.status,
    createdAt: toIso(r.created_at)!,
    linkCount: Number(r.link_count),
  }));
}

export async function listAdminBlocklists() {
  const [blocked, allowed, watched] = await Promise.all([
    db.select().from(blockedDomains),
    db.select().from(allowedDomains),
    db.select().from(watchedDomains),
  ]);

  const actorIds = [
    ...new Set(
      [...blocked, ...allowed]
        .map((r) => r.createdBy)
        .filter((id): id is string => Boolean(id)),
    ),
  ];

  const actorMap = new Map<string, string>();
  if (actorIds.length > 0) {
    const actorRows = await db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(inArray(users.id, actorIds));
    for (const a of actorRows) actorMap.set(a.id, a.email);
  }

  return {
    blocked: blocked
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((r) => ({
        domain: r.domain,
        reason: r.reason,
        createdByEmail: r.createdBy ? (actorMap.get(r.createdBy) ?? null) : null,
        createdAt: r.createdAt.toISOString(),
      })),
    allowed: allowed
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((r) => ({
        domain: r.domain,
        reason: r.reason,
        createdByEmail: r.createdBy ? (actorMap.get(r.createdBy) ?? null) : null,
        createdAt: r.createdAt.toISOString(),
      })),
    watched: watched
      .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime())
      .map((r) => ({
        domain: r.domain,
        reason: r.reason,
        hitCount: r.hitCount,
        lastSeenAt: r.lastSeenAt.toISOString(),
      })),
  };
}

export async function listAdminAuditLogs(params: {
  action?: string;
  targetType?: string;
  query?: string;
  limit?: number;
}) {
  const sqlClient = getSqlClient();
  const action = params.action?.trim() ? `%${params.action.trim()}%` : null;
  const targetType = params.targetType?.trim() || null;
  const query = params.query?.trim() ? `%${params.query.trim()}%` : null;
  const limit = Math.min(200, Math.max(1, params.limit ?? 100));

  const rows = await sqlClient<
    Array<{
      id: string;
      actor_id: string | null;
      actor_email: string | null;
      action: string;
      target_type: string;
      target_id: string;
      meta: Record<string, unknown> | null;
      created_at: Date | string;
    }>
  >`
    SELECT
      a.id::text AS id,
      a.actor_id::text AS actor_id,
      u.email AS actor_email,
      a.action,
      a.target_type,
      a.target_id,
      a.meta,
      a.created_at
    FROM audit_log a
    LEFT JOIN users u ON u.id = a.actor_id
    WHERE (${action}::text IS NULL OR a.action ILIKE ${action})
      AND (${targetType}::text IS NULL OR a.target_type = ${targetType})
      AND (
        ${query}::text IS NULL
        OR a.target_id ILIKE ${query}
        OR a.action ILIKE ${query}
        OR COALESCE(u.email, '') ILIKE ${query}
      )
    ORDER BY a.created_at DESC
    LIMIT ${limit}
  `;

  return rows.map((r) => ({
    id: Number(r.id),
    actorId: r.actor_id,
    actorEmail: r.actor_email ?? "system",
    action: r.action,
    targetType: r.target_type,
    targetId: r.target_id,
    meta: r.meta,
    createdAt: toIso(r.created_at)!,
  }));
}

