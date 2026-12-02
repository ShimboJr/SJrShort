import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { ANALYTICS_CONFIG, REDIS_KEYS } from "@/lib/config";
import { db } from "@/lib/db";
import { redis } from "@/lib/redis";

interface ServiceHealth {
  status: "ok" | "error";
  latencyMs: number;
}

interface AnalyticsHealth {
  lastFlushAt: string | null;
  streamLag: number;
  backpressure: boolean;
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
}> {
  const start = performance.now();
  try {
    const [pong, streamLag, lastFlushAt] = await Promise.all([
      redis.ping(),
      redis.xlen(REDIS_KEYS.clicksStream).catch(() => 0),
      redis.get<string>(REDIS_KEYS.clicksLastFlushAt).catch(() => null),
    ]);
    const lag = Number(streamLag) || 0;
    return {
      service: {
        status: pong === "PONG" ? "ok" : "error",
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
      },
      analytics: {
        lastFlushAt: typeof lastFlushAt === "string" ? lastFlushAt : null,
        streamLag: lag,
        backpressure: lag > ANALYTICS_CONFIG.backpressureStreamLength,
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
    };
  }
}

export async function GET() {
  const [postgres, redisCheck] = await Promise.all([
    checkPostgres(),
    checkRedisAndStream(),
  ]);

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
    },
    {
      status: allHealthy ? 200 : 503,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
