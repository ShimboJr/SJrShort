import { NextResponse } from "next/server";
import { z } from "zod";
import {
  authenticateV1Request,
  checkIdempotencyReplay,
  handlePublicApiOptions,
  saveIdempotencyResult,
} from "@/lib/api/auth";
import {
  resolveOrCreateOwnerTagIds,
  toPublicLinkDto,
  type PublicLinkDto,
} from "@/lib/api/public-dto";
import { API_KEY_CONFIG } from "@/lib/config";
import { apiErrorResponse } from "@/lib/http/api";
import { getClientIp, hashIp } from "@/lib/http/ip";
import { createLink, LinkServiceError } from "@/lib/links/create";
import { getOwnerLinkById } from "@/lib/links/manage";
import { dispatchWebhookEvent } from "@/lib/webhooks/delivery";

export const runtime = "nodejs";

const bulkItemSchema = z.object({
  url: z.string().min(1, "URL is required"),
  alias: z.string().optional(),
  title: z.string().trim().max(200).optional(),
  tags: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
  expires_at: z.string().datetime({ offset: true }).optional(),
  max_clicks: z.number().int().positive().max(100_000_000).optional(),
});

const bulkCreateSchema = z
  .object({
    items: z
      .array(bulkItemSchema)
      .min(1, "Provide at least one URL item.")
      .max(
        API_KEY_CONFIG.bulkCreateMaxItems,
        `At most ${API_KEY_CONFIG.bulkCreateMaxItems} URLs per bulk-create request.`,
      ),
  })
  .strict();

export async function OPTIONS(request: Request) {
  return handlePublicApiOptions(request);
}

export async function POST(request: Request) {
  const auth = await authenticateV1Request(request, {
    requiredScope: "links:write",
    mutating: true,
  });
  if (!auth.ok) return auth.response;
  if (auth.kind === "anonymous") {
    return apiErrorResponse("UNAUTHORIZED", "Authentication required.", 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse(
      "INVALID_JSON",
      "Request body must be valid JSON.",
      400,
      auth.responseHeaders,
    );
  }

  const parsed = bulkCreateSchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid bulk-create payload.",
      400,
      auth.responseHeaders,
      parsed.error.issues,
    );
  }

  const idemp = await checkIdempotencyReplay(
    auth.userId,
    request,
    auth.responseHeaders,
  );
  if (idemp.replayResponse) {
    return idemp.replayResponse;
  }

  const clientIp = getClientIp(request);
  const ipHash = await hashIp(clientIp);

  const createdList: Array<{ index: number; link: PublicLinkDto }> = [];
  const errorsList: Array<{
    index: number;
    url: string;
    code: string;
    message: string;
  }> = [];

  for (let index = 0; index < parsed.data.items.length; index += 1) {
    const item = parsed.data.items[index]!;
    try {
      const tagIds = item.tags
        ? await resolveOrCreateOwnerTagIds(auth.userId, item.tags)
        : undefined;
      const expiresAt = item.expires_at ? new Date(item.expires_at) : null;

      const created = await createLink({
        longUrl: item.url,
        ownerId: auth.userId,
        alias: item.alias,
        title: item.title,
        tagIds,
        expiresAt:
          expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt : null,
        maxClicks: item.max_clicks ?? null,
        ipHash,
      });

      const full = await getOwnerLinkById(auth.userId, created.id);
      const publicObj: PublicLinkDto = full
        ? toPublicLinkDto(full)
        : {
            id: created.id,
            code: created.code,
            short_url: created.shortUrl,
            long_url: created.longUrl,
            title: item.title ?? null,
            status: "active",
            tags: item.tags ?? [],
            created_at: created.createdAt.toISOString(),
            expires_at: expiresAt?.toISOString() ?? null,
            click_count: 0,
          };

      createdList.push({ index, link: publicObj });
      void dispatchWebhookEvent(auth.userId, "link.created", {
        link: publicObj,
      });
    } catch (err) {
      if (err instanceof LinkServiceError) {
        errorsList.push({
          index,
          url: item.url,
          code: err.code,
          message: err.message,
        });
      } else {
        errorsList.push({
          index,
          url: item.url,
          code: "INTERNAL_ERROR",
          message: "Failed to shorten URL.",
        });
      }
    }
  }

  const responseBody = {
    data: createdList,
    errors: errorsList,
    summary: {
      total: parsed.data.items.length,
      succeeded: createdList.length,
      failed: errorsList.length,
    },
  };

  const status = createdList.length > 0 && errorsList.length === 0 ? 201 : 200;
  await saveIdempotencyResult(idemp.redisKey, status, responseBody);

  return NextResponse.json(responseBody, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...auth.responseHeaders,
    },
  });
}

