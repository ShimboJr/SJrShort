import type { Sql } from "postgres";
import { ANALYTICS_CONFIG, REDIS_KEYS } from "@/lib/config";
import { getSqlClient } from "@/lib/db";
import { redis } from "@/lib/redis";
import { dispatchWebhookEvent } from "@/lib/webhooks/delivery";
import {
  isNotificationsEnabled,
  sendMilestoneNotification,
  sendWeeklyDigestEmail,
  type EmailProvider,
} from "@/lib/notifications/email";

export interface MaintenanceResult {
  partitionsCreated: string[];
  partitionsDropped: string[];
  milestonesNotified: number;
  weeklyDigestsSent: number;
  durationMs: number;
}

function formatMonthStartUtc(year: number, monthIndexZeroBased: number): string {
  const dt = new Date(Date.UTC(year, monthIndexZeroBased, 1));
  const y = String(dt.getUTCFullYear()).padStart(4, "0");
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}-01`;
}

/**
 * Computes the cutoff `YYYY_MM` string strictly older than `retentionMonths`
 * before `now`. Any partition `click_events_YYYY_MM` with `YYYY_MM < cutoff`
 * is eligible to be dropped (rollups in `link_stats_daily` stay forever).
 */
export function getPartitionRetentionCutoff(
  now: Date = new Date(),
  retentionMonths: number = ANALYTICS_CONFIG.rawPartitionRetentionMonths,
): { year: number; month: number; label: string } {
  const cutoffDate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - retentionMonths, 1),
  );
  const year = cutoffDate.getUTCFullYear();
  const month = cutoffDate.getUTCMonth() + 1;
  return {
    year,
    month,
    label: `${String(year).padStart(4, "0")}_${String(month).padStart(2, "0")}`,
  };
}

/**
 * Runs daily maintenance:
 * 1. Creates current, next, and +2 months `click_events` partitions.
 * 2. Drops raw `click_events_YYYY_MM` partitions older than 24 months (rollups remain).
 * 3. Evaluates milestone notifications (100, 1k, 10k) and weekly digests (if enabled).
 */
export async function runDailyMaintenance(deps?: {
  sqlClient?: Sql;
  now?: Date;
  emailProvider?: EmailProvider;
  forceEnableNotifications?: boolean;
}): Promise<MaintenanceResult> {
  const startedAt = Date.now();
  const sqlClient = deps?.sqlClient ?? getSqlClient();
  const now = deps?.now ?? new Date();
  const partitionsCreated: string[] = [];
  const partitionsDropped: string[] = [];

  // 1. Ensure current month, next month, and +2 months partitions exist
  for (const offset of [0, 1, 2]) {
    const monthStart = formatMonthStartUtc(
      now.getUTCFullYear(),
      now.getUTCMonth() + offset,
    );
    const rows = await sqlClient<Array<{ create_click_events_partition: string }>>`
      SELECT public.create_click_events_partition(${monthStart}::date)
    `;
    const partName = rows[0]?.create_click_events_partition;
    if (partName) {
      partitionsCreated.push(partName);
    }
  }

  // 2. Drop raw partitions strictly older than 24 months (keep daily rollups forever)
  const cutoff = getPartitionRetentionCutoff(now);
  const existingPartitions = await sqlClient<Array<{ part_name: string }>>`
    SELECT c.relname AS part_name
    FROM pg_inherits i
    JOIN pg_class parent ON parent.oid = i.inhparent
    JOIN pg_class c ON c.oid = i.inhrelid
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
    WHERE ns.nspname = 'public'
      AND parent.relname = 'click_events'
      AND c.relname ~ '^click_events_[0-9]{4}_[0-9]{2}$'
  `;

  for (const row of existingPartitions) {
    const match = row.part_name.match(/^click_events_(\d{4})_(\d{2})$/);
    if (!match) continue;
    const partLabel = `${match[1]}_${match[2]}`;
    if (partLabel < cutoff.label) {
      // Safe identifier: strictly validated against ^click_events_\d{4}_\d{2}$
      await sqlClient.unsafe(
        `DROP TABLE IF EXISTS public."${row.part_name}"`,
      );
      partitionsDropped.push(row.part_name);
    }
  }

  // 3. Notifications (milestone emails + weekly digest, behind feature flag)
  let milestonesNotified = 0;
  let weeklyDigestsSent = 0;
  const notificationsOn =
    deps?.forceEnableNotifications ?? isNotificationsEnabled();

  if (notificationsOn) {
    // 3a. Milestones (100, 1000, 10000) for opted-in users
    for (const milestone of ANALYTICS_CONFIG.milestones) {
      const candidates = await sqlClient<
        Array<{
          link_id: string;
          owner_id: string;
          code: string;
          title: string | null;
          click_count: string;
          email: string;
          name: string | null;
        }>
      >`
        SELECT
          l.id::text AS link_id,
          l.owner_id::text AS owner_id,
          l.code,
          l.title,
          l.click_count::text AS click_count,
          u.email,
          u.name
        FROM links l
        INNER JOIN users u ON u.id = l.owner_id
        INNER JOIN user_preferences p ON p.user_id = u.id
        LEFT JOIN link_milestones m
          ON m.link_id = l.id AND m.milestone = ${milestone}
        WHERE p.milestone_emails = true
          AND u.status = 'active'
          AND u.deleted_at IS NULL
          AND l.click_count >= ${milestone}
          AND m.link_id IS NULL
        LIMIT 200
      `;

      for (const candidate of candidates) {
        const linkId = Number(candidate.link_id);
        const inserted = await sqlClient<Array<{ link_id: string }>>`
          INSERT INTO link_milestones (link_id, milestone)
          VALUES (${linkId}, ${milestone})
          ON CONFLICT (link_id, milestone) DO NOTHING
          RETURNING link_id::text AS link_id
        `;

        if (inserted.length > 0) {
          void dispatchWebhookEvent(
            candidate.owner_id,
            "link.clicked.milestone",
            {
              link_id: linkId,
              code: candidate.code,
              milestone,
              total_clicks: Number(candidate.click_count),
            },
          );
          try {
            const res = await sendMilestoneNotification({
              to: candidate.email,
              userName: candidate.name,
              code: candidate.code,
              title: candidate.title,
              milestone,
              totalClicks: Number(candidate.click_count),
              provider: deps?.emailProvider,
            });
            if (res.sent) {
              milestonesNotified += 1;
            }
          } catch (err) {
            console.error("[maintenance] milestone email failed:", err);
          }
        }
      }
    }

    // 3b. Weekly digest for opted-in users not sent in the last 7 days
    const digestCandidates = await sqlClient<
      Array<{
        user_id: string;
        email: string;
        name: string | null;
      }>
    >`
      SELECT u.id AS user_id, u.email, u.name
      FROM users u
      INNER JOIN user_preferences p ON p.user_id = u.id
      WHERE p.weekly_digest = true
        AND u.status = 'active'
        AND u.deleted_at IS NULL
        AND (
          p.last_weekly_digest_at IS NULL
          OR p.last_weekly_digest_at < (${now.toISOString()}::timestamptz - interval '7 days')
        )
      LIMIT 100
    `;

    for (const user of digestCandidates) {
      const statsRows = await sqlClient<
        Array<{
          total_clicks: string;
          unique_visitors: string;
        }>
      >`
        SELECT
          COALESCE(SUM(s.clicks), 0)::text AS total_clicks,
          COALESCE(SUM(s.unique_visitors), 0)::text AS unique_visitors
        FROM link_stats_daily s
        INNER JOIN links l ON l.id = s.link_id
        WHERE l.owner_id = ${user.user_id}::uuid
          AND s.day >= ((${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')::date - interval '7 days')
      `;

      const topLinksRows = await sqlClient<
        Array<{ code: string; title: string | null; clicks: string }>
      >`
        SELECT l.code, l.title, COALESCE(SUM(s.clicks), 0)::text AS clicks
        FROM link_stats_daily s
        INNER JOIN links l ON l.id = s.link_id
        WHERE l.owner_id = ${user.user_id}::uuid
          AND s.day >= ((${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')::date - interval '7 days')
        GROUP BY l.id, l.code, l.title
        ORDER BY SUM(s.clicks) DESC
        LIMIT 5
      `;

      try {
        const res = await sendWeeklyDigestEmail({
          to: user.email,
          userName: user.name,
          totalClicks7d: Number(statsRows[0]?.total_clicks ?? 0),
          uniqueVisitors7d: Number(statsRows[0]?.unique_visitors ?? 0),
          topLinks: topLinksRows.map((r) => ({
            code: r.code,
            title: r.title,
            clicks: Number(r.clicks),
          })),
          provider: deps?.emailProvider,
        });
        if (res.sent) {
          weeklyDigestsSent += 1;
          await sqlClient`
            UPDATE user_preferences
            SET last_weekly_digest_at = ${now.toISOString()}::timestamptz,
                updated_at = now()
            WHERE user_id = ${user.user_id}::uuid
          `;
        }
      } catch (err) {
        console.error("[maintenance] weekly digest email failed:", err);
      }
    }
  }

  await redis
    .set(REDIS_KEYS.maintenanceLastRunAt, new Date().toISOString())
    .catch(() => {});

  return {
    partitionsCreated,
    partitionsDropped,
    milestonesNotified,
    weeklyDigestsSent,
    durationMs: Date.now() - startedAt,
  };
}

