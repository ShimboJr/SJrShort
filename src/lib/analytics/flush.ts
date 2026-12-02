import crypto from "node:crypto";
import type { Sql } from "postgres";
import { ANALYTICS_CONFIG, CACHE_TTLS, REDIS_KEYS } from "@/lib/config";
import { getSqlClient } from "@/lib/db";
import { redis } from "@/lib/redis";
import {
  normalizeCountryCode,
  normalizeGeoValue,
  normalizeReferrerHost,
  parseClickUserAgent,
  type ClickDeviceType,
} from "./ua";

export interface RawClickStreamEntry {
  id: string;
  fields: Record<string, string>;
}

export interface NormalizedClickEvent {
  streamId: string;
  linkId: number;
  ts: Date;
  day: string; // YYYY-MM-DD (UTC)
  yyyymmdd: string; // YYYYMMDD (UTC)
  monthStart: string; // YYYY-MM-01 (UTC)
  countryCode: string | null; // 2-char ISO or null for click_events.country
  countryDim: string; // 2-char ISO or "Unknown" for link_stats_dim_daily
  region: string;
  city: string;
  device: ClickDeviceType;
  os: string;
  browser: string;
  referrerHost: string;
  visitorHash: string;
  isBot: boolean;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
}

export interface FlushMetrics {
  processed: number;
  insertedEvents: number;
  skippedDuplicates: number;
  malformedSkipped: number;
  batches: number;
  lag: number;
  durationMs: number;
  eventsPerSec: number;
  lastStreamId: string | null;
  skippedDueToLock: boolean;
  errors: string[];
}

export interface FlushRedisClient {
  get<T = string>(key: string): Promise<T | null>;
  set(
    key: string,
    value: string,
    opts?: { nx?: boolean; ex?: number },
  ): Promise<string | null>;
  del(...keys: string[]): Promise<number>;
  xlen(key: string): Promise<number>;
  xrange<TData extends Record<string, unknown> = Record<string, string>>(
    key: string,
    start: string,
    end: string,
    count?: number,
  ): Promise<Record<string, TData>>;
  xdel(key: string, id: string | string[]): Promise<number>;
  pfadd?(key: string, ...elements: string[]): Promise<number>;
  pfcount?(...keys: string[]): Promise<number>;
  expire?(key: string, seconds: number): Promise<number>;
}

export interface FlushDeps {
  redisClient?: FlushRedisClient;
  sqlClient?: Sql;
  streamKey?: string;
  cursorKey?: string;
  lockKey?: string;
  batchSize?: number;
  maxDurationMs?: number;
  now?: () => number;
}

const ensuredPartitions = new Set<string>();

/**
 * Compares two Redis Stream IDs (`<ms>-<seq>`).
 * Returns -1 if a < b, 0 if a === b, 1 if a > b.
 */
export function compareStreamIds(a: string, b: string): number {
  if (a === b) return 0;
  const [aMsRaw = "0", aSeqRaw = "0"] = a.split("-");
  const [bMsRaw = "0", bSeqRaw = "0"] = b.split("-");
  const aMs = BigInt(aMsRaw);
  const bMs = BigInt(bMsRaw);
  if (aMs !== bMs) return aMs < bMs ? -1 : 1;
  const aSeq = BigInt(aSeqRaw);
  const bSeq = BigInt(bSeqRaw);
  if (aSeq !== bSeq) return aSeq < bSeq ? -1 : 1;
  return 0;
}

/**
 * Formats a UTC Date into `YYYY-MM-DD`, `YYYYMMDD`, and `YYYY-MM-01`.
 */
function formatUtcDateParts(date: Date): {
  day: string;
  yyyymmdd: string;
  monthStart: string;
} {
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dayNum = String(date.getUTCDate()).padStart(2, "0");
  return {
    day: `${year}-${month}-${dayNum}`,
    yyyymmdd: `${year}${month}${dayNum}`,
    monthStart: `${year}-${month}-01`,
  };
}

/**
 * Parses and normalizes a raw Redis Stream click entry.
 * Returns `null` if required fields (`link_id`, `ts`) are missing or corrupt.
 */
export function normalizeStreamClickEntry(
  entry: RawClickStreamEntry,
): NormalizedClickEvent | null {
  const f = entry.fields;
  const linkId = Number(f.link_id);
  if (!Number.isSafeInteger(linkId) || linkId <= 0) {
    return null;
  }

  const ts = f.ts ? new Date(f.ts) : new Date();
  if (Number.isNaN(ts.getTime())) {
    return null;
  }

  const { day, yyyymmdd, monthStart } = formatUtcDateParts(ts);
  const isBot = f.is_bot === "1" || f.is_bot === "true";
  const uaParsed = parseClickUserAgent(f.ua, isBot);

  const countryCode = normalizeCountryCode(f.country);
  const countryDim = countryCode ?? "Unknown";
  const region = normalizeGeoValue(f.region);
  const city = normalizeGeoValue(f.city);
  const referrerHost = normalizeReferrerHost(f.referrer_host);
  const visitorHash = (f.visitor_hash ?? "").trim().slice(0, 64) || "unknown";

  const utmSource = (f.utm_source ?? "").trim().slice(0, 128) || null;
  const utmMedium = (f.utm_medium ?? "").trim().slice(0, 128) || null;
  const utmCampaign = (f.utm_campaign ?? "").trim().slice(0, 128) || null;

  return {
    streamId: entry.id,
    linkId,
    ts,
    day,
    yyyymmdd,
    monthStart,
    countryCode,
    countryDim,
    region,
    city,
    device: uaParsed.device,
    os: uaParsed.os,
    browser: uaParsed.browser,
    referrerHost,
    visitorHash,
    isBot,
    utmSource,
    utmMedium,
    utmCampaign,
  };
}

export interface AggregatedBatch {
  daily: Array<{
    linkId: number;
    day: string;
    yyyymmdd: string;
    clicks: number;
    botClicks: number;
    visitorHashes: string[];
  }>;
  dims: Array<{
    linkId: number;
    day: string;
    dim: "country" | "region" | "city" | "referrer" | "device" | "os" | "browser";
    value: string;
    clicks: number;
  }>;
  linkTotals: Array<{
    linkId: number;
    clicks: number;
    lastClickAt: Date;
  }>;
  months: string[];
}

/**
 * Pure aggregation helper for a normalized batch of click events.
 * Exported separately so rollup logic is directly unit-testable against fixtures.
 */
export function aggregateClickBatch(
  events: NormalizedClickEvent[],
): AggregatedBatch {
  const dailyMap = new Map<
    string,
    {
      linkId: number;
      day: string;
      yyyymmdd: string;
      clicks: number;
      botClicks: number;
      visitors: Set<string>;
    }
  >();
  const dimMap = new Map<
    string,
    {
      linkId: number;
      day: string;
      dim: "country" | "region" | "city" | "referrer" | "device" | "os" | "browser";
      value: string;
      clicks: number;
    }
  >();
  const linkTotalMap = new Map<number, { clicks: number; lastClickAt: Date }>();
  const monthSet = new Set<string>();

  for (const ev of events) {
    monthSet.add(ev.monthStart);

    // 1. Daily totals
    const dailyKey = `${ev.linkId}|${ev.day}`;
    let dailyRow = dailyMap.get(dailyKey);
    if (!dailyRow) {
      dailyRow = {
        linkId: ev.linkId,
        day: ev.day,
        yyyymmdd: ev.yyyymmdd,
        clicks: 0,
        botClicks: 0,
        visitors: new Set<string>(),
      };
      dailyMap.set(dailyKey, dailyRow);
    }

    if (ev.isBot) {
      dailyRow.botClicks += 1;
    } else {
      dailyRow.clicks += 1;
      dailyRow.visitors.add(ev.visitorHash);

      // 2. Dimension rollups (skip bots per P06 spec)
      const pairs: Array<
        [
          "country" | "region" | "city" | "referrer" | "device" | "os" | "browser",
          string,
        ]
      > = [
        ["country", ev.countryDim],
        ["region", ev.region],
        ["city", ev.city],
        ["referrer", ev.referrerHost],
        ["device", ev.device],
        ["os", ev.os],
        ["browser", ev.browser],
      ];

      for (const [dim, value] of pairs) {
        const dKey = `${ev.linkId}|${ev.day}|${dim}|${value}`;
        const existingDim = dimMap.get(dKey);
        if (existingDim) {
          existingDim.clicks += 1;
        } else {
          dimMap.set(dKey, {
            linkId: ev.linkId,
            day: ev.day,
            dim,
            value,
            clicks: 1,
          });
        }
      }
    }

    // 3. Link aggregate totals (human clicks count toward click_count; track latest ts)
    const linkRow = linkTotalMap.get(ev.linkId);
    const clickDelta = ev.isBot ? 0 : 1;
    if (!linkRow) {
      linkTotalMap.set(ev.linkId, {
        clicks: clickDelta,
        lastClickAt: ev.ts,
      });
    } else {
      linkRow.clicks += clickDelta;
      if (ev.ts.getTime() > linkRow.lastClickAt.getTime()) {
        linkRow.lastClickAt = ev.ts;
      }
    }
  }

  return {
    daily: [...dailyMap.values()].map((d) => ({
      linkId: d.linkId,
      day: d.day,
      yyyymmdd: d.yyyymmdd,
      clicks: d.clicks,
      botClicks: d.botClicks,
      visitorHashes: [...d.visitors],
    })),
    dims: [...dimMap.values()],
    linkTotals: [...linkTotalMap.entries()].map(([linkId, data]) => ({
      linkId,
      clicks: data.clicks,
      lastClickAt: data.lastClickAt,
    })),
    months: [...monthSet],
  };
}

/**
 * Ensures monthly `click_events` partitions exist for every month present in
 * the batch before executing the bulk insert. Cached in-process per month.
 */
export async function ensureClickPartitionsForMonths(
  sqlClient: Sql,
  months: string[],
  forceCheck = false,
): Promise<void> {
  for (const monthStart of months) {
    if (!forceCheck && ensuredPartitions.has(monthStart)) {
      continue;
    }
    await sqlClient`
      SELECT public.create_click_events_partition(${monthStart}::date)
    `;
    ensuredPartitions.add(monthStart);
  }
}

/**
 * Updates Redis HyperLogLog `uv:{linkId}:{yyyymmdd}` for cross-batch unique
 * visitor dedupe and returns the HLL cardinality per `(linkId, day)`.
 * Falls back to in-batch distinct count if HLL commands fail or are absent.
 */
async function computeUniqueVisitorsWithHll(
  redisClient: FlushRedisClient,
  dailyRows: AggregatedBatch["daily"],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();

  for (const row of dailyRows) {
    const mapKey = `${row.linkId}|${row.day}`;
    if (row.visitorHashes.length === 0) {
      counts.set(mapKey, 0);
      continue;
    }

    if (typeof redisClient.pfadd === "function" && typeof redisClient.pfcount === "function") {
      try {
        const hllKey = REDIS_KEYS.uniqueVisitorsHll(row.linkId, row.yyyymmdd);
        // Chunk PFADD to keep REST request sizes small
        for (let i = 0; i < row.visitorHashes.length; i += 500) {
          const slice = row.visitorHashes.slice(i, i + 500);
          await redisClient.pfadd(hllKey, ...slice);
        }
        if (typeof redisClient.expire === "function") {
          await redisClient.expire(hllKey, CACHE_TTLS.uniqueVisitorsHllSeconds);
        }
        const approxCount = await redisClient.pfcount(hllKey);
        counts.set(mapKey, Math.max(Number(approxCount) || 0, row.visitorHashes.length));
        continue;
      } catch {
        // Fallback to in-batch distinct count if Redis HLL call fails.
      }
    }

    counts.set(mapKey, row.visitorHashes.length);
  }

  return counts;
}

/**
 * Commits a batch of raw Redis Stream click entries into Postgres in a single
 * atomic, idempotent transaction guarded by `analytics_flush_checkpoints`.
 */
export async function commitClickBatchToPostgres(params: {
  entries: RawClickStreamEntry[];
  streamKey: string;
  sqlClient: Sql;
  redisClient: FlushRedisClient;
}): Promise<{
  insertedEvents: number;
  skippedDuplicates: number;
  malformedSkipped: number;
  maxStreamId: string | null;
}> {
  const { entries, streamKey, sqlClient, redisClient } = params;
  if (entries.length === 0) {
    return {
      insertedEvents: 0,
      skippedDuplicates: 0,
      malformedSkipped: 0,
      maxStreamId: null,
    };
  }

  const sortedEntries = [...entries].sort((a, b) =>
    compareStreamIds(a.id, b.id),
  );
  const maxStreamId = sortedEntries[sortedEntries.length - 1]!.id;

  // Normalize all entries upfront so we know which partitions must exist
  const normalizedAll: NormalizedClickEvent[] = [];
  let malformedSkipped = 0;
  for (const entry of sortedEntries) {
    const ev = normalizeStreamClickEntry(entry);
    if (!ev) {
      malformedSkipped += 1;
      continue;
    }
    normalizedAll.push(ev);
  }

  const allMonths = [...new Set(normalizedAll.map((e) => e.monthStart))];
  if (allMonths.length > 0) {
    await ensureClickPartitionsForMonths(sqlClient, allMonths);
  }

  // First check checkpoint inside transaction to guarantee strict idempotency
  const txResult = await sqlClient.begin(async (txRaw) => {
    const tx = txRaw as unknown as Sql;

    // Atomically ensure checkpoint row exists and acquire row lock (single round-trip)
    const checkpointRows = await tx<Array<{ last_stream_id: string }>>`
      INSERT INTO analytics_flush_checkpoints (stream_key, last_stream_id)
      VALUES (${streamKey}, '0-0')
      ON CONFLICT (stream_key) DO UPDATE
        SET stream_key = analytics_flush_checkpoints.stream_key
      RETURNING last_stream_id
    `;
    const committedLastId = checkpointRows[0]?.last_stream_id ?? "0-0";

    const unseenEvents = normalizedAll.filter(
      (ev) => compareStreamIds(ev.streamId, committedLastId) > 0,
    );
    const skippedDuplicates = normalizedAll.length - unseenEvents.length;

    if (unseenEvents.length === 0) {
      // Advance checkpoint if only malformed entries had newer IDs
      if (compareStreamIds(maxStreamId, committedLastId) > 0) {
        await tx`
          UPDATE analytics_flush_checkpoints
          SET last_stream_id = ${maxStreamId}, updated_at = now()
          WHERE stream_key = ${streamKey}
        `;
      }
      return {
        insertedEvents: 0,
        skippedDuplicates,
      };
    }

    const agg = aggregateClickBatch(unseenEvents);
    const hllCounts = await computeUniqueVisitorsWithHll(redisClient, agg.daily);

    // 1. Bulk INSERT into click_events (single multi-row jsonb_to_recordset statement,
    //    inner-joined with existing links so deleted links never break the batch)
    const eventsPayload = JSON.stringify(
      unseenEvents.map((e) => ({
        link_id: e.linkId,
        ts: e.ts.toISOString(),
        country: e.countryCode,
        region: e.region,
        city: e.city,
        device: e.device,
        os: e.os,
        browser: e.browser,
        referrer_host: e.referrerHost,
        visitor_hash: e.visitorHash,
        is_bot: e.isBot,
        utm_source: e.utmSource,
        utm_medium: e.utmMedium,
        utm_campaign: e.utmCampaign,
      })),
    );

    const insertedResult = await tx<Array<{ count: string }>>`
      WITH inserted AS (
        INSERT INTO click_events (
          link_id,
          ts,
          country,
          region,
          city,
          device,
          os,
          browser,
          referrer_host,
          visitor_hash,
          is_bot,
          utm_source,
          utm_medium,
          utm_campaign
        )
        SELECT
          v.link_id,
          v.ts,
          v.country,
          v.region,
          v.city,
          v.device::device_type,
          v.os,
          v.browser,
          v.referrer_host,
          v.visitor_hash,
          v.is_bot,
          v.utm_source,
          v.utm_medium,
          v.utm_campaign
        FROM jsonb_to_recordset((${eventsPayload}::text)::jsonb) AS v(
          link_id bigint,
          ts timestamptz,
          country char(2),
          region text,
          city text,
          device text,
          os text,
          browser text,
          referrer_host text,
          visitor_hash text,
          is_bot boolean,
          utm_source text,
          utm_medium text,
          utm_campaign text
        )
        INNER JOIN links l ON l.id = v.link_id
        RETURNING 1
      )
      SELECT count(*)::text AS count FROM inserted
    `;

    const insertedEvents = Number(insertedResult[0]?.count ?? 0);

    // 2. Upsert link_stats_daily
    if (agg.daily.length > 0) {
      const dailyPayload = JSON.stringify(
        agg.daily.map((d) => ({
          link_id: d.linkId,
          day: d.day,
          clicks: d.clicks,
          unique_visitors:
            hllCounts.get(`${d.linkId}|${d.day}`) ?? d.visitorHashes.length,
          bot_clicks: d.botClicks,
        })),
      );

      await tx`
        INSERT INTO link_stats_daily (
          link_id,
          day,
          clicks,
          unique_visitors,
          bot_clicks
        )
        SELECT
          v.link_id,
          v.day,
          v.clicks,
          v.unique_visitors,
          v.bot_clicks
        FROM jsonb_to_recordset((${dailyPayload}::text)::jsonb) AS v(
          link_id bigint,
          day date,
          clicks bigint,
          unique_visitors bigint,
          bot_clicks bigint
        )
        INNER JOIN links l ON l.id = v.link_id
        ON CONFLICT (link_id, day) DO UPDATE SET
          clicks = link_stats_daily.clicks + EXCLUDED.clicks,
          unique_visitors = GREATEST(
            link_stats_daily.unique_visitors,
            EXCLUDED.unique_visitors
          ),
          bot_clicks = link_stats_daily.bot_clicks + EXCLUDED.bot_clicks
      `;
    }

    // 3. Upsert link_stats_dim_daily (bots already excluded in aggregateClickBatch)
    if (agg.dims.length > 0) {
      const dimsPayload = JSON.stringify(
        agg.dims.map((d) => ({
          link_id: d.linkId,
          day: d.day,
          dim: d.dim,
          value: d.value,
          clicks: d.clicks,
        })),
      );

      await tx`
        INSERT INTO link_stats_dim_daily (
          link_id,
          day,
          dim,
          value,
          clicks
        )
        SELECT
          v.link_id,
          v.day,
          v.dim::stats_dim,
          v.value,
          v.clicks
        FROM jsonb_to_recordset((${dimsPayload}::text)::jsonb) AS v(
          link_id bigint,
          day date,
          dim text,
          value text,
          clicks bigint
        )
        INNER JOIN links l ON l.id = v.link_id
        ON CONFLICT (link_id, day, dim, value) DO UPDATE SET
          clicks = link_stats_dim_daily.clicks + EXCLUDED.clicks
      `;
    }

    // 4. Update links.click_count and links.last_click_at
    if (agg.linkTotals.length > 0) {
      const totalsPayload = JSON.stringify(
        agg.linkTotals.map((t) => ({
          link_id: t.linkId,
          clicks: t.clicks,
          last_click_at: t.lastClickAt.toISOString(),
        })),
      );

      await tx`
        UPDATE links
        SET
          click_count = links.click_count + v.clicks,
          last_click_at = GREATEST(
            COALESCE(links.last_click_at, v.last_click_at),
            v.last_click_at
          )
        FROM jsonb_to_recordset((${totalsPayload}::text)::jsonb) AS v(
          link_id bigint,
          clicks bigint,
          last_click_at timestamptz
        )
        WHERE links.id = v.link_id
      `;
    }

    // 5. Advance Postgres flush checkpoint atomically inside the transaction
    const nextWatermark =
      compareStreamIds(maxStreamId, committedLastId) > 0
        ? maxStreamId
        : committedLastId;

    await tx`
      UPDATE analytics_flush_checkpoints
      SET last_stream_id = ${nextWatermark}, updated_at = now()
      WHERE stream_key = ${streamKey}
    `;

    return {
      insertedEvents,
      skippedDuplicates,
    };
  });

  return {
    insertedEvents: txResult.insertedEvents,
    skippedDuplicates: txResult.skippedDuplicates,
    malformedSkipped,
    maxStreamId,
  };
}

function parseXrangeResponse(
  raw: Record<string, Record<string, unknown>> | null | undefined,
): RawClickStreamEntry[] {
  if (!raw || typeof raw !== "object") return [];
  const entries: RawClickStreamEntry[] = [];
  for (const [id, rawFields] of Object.entries(raw)) {
    if (!rawFields || typeof rawFields !== "object") continue;
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawFields)) {
      fields[k] = v === null || v === undefined ? "" : String(v);
    }
    entries.push({ id, fields });
  }
  return entries.sort((a, b) => compareStreamIds(a.id, b.id));
}

async function deleteFlushedStreamIds(
  redisClient: FlushRedisClient,
  streamKey: string,
  ids: string[],
): Promise<void> {
  // Chunk XDEL calls to avoid oversized REST payloads on large batches.
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    await redisClient.xdel(streamKey, chunk);
  }
}

/**
 * Drains the Redis `clicks` stream in batches of up to 5,000 entries until
 * empty or ~25 s elapsed. Protected by a Redis distributed lock and guaranteed
 * idempotent via `analytics_flush_checkpoints` committed in the same Postgres tx.
 */
export async function flushClicksPipeline(
  deps?: FlushDeps,
): Promise<FlushMetrics> {
  const redisClient =
    deps?.redisClient ?? (redis as unknown as FlushRedisClient);
  const sqlClient = deps?.sqlClient ?? getSqlClient();
  const streamKey = deps?.streamKey ?? REDIS_KEYS.clicksStream;
  const cursorKey = deps?.cursorKey ?? REDIS_KEYS.clicksCursor;
  const lockKey = deps?.lockKey ?? REDIS_KEYS.clicksFlushLock;
  const batchSize = deps?.batchSize ?? ANALYTICS_CONFIG.flushBatchSize;
  const maxDurationMs =
    deps?.maxDurationMs ?? ANALYTICS_CONFIG.flushMaxDurationMs;
  const nowFn = deps?.now ?? (() => Date.now());

  const startedAt = nowFn();
  const lockToken = crypto.randomBytes(16).toString("hex");
  const errors: string[] = [];

  // 1. Acquire distributed lock for concurrent flush protection
  const lockAcquired = await redisClient.set(lockKey, lockToken, {
    nx: true,
    ex: ANALYTICS_CONFIG.flushLockTtlSeconds,
  });

  if (lockAcquired !== "OK") {
    const lag = await redisClient.xlen(streamKey).catch(() => 0);
    return {
      processed: 0,
      insertedEvents: 0,
      skippedDuplicates: 0,
      malformedSkipped: 0,
      batches: 0,
      lag,
      durationMs: Math.max(0, nowFn() - startedAt),
      eventsPerSec: 0,
      lastStreamId: null,
      skippedDueToLock: true,
      errors: [],
    };
  }

  let processed = 0;
  let insertedEvents = 0;
  let skippedDuplicates = 0;
  let malformedSkipped = 0;
  let batches = 0;
  let lastStreamId: string | null = null;

  try {
    let cursor = (await redisClient.get<string>(cursorKey)) ?? null;

    while (nowFn() - startedAt < maxDurationMs) {
      // Read entries strictly after cursor, or from the beginning "-" if no cursor yet.
      // Note: Even if cursor is behind due to a previous crash, Postgres checkpoint
      // filters duplicates cleanly, and we still XDEL already-committed entries.
      const rangeStart = cursor ? `(${cursor}` : "-";
      const rawRange = await redisClient.xrange<Record<string, unknown>>(
        streamKey,
        rangeStart,
        "+",
        batchSize,
      );

      let batchEntries = parseXrangeResponse(rawRange);

      // If exclusive range returned nothing while stream still has old uncommitted
      // or un-deleted entries before cursor, do a final check from "-" only when
      // cursor was set and stream is non-empty, cleaning up stale entries safely.
      if (batchEntries.length === 0 && cursor) {
        const remainingLen = await redisClient.xlen(streamKey);
        if (remainingLen > 0) {
          const fallbackRange = await redisClient.xrange<Record<string, unknown>>(
            streamKey,
            "-",
            "+",
            batchSize,
          );
          batchEntries = parseXrangeResponse(fallbackRange);
        }
      }

      if (batchEntries.length === 0) {
        break;
      }

      const batchResult = await commitClickBatchToPostgres({
        entries: batchEntries,
        streamKey,
        sqlClient,
        redisClient,
      });

      // ONLY after Postgres transaction commits: advance cursor and XDEL
      if (batchResult.maxStreamId) {
        lastStreamId = batchResult.maxStreamId;
        cursor = batchResult.maxStreamId;
        await redisClient.set(cursorKey, batchResult.maxStreamId);
      }

      await deleteFlushedStreamIds(
        redisClient,
        streamKey,
        batchEntries.map((e) => e.id),
      );

      processed += batchEntries.length;
      insertedEvents += batchResult.insertedEvents;
      skippedDuplicates += batchResult.skippedDuplicates;
      malformedSkipped += batchResult.malformedSkipped;
      batches += 1;

      // Refresh lock TTL while actively draining multiple batches
      await redisClient.set(lockKey, lockToken, {
        ex: ANALYTICS_CONFIG.flushLockTtlSeconds,
      });

      if (batchEntries.length < batchSize) {
        break;
      }
    }
  } catch (err) {
    console.error("[flushClicksPipeline] error:", err);
    errors.push(err instanceof Error ? err.message : String(err));
  } finally {
    // Release lock only if we still own it
    try {
      const currentOwner = await redisClient.get<string>(lockKey);
      if (currentOwner === lockToken) {
        await redisClient.del(lockKey);
      }
    } catch {
      // Lock expires automatically via TTL.
    }
  }

  const durationMs = Math.max(1, nowFn() - startedAt);
  const lag = await redisClient.xlen(streamKey).catch(() => 0);
  const eventsPerSec = Math.round((processed / (durationMs / 1000)) * 10) / 10;

  // Record health telemetry (only for default clicks stream)
  if (streamKey === REDIS_KEYS.clicksStream && errors.length === 0) {
    const flushedAt = new Date().toISOString();
    try {
      await redisClient.set(REDIS_KEYS.clicksLastFlushAt, flushedAt);
      await redisClient.set(
        REDIS_KEYS.clicksLastFlushMetrics,
        JSON.stringify({
          flushedAt,
          processed,
          insertedEvents,
          lag,
          durationMs,
          eventsPerSec,
        }),
      );
    } catch {
      // Telemetry write failures must not fail the flush result.
    }
  }

  return {
    processed,
    insertedEvents,
    skippedDuplicates,
    malformedSkipped,
    batches,
    lag,
    durationMs,
    eventsPerSec,
    lastStreamId,
    skippedDueToLock: false,
    errors,
  };
}

const OPPORTUNISTIC_COOLDOWN_SECONDS = 30;
const OPPORTUNISTIC_WAIT_MS = 1_800;
let lastOpportunisticCheckMs = 0;

/**
 * Throttled click-stream flush triggered when a signed-in user opens the
 * dashboard or analytics pages (never called on redirects or API-key requests).
 *
 * - In-memory 30s guard: 0 Redis commands on repeat loads in the same warm instance
 * - Distributed 30s Redis NX cooldown: at most 1 check per 30s across all instances
 * - Waits up to `waitMs` (1.8s) so recent clicks appear on the very first load;
 *   any larger backlog finishes safely in the background via `scheduleAfter`.
 */
export async function triggerOpportunisticFlush(options?: {
  waitMs?: number;
  scheduleAfter?: (task: () => void | Promise<void>) => void;
}): Promise<boolean> {
  const now = Date.now();
  if (now - lastOpportunisticCheckMs < OPPORTUNISTIC_COOLDOWN_SECONDS * 1000) {
    return false;
  }
  lastOpportunisticCheckMs = now;

  try {
    const acquired = await redis.set(
      REDIS_KEYS.clicksOpportunisticCooldown,
      "1",
      { nx: true, ex: OPPORTUNISTIC_COOLDOWN_SECONDS },
    );
    if (acquired !== "OK") {
      return false;
    }

    const lag = await redis.xlen(REDIS_KEYS.clicksStream).catch(() => 0);
    if (!lag || Number(lag) <= 0) {
      return false;
    }

    let flushed = false;
    const flushPromise = flushClicksPipeline({ maxDurationMs: 8_000 })
      .then((metrics) => {
        if (metrics.insertedEvents > 0 || metrics.processed > 0) {
          flushed = true;
        }
      })
      .catch(() => undefined);

    if (options?.scheduleAfter) {
      options.scheduleAfter(() => flushPromise);
    }

    const waitMs = options?.waitMs ?? OPPORTUNISTIC_WAIT_MS;
    await Promise.race([
      flushPromise,
      new Promise<void>((resolve) => setTimeout(resolve, waitMs)),
    ]);
    return flushed;
  } catch {
    // Non-fatal: dashboard reads must never fail due to opportunistic flush.
    return false;
  }
}

