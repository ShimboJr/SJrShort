import { NextResponse } from "next/server";
import { z } from "zod";
import {
  authenticateV1Request,
  handlePublicApiOptions,
} from "@/lib/api/auth";
import {
  resolveOrCreateOwnerTagIds,
  resolveOwnerLinkId,
  toPublicLinkDto,
} from "@/lib/api/public-dto";
import { ALIAS_REGEX } from "@/lib/config";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";
import { LinkServiceError } from "@/lib/links/create";
import { deleteLink } from "@/lib/links/delete";
import { getOwnerLinkById, updateOwnerLink } from "@/lib/links/manage";
import { qrStyleSchema } from "@/lib/links/validation";
import { linkRulesSchema } from "@/lib/redirect/rules-schema";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const patchLinkBodySchema = z
  .object({
    longUrl: z.string().min(1).optional(),
    url: z.string().min(1).optional(),
    long_url: z.string().min(1).optional(),
    title: z.string().trim().max(200).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    status: z.enum(["active", "disabled", "archived"]).optional(),
    alias: z.string().trim().optional(),
    tags: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
    tagIds: z.array(z.number().int().positive()).max(50).optional(),
    qrStyle: qrStyleSchema.nullable().optional(),
    expiresAt: z.string().nullable().optional(),
    expires_at: z.string().nullable().optional(),
    maxClicks: z.number().int().positive().max(100_000_000).nullable().optional(),
    max_clicks: z.number().int().positive().max(100_000_000).nullable().optional(),
    fallbackUrl: z.string().trim().max(2048).nullable().optional(),
    fallback_url: z.string().trim().max(2048).nullable().optional(),
    password: z.string().max(128).nullable().optional(),
    rules: linkRulesSchema.nullable().optional(),
  })
  .strict();

export async function OPTIONS(request: Request) {
  return handlePublicApiOptions(request);
}

export async function GET(request: Request, context: RouteContext) {
  const auth = await authenticateV1Request(request, {
    requiredScope: "links:read",
  });
  if (!auth.ok) return auth.response;
  if (auth.kind === "anonymous") {
    return apiErrorResponse("UNAUTHORIZED", "Authentication required.", 401);
  }

  const { id: idOrCode } = await context.params;
  const resolved = await resolveOwnerLinkId(auth.userId, idOrCode);
  if (!resolved) {
    return apiErrorResponse(
      "NOT_FOUND",
      "Short link not found.",
      404,
      auth.responseHeaders,
    );
  }

  try {
    const link = await getOwnerLinkById(auth.userId, resolved.id);
    if (!link) {
      return apiErrorResponse(
        "NOT_FOUND",
        "Short link not found.",
        404,
        auth.responseHeaders,
      );
    }

    const body = auth.kind === "api_key" ? toPublicLinkDto(link) : link;
    return NextResponse.json(body, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        ...auth.responseHeaders,
      },
    });
  } catch (err) {
    console.error("[api/v1/links/:id] GET failed:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "Failed to load link.",
      500,
      auth.responseHeaders,
    );
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const auth = await authenticateV1Request(request, {
    requiredScope: "links:write",
    mutating: true,
  });
  if (!auth.ok) return auth.response;
  if (auth.kind === "anonymous") {
    return apiErrorResponse("UNAUTHORIZED", "Authentication required.", 401);
  }

  const { id: idOrCode } = await context.params;
  const resolved = await resolveOwnerLinkId(auth.userId, idOrCode);
  if (!resolved) {
    return apiErrorResponse(
      "NOT_FOUND",
      "Short link not found.",
      404,
      auth.responseHeaders,
    );
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return apiErrorResponse(
      "INVALID_CONTENT_TYPE",
      "Content-Type must be application/json.",
      415,
      auth.responseHeaders,
    );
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

  const parsed = patchLinkBodySchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid update payload.",
      400,
      auth.responseHeaders,
      parsed.error.issues,
    );
  }

  try {
    let nextTagIds = parsed.data.tagIds;
    if (parsed.data.tags !== undefined) {
      nextTagIds = await resolveOrCreateOwnerTagIds(auth.userId, parsed.data.tags);
    }

    const rawExpires =
      parsed.data.expiresAt !== undefined
        ? parsed.data.expiresAt
        : parsed.data.expires_at;
    let parsedExpiresAt: Date | null | undefined;
    if (rawExpires !== undefined) {
      if (rawExpires === null || rawExpires === "") {
        parsedExpiresAt = null;
      } else {
        const d = new Date(rawExpires);
        if (Number.isNaN(d.getTime())) {
          return apiErrorResponse(
            "INVALID_REQUEST",
            "expiresAt must be a valid ISO-8601 date-time.",
            400,
            auth.responseHeaders,
          );
        }
        parsedExpiresAt = d;
      }
    }

    const rawMaxClicks =
      parsed.data.maxClicks !== undefined
        ? parsed.data.maxClicks
        : parsed.data.max_clicks;
    const rawFallbackUrl =
      parsed.data.fallbackUrl !== undefined
        ? parsed.data.fallbackUrl
        : parsed.data.fallback_url;

    const updated = await updateOwnerLink(auth.userId, resolved.id, {
      longUrl:
        parsed.data.longUrl ?? parsed.data.long_url ?? parsed.data.url,
      title: parsed.data.title,
      notes: parsed.data.notes,
      status: parsed.data.status,
      alias: parsed.data.alias,
      tagIds: nextTagIds,
      qrStyle: parsed.data.qrStyle,
      expiresAt: parsedExpiresAt,
      maxClicks: rawMaxClicks,
      fallbackUrl: rawFallbackUrl,
      password: parsed.data.password,
      rules: parsed.data.rules,
    });

    const responseBody =
      auth.kind === "api_key" ? toPublicLinkDto(updated) : updated;

    return NextResponse.json(responseBody, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        ...auth.responseHeaders,
      },
    });
  } catch (err) {
    if (err instanceof LinkServiceError) {
      return apiErrorResponse(
        err.code,
        err.message,
        err.httpStatus,
        auth.responseHeaders,
      );
    }
    console.error("[api/v1/links/:id] PATCH failed:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "Failed to update link.",
      500,
      auth.responseHeaders,
    );
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const { id: idOrCode } = await context.params;
  const manageToken = request.headers.get("x-manage-token");

  // 1. Anonymous delete via `x-manage-token` (preserves P03/P04 contract)
  if (manageToken) {
    if (!isSameOriginRequest(request)) {
      return apiErrorResponse(
        "FORBIDDEN_ORIGIN",
        "Cross-origin requests are not allowed.",
        403,
      );
    }
    if (!ALIAS_REGEX.test(idOrCode)) {
      return apiErrorResponse("INVALID_CODE", "Invalid short code format.", 400);
    }
    try {
      const result = await deleteLink({
        code: idOrCode,
        manageToken,
        actorUserId: null,
      });
      if (!result.ok) {
        return apiErrorResponse(result.code, result.message, result.httpStatus);
      }
      return NextResponse.json(
        { deleted: true, code: result.code },
        { status: 200, headers: { "Cache-Control": "no-store" } },
      );
    } catch (err) {
      console.error("[api/v1/links/:id] Anonymous delete failed:", err);
      return apiErrorResponse("INTERNAL_ERROR", "Failed to delete link.", 500);
    }
  }

  // 2. Authenticated owner delete (API key with `links:write` OR session cookie)
  const auth = await authenticateV1Request(request, {
    requiredScope: "links:write",
    mutating: true,
  });
  if (!auth.ok) return auth.response;
  if (auth.kind === "anonymous") {
    return apiErrorResponse(
      "UNAUTHORIZED",
      "Provide x-manage-token, Bearer API key, or sign in to delete a link.",
      401,
    );
  }

  const resolved = await resolveOwnerLinkId(auth.userId, idOrCode);
  if (!resolved) {
    return apiErrorResponse(
      "NOT_FOUND",
      "Short link not found.",
      404,
      auth.responseHeaders,
    );
  }

  try {
    const result = await deleteLink({
      code: resolved.code,
      actorUserId: auth.userId,
      actorRole: auth.role,
    });
    if (!result.ok) {
      const status = result.httpStatus === 403 ? 404 : result.httpStatus;
      return apiErrorResponse(
        status === 404 ? "NOT_FOUND" : result.code,
        status === 404 ? "Short link not found." : result.message,
        status,
        auth.responseHeaders,
      );
    }

    return NextResponse.json(
      { deleted: true, code: result.code },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
          ...auth.responseHeaders,
        },
      },
    );
  } catch (err) {
    console.error("[api/v1/links/:id] DELETE failed:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "Failed to delete link.",
      500,
      auth.responseHeaders,
    );
  }
}
