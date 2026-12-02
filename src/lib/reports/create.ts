import { and, eq, gte, inArray, sql } from "drizzle-orm";
import {
  ALIAS_REGEX,
  CACHE_TTLS,
  REDIS_KEYS,
  SAFETY_CONFIG,
} from "@/lib/config";
import { abuseReports, db, links } from "@/lib/db";
import { sendReportAcknowledgementEmail } from "@/lib/notifications/email";
import { toCachedLinkEntry } from "@/lib/redirect/cache";
import { redis } from "@/lib/redis";
import { writeAuditLog } from "@/lib/safety/audit";
import type { SafetyProvider } from "@/lib/safety/provider";
import { rescanSingleLink } from "@/lib/safety/rescan";

export const ABUSE_REASONS = [
  "phishing",
  "malware",
  "spam",
  "illegal",
  "copyright",
  "other",
] as const;

export type AbuseReason = (typeof ABUSE_REASONS)[number];

const HIGH_SEVERITY_REASONS = new Set<AbuseReason>(["phishing", "malware"]);

/**
 * Extracts a short code from either a bare code (`AbC1234`) or a full short
 * URL (`https://sjrshort.com/AbC1234` or `https://sjrshort.com/AbC1234+`).
 */
export function extractCodeFromReportInput(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const bare = trimmed.replace(/\+$/, "");
  if (ALIAS_REGEX.test(bare)) {
    return bare;
  }

  const candidateUrl = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(candidateUrl);
    const segments = parsed.pathname
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean);

    const rawSegment =
      segments[0] === "preview" && segments[1]
        ? segments[1]
        : segments[0] ?? "";
    const code = rawSegment.replace(/\+$/, "");
    return ALIAS_REGEX.test(code) ? code : null;
  } catch {
    return null;
  }
}

export interface CreateAbuseReportInput {
  linkOrCode: string;
  reason: AbuseReason;
  details?: string | null;
  reporterEmail?: string | null;
  reporterIpHash: string;
}

export type CreateAbuseReportResult =
  | {
      ok: true;
      id: number;
      code: string;
      status: "open" | "actioned" | "dismissed";
      deduplicated?: boolean;
      escalated?: boolean;
    }
  | {
      ok: false;
      code: "INVALID_LINK_OR_CODE" | "LINK_NOT_FOUND";
      message: string;
      httpStatus: 400 | 404;
    };

export interface CreateAbuseReportDeps {
  safetyProvider?: SafetyProvider;
  now?: Date;
}

export async function createAbuseReport(
  input: CreateAbuseReportInput,
  deps: CreateAbuseReportDeps = {},
): Promise<CreateAbuseReportResult> {
  const code = extractCodeFromReportInput(input.linkOrCode);
  if (!code) {
    return {
      ok: false,
      code: "INVALID_LINK_OR_CODE",
      message: "Enter a valid SJR Short link or short code (3–32 characters).",
      httpStatus: 400,
    };
  }

  const rows = await db
    .select({
      id: links.id,
      code: links.code,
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

  const link = rows[0];
  if (!link) {
    return {
      ok: false,
      code: "LINK_NOT_FOUND",
      message: "No short link was found with that code.",
      httpStatus: 404,
    };
  }

  // 1. Deduplicate by (link_id, reporter_ip_hash) per UTC day
  const now = deps.now ?? new Date();
  const utcDayStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );

  const existingToday = await db
    .select({ id: abuseReports.id, status: abuseReports.status })
    .from(abuseReports)
    .where(
      and(
        eq(abuseReports.linkId, link.id),
        eq(abuseReports.reporterIpHash, input.reporterIpHash),
        gte(abuseReports.createdAt, utcDayStart),
      ),
    )
    .limit(1);

  if (existingToday[0]) {
    return {
      ok: true,
      id: existingToday[0].id,
      code: link.code,
      status: existingToday[0].status,
      deduplicated: true,
      escalated: false,
    };
  }

  const normalizedEmail = input.reporterEmail?.trim().toLowerCase() || null;

  const inserted = await db
    .insert(abuseReports)
    .values({
      linkId: link.id,
      reason: input.reason,
      details: input.details?.trim() || null,
      reporterEmail: normalizedEmail,
      reporterIpHash: input.reporterIpHash,
      status: "open",
    })
    .returning({ id: abuseReports.id, status: abuseReports.status });

  const reportId = inserted[0].id;
  let escalated = false;

  // 2. Auto-escalation: >= 3 distinct reporters for phishing|malware triggers
  //    temporary status='disabled' (pending review) + immediate rescan.
  if (HIGH_SEVERITY_REASONS.has(input.reason)) {
    const distinctRows = await db
      .select({
        distinctReporters: sql<number>`COUNT(DISTINCT ${abuseReports.reporterIpHash})::int`,
      })
      .from(abuseReports)
      .where(
        and(
          eq(abuseReports.linkId, link.id),
          eq(abuseReports.status, "open"),
          inArray(abuseReports.reason, ["phishing", "malware"]),
        ),
      );

    const distinctCount = Number(distinctRows[0]?.distinctReporters ?? 0);
    if (distinctCount >= SAFETY_CONFIG.autoEscalateReporterThreshold) {
      escalated = true;

      if (link.status === "active") {
        await db
          .update(links)
          .set({ status: "disabled", updatedAt: new Date() })
          .where(eq(links.id, link.id));

        const disabledEntry = toCachedLinkEntry({
          ...link,
          status: "disabled",
        });
        await redis
          .set(REDIS_KEYS.link(link.code), disabledEntry, {
            ex: CACHE_TTLS.redisLinkSeconds,
          })
          .catch(() => {});
      }

      await writeAuditLog({
        actorId: null,
        action: "report.auto_escalated",
        targetType: "link",
        targetId: link.id,
        meta: {
          code: link.code,
          reason: input.reason,
          distinctReporters: distinctCount,
          latestReportId: reportId,
        },
      }).catch(() => {});

      await rescanSingleLink(link.id, {
        provider: deps.safetyProvider,
        trigger: "report_auto_escalation",
      }).catch((err) => {
        console.error("[reports] auto-escalation rescan failed:", err);
      });
    }
  }

  // 3. Optional email acknowledgement when reporter supplied an email
  if (normalizedEmail) {
    await sendReportAcknowledgementEmail({
      to: normalizedEmail,
      code: link.code,
      reportId,
    }).catch(() => {});
  }

  return {
    ok: true,
    id: reportId,
    code: link.code,
    status: "open",
    deduplicated: false,
    escalated,
  };
}
