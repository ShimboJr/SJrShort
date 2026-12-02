import { NextResponse } from "next/server";
import { z } from "zod";
import { listAdminBlocklists } from "@/lib/admin/service";
import { AuthGuardError, requireAdmin } from "@/lib/auth/guards";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";
import {
  addAllowedDomain,
  blockDomainAndPropagate,
  normalizeDomainInput,
  removeAllowedDomain,
  unblockDomain,
} from "@/lib/safety/blocklist";

export const runtime = "nodejs";

const addDomainsSchema = z
  .object({
    list: z.enum(["blocklist", "allowlist"]).default("blocklist"),
    domains: z.string().trim().min(1, "Enter at least one domain."),
    reason: z.string().trim().min(2, "Reason is required.").max(500),
  })
  .strict();

const removeDomainSchema = z
  .object({
    list: z.enum(["blocklist", "allowlist"]).default("blocklist"),
    domain: z.string().trim().min(1),
  })
  .strict();

function parseBulkDomains(raw: string): string[] {
  const parts = raw
    .split(/[\r\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const normalized = new Set<string>();
  for (const part of parts) {
    const clean = normalizeDomainInput(part);
    if (clean) normalized.add(clean);
  }
  return [...normalized].slice(0, 500);
}

export async function GET() {
  try {
    await requireAdmin();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return apiErrorResponse(err.code, err.message, err.httpStatus);
    }
    throw err;
  }

  try {
    const data = await listAdminBlocklists();
    return NextResponse.json(data, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[api/v1/admin/blocklist] GET failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to load blocklists.", 500);
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return apiErrorResponse("FORBIDDEN_ORIGIN", "Cross-origin requests are not allowed.", 403);
  }

  let admin;
  try {
    admin = await requireAdmin();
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

  const parsed = addDomainsSchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid payload.",
      400,
    );
  }

  const domains = parseBulkDomains(parsed.data.domains);
  if (domains.length === 0) {
    return apiErrorResponse(
      "INVALID_DOMAIN",
      "No valid domain names were found in input.",
      400,
    );
  }

  try {
    if (parsed.data.list === "allowlist") {
      for (const domain of domains) {
        await addAllowedDomain({
          domain,
          reason: parsed.data.reason,
          actorId: admin.id,
        });
      }
      return NextResponse.json(
        { added: domains.length, list: "allowlist" },
        { status: 201, headers: { "Cache-Control": "no-store" } },
      );
    }

    let totalAffectedLinks = 0;
    const skippedAllowlisted: string[] = [];
    for (const domain of domains) {
      const res = await blockDomainAndPropagate({
        domain,
        reason: parsed.data.reason,
        actorId: admin.id,
      });
      if (res.skippedAllowlisted) {
        skippedAllowlisted.push(res.domain);
      } else {
        totalAffectedLinks += res.affectedLinks;
      }
    }

    return NextResponse.json(
      {
        added: domains.length - skippedAllowlisted.length,
        affectedLinks: totalAffectedLinks,
        skippedAllowlisted,
        list: "blocklist",
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/v1/admin/blocklist] POST failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to update domain list.", 500);
  }
}

export async function DELETE(request: Request) {
  if (!isSameOriginRequest(request)) {
    return apiErrorResponse("FORBIDDEN_ORIGIN", "Cross-origin requests are not allowed.", 403);
  }

  let admin;
  try {
    admin = await requireAdmin();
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

  const parsed = removeDomainSchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse("INVALID_REQUEST", "Invalid payload.", 400);
  }

  try {
    const removed =
      parsed.data.list === "allowlist"
        ? await removeAllowedDomain({
            domain: parsed.data.domain,
            actorId: admin.id,
          })
        : await unblockDomain({
            domain: parsed.data.domain,
            actorId: admin.id,
          });

    if (!removed) {
      return apiErrorResponse("NOT_FOUND", "Domain not found in list.", 404);
    }

    return NextResponse.json(
      { removed: true, domain: parsed.data.domain },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/v1/admin/blocklist] DELETE failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to remove domain.", 500);
  }
}

