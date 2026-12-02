import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.SKIP_ENV_VALIDATION = "1";
});

import { deleteUserAccount, type OwnedLinkRef } from "@/lib/account/delete";
import { sha256Hex } from "@/lib/http/crypto";
import {
  claimAnonymousLinks,
  type ClaimableLinkRow,
} from "@/lib/links/claim";
import { deleteLink, type DeletableLinkRow } from "@/lib/links/delete";
import { checkExportRateLimit } from "@/lib/ratelimit";

describe("claimAnonymousLinks()", () => {
  it("handles claimed, invalid token, missing code, already_owned, and race conditions", async () => {
    const validToken = "secret-manage-token-abc123";
    const validHash = await sha256Hex(validToken);

    const store = new Map<string, ClaimableLinkRow>([
      [
        "anon001",
        {
          id: 1,
          code: "anon001",
          longUrl: "https://example.com/1",
          ownerId: null,
          manageTokenHash: validHash,
          redirectType: 302,
          status: "active",
          expiresAt: null,
          maxClicks: null,
          passwordHash: null,
          rules: null,
          fallbackUrl: null,
        },
      ],
      [
        "owned01",
        {
          id: 2,
          code: "owned01",
          longUrl: "https://example.com/2",
          ownerId: "existing-owner",
          manageTokenHash: null,
          redirectType: 302,
          status: "active",
          expiresAt: null,
          maxClicks: null,
          passwordHash: null,
          rules: null,
          fallbackUrl: null,
        },
      ],
      [
        "race001",
        {
          id: 3,
          code: "race001",
          longUrl: "https://example.com/3",
          ownerId: null,
          manageTokenHash: validHash,
          redirectType: 302,
          status: "active",
          expiresAt: null,
          maxClicks: null,
          passwordHash: null,
          rules: null,
          fallbackUrl: null,
        },
      ],
    ]);

    const cacheWrites: string[] = [];

    const results = await claimAnonymousLinks(
      "user-42",
      [
        { code: "anon001", manageToken: validToken },
        { code: "anon001", manageToken: "wrong-token" }, // already claimed now!
        { code: "owned01", manageToken: validToken },
        { code: "missing", manageToken: validToken },
        { code: "race001", manageToken: validToken },
      ],
      {
        findByCode: async (code) => store.get(code) ?? null,
        claimRow: async (linkId, userId, expectedHash) => {
          if (linkId === 3) {
            // Simulate concurrent claim winning the DB update first
            return null;
          }
          for (const row of store.values()) {
            if (
              row.id === linkId &&
              row.ownerId === null &&
              row.manageTokenHash === expectedHash
            ) {
              const updated: ClaimableLinkRow = {
                ...row,
                ownerId: userId,
                manageTokenHash: null,
              };
              store.set(row.code, updated);
              return updated;
            }
          }
          return null;
        },
        refreshCache: async (code) => {
          cacheWrites.push(code);
        },
      },
    );

    expect(results).toEqual([
      { code: "anon001", status: "claimed" },
      { code: "anon001", status: "already_owned" },
      { code: "owned01", status: "already_owned" },
      { code: "missing", status: "invalid" },
      { code: "race001", status: "already_owned" },
    ]);

    expect(store.get("anon001")?.ownerId).toBe("user-42");
    expect(store.get("anon001")?.manageTokenHash).toBeNull();
    expect(cacheWrites).toEqual(["anon001"]);
  });

  it("returns invalid when manageToken hash does not match", async () => {
    const validHash = await sha256Hex("correct-token");
    const claimSpy = vi.fn();

    const results = await claimAnonymousLinks(
      "user-1",
      [{ code: "tok0001", manageToken: "wrong-token" }],
      {
        findByCode: async () => ({
          id: 9,
          code: "tok0001",
          longUrl: "https://example.com",
          ownerId: null,
          manageTokenHash: validHash,
          redirectType: 302,
          status: "active",
          expiresAt: null,
          maxClicks: null,
          passwordHash: null,
          rules: null,
          fallbackUrl: null,
        }),
        claimRow: claimSpy,
      },
    );

    expect(results).toEqual([{ code: "tok0001", status: "invalid" }]);
    expect(claimSpy).not.toHaveBeenCalled();
  });
});

describe("deleteLink() — anonymous x-manage-token and owner paths", () => {
  it("rejects wrong manage token and leaves row & cache intact", async () => {
    const validHash = await sha256Hex("right-token");
    const deleteSpy = vi.fn(async () => true);
    const purgeSpy = vi.fn(async () => {});

    const res = await deleteLink(
      { code: "del0001", manageToken: "wrong-token" },
      {
        findByCode: async (): Promise<DeletableLinkRow> => ({
          id: 11,
          code: "del0001",
          ownerId: null,
          manageTokenHash: validHash,
        }),
        deleteUnownedRow: deleteSpy,
        purgeCache: purgeSpy,
      },
    );

    expect(res).toMatchObject({
      ok: false,
      code: "INVALID_MANAGE_TOKEN",
      httpStatus: 403,
    });
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(purgeSpy).not.toHaveBeenCalled();
  });

  it("deletes unowned link with right manage token and purges Redis cache", async () => {
    const validHash = await sha256Hex("right-token");
    const deleteSpy = vi.fn(async () => true);
    const purgeSpy = vi.fn(async () => {});

    const res = await deleteLink(
      { code: "del0002", manageToken: "right-token" },
      {
        findByCode: async (): Promise<DeletableLinkRow> => ({
          id: 12,
          code: "del0002",
          ownerId: null,
          manageTokenHash: validHash,
        }),
        deleteUnownedRow: deleteSpy,
        purgeCache: purgeSpy,
      },
    );

    expect(res).toEqual({ ok: true, code: "del0002" });
    expect(deleteSpy).toHaveBeenCalledWith(12);
    expect(purgeSpy).toHaveBeenCalledWith("del0002", 12);
  });

  it("rejects anonymous delete on already-owned link and missing auth", async () => {
    const noAuth = await deleteLink({ code: "del0003" });
    expect(noAuth).toMatchObject({ ok: false, code: "UNAUTHORIZED", httpStatus: 401 });

    const ownedRes = await deleteLink(
      { code: "del0003", manageToken: "any-token" },
      {
        findByCode: async () => ({
          id: 13,
          code: "del0003",
          ownerId: "user-9",
          manageTokenHash: null,
        }),
      },
    );
    expect(ownedRes).toMatchObject({ ok: false, code: "FORBIDDEN", httpStatus: 403 });
  });
});

describe("deleteUserAccount() — cascade, Redis purge, and audit log", () => {
  it("rejects mismatched confirmation email without deleting anything", async () => {
    const deleteSpy = vi.fn(async () => true);
    const purgeSpy = vi.fn(async () => {});

    const res = await deleteUserAccount(
      {
        userId: "u-1",
        userEmail: "alice@example.com",
        confirmEmail: "bob@example.com",
      },
      {
        getOwnedLinks: async () => [{ id: 1, code: "abc1234" }],
        deleteUserRow: deleteSpy,
        purgeLinkCaches: purgeSpy,
        writeAuditEntry: vi.fn(),
      },
    );

    expect(res).toMatchObject({
      ok: false,
      code: "EMAIL_CONFIRMATION_MISMATCH",
      httpStatus: 400,
    });
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(purgeSpy).not.toHaveBeenCalled();
  });

  it("deletes user, purges all owned link caches, and writes hashed audit log", async () => {
    const owned: OwnedLinkRef[] = [
      { id: 101, code: "link001" },
      { id: 102, code: "link002" },
    ];
    const purged: OwnedLinkRef[] = [];
    const audits: Array<{ targetId: string; meta: Record<string, unknown> }> = [];
    let userDeleted = false;

    const res = await deleteUserAccount(
      {
        userId: "u-99",
        userEmail: "Alice@Example.com",
        confirmEmail: "  alice@example.com ",
      },
      {
        getOwnedLinks: async () => owned,
        deleteUserRow: async () => {
          userDeleted = true;
          return true;
        },
        purgeLinkCaches: async (items) => {
          purged.push(...items);
        },
        writeAuditEntry: async (entry) => {
          audits.push(entry);
        },
      },
    );

    expect(res).toEqual({
      ok: true,
      deletedLinksCount: 2,
      purgedCodes: ["link001", "link002"],
    });
    expect(userDeleted).toBe(true);
    expect(purged).toEqual(owned);
    expect(audits).toHaveLength(1);
    expect(audits[0].targetId).toBe("u-99");
    expect(audits[0].meta.deletedLinksCount).toBe(2);
    expect(audits[0].meta.emailHash).toBe(await sha256Hex("alice@example.com"));
    expect(JSON.stringify(audits[0])).not.toContain("alice@example.com");
  });
});

describe("checkExportRateLimit()", () => {
  it("enforces 1-per-hour export rate limit with Retry-After", async () => {
    const now = 1_700_000_000_000;
    const allowRes = await checkExportRateLimit("user-1", {
      now,
      limiter: {
        limit: async () => ({
          success: true,
          limit: 1,
          remaining: 0,
          reset: now + 3_600_000,
        }),
      },
    });
    expect(allowRes.allowed).toBe(true);

    const blockRes = await checkExportRateLimit("user-1", {
      now,
      limiter: {
        limit: async () => ({
          success: false,
          limit: 1,
          remaining: 0,
          reset: now + 1_800_000,
        }),
      },
    });
    expect(blockRes.allowed).toBe(false);
    expect(blockRes.retryAfterSeconds).toBe(1800);
  });
});

