import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { ALIAS_REGEX, CACHE_TTLS, REDIS_KEYS } from "@/lib/config";
import { db, links } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { constantTimeEqual } from "@/lib/http/crypto";
import { toCachedLinkEntry } from "@/lib/redirect/cache";
import { redis } from "@/lib/redis";

const resolveRequestSchema = z.object({
  code: z.string().regex(ALIAS_REGEX, "Invalid short code format"),
});

export async function POST(request: Request) {
  const providedSecret = request.headers.get("x-internal-secret") ?? "";
  if (
    !providedSecret ||
    !constantTimeEqual(providedSecret, serverEnv.INTERNAL_API_SECRET)
  ) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Invalid internal secret." } },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const parsed = resolveRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "INVALID_CODE", message: "Invalid short code." } },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { code } = parsed.data;

  try {
    const rows = await db
      .select({
        id: links.id,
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
      .where(eq(links.code, code))
      .limit(1);

    const row = rows[0];
    console.info(
      `[internal/resolve] db_lookup code=${code} found=${Boolean(row)}`,
    );

    if (!row) {
      try {
        await redis.set(REDIS_KEYS.notFound(code), "1", {
          ex: CACHE_TTLS.redisNotFoundSeconds,
        });
      } catch (err) {
        console.error("[internal/resolve] Failed to write l404 cache:", err);
      }

      return NextResponse.json(
        { entry: null },
        { status: 200, headers: { "Cache-Control": "no-store" } },
      );
    }

    const entry = toCachedLinkEntry(row);

    try {
      const pipeline = redis.pipeline();
      pipeline.set(REDIS_KEYS.link(code), entry, {
        ex: CACHE_TTLS.redisLinkSeconds,
      });
      pipeline.del(REDIS_KEYS.notFound(code));
      await pipeline.exec();
    } catch (err) {
      console.error("[internal/resolve] Failed to repopulate Redis cache:", err);
    }

    return NextResponse.json(
      { entry },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[internal/resolve] Database lookup failed:", err);
    return NextResponse.json(
      { error: { code: "INTERNAL_ERROR", message: "Resolution failed." } },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

