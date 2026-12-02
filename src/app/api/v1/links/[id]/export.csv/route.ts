import {
  escapeCsvField,
  getCsvRawWindowCutoff,
  resolveStatsWindow,
} from "@/lib/analytics/query";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { ANALYTICS_CONFIG } from "@/lib/config";
import { getSqlClient } from "@/lib/db";
import { apiErrorResponse } from "@/lib/http/api";

export const runtime = "nodejs";

interface RawClickCsvRow {
  id: string;
  ts: Date | string;
  country: string | null;
  region: string | null;
  city: string | null;
  device: string;
  os: string | null;
  browser: string | null;
  referrer_host: string | null;
  is_bot: boolean;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
}

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  let user;
  try {
    user = await requireUser();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return apiErrorResponse(err.code, err.message, err.httpStatus);
    }
    throw err;
  }

  const { id } = await context.params;
  if (!/^\d+$/.test(id)) {
    return apiErrorResponse("NOT_FOUND", "Short link not found.", 404);
  }
  const linkId = Number(id);
  if (!Number.isSafeInteger(linkId) || linkId <= 0) {
    return apiErrorResponse("NOT_FOUND", "Short link not found.", 404);
  }

  const sqlClient = getSqlClient();
  const linkRows = await sqlClient<Array<{ code: string }>>`
    SELECT code
    FROM links
    WHERE id = ${linkId} AND owner_id = ${user.id}::uuid
    LIMIT 1
  `;

  const link = linkRows[0];
  if (!link) {
    return apiErrorResponse("NOT_FOUND", "Short link not found.", 404);
  }

  const url = new URL(request.url);
  const exportType = url.searchParams.get("type") === "raw" ? "raw" : "aggregates";
  const window = resolveStatsWindow({
    range: url.searchParams.get("range") ?? "30d",
    from: url.searchParams.get("from"),
    to: url.searchParams.get("to"),
    tz: url.searchParams.get("tz"),
    includeBots: url.searchParams.get("includeBots"),
  });

  const safeCode = link.code.replace(/[^A-Za-z0-9_-]/g, "_");
  const filename = `sjr-${safeCode}-${exportType}.csv`;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        if (exportType === "raw") {
          // Raw click events strictly capped at last 30 days & 100k rows
          const rawCutoff = getCsvRawWindowCutoff();
          const effectiveStart =
            window.start.getTime() < rawCutoff.getTime()
              ? rawCutoff
              : window.start;

          controller.enqueue(
            encoder.encode(
              "timestamp,country,region,city,device,os,browser,referrer_host,is_bot,utm_source,utm_medium,utm_campaign\r\n",
            ),
          );

          const pageSize = 2_000;
          let fetched = 0;
          let lastTs: string | null = null;
          let lastId = 0;

          while (fetched < ANALYTICS_CONFIG.csvMaxRows) {
            const remaining = Math.min(
              pageSize,
              ANALYTICS_CONFIG.csvMaxRows - fetched,
            );
            const rows: RawClickCsvRow[] = lastTs
              ? await sqlClient<RawClickCsvRow[]>`
                  SELECT
                    id::text AS id, ts, country, region, city, device::text AS device,
                    os, browser, referrer_host, is_bot, utm_source, utm_medium, utm_campaign
                  FROM click_events
                  WHERE link_id = ${linkId}
                    AND ts >= ${effectiveStart.toISOString()}::timestamptz
                    AND ts <= ${window.end.toISOString()}::timestamptz
                    AND (${window.includeBots} OR NOT is_bot)
                    AND (ts, id) > (${lastTs}::timestamptz, ${lastId}::bigint)
                  ORDER BY ts ASC, id ASC
                  LIMIT ${remaining}
                `
              : await sqlClient<RawClickCsvRow[]>`
                  SELECT
                    id::text AS id, ts, country, region, city, device::text AS device,
                    os, browser, referrer_host, is_bot, utm_source, utm_medium, utm_campaign
                  FROM click_events
                  WHERE link_id = ${linkId}
                    AND ts >= ${effectiveStart.toISOString()}::timestamptz
                    AND ts <= ${window.end.toISOString()}::timestamptz
                    AND (${window.includeBots} OR NOT is_bot)
                  ORDER BY ts ASC, id ASC
                  LIMIT ${remaining}
                `;

            if (rows.length === 0) break;

            let chunk = "";
            for (const r of rows) {
              const tsIso =
                r.ts instanceof Date
                  ? r.ts.toISOString()
                  : new Date(r.ts).toISOString();
              chunk +=
                [
                  escapeCsvField(tsIso),
                  escapeCsvField(r.country?.trim() || "Unknown"),
                  escapeCsvField(r.region || "Unknown"),
                  escapeCsvField(r.city || "Unknown"),
                  escapeCsvField(r.device),
                  escapeCsvField(r.os || "Unknown"),
                  escapeCsvField(r.browser || "Unknown"),
                  escapeCsvField(r.referrer_host || "direct"),
                  escapeCsvField(r.is_bot),
                  escapeCsvField(r.utm_source),
                  escapeCsvField(r.utm_medium),
                  escapeCsvField(r.utm_campaign),
                ].join(",") + "\r\n";
            }
            controller.enqueue(encoder.encode(chunk));

            fetched += rows.length;
            const last = rows[rows.length - 1]!;
            lastTs =
              last.ts instanceof Date
                ? last.ts.toISOString()
                : new Date(last.ts).toISOString();
            lastId = Number(last.id);
            if (rows.length < remaining) break;
          }
        } else {
          // Daily aggregates CSV
          controller.enqueue(
            encoder.encode("day,clicks,unique_visitors,bot_clicks\r\n"),
          );

          const startDay = window.start.toISOString().slice(0, 10);
          const endDay = window.end.toISOString().slice(0, 10);
          const rows = await sqlClient<
            Array<{
              day: string;
              clicks: string;
              unique_visitors: string;
              bot_clicks: string;
            }>
          >`
            SELECT
              to_char(day, 'YYYY-MM-DD') AS day,
              clicks::text AS clicks,
              unique_visitors::text AS unique_visitors,
              bot_clicks::text AS bot_clicks
            FROM link_stats_daily
            WHERE link_id = ${linkId}
              AND day >= ${startDay}::date
              AND day <= ${endDay}::date
            ORDER BY day ASC
          `;

          let chunk = "";
          for (const r of rows) {
            chunk +=
              [
                escapeCsvField(r.day),
                escapeCsvField(r.clicks),
                escapeCsvField(r.unique_visitors),
                escapeCsvField(r.bot_clicks),
              ].join(",") + "\r\n";
          }
          if (chunk) {
            controller.enqueue(encoder.encode(chunk));
          }
        }

        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

