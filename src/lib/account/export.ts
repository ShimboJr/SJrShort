import { and, desc, eq, gte, inArray } from "drizzle-orm";
import {
  db,
  links,
  linkStatsDaily,
  linkTags,
  tags,
  users,
} from "@/lib/db";

const EXPORT_STATS_LOOKBACK_DAYS = 90;

export interface AccountExportData {
  exportedAt: string;
  profile: {
    id: string;
    email: string;
    name: string | null;
    image: string | null;
    role: string;
    status: string;
    createdAt: string;
  } | null;
  tags: Array<{
    id: number;
    name: string;
    createdAt: string;
  }>;
  links: Array<{
    id: number;
    code: string;
    longUrl: string;
    title: string | null;
    status: string;
    redirectType: number;
    expiresAt: string | null;
    maxClicks: number | null;
    isCustomAlias: boolean;
    clickCount: number;
    lastClickAt: string | null;
    createdAt: string;
    updatedAt: string;
    tagIds: number[];
  }>;
  clickStatsDaily90d: Array<{
    linkId: number;
    day: string;
    clicks: number;
    uniqueVisitors: number;
    botClicks: number;
  }>;
}

function ninetyDaysAgoIsoDate(now: Date = new Date()): string {
  const cutoff = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - EXPORT_STATS_LOOKBACK_DAYS,
    ),
  );
  return cutoff.toISOString().slice(0, 10);
}

/**
 * Streams a JSON export of the user's profile, links, tags, and 90-day daily
 * click aggregates so large accounts do not buffer the full JSON payload in memory.
 */
export function createAccountExportStream(
  userId: string,
  now: Date = new Date(),
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const enqueue = (chunk: string) => controller.enqueue(encoder.encode(chunk));

      try {
        const [profileRows, userTags, userLinks] = await Promise.all([
          db
            .select({
              id: users.id,
              email: users.email,
              name: users.name,
              image: users.image,
              role: users.role,
              status: users.status,
              createdAt: users.createdAt,
            })
            .from(users)
            .where(eq(users.id, userId))
            .limit(1),
          db
            .select({
              id: tags.id,
              name: tags.name,
              createdAt: tags.createdAt,
            })
            .from(tags)
            .where(eq(tags.ownerId, userId))
            .orderBy(tags.name),
          db
            .select({
              id: links.id,
              code: links.code,
              longUrl: links.longUrl,
              title: links.title,
              status: links.status,
              redirectType: links.redirectType,
              expiresAt: links.expiresAt,
              maxClicks: links.maxClicks,
              isCustomAlias: links.isCustomAlias,
              clickCount: links.clickCount,
              lastClickAt: links.lastClickAt,
              createdAt: links.createdAt,
              updatedAt: links.updatedAt,
            })
            .from(links)
            .where(eq(links.ownerId, userId))
            .orderBy(desc(links.createdAt)),
        ]);

        const profileRow = profileRows[0] ?? null;
        const linkIds = userLinks.map((l) => l.id);

        const [tagMappings, dailyStats] =
          linkIds.length > 0
            ? await Promise.all([
                db
                  .select({
                    linkId: linkTags.linkId,
                    tagId: linkTags.tagId,
                  })
                  .from(linkTags)
                  .where(inArray(linkTags.linkId, linkIds)),
                db
                  .select({
                    linkId: linkStatsDaily.linkId,
                    day: linkStatsDaily.day,
                    clicks: linkStatsDaily.clicks,
                    uniqueVisitors: linkStatsDaily.uniqueVisitors,
                    botClicks: linkStatsDaily.botClicks,
                  })
                  .from(linkStatsDaily)
                  .where(
                    and(
                      inArray(linkStatsDaily.linkId, linkIds),
                      gte(linkStatsDaily.day, ninetyDaysAgoIsoDate(now)),
                    ),
                  )
                  .orderBy(desc(linkStatsDaily.day)),
              ])
            : [[], []];

        const tagsByLink = new Map<number, number[]>();
        for (const mapping of tagMappings) {
          const list = tagsByLink.get(mapping.linkId) ?? [];
          list.push(mapping.tagId);
          tagsByLink.set(mapping.linkId, list);
        }

        const profilePayload = profileRow
          ? {
              ...profileRow,
              createdAt: profileRow.createdAt.toISOString(),
            }
          : null;

        enqueue(
          `{"exportedAt":${JSON.stringify(now.toISOString())},"profile":${JSON.stringify(profilePayload)},"tags":[`,
        );

        for (let i = 0; i < userTags.length; i++) {
          const t = userTags[i];
          if (i > 0) enqueue(",");
          enqueue(
            JSON.stringify({
              id: t.id,
              name: t.name,
              createdAt: t.createdAt.toISOString(),
            }),
          );
        }

        enqueue(`],"links":[`);

        for (let i = 0; i < userLinks.length; i++) {
          const l = userLinks[i];
          if (i > 0) enqueue(",");
          enqueue(
            JSON.stringify({
              id: l.id,
              code: l.code,
              longUrl: l.longUrl,
              title: l.title,
              status: l.status,
              redirectType: l.redirectType,
              expiresAt: l.expiresAt ? l.expiresAt.toISOString() : null,
              maxClicks: l.maxClicks,
              isCustomAlias: l.isCustomAlias,
              clickCount: l.clickCount,
              lastClickAt: l.lastClickAt ? l.lastClickAt.toISOString() : null,
              createdAt: l.createdAt.toISOString(),
              updatedAt: l.updatedAt.toISOString(),
              tagIds: tagsByLink.get(l.id) ?? [],
            }),
          );
        }

        enqueue(`],"clickStatsDaily90d":[`);

        for (let i = 0; i < dailyStats.length; i++) {
          if (i > 0) enqueue(",");
          enqueue(JSON.stringify(dailyStats[i]));
        }

        enqueue(`]}`);
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}

