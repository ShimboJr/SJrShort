import { asc, count, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { db, linkTags, tags } from "@/lib/db";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";

const createTagSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Tag name is required.")
    .max(64, "Tag name must be at most 64 characters."),
});

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return apiErrorResponse(err.code, err.message, err.httpStatus);
    }
    throw err;
  }

  try {
    const rows = await db
      .select({
        id: tags.id,
        name: tags.name,
        createdAt: tags.createdAt,
        linkCount: count(linkTags.linkId),
      })
      .from(tags)
      .leftJoin(linkTags, eq(tags.id, linkTags.tagId))
      .where(eq(tags.ownerId, user.id))
      .groupBy(tags.id)
      .orderBy(asc(tags.name));

    return NextResponse.json(
      {
        items: rows.map((row) => ({
          id: row.id,
          name: row.name,
          linkCount: Number(row.linkCount),
          createdAt: row.createdAt.toISOString(),
        })),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/v1/tags] GET failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to load tags.", 500);
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return apiErrorResponse(
      "FORBIDDEN_ORIGIN",
      "Cross-origin requests are not allowed.",
      403,
    );
  }

  let user;
  try {
    user = await requireUser();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return apiErrorResponse(err.code, err.message, err.httpStatus);
    }
    throw err;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse("INVALID_JSON", "Invalid JSON body.", 400);
  }

  const parsed = createTagSchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid tag name.",
      400,
    );
  }

  try {
    const inserted = await db
      .insert(tags)
      .values({
        ownerId: user.id,
        name: parsed.data.name,
      })
      .returning({
        id: tags.id,
        name: tags.name,
        createdAt: tags.createdAt,
      });

    return NextResponse.json(
      {
        id: inserted[0].id,
        name: inserted[0].name,
        linkCount: 0,
        createdAt: inserted[0].createdAt.toISOString(),
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const pgCode =
      (err as { code?: string; cause?: { code?: string } })?.code ??
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === "23505") {
      return apiErrorResponse("TAG_EXISTS", "A tag with that name already exists.", 409);
    }
    console.error("[api/v1/tags] POST failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to create tag.", 500);
  }
}

