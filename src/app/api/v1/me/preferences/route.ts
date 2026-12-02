import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { db, userPreferences } from "@/lib/db";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";
import { isNotificationsEnabled } from "@/lib/notifications/email";

const updatePreferencesSchema = z
  .object({
    milestoneEmails: z.boolean().optional(),
    weeklyDigest: z.boolean().optional(),
  })
  .strict();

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

  const rows = await db
    .select({
      milestoneEmails: userPreferences.milestoneEmails,
      weeklyDigest: userPreferences.weeklyDigest,
      updatedAt: userPreferences.updatedAt,
    })
    .from(userPreferences)
    .where(eq(userPreferences.userId, user.id))
    .limit(1);

  const row = rows[0];

  return NextResponse.json(
    {
      milestoneEmails: row?.milestoneEmails ?? false,
      weeklyDigest: row?.weeklyDigest ?? false,
      notificationsFeatureEnabled: isNotificationsEnabled(),
      updatedAt: row?.updatedAt?.toISOString() ?? null,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(request: Request) {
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
    return apiErrorResponse(
      "INVALID_JSON",
      "Request body must be valid JSON.",
      400,
    );
  }

  const parsed = updatePreferencesSchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid preferences payload.",
      400,
    );
  }

  const now = new Date();
  const existing = await db
    .select({
      milestoneEmails: userPreferences.milestoneEmails,
      weeklyDigest: userPreferences.weeklyDigest,
    })
    .from(userPreferences)
    .where(eq(userPreferences.userId, user.id))
    .limit(1);

  const nextMilestone =
    parsed.data.milestoneEmails ?? existing[0]?.milestoneEmails ?? false;
  const nextWeekly =
    parsed.data.weeklyDigest ?? existing[0]?.weeklyDigest ?? false;

  await db
    .insert(userPreferences)
    .values({
      userId: user.id,
      milestoneEmails: nextMilestone,
      weeklyDigest: nextWeekly,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: userPreferences.userId,
      set: {
        milestoneEmails: nextMilestone,
        weeklyDigest: nextWeekly,
        updatedAt: now,
      },
    });

  return NextResponse.json(
    {
      milestoneEmails: nextMilestone,
      weeklyDigest: nextWeekly,
      notificationsFeatureEnabled: isNotificationsEnabled(),
      updatedAt: now.toISOString(),
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

