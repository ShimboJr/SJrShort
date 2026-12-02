import "dotenv/config";
import crypto from "node:crypto";
import { Redis } from "@upstash/redis";
import postgres from "postgres";
import {
  flushClicksPipeline,
  type FlushRedisClient,
} from "../../src/lib/analytics/flush";

const TOTAL_EVENTS = Number(process.env.LOAD_EVENTS ?? 100_000);
const XADD_PIPE_SIZE = 1_000;
const BATCH_SIZE = 5_000;

const COUNTRIES = ["US", "GB", "DE", "NG", "CA", "FR", "IN", "BR", "JP", "AU"];
const CITIES = [
  "New York",
  "London",
  "Berlin",
  "Lagos",
  "Toronto",
  "Paris",
  "Bengaluru",
  "Sao Paulo",
  "Tokyo",
  "Sydney",
];
const REFERRERS = [
  "",
  "twitter.com",
  "linkedin.com",
  "github.com",
  "news.ycombinator.com",
  "google.com",
];
const UAS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
  "Googlebot/2.1 (+http://www.google.com/bot.html)",
];

async function main() {
  const dbUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!dbUrl || !redisUrl || !redisToken) {
    throw new Error(
      "DATABASE_URL, UPSTASH_REDIS_REST_URL, and UPSTASH_REDIS_REST_TOKEN are required.",
    );
  }

  const runId = crypto.randomBytes(4).toString("hex");
  const userId = crypto.randomUUID();
  const linkCode = `ld${runId}`;
  const streamKey = `loadtest:clicks:${runId}`;
  const cursorKey = `loadtest:cursor:${runId}`;
  const lockKey = `loadtest:lock:${runId}`;

  const sql = postgres(dbUrl, { prepare: false, ssl: "require", max: 2 });
  const redis = new Redis({ url: redisUrl, token: redisToken });
  let linkId = 0;

  try {
    console.log(
      `[load-100k] Setting up temporary link & stream (${TOTAL_EVENTS.toLocaleString()} synthetic click events)...`,
    );

    await sql`
      INSERT INTO users (id, email, name, role, status)
      VALUES (${userId}::uuid, ${`load-${runId}@example.com`}, 'Load Test', 'user', 'active')
    `;

    const insertedLink = await sql<Array<{ id: string }>>`
      INSERT INTO links (code, long_url, owner_id, title, status)
      VALUES (${linkCode}, 'https://example.com/load-100k', ${userId}::uuid, 'Load 100k', 'active')
      RETURNING id::text AS id
    `;
    linkId = Number(insertedLink[0]!.id);

    // 1. Seed synthetic click events into Redis stream using pipelined XADD
    const nowMs = Date.now();
    const seedStart = performance.now();
    for (let offset = 0; offset < TOTAL_EVENTS; offset += XADD_PIPE_SIZE) {
      const pipe = redis.pipeline();
      const count = Math.min(XADD_PIPE_SIZE, TOTAL_EVENTS - offset);
      for (let j = 0; j < count; j += 1) {
        const idx = offset + j;
        const cIdx = idx % COUNTRIES.length;
        const uaIdx = idx % UAS.length;
        const isBot = uaIdx === 4 ? "1" : "0";
        const ts = new Date(nowMs - (idx % 86_400) * 1_000).toISOString();
        pipe.xadd(streamKey, "*", {
          link_id: String(linkId),
          ts,
          country: COUNTRIES[cIdx]!,
          region: "TestRegion",
          city: CITIES[cIdx]!,
          ua: UAS[uaIdx]!,
          referrer_host: REFERRERS[idx % REFERRERS.length]!,
          visitor_hash: `v${idx % 12_000}`,
          is_bot: isBot,
          utm_source: "",
          utm_medium: idx % 5 === 0 ? "qr" : "",
          utm_campaign: "",
        });
      }
      await pipe.exec();
      if ((offset + count) % 25_000 === 0 || offset + count === TOTAL_EVENTS) {
        console.log(
          `[load-100k] Seeded ${(offset + count).toLocaleString()} / ${TOTAL_EVENTS.toLocaleString()} events...`,
        );
      }
    }
    const seedDurationSec = (performance.now() - seedStart) / 1000;
    console.log(
      `[load-100k] Stream seeded in ${seedDurationSec.toFixed(2)}s (${Math.round(TOTAL_EVENTS / seedDurationSec).toLocaleString()} events/sec).`,
    );

    // 2. Run flushClicksPipeline repeatedly until the 100k stream is fully drained
    const flushStart = performance.now();
    let totalProcessed = 0;
    let totalInserted = 0;
    let totalBatches = 0;
    let cycles = 0;

    while (true) {
      cycles += 1;
      const metrics = await flushClicksPipeline({
        redisClient: redis as unknown as FlushRedisClient,
        sqlClient: sql,
        streamKey,
        cursorKey,
        lockKey,
        batchSize: BATCH_SIZE,
        maxDurationMs: 60_000,
      });

      if (metrics.errors.length > 0) {
        throw new Error(`Flush errors: ${metrics.errors.join("; ")}`);
      }

      totalProcessed += metrics.processed;
      totalInserted += metrics.insertedEvents;
      totalBatches += metrics.batches;

      console.log(
        `[load-100k] Cycle ${cycles}: processed=${metrics.processed.toLocaleString()} inserted=${metrics.insertedEvents.toLocaleString()} batches=${metrics.batches} lag=${metrics.lag.toLocaleString()} rate=${metrics.eventsPerSec.toLocaleString()} ev/s`,
      );

      if (metrics.lag === 0 || metrics.processed === 0) {
        break;
      }
    }

    const flushDurationSec = (performance.now() - flushStart) / 1000;
    const throughput = Math.round(totalProcessed / flushDurationSec);

    // 3. Verify Postgres row counts & rollup accuracy
    const [rawCountRow, dailyRow, linkRow] = await Promise.all([
      sql<Array<{ count: string }>>`
        SELECT COUNT(*)::text AS count FROM click_events WHERE link_id = ${linkId}
      `,
      sql<Array<{ clicks: string; bot_clicks: string }>>`
        SELECT COALESCE(SUM(clicks), 0)::text AS clicks, COALESCE(SUM(bot_clicks), 0)::text AS bot_clicks
        FROM link_stats_daily WHERE link_id = ${linkId}
      `,
      sql<Array<{ click_count: string }>>`
        SELECT click_count::text AS click_count FROM links WHERE id = ${linkId}
      `,
    ]);

    const expectedBots = Math.floor(TOTAL_EVENTS / 5);
    const expectedHumans = TOTAL_EVENTS - expectedBots;

    console.log("\n========== P06 100K FLUSH LOAD REPORT ==========");
    console.log(`Total events processed : ${totalProcessed.toLocaleString()}`);
    console.log(`Total events inserted  : ${totalInserted.toLocaleString()}`);
    console.log(`Total batches (5k)     : ${totalBatches}`);
    console.log(`Flush duration         : ${flushDurationSec.toFixed(2)} s`);
    console.log(`Measured throughput    : ${throughput.toLocaleString()} events/sec`);
    console.log(
      `DB click_events rows   : ${Number(rawCountRow[0]?.count ?? 0).toLocaleString()} (expected ${TOTAL_EVENTS.toLocaleString()})`,
    );
    console.log(
      `DB rollup human clicks : ${Number(dailyRow[0]?.clicks ?? 0).toLocaleString()} (expected ${expectedHumans.toLocaleString()})`,
    );
    console.log(
      `DB rollup bot clicks   : ${Number(dailyRow[0]?.bot_clicks ?? 0).toLocaleString()} (expected ${expectedBots.toLocaleString()})`,
    );
    console.log(
      `DB links.click_count   : ${Number(linkRow[0]?.click_count ?? 0).toLocaleString()} (expected ${expectedHumans.toLocaleString()})`,
    );
    console.log("================================================\n");

    if (
      Number(rawCountRow[0]?.count ?? 0) !== TOTAL_EVENTS ||
      Number(linkRow[0]?.click_count ?? 0) !== expectedHumans
    ) {
      throw new Error("Row count mismatch after 100k flush!");
    }
  } finally {
    console.log("[load-100k] Cleaning up temporary DB rows and Redis keys...");
    await sql`DELETE FROM analytics_flush_checkpoints WHERE stream_key = ${streamKey}`.catch(
      () => {},
    );
    await sql`DELETE FROM users WHERE id = ${userId}::uuid`.catch(() => {});
    await sql.end();

    const today = new Date();
    const yesterday = new Date(Date.now() - 86_400_000);
    const fmt = (d: Date) =>
      `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
    const keysToDel = [streamKey, cursorKey, lockKey];
    if (linkId > 0) {
      keysToDel.push(`uv:${linkId}:${fmt(today)}`, `uv:${linkId}:${fmt(yesterday)}`);
    }
    await redis.del(...keysToDel).catch(() => {});
  }
}

main().catch((err) => {
  console.error("[load-100k] FAILED:", err);
  process.exit(1);
});

