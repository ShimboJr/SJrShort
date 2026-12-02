import { sql } from "drizzle-orm";
import { db } from "./index";

/**
 * Ensures monthly `click_events` partitions exist for the target month and
 * `monthsAhead` subsequent months (default: current month + next 2 months).
 *
 * Maintenance job documentation:
 * Schedule a monthly (or weekly, idempotent) cron job hitting a protected
 * `/api/cron/partitions` route (authenticated via `CRON_SECRET`) that invokes
 * `ensureClickEventsPartitions(2)` so upcoming partitions are always created
 * well before the month boundary rolls over.
 */
export async function ensureClickEventsPartitions(
  monthsAhead: number = 2,
  baseDate: Date = new Date(),
): Promise<string[]> {
  const createdOrExisting: string[] = [];

  for (let offset = 0; offset <= monthsAhead; offset++) {
    const target = new Date(
      Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth() + offset, 1),
    );
    const isoDate = target.toISOString().slice(0, 10); // YYYY-MM-01

    const result = await db.execute<{ partition_name: string }>(
      sql`SELECT create_click_events_partition(${isoDate}::date) AS partition_name`,
    );

    const partitionName = result[0]?.partition_name;
    if (partitionName) {
      createdOrExisting.push(partitionName);
    }
  }

  return createdOrExisting;
}

