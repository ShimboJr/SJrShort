import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { db, links, linkTags, tags } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { apiErrorResponse } from "@/lib/http/api";
import { escapeCsvField } from "@/lib/links/csv";

export const runtime = "nodejs";
export const maxDuration = 60;

const STREAM_BATCH_SIZE = 500;

/**
 * Streams all links owned by the authenticated user as CSV or JSON
 * (`GET /api/v1/links/export?format=csv|json`) with constant memory usage.
 */
export async function GET(request: Request) {
  let user;
  try {
    user = await requireUser();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return apiErrorResponse(err.code, err.message, err.httpStatus);
    }
    throw err;
  }

  const { searchParams } = new URL(request.url);
  const format = searchParams.get("format") === "json" ? "json" : "csv";
  const baseUrl = serverEnv.BASE_URL.replace(/\/+$/, "");
  const dateStamp = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        if (format === "csv") {
          controller.enqueue(
            encoder.encode(
              "id,code,short_url,long_url,title,status,health,click_count,tags,created_at,expires_at,max_clicks,has_password\n",
            ),
          );
        } else {
          controller.enqueue(encoder.encode('{"links":['));
        }

        let lastId = 0;
        let isFirstJson = true;

        while (true) {
          const batch = await db
            .select({
              id: links.id,
              code: links.code,
              longUrl: links.longUrl,
              title: links.title,
              notes: links.notes,
              status: links.status,
              health: links.health,
              clickCount: links.clickCount,
              createdAt: links.createdAt,
              expiresAt: links.expiresAt,
              maxClicks: links.maxClicks,
              fallbackUrl: links.fallbackUrl,
              passwordHash: links.passwordHash,
              rules: links.rules,
            })
            .from(links)
            .where(and(eq(links.ownerId, user.id), gt(links.id, lastId)))
            .orderBy(asc(links.id))
            .limit(STREAM_BATCH_SIZE);

          if (batch.length === 0) break;

          const ids = batch.map((b) => b.id);
          const tagRows = await db
            .select({ linkId: linkTags.linkId, name: tags.name })
            .from(linkTags)
            .innerJoin(tags, eq(linkTags.tagId, tags.id))
            .where(inArray(linkTags.linkId, ids));

          const tagMap = new Map<number, string[]>();
          for (const tr of tagRows) {
            const arr = tagMap.get(tr.linkId) ?? [];
            arr.push(tr.name);
            tagMap.set(tr.linkId, arr);
          }

          let chunkText = "";
          for (const row of batch) {
            const rowTags = tagMap.get(row.id) ?? [];
            const shortUrl = `${baseUrl}/${row.code}`;

            if (format === "csv") {
              chunkText +=
                [
                  row.id,
                  row.code,
                  shortUrl,
                  row.longUrl,
                  row.title ?? "",
                  row.status,
                  row.health,
                  row.clickCount,
                  rowTags.join(";"),
                  row.createdAt.toISOString(),
                  row.expiresAt ? row.expiresAt.toISOString() : "",
                  row.maxClicks ?? "",
                  Boolean(row.passwordHash),
                ]
                  .map(escapeCsvField)
                  .join(",") + "\n";
            } else {
              const obj = {
                id: row.id,
                code: row.code,
                short_url: shortUrl,
                long_url: row.longUrl,
                title: row.title,
                notes: row.notes,
                status: row.status,
                health: row.health,
                click_count: row.clickCount,
                tags: rowTags,
                created_at: row.createdAt.toISOString(),
                expires_at: row.expiresAt ? row.expiresAt.toISOString() : null,
                max_clicks: row.maxClicks,
                fallback_url: row.fallbackUrl,
                has_password: Boolean(row.passwordHash),
                rules: row.rules,
              };
              chunkText += (isFirstJson ? "" : ",") + JSON.stringify(obj);
              isFirstJson = false;
            }
          }

          if (chunkText) {
            controller.enqueue(encoder.encode(chunkText));
          }

          lastId = batch[batch.length - 1]!.id;
          if (batch.length < STREAM_BATCH_SIZE) break;
        }

        if (format === "json") {
          controller.enqueue(
            encoder.encode(
              `],"exported_at":${JSON.stringify(new Date().toISOString())}}`,
            ),
          );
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
      "Content-Type":
        format === "csv"
          ? "text/csv; charset=utf-8"
          : "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="sjr-links-${dateStamp}.${format}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

