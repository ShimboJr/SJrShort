import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { ANALYTICS_CONFIG, REDIS_KEYS } from "@/lib/config";
import { db } from "@/lib/db";
import { redis } from "@/lib/redis";

export const runtime = "nodejs";

type ComponentState = "operational" | "degraded" | "outage";

interface ServiceHealth {
  status: "ok" | "error";
  latencyMs: number;
}

interface AnalyticsHealth {
  lastFlushAt: string | null;
  streamLag: number;
  backpressure: boolean;
}

interface CronTimestamps {
  lastFlushAt: string | null;
  lastRescanAt: string | null;
  lastWebhooksAt: string | null;
  lastLinkHealthAt: string | null;
  lastMaintenanceAt: string | null;
}

async function checkPostgres(): Promise<ServiceHealth> {
  const start = performance.now();
  try {
    await db.execute(sql`SELECT 1`);
    return {
      status: "ok",
      latencyMs: Math.round((performance.now() - start) * 100) / 100,
    };
  } catch {
    return {
      status: "error",
      latencyMs: Math.round((performance.now() - start) * 100) / 100,
    };
  }
}

async function checkRedisAndStream(): Promise<{
  service: ServiceHealth;
  analytics: AnalyticsHealth;
  crons: CronTimestamps;
}> {
  const start = performance.now();
  try {
    const [
      pong,
      streamLag,
      lastFlushAt,
      lastRescanAt,
      lastWebhooksAt,
      lastLinkHealthAt,
      lastMaintenanceAt,
    ] = await Promise.all([
      redis.ping(),
      redis.xlen(REDIS_KEYS.clicksStream).catch(() => 0),
      redis.get<string>(REDIS_KEYS.clicksLastFlushAt).catch(() => null),
      redis.get<string>(REDIS_KEYS.rescanLastRunAt).catch(() => null),
      redis.get<string>(REDIS_KEYS.webhooksLastRunAt).catch(() => null),
      redis.get<string>(REDIS_KEYS.linkHealthLastRunAt).catch(() => null),
      redis.get<string>(REDIS_KEYS.maintenanceLastRunAt).catch(() => null),
    ]);
    const lag = Number(streamLag) || 0;
    const strOrNull = (v: unknown): string | null =>
      typeof v === "string" ? v : null;

    return {
      service: {
        status: pong === "PONG" ? "ok" : "error",
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
      },
      analytics: {
        lastFlushAt: strOrNull(lastFlushAt),
        streamLag: lag,
        backpressure: lag > ANALYTICS_CONFIG.backpressureStreamLength,
      },
      crons: {
        lastFlushAt: strOrNull(lastFlushAt),
        lastRescanAt: strOrNull(lastRescanAt),
        lastWebhooksAt: strOrNull(lastWebhooksAt),
        lastLinkHealthAt: strOrNull(lastLinkHealthAt),
        lastMaintenanceAt: strOrNull(lastMaintenanceAt),
      },
    };
  } catch {
    return {
      service: {
        status: "error",
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
      },
      analytics: {
        lastFlushAt: null,
        streamLag: 0,
        backpressure: false,
      },
      crons: {
        lastFlushAt: null,
        lastRescanAt: null,
        lastWebhooksAt: null,
        lastLinkHealthAt: null,
        lastMaintenanceAt: null,
      },
    };
  }
}

export async function GET() {
  const [postgres, redisCheck] = await Promise.all([
    checkPostgres(),
    checkRedisAndStream(),
  ]);

  const dbState: ComponentState =
    postgres.status === "ok"
      ? postgres.latencyMs > 3_000
        ? "degraded"
        : "operational"
      : "outage";
  const redisState: ComponentState =
    redisCheck.service.status === "ok"
      ? redisCheck.service.latencyMs > 1_500
        ? "degraded"
        : "operational"
      : "outage";
  const analyticsState: ComponentState =
    redisState === "outage"
      ? "outage"
      : redisCheck.analytics.backpressure
        ? "degraded"
        : "operational";

  const allHealthy =
    postgres.status === "ok" &&
    redisCheck.service.status === "ok" &&
    !redisCheck.analytics.backpressure;

  return NextResponse.json(
    {
      status: allHealthy ? "ok" : "degraded",
      timestamp: new Date().toISOString(),
      lastFlushAt: redisCheck.analytics.lastFlushAt,
      streamLag: redisCheck.analytics.streamLag,
      services: {
        postgres,
        redis: redisCheck.service,
      },
      analytics: redisCheck.analytics,
      components: {
        redirectEdge: {
          status: redisState === "outage" && dbState === "outage" ? "outage" : "operational",
          canaryPath: "/health-canary",
        },
        database: {
          status: dbState,
          latencyMs: postgres.latencyMs,
        },
        redis: {
          status: redisState,
          latencyMs: redisCheck.service.latencyMs,
        },
        analyticsPipeline: {
          status: analyticsState,
          streamLag: redisCheck.analytics.streamLag,
          backpressure: redisCheck.analytics.backpressure,
        },
      },
      crons: redisCheck.crons,
    },
    {
      status: allHealthy ? 200 : 503,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
