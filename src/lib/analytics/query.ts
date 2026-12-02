import type { Sql } from "postgres";
import { ANALYTICS_CONFIG, CACHE_TTLS, REDIS_KEYS } from "@/lib/config";
import { getSqlClient } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { redis } from "@/lib/redis";

export type StatsRangePreset = "24h" | "7d" | "30d" | "90d" | "custom";

export interface StatsQueryInput {
  range?: string | null;
  from?: string | null;
  to?: string | null;
  tz?: string | null;
  includeBots?: string | boolean | null;
}

export interface ResolvedStatsWindow {
  range: StatsRangePreset;
  start: Date;
  end: Date;
  prevStart: Date;
  prevEnd: Date;
  granularity: "hour" | "day";
  tz: string;
  includeBots: boolean;
  cacheKeySuffix: string;
}

export interface TimeSeriesPoint {
  bucket: string; // ISO-like bucket key (YYYY-MM-DDTHH:00 or YYYY-MM-DD in tz)
  label: string;
  clicks: number;
  uniqueVisitors: number;
  botClicks: number;
}

export interface BreakdownItem {
  value: string;
  clicks: number;
  pct: number;
}

export interface HeatmapCell {
  dayOfWeek: number; // 0 (Sun) .. 6 (Sat)
  hour: number; // 0 .. 23
  clicks: number;
}

export interface LinkStatsResponse {
  link: {
    id: number;
    code: string;
    shortUrl: string;
    longUrl: string;
    title: string | null;
    status: string;
    createdAt: string;
  };
  window: {
    range: StatsRangePreset;
    from: string;
    to: string;
    tz: string;
    granularity: "hour" | "day";
    includeBots: boolean;
  };
  totals: {
    clicks: number;
    uniqueVisitors: number;
    botClicks: number;
  };
  previousTotals: {
    clicks: number;
    uniqueVisitors: number;
  };
  comparison: {
    clicksPct: number | null;
    uniqueVisitorsPct: number | null;
  };
  peakHour: {
    hour: number;
    label: string;
    clicks: number;
  } | null;
  sourceSplit: {
    qrClicks: number;
    linkClicks: number;
    qrPct: number;
    linkPct: number;
  };
  series: TimeSeriesPoint[];
  breakdowns: {
    countries: BreakdownItem[];
    regions: BreakdownItem[];
    cities: BreakdownItem[];
    referrers: BreakdownItem[];
    devices: BreakdownItem[];
    os: BreakdownItem[];
    browsers: BreakdownItem[];
  };
  heatmap: HeatmapCell[];
  lastFlushAt: string | null;
}

export interface OverviewStatsResponse {
  window: {
    range: StatsRangePreset;
    from: string;
    to: string;
    tz: string;
    granularity: "hour" | "day";
    includeBots: boolean;
  };
  totals: {
    clicks: number;
    uniqueVisitors: number;
    botClicks: number;
  };
  previousTotals: {
    clicks: number;
    uniqueVisitors: number;
  };
  comparison: {
    clicksPct: number | null;
    uniqueVisitorsPct: number | null;
  };
  topCountry: BreakdownItem | null;
  topReferrer: BreakdownItem | null;
  series: TimeSeriesPoint[];
  topLinks: Array<{
    id: number;
    code: string;
    shortUrl: string;
    title: string | null;
    clicks: number;
    uniqueVisitors: number;
    pct: number;
  }>;
  lastFlushAt: string | null;
}

const VALID_PRESETS = new Set<StatsRangePreset>([
  "24h",
  "7d",
  "30d",
  "90d",
  "custom",
]);
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_CUSTOM_SPAN_DAYS = 366;

export function sanitizeTimeZone(raw: string | null | undefined): string {
  const candidate = (raw ?? "").trim();
  if (!candidate || candidate.length > 64) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return "UTC";
  }
}

export function resolveStatsWindow(
  input: StatsQueryInput,
  now: Date = new Date(),
): ResolvedStatsWindow {
  const rawRange = (input.range ?? "7d").trim().toLowerCase() as StatsRangePreset;
  const range: StatsRangePreset = VALID_PRESETS.has(rawRange) ? rawRange : "7d";
  const tz = sanitizeTimeZone(input.tz);
  const includeBots =
    input.includeBots === true ||
    input.includeBots === "1" ||
    input.includeBots === "true";

  let end = new Date(now);
  let start: Date;

  if (range === "24h") {
    start = new Date(end.getTime() - 24 * HOUR_MS);
  } else if (range === "7d") {
    start = new Date(end.getTime() - 7 * DAY_MS);
  } else if (range === "30d") {
    start = new Date(end.getTime() - 30 * DAY_MS);
  } else if (range === "90d") {
    start = new Date(end.getTime() - 90 * DAY_MS);
  } else {
    // Custom range
    const parsedFrom = input.from ? new Date(input.from) : null;
    const parsedTo = input.to ? new Date(input.to) : null;

    if (parsedTo && !Number.isNaN(parsedTo.getTime())) {
      // If a bare YYYY-MM-DD date was passed, extend to end of that UTC day
      if (/^\d{4}-\d{2}-\d{2}$/.test((input.to ?? "").trim())) {
        end = new Date(`${input.to!.trim()}T23:59:59.999Z`);
      } else {
        end = parsedTo;
      }
    }

    if (parsedFrom && !Number.isNaN(parsedFrom.getTime())) {
      start = parsedFrom;
    } else {
      start = new Date(end.getTime() - 7 * DAY_MS);
    }

    if (start.getTime() >= end.getTime()) {
      start = new Date(end.getTime() - 24 * HOUR_MS);
    }
    if (end.getTime() - start.getTime() > MAX_CUSTOM_SPAN_DAYS * DAY_MS) {
      start = new Date(end.getTime() - MAX_CUSTOM_SPAN_DAYS * DAY_MS);
    }
  }

  const spanMs = Math.max(HOUR_MS, end.getTime() - start.getTime());
  const prevEnd = new Date(start.getTime());
  const prevStart = new Date(start.getTime() - spanMs);
  const granularity: "hour" | "day" = spanMs <= 7 * DAY_MS + HOUR_MS ? "hour" : "day";

  // Round cache bucket to 30-second boundary for presets so concurrent users hit cache
  const bucketSuffix =
    range === "custom"
      ? `${start.toISOString()}_${end.toISOString()}`
      : `${range}_${Math.floor(now.getTime() / 30_000)}`;

  return {
    range,
    start,
    end,
    prevStart,
    prevEnd,
    granularity,
    tz,
    includeBots,
    cacheKeySuffix: `${bucketSuffix}:${tz}:${includeBots ? "1" : "0"}`,
  };
}

export function computePercentChange(
  current: number,
  previous: number,
): number | null {
  if (previous <= 0) {
    return current > 0 ? 100 : null;
  }
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/**
 * Formats a Date into `YYYY-MM-DD` or `YYYY-MM-DDTHH:00` in the requested IANA timezone.
 */
export function formatBucketInTz(
  date: Date,
  tz: string,
  granularity: "hour" | "day",
): { bucket: string; label: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "00";
  const year = get("year");
  const month = get("month");
  const day = get("day");
  const hour = get("hour") === "24" ? "00" : get("hour");

  if (granularity === "hour") {
    const label = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      month: "short",
      day: "numeric",
      hour: "numeric",
    }).format(date);
    return { bucket: `${year}-${month}-${day}T${hour}:00`, label };
  }

  const label = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    month: "short",
    day: "numeric",
  }).format(date);
  return { bucket: `${year}-${month}-${day}`, label };
}

/**
 * Generates zero-filled time-series buckets between `start` and `end` in `tz`,
 * merging measured bucket counts by key.
 */
export function buildZeroFilledSeries(
  start: Date,
  end: Date,
  tz: string,
  granularity: "hour" | "day",
  measured: Map<
    string,
    { clicks: number; uniqueVisitors: number; botClicks: number }
  >,
): TimeSeriesPoint[] {
  const stepMs = granularity === "hour" ? HOUR_MS : DAY_MS;
  const seen = new Set<string>();
  const points: TimeSeriesPoint[] = [];

  // Align start cursor to hour/day boundary
  let cursorMs =
    granularity === "hour"
      ? Math.floor(start.getTime() / HOUR_MS) * HOUR_MS
      : Math.floor(start.getTime() / DAY_MS) * DAY_MS;
  const endMs = end.getTime();

  while (cursorMs <= endMs) {
    const dt = new Date(cursorMs);
    const { bucket, label } = formatBucketInTz(dt, tz, granularity);
    if (!seen.has(bucket)) {
      seen.add(bucket);
      const data = measured.get(bucket);
      points.push({
        bucket,
        label,
        clicks: data?.clicks ?? 0,
        uniqueVisitors: data?.uniqueVisitors ?? 0,
        botClicks: data?.botClicks ?? 0,
      });
    }
    cursorMs += stepMs;
  }

  // Ensure end bucket is included
  const endFmt = formatBucketInTz(end, tz, granularity);
  if (!seen.has(endFmt.bucket)) {
    const data = measured.get(endFmt.bucket);
    points.push({
      bucket: endFmt.bucket,
      label: endFmt.label,
      clicks: data?.clicks ?? 0,
      uniqueVisitors: data?.uniqueVisitors ?? 0,
      botClicks: data?.botClicks ?? 0,
    });
  }

  return points;
}

function toBreakdownList(
  rows: Array<{ value: string; clicks: number }>,
  totalClicks: number,
  limit = 10,
): BreakdownItem[] {
  const denom = totalClicks > 0 ? totalClicks : 1;
  return rows.slice(0, limit).map((r) => ({
    value: r.value || "Unknown",
    clicks: r.clicks,
    pct: Math.round((r.clicks / denom) * 1000) / 10,
  }));
}

function formatHourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return "12 AM";
  if (h === 12) return "12 PM";
  return h < 12 ? `${h} AM` : `${h - 12} PM`;
}

function toUtcDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Fetches full owner-scoped analytics for a single link.
 * Returns `null` if the link does not exist or is not owned by `ownerId`.
 */
export async function getLinkStats(
  ownerId: string,
  linkId: number,
  input: StatsQueryInput,
  deps?: {
    sqlClient?: Sql;
    now?: Date;
    skipCache?: boolean;
  },
): Promise<LinkStatsResponse | null> {
  const sqlClient = deps?.sqlClient ?? getSqlClient();
  const window = resolveStatsWindow(input, deps?.now);
  const cacheKey = REDIS_KEYS.statsCache(
    `link:${ownerId}:${linkId}`,
    window.cacheKeySuffix,
  );

  if (!deps?.skipCache) {
    try {
      const cached = await redis.get<LinkStatsResponse | string>(cacheKey);
      if (cached) {
        return typeof cached === "string"
          ? (JSON.parse(cached) as LinkStatsResponse)
          : cached;
      }
    } catch {
      // Cache read failure falls through to Postgres.
    }
  }

  // 1. Verify ownership strictly
  const linkRows = await sqlClient<
    Array<{
      id: string;
      code: string;
      long_url: string;
      title: string | null;
      status: string;
      created_at: Date | string;
    }>
  >`
    SELECT id::text AS id, code, long_url, title, status, created_at
    FROM links
    WHERE id = ${linkId} AND owner_id = ${ownerId}::uuid
    LIMIT 1
  `;

  const linkRow = linkRows[0];
  if (!linkRow) {
    return null;
  }

  const startIso = window.start.toISOString();
  const endIso = window.end.toISOString();
  const prevStartIso = window.prevStart.toISOString();
  const prevEndIso = window.prevEnd.toISOString();
  const startDay = toUtcDateString(window.start);
  const endDay = toUtcDateString(window.end);
  const tz = window.tz;

  // 2. Fetch totals, previous totals, series, source split, heatmap, and breakdowns
  const [
    totalsRows,
    prevTotalsRows,
    seriesRows,
    sourceSplitRows,
    heatmapRows,
    breakdownRows,
    lastFlushAt,
  ] = await Promise.all([
    sqlClient<
      Array<{
        human_clicks: string;
        bot_clicks: string;
        unique_visitors: string;
      }>
    >`
      SELECT
        COALESCE(COUNT(*) FILTER (WHERE NOT is_bot), 0)::text AS human_clicks,
        COALESCE(COUNT(*) FILTER (WHERE is_bot), 0)::text AS bot_clicks,
        COALESCE(
          COUNT(DISTINCT visitor_hash) FILTER (WHERE ${window.includeBots} OR NOT is_bot),
          0
        )::text AS unique_visitors
      FROM click_events
      WHERE link_id = ${linkId}
        AND ts >= ${startIso}::timestamptz
        AND ts <= ${endIso}::timestamptz
    `,
    sqlClient<
      Array<{
        clicks: string;
        unique_visitors: string;
      }>
    >`
      SELECT
        COALESCE(COUNT(*) FILTER (WHERE ${window.includeBots} OR NOT is_bot), 0)::text AS clicks,
        COALESCE(
          COUNT(DISTINCT visitor_hash) FILTER (WHERE ${window.includeBots} OR NOT is_bot),
          0
        )::text AS unique_visitors
      FROM click_events
      WHERE link_id = ${linkId}
        AND ts >= ${prevStartIso}::timestamptz
        AND ts < ${prevEndIso}::timestamptz
    `,
    window.granularity === "hour"
      ? sqlClient<
          Array<{
            bucket: string;
            human_clicks: string;
            bot_clicks: string;
            unique_visitors: string;
          }>
        >`
          SELECT
            to_char(date_trunc('hour', ts AT TIME ZONE ${tz}), 'YYYY-MM-DD"T"HH24:00') AS bucket,
            COALESCE(COUNT(*) FILTER (WHERE NOT is_bot), 0)::text AS human_clicks,
            COALESCE(COUNT(*) FILTER (WHERE is_bot), 0)::text AS bot_clicks,
            COALESCE(
              COUNT(DISTINCT visitor_hash) FILTER (WHERE ${window.includeBots} OR NOT is_bot),
              0
            )::text AS unique_visitors
          FROM click_events
          WHERE link_id = ${linkId}
            AND ts >= ${startIso}::timestamptz
            AND ts <= ${endIso}::timestamptz
          GROUP BY 1
          ORDER BY 1 ASC
        `
      : sqlClient<
          Array<{
            bucket: string;
            human_clicks: string;
            bot_clicks: string;
            unique_visitors: string;
          }>
        >`
          SELECT
            to_char(date_trunc('day', ts AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS bucket,
            COALESCE(COUNT(*) FILTER (WHERE NOT is_bot), 0)::text AS human_clicks,
            COALESCE(COUNT(*) FILTER (WHERE is_bot), 0)::text AS bot_clicks,
            COALESCE(
              COUNT(DISTINCT visitor_hash) FILTER (WHERE ${window.includeBots} OR NOT is_bot),
              0
            )::text AS unique_visitors
          FROM click_events
          WHERE link_id = ${linkId}
            AND ts >= ${startIso}::timestamptz
            AND ts <= ${endIso}::timestamptz
          GROUP BY 1
          ORDER BY 1 ASC
        `,
    sqlClient<Array<{ qr_clicks: string; link_clicks: string }>>`
      SELECT
        COALESCE(COUNT(*) FILTER (WHERE LOWER(COALESCE(utm_medium, '')) = 'qr'), 0)::text AS qr_clicks,
        COALESCE(COUNT(*) FILTER (WHERE LOWER(COALESCE(utm_medium, '')) <> 'qr'), 0)::text AS link_clicks
      FROM click_events
      WHERE link_id = ${linkId}
        AND ts >= ${startIso}::timestamptz
        AND ts <= ${endIso}::timestamptz
        AND (${window.includeBots} OR NOT is_bot)
    `,
    sqlClient<Array<{ dow: number; hr: number; clicks: string }>>`
      SELECT
        EXTRACT(DOW FROM (ts AT TIME ZONE ${tz}))::int AS dow,
        EXTRACT(HOUR FROM (ts AT TIME ZONE ${tz}))::int AS hr,
        COUNT(*)::text AS clicks
      FROM click_events
      WHERE link_id = ${linkId}
        AND ts >= ${startIso}::timestamptz
        AND ts <= ${endIso}::timestamptz
        AND (${window.includeBots} OR NOT is_bot)
      GROUP BY 1, 2
    `,
    // Use rollup dim table for multi-day non-bot queries when span >= 30d;
    // use exact click_events window for <= 7d or when includeBots=true.
    !window.includeBots && window.granularity === "day" && tz === "UTC"
      ? sqlClient<Array<{ dim: string; value: string; clicks: string }>>`
          SELECT dim::text AS dim, value, SUM(clicks)::text AS clicks
          FROM link_stats_dim_daily
          WHERE link_id = ${linkId}
            AND day >= ${startDay}::date
            AND day <= ${endDay}::date
          GROUP BY dim, value
          ORDER BY SUM(clicks) DESC
        `
      : sqlClient<Array<{ dim: string; value: string; clicks: string }>>`
          WITH filtered AS (
            SELECT
              COALESCE(NULLIF(TRIM(country), ''), 'Unknown') AS country,
              COALESCE(NULLIF(TRIM(region), ''), 'Unknown') AS region,
              COALESCE(NULLIF(TRIM(city), ''), 'Unknown') AS city,
              COALESCE(NULLIF(TRIM(referrer_host), ''), 'direct') AS referrer,
              device::text AS device,
              COALESCE(NULLIF(TRIM(os), ''), 'Unknown') AS os,
              COALESCE(NULLIF(TRIM(browser), ''), 'Unknown') AS browser
            FROM click_events
            WHERE link_id = ${linkId}
              AND ts >= ${startIso}::timestamptz
              AND ts <= ${endIso}::timestamptz
              AND (${window.includeBots} OR NOT is_bot)
          )
          SELECT 'country' AS dim, country AS value, COUNT(*)::text AS clicks FROM filtered GROUP BY 2
          UNION ALL
          SELECT 'region', region, COUNT(*)::text FROM filtered GROUP BY 2
          UNION ALL
          SELECT 'city', city, COUNT(*)::text FROM filtered GROUP BY 2
          UNION ALL
          SELECT 'referrer', referrer, COUNT(*)::text FROM filtered GROUP BY 2
          UNION ALL
          SELECT 'device', device, COUNT(*)::text FROM filtered GROUP BY 2
          UNION ALL
          SELECT 'os', os, COUNT(*)::text FROM filtered GROUP BY 2
          UNION ALL
          SELECT 'browser', browser, COUNT(*)::text FROM filtered GROUP BY 2
        `,
    redis.get<string>(REDIS_KEYS.clicksLastFlushAt).catch(() => null),
  ]);

  const humanClicks = Number(totalsRows[0]?.human_clicks ?? 0);
  const botClicks = Number(totalsRows[0]?.bot_clicks ?? 0);
  const displayedClicks = window.includeBots
    ? humanClicks + botClicks
    : humanClicks;
  const uniqueVisitors = Number(totalsRows[0]?.unique_visitors ?? 0);

  const prevClicks = Number(prevTotalsRows[0]?.clicks ?? 0);
  const prevUnique = Number(prevTotalsRows[0]?.unique_visitors ?? 0);

  const measuredMap = new Map<
    string,
    { clicks: number; uniqueVisitors: number; botClicks: number }
  >();
  for (const row of seriesRows) {
    const h = Number(row.human_clicks ?? 0);
    const b = Number(row.bot_clicks ?? 0);
    measuredMap.set(row.bucket, {
      clicks: window.includeBots ? h + b : h,
      uniqueVisitors: Number(row.unique_visitors ?? 0),
      botClicks: b,
    });
  }

  const series = buildZeroFilledSeries(
    window.start,
    window.end,
    tz,
    window.granularity,
    measuredMap,
  );

  // Organize breakdowns by dimension
  const dimBuckets: Record<string, Array<{ value: string; clicks: number }>> = {
    country: [],
    region: [],
    city: [],
    referrer: [],
    device: [],
    os: [],
    browser: [],
  };
  for (const r of breakdownRows) {
    const arr = dimBuckets[r.dim];
    if (arr) {
      arr.push({ value: r.value, clicks: Number(r.clicks ?? 0) });
    }
  }
  for (const key of Object.keys(dimBuckets)) {
    dimBuckets[key]!.sort((a, b) => b.clicks - a.clicks);
  }

  // Build 24x7 heatmap and compute peak hour
  const heatmapLookup = new Map<string, number>();
  const hourTotals = new Array<number>(24).fill(0);
  for (const r of heatmapRows) {
    const c = Number(r.clicks ?? 0);
    heatmapLookup.set(`${r.dow}:${r.hr}`, c);
    if (r.hr >= 0 && r.hr < 24) {
      hourTotals[r.hr] = (hourTotals[r.hr] ?? 0) + c;
    }
  }

  const heatmap: HeatmapCell[] = [];
  for (let dow = 0; dow < 7; dow += 1) {
    for (let hr = 0; hr < 24; hr += 1) {
      heatmap.push({
        dayOfWeek: dow,
        hour: hr,
        clicks: heatmapLookup.get(`${dow}:${hr}`) ?? 0,
      });
    }
  }

  let peakHour: LinkStatsResponse["peakHour"] = null;
  let bestHourClicks = 0;
  for (let hr = 0; hr < 24; hr += 1) {
    const c = hourTotals[hr] ?? 0;
    if (c > bestHourClicks) {
      bestHourClicks = c;
      peakHour = { hour: hr, label: formatHourLabel(hr), clicks: c };
    }
  }

  const qrClicks = Number(sourceSplitRows[0]?.qr_clicks ?? 0);
  const linkClicks = Number(sourceSplitRows[0]?.link_clicks ?? 0);
  const splitTotal = qrClicks + linkClicks;

  const cleanBase = serverEnv.BASE_URL.replace(/\/+$/, "");
  const response: LinkStatsResponse = {
    link: {
      id: Number(linkRow.id),
      code: linkRow.code,
      shortUrl: `${cleanBase}/${linkRow.code}`,
      longUrl: linkRow.long_url,
      title: linkRow.title,
      status: linkRow.status,
      createdAt:
        linkRow.created_at instanceof Date
          ? linkRow.created_at.toISOString()
          : new Date(linkRow.created_at).toISOString(),
    },
    window: {
      range: window.range,
      from: startIso,
      to: endIso,
      tz,
      granularity: window.granularity,
      includeBots: window.includeBots,
    },
    totals: {
      clicks: displayedClicks,
      uniqueVisitors,
      botClicks,
    },
    previousTotals: {
      clicks: prevClicks,
      uniqueVisitors: prevUnique,
    },
    comparison: {
      clicksPct: computePercentChange(displayedClicks, prevClicks),
      uniqueVisitorsPct: computePercentChange(uniqueVisitors, prevUnique),
    },
    peakHour,
    sourceSplit: {
      qrClicks,
      linkClicks,
      qrPct: splitTotal > 0 ? Math.round((qrClicks / splitTotal) * 1000) / 10 : 0,
      linkPct:
        splitTotal > 0 ? Math.round((linkClicks / splitTotal) * 1000) / 10 : 0,
    },
    series,
    breakdowns: {
      countries: toBreakdownList(dimBuckets.country!, displayedClicks),
      regions: toBreakdownList(dimBuckets.region!, displayedClicks),
      cities: toBreakdownList(dimBuckets.city!, displayedClicks),
      referrers: toBreakdownList(dimBuckets.referrer!, displayedClicks),
      devices: toBreakdownList(dimBuckets.device!, displayedClicks),
      os: toBreakdownList(dimBuckets.os!, displayedClicks),
      browsers: toBreakdownList(dimBuckets.browser!, displayedClicks),
    },
    heatmap,
    lastFlushAt: typeof lastFlushAt === "string" ? lastFlushAt : null,
  };

  if (!deps?.skipCache) {
    try {
      await redis.set(cacheKey, JSON.stringify(response), {
        ex: CACHE_TTLS.statsCacheSeconds,
      });
    } catch {
      // Cache write failure must not break API response.
    }
  }

  return response;
}

/**
 * Fetches aggregated analytics across all links owned by `ownerId`.
 */
export async function getOverviewStats(
  ownerId: string,
  input: StatsQueryInput,
  deps?: {
    sqlClient?: Sql;
    now?: Date;
    skipCache?: boolean;
  },
): Promise<OverviewStatsResponse> {
  const sqlClient = deps?.sqlClient ?? getSqlClient();
  const window = resolveStatsWindow(input, deps?.now);
  const cacheKey = REDIS_KEYS.statsCache(
    `overview:${ownerId}`,
    window.cacheKeySuffix,
  );

  if (!deps?.skipCache) {
    try {
      const cached = await redis.get<OverviewStatsResponse | string>(cacheKey);
      if (cached) {
        return typeof cached === "string"
          ? (JSON.parse(cached) as OverviewStatsResponse)
          : cached;
      }
    } catch {
      // Fall through to Postgres.
    }
  }

  const startIso = window.start.toISOString();
  const endIso = window.end.toISOString();
  const prevStartIso = window.prevStart.toISOString();
  const prevEndIso = window.prevEnd.toISOString();
  const tz = window.tz;

  const [
    totalsRows,
    prevTotalsRows,
    seriesRows,
    topLinksRows,
    topCountryRows,
    topReferrerRows,
    lastFlushAt,
  ] = await Promise.all([
    sqlClient<
      Array<{
        human_clicks: string;
        bot_clicks: string;
        unique_visitors: string;
      }>
    >`
      SELECT
        COALESCE(COUNT(*) FILTER (WHERE NOT ce.is_bot), 0)::text AS human_clicks,
        COALESCE(COUNT(*) FILTER (WHERE ce.is_bot), 0)::text AS bot_clicks,
        COALESCE(
          COUNT(DISTINCT ce.visitor_hash) FILTER (WHERE ${window.includeBots} OR NOT ce.is_bot),
          0
        )::text AS unique_visitors
      FROM click_events ce
      INNER JOIN links l ON l.id = ce.link_id
      WHERE l.owner_id = ${ownerId}::uuid
        AND ce.ts >= ${startIso}::timestamptz
        AND ce.ts <= ${endIso}::timestamptz
    `,
    sqlClient<Array<{ clicks: string; unique_visitors: string }>>`
      SELECT
        COALESCE(COUNT(*) FILTER (WHERE ${window.includeBots} OR NOT ce.is_bot), 0)::text AS clicks,
        COALESCE(
          COUNT(DISTINCT ce.visitor_hash) FILTER (WHERE ${window.includeBots} OR NOT ce.is_bot),
          0
        )::text AS unique_visitors
      FROM click_events ce
      INNER JOIN links l ON l.id = ce.link_id
      WHERE l.owner_id = ${ownerId}::uuid
        AND ce.ts >= ${prevStartIso}::timestamptz
        AND ce.ts < ${prevEndIso}::timestamptz
    `,
    window.granularity === "hour"
      ? sqlClient<
          Array<{
            bucket: string;
            human_clicks: string;
            bot_clicks: string;
            unique_visitors: string;
          }>
        >`
          SELECT
            to_char(date_trunc('hour', ce.ts AT TIME ZONE ${tz}), 'YYYY-MM-DD"T"HH24:00') AS bucket,
            COALESCE(COUNT(*) FILTER (WHERE NOT ce.is_bot), 0)::text AS human_clicks,
            COALESCE(COUNT(*) FILTER (WHERE ce.is_bot), 0)::text AS bot_clicks,
            COALESCE(
              COUNT(DISTINCT ce.visitor_hash) FILTER (WHERE ${window.includeBots} OR NOT ce.is_bot),
              0
            )::text AS unique_visitors
          FROM click_events ce
          INNER JOIN links l ON l.id = ce.link_id
          WHERE l.owner_id = ${ownerId}::uuid
            AND ce.ts >= ${startIso}::timestamptz
            AND ce.ts <= ${endIso}::timestamptz
          GROUP BY 1
          ORDER BY 1 ASC
        `
      : sqlClient<
          Array<{
            bucket: string;
            human_clicks: string;
            bot_clicks: string;
            unique_visitors: string;
          }>
        >`
          SELECT
            to_char(date_trunc('day', ce.ts AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS bucket,
            COALESCE(COUNT(*) FILTER (WHERE NOT ce.is_bot), 0)::text AS human_clicks,
            COALESCE(COUNT(*) FILTER (WHERE ce.is_bot), 0)::text AS bot_clicks,
            COALESCE(
              COUNT(DISTINCT ce.visitor_hash) FILTER (WHERE ${window.includeBots} OR NOT ce.is_bot),
              0
            )::text AS unique_visitors
          FROM click_events ce
          INNER JOIN links l ON l.id = ce.link_id
          WHERE l.owner_id = ${ownerId}::uuid
            AND ce.ts >= ${startIso}::timestamptz
            AND ce.ts <= ${endIso}::timestamptz
          GROUP BY 1
          ORDER BY 1 ASC
        `,
    sqlClient<
      Array<{
        id: string;
        code: string;
        title: string | null;
        clicks: string;
        unique_visitors: string;
      }>
    >`
      SELECT
        l.id::text AS id,
        l.code,
        l.title,
        COUNT(*)::text AS clicks,
        COUNT(DISTINCT ce.visitor_hash)::text AS unique_visitors
      FROM click_events ce
      INNER JOIN links l ON l.id = ce.link_id
      WHERE l.owner_id = ${ownerId}::uuid
        AND ce.ts >= ${startIso}::timestamptz
        AND ce.ts <= ${endIso}::timestamptz
        AND (${window.includeBots} OR NOT ce.is_bot)
      GROUP BY l.id, l.code, l.title
      ORDER BY COUNT(*) DESC
      LIMIT 10
    `,
    sqlClient<Array<{ value: string; clicks: string }>>`
      SELECT
        COALESCE(NULLIF(TRIM(ce.country), ''), 'Unknown') AS value,
        COUNT(*)::text AS clicks
      FROM click_events ce
      INNER JOIN links l ON l.id = ce.link_id
      WHERE l.owner_id = ${ownerId}::uuid
        AND ce.ts >= ${startIso}::timestamptz
        AND ce.ts <= ${endIso}::timestamptz
        AND (${window.includeBots} OR NOT ce.is_bot)
      GROUP BY 1
      ORDER BY COUNT(*) DESC
      LIMIT 1
    `,
    sqlClient<Array<{ value: string; clicks: string }>>`
      SELECT
        COALESCE(NULLIF(TRIM(ce.referrer_host), ''), 'direct') AS value,
        COUNT(*)::text AS clicks
      FROM click_events ce
      INNER JOIN links l ON l.id = ce.link_id
      WHERE l.owner_id = ${ownerId}::uuid
        AND ce.ts >= ${startIso}::timestamptz
        AND ce.ts <= ${endIso}::timestamptz
        AND (${window.includeBots} OR NOT ce.is_bot)
      GROUP BY 1
      ORDER BY COUNT(*) DESC
      LIMIT 1
    `,
    redis.get<string>(REDIS_KEYS.clicksLastFlushAt).catch(() => null),
  ]);

  const humanClicks = Number(totalsRows[0]?.human_clicks ?? 0);
  const botClicks = Number(totalsRows[0]?.bot_clicks ?? 0);
  const displayedClicks = window.includeBots
    ? humanClicks + botClicks
    : humanClicks;
  const uniqueVisitors = Number(totalsRows[0]?.unique_visitors ?? 0);
  const prevClicks = Number(prevTotalsRows[0]?.clicks ?? 0);
  const prevUnique = Number(prevTotalsRows[0]?.unique_visitors ?? 0);

  const measuredMap = new Map<
    string,
    { clicks: number; uniqueVisitors: number; botClicks: number }
  >();
  for (const row of seriesRows) {
    const h = Number(row.human_clicks ?? 0);
    const b = Number(row.bot_clicks ?? 0);
    measuredMap.set(row.bucket, {
      clicks: window.includeBots ? h + b : h,
      uniqueVisitors: Number(row.unique_visitors ?? 0),
      botClicks: b,
    });
  }

  const series = buildZeroFilledSeries(
    window.start,
    window.end,
    tz,
    window.granularity,
    measuredMap,
  );

  const denom = displayedClicks > 0 ? displayedClicks : 1;
  const cleanBase = serverEnv.BASE_URL.replace(/\/+$/, "");

  const topCountryRow = topCountryRows[0];
  const topReferrerRow = topReferrerRows[0];

  const response: OverviewStatsResponse = {
    window: {
      range: window.range,
      from: startIso,
      to: endIso,
      tz,
      granularity: window.granularity,
      includeBots: window.includeBots,
    },
    totals: {
      clicks: displayedClicks,
      uniqueVisitors,
      botClicks,
    },
    previousTotals: {
      clicks: prevClicks,
      uniqueVisitors: prevUnique,
    },
    comparison: {
      clicksPct: computePercentChange(displayedClicks, prevClicks),
      uniqueVisitorsPct: computePercentChange(uniqueVisitors, prevUnique),
    },
    topCountry: topCountryRow
      ? {
          value: topCountryRow.value,
          clicks: Number(topCountryRow.clicks),
          pct:
            Math.round((Number(topCountryRow.clicks) / denom) * 1000) / 10,
        }
      : null,
    topReferrer: topReferrerRow
      ? {
          value: topReferrerRow.value,
          clicks: Number(topReferrerRow.clicks),
          pct:
            Math.round((Number(topReferrerRow.clicks) / denom) * 1000) / 10,
        }
      : null,
    series,
    topLinks: topLinksRows.map((r) => {
      const c = Number(r.clicks);
      return {
        id: Number(r.id),
        code: r.code,
        shortUrl: `${cleanBase}/${r.code}`,
        title: r.title,
        clicks: c,
        uniqueVisitors: Number(r.unique_visitors),
        pct: Math.round((c / denom) * 1000) / 10,
      };
    }),
    lastFlushAt: typeof lastFlushAt === "string" ? lastFlushAt : null,
  };

  if (!deps?.skipCache) {
    try {
      await redis.set(cacheKey, JSON.stringify(response), {
        ex: CACHE_TTLS.statsCacheSeconds,
      });
    } catch {
      // Ignore cache write error.
    }
  }

  return response;
}

/**
 * Fetches 7-day daily click arrays (zero-filled, oldest → newest) for a batch
 * of link IDs so the dashboard Links table can render inline sparklines on `lg+`.
 */
export async function getSevenDaySparklines(
  linkIds: number[],
  sqlClient: Sql = getSqlClient(),
  now: Date = new Date(),
): Promise<Map<number, number[]>> {
  const result = new Map<number, number[]>();
  if (linkIds.length === 0) return result;

  const days: string[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    const dt = new Date(now.getTime() - i * DAY_MS);
    days.push(toUtcDateString(dt));
  }
  const dayIndex = new Map(days.map((d, idx) => [d, idx]));

  for (const id of linkIds) {
    result.set(id, [0, 0, 0, 0, 0, 0, 0]);
  }

  const linkIdsJson = JSON.stringify(linkIds);
  const rows = await sqlClient<
    Array<{ link_id: string; day: string; clicks: string }>
  >`
    SELECT
      link_id::text AS link_id,
      to_char(day, 'YYYY-MM-DD') AS day,
      clicks::text AS clicks
    FROM link_stats_daily
    WHERE link_id IN (
      SELECT value::bigint FROM jsonb_array_elements_text((${linkIdsJson}::text)::jsonb)
    )
      AND day >= ${days[0]!}::date
      AND day <= ${days[6]!}::date
  `;

  for (const row of rows) {
    const arr = result.get(Number(row.link_id));
    const idx = dayIndex.get(row.day);
    if (arr && idx !== undefined) {
      arr[idx] = Number(row.clicks ?? 0);
    }
  }

  return result;
}

/**
 * Escapes a single CSV field according to RFC 4180 while neutralizing spreadsheet
 * formula injection characters (`=`, `+`, `-`, `@`).
 */
export function escapeCsvField(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function getCsvRawWindowCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - ANALYTICS_CONFIG.csvRawMaxDays * DAY_MS);
}

