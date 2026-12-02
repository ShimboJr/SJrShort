import crypto from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  REDIS_KEYS,
  WEBHOOK_CONFIG,
  WEBHOOK_EVENTS,
  type WebhookEventType,
} from "@/lib/config";
import { db, users, webhookDeliveries, webhooks } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { constantTimeEqual, sha256Hex } from "@/lib/http/crypto";
import { getEmailProvider, isNotificationsEnabled } from "@/lib/notifications/email";
import { redis } from "@/lib/redis";
import { validateWebhookDestination, type DnsLookupFn } from "./ssrf";

const VALID_EVENT_SET = new Set<string>(WEBHOOK_EVENTS);

function deriveEncryptionKey(secret: string = serverEnv.AUTH_SECRET): Buffer {
  return crypto.createHash("sha256").update(`sjr-webhook-enc:${secret}`).digest();
}

export function encryptWebhookSecret(
  plaintext: string,
  masterSecret?: string,
): string {
  const key = deriveEncryptionKey(masterSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptWebhookSecret(
  encoded: string,
  masterSecret?: string,
): string {
  const [ivB64, tagB64, dataB64] = encoded.split(".");
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error("Malformed encrypted webhook secret.");
  }
  const key = deriveEncryptionKey(masterSecret);
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivB64, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function generateWebhookSecret(): string {
  return `whsec_${crypto.randomBytes(24).toString("hex")}`;
}

/**
 * Computes `X-SJR-Signature` header value: `t=<ts>,v1=<HMAC-SHA256(secret, ts.body)>`.
 */
export function signWebhookPayload(
  secret: string,
  timestampSec: number,
  rawBody: string,
): string {
  const digest = crypto
    .createHmac("sha256", secret)
    .update(`${timestampSec}.${rawBody}`, "utf8")
    .digest("hex");
  return `t=${timestampSec},v1=${digest}`;
}

/**
 * Verifies an incoming `X-SJR-Signature` header in constant time.
 */
export function verifyWebhookSignature(
  secret: string,
  signatureHeader: string,
  rawBody: string,
  options?: { toleranceSeconds?: number; nowSeconds?: number },
): boolean {
  const tolerance = options?.toleranceSeconds ?? 300;
  const nowSec = options?.nowSeconds ?? Math.floor(Date.now() / 1000);

  const parts = new Map<string, string>();
  for (const segment of signatureHeader.split(",")) {
    const [k, v] = segment.split("=").map((s) => s.trim());
    if (k && v) parts.set(k, v);
  }

  const tsStr = parts.get("t");
  const v1 = parts.get("v1");
  if (!tsStr || !v1 || !/^\d+$/.test(tsStr)) return false;

  const ts = Number(tsStr);
  if (Math.abs(nowSec - ts) > tolerance) return false;

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${ts}.${rawBody}`, "utf8")
    .digest("hex");

  return constantTimeEqual(v1, expected);
}

/**
 * Returns the exponential backoff delay in seconds for the given failed attempt
 * (1-indexed: attempt 1 -> 60s, 2 -> 300s, 3 -> 1800s, 4 -> 7200s, 5 -> 43200s),
 * or `null` if retries are exhausted.
 */
export function getNextRetryDelaySeconds(failedAttempt: number): number | null {
  if (
    failedAttempt < 1 ||
    failedAttempt > WEBHOOK_CONFIG.retryDelaysSeconds.length
  ) {
    return null;
  }
  return WEBHOOK_CONFIG.retryDelaysSeconds[failedAttempt - 1] ?? null;
}

export function normalizeWebhookEvents(raw: readonly string[]): WebhookEventType[] {
  const out: WebhookEventType[] = [];
  for (const ev of raw) {
    if (VALID_EVENT_SET.has(ev) && !out.includes(ev as WebhookEventType)) {
      out.push(ev as WebhookEventType);
    }
  }
  return out;
}

export interface WebhookDto {
  id: number;
  url: string;
  events: WebhookEventType[];
  active: boolean;
  failureCount: number;
  disabledReason: string | null;
  lastTriggeredAt: string | null;
  createdAt: string;
  recentDeliveries: Array<{
    id: number;
    eventId: string;
    eventType: string;
    attempt: number;
    statusCode: number | null;
    success: boolean;
    errorMessage: string | null;
    durationMs: number | null;
    createdAt: string;
  }>;
}

export async function createUserWebhook(
  userId: string,
  input: { url: string; events: WebhookEventType[] },
  deps?: { lookup?: DnsLookupFn },
): Promise<
  | { ok: true; webhook: WebhookDto; secret: string }
  | { ok: false; code: string; message: string; httpStatus: number }
> {
  const existing = await db
    .select({ id: webhooks.id })
    .from(webhooks)
    .where(eq(webhooks.userId, userId));

  if (existing.length >= WEBHOOK_CONFIG.maxWebhooksPerUser) {
    return {
      ok: false,
      code: "WEBHOOK_LIMIT_EXCEEDED",
      message: `Maximum of ${WEBHOOK_CONFIG.maxWebhooksPerUser} webhooks per account.`,
      httpStatus: 400,
    };
  }

  const ssrf = await validateWebhookDestination(input.url, {
    lookup: deps?.lookup,
  });
  if (!ssrf.ok) {
    return {
      ok: false,
      code: ssrf.code,
      message: ssrf.message,
      httpStatus: 400,
    };
  }

  const events = normalizeWebhookEvents(input.events);
  if (events.length === 0) {
    return {
      ok: false,
      code: "INVALID_REQUEST",
      message: "Select at least one webhook event.",
      httpStatus: 400,
    };
  }

  const secret = generateWebhookSecret();
  const secretHash = await sha256Hex(`${secret}:${serverEnv.HASH_PEPPER}`);
  const secretEncrypted = encryptWebhookSecret(secret);

  const inserted = await db
    .insert(webhooks)
    .values({
      userId,
      url: ssrf.url,
      secretHash,
      secretEncrypted,
      events,
      active: true,
      failureCount: 0,
    })
    .returning();

  const row = inserted[0]!;
  return {
    ok: true,
    secret,
    webhook: {
      id: row.id,
      url: row.url,
      events: normalizeWebhookEvents(row.events),
      active: row.active,
      failureCount: row.failureCount,
      disabledReason: row.disabledReason,
      lastTriggeredAt: row.lastTriggeredAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      recentDeliveries: [],
    },
  };
}

export async function listUserWebhooks(userId: string): Promise<WebhookDto[]> {
  const rows = await db
    .select()
    .from(webhooks)
    .where(eq(webhooks.userId, userId))
    .orderBy(desc(webhooks.createdAt));

  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.id);
  const deliveries = await db
    .select()
    .from(webhookDeliveries)
    .where(inArray(webhookDeliveries.webhookId, ids))
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(100);

  const byWebhook = new Map<number, WebhookDto["recentDeliveries"]>();
  for (const d of deliveries) {
    const arr = byWebhook.get(d.webhookId) ?? [];
    if (arr.length < 15) {
      arr.push({
        id: d.id,
        eventId: d.eventId,
        eventType: d.eventType,
        attempt: d.attempt,
        statusCode: d.statusCode,
        success: d.success,
        errorMessage: d.errorMessage,
        durationMs: d.durationMs,
        createdAt: d.createdAt.toISOString(),
      });
      byWebhook.set(d.webhookId, arr);
    }
  }

  return rows.map((r) => ({
    id: r.id,
    url: r.url,
    events: normalizeWebhookEvents(r.events),
    active: r.active,
    failureCount: r.failureCount,
    disabledReason: r.disabledReason,
    lastTriggeredAt: r.lastTriggeredAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    recentDeliveries: byWebhook.get(r.id) ?? [],
  }));
}

interface RetryJobPayload {
  webhookId: number;
  eventId: string;
  eventType: string;
  data: Record<string, unknown>;
  attempt: number;
}

export interface DeliveryAttemptOutcome {
  success: boolean;
  statusCode: number | null;
  durationMs: number;
  errorMessage: string | null;
  signatureHeader: string | null;
  scheduledRetryInSeconds: number | null;
  autoDisabled: boolean;
}

/**
 * Executes a single signed webhook HTTP POST with SSRF verification, 5s timeout,
 * `redirect: "error"`, delivery logging, exponential retry queueing, and
 * auto-disable after 20 consecutive failures.
 */
export async function executeWebhookDelivery(
  params: {
    webhookId: number;
    userId: string;
    url: string;
    secret: string;
    eventId: string;
    eventType: string;
    data: Record<string, unknown>;
    attempt: number;
    allowRetryQueue?: boolean;
  },
  deps?: {
    fetchFn?: typeof fetch;
    lookup?: DnsLookupFn;
    skipSsrfCheck?: boolean;
    now?: number;
  },
): Promise<DeliveryAttemptOutcome> {
  const startedAt = performance.now();
  const nowMs = deps?.now ?? Date.now();
  const timestampSec = Math.floor(nowMs / 1000);
  const bodyObj = {
    id: params.eventId,
    type: params.eventType,
    created_at: new Date(nowMs).toISOString(),
    data: params.data,
  };
  const rawBody = JSON.stringify(bodyObj);
  const signatureHeader = signWebhookPayload(
    params.secret,
    timestampSec,
    rawBody,
  );

  let statusCode: number | null = null;
  let success = false;
  let errorMessage: string | null = null;

  const ssrf = deps?.skipSsrfCheck
    ? { ok: true as const }
    : await validateWebhookDestination(params.url, { lookup: deps?.lookup });

  if (!ssrf.ok) {
    errorMessage = ssrf.message;
  } else {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WEBHOOK_CONFIG.timeoutMs);
    const fetchFn = deps?.fetchFn ?? fetch;

    try {
      const res = await fetchFn(params.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "SJRShort-Webhooks/1.0",
          "X-SJR-Event": params.eventType,
          "X-SJR-Delivery": params.eventId,
          "X-SJR-Signature": signatureHeader,
        },
        body: rawBody,
        redirect: "error",
        signal: controller.signal,
      });
      statusCode = res.status;
      success = res.status >= 200 && res.status < 300;
      if (!success) {
        errorMessage = `HTTP ${res.status}`;
      }
    } catch (err) {
      errorMessage =
        err instanceof Error ? err.message.slice(0, 240) : "Delivery error";
    } finally {
      clearTimeout(timer);
    }
  }

  const durationMs = Math.max(1, Math.round(performance.now() - startedAt));

  await db
    .insert(webhookDeliveries)
    .values({
      webhookId: params.webhookId,
      eventId: params.eventId,
      eventType: params.eventType,
      attempt: params.attempt,
      statusCode,
      success,
      errorMessage,
      durationMs,
    })
    .catch(() => {});

  let scheduledRetryInSeconds: number | null = null;
  let autoDisabled = false;

  if (success) {
    await db
      .update(webhooks)
      .set({
        failureCount: 0,
        disabledReason: null,
        lastTriggeredAt: new Date(nowMs),
      })
      .where(eq(webhooks.id, params.webhookId))
      .catch(() => {});
  } else {
    const currentRows = await db
      .select({ failureCount: webhooks.failureCount })
      .from(webhooks)
      .where(eq(webhooks.id, params.webhookId))
      .limit(1);

    const nextFailures = (currentRows[0]?.failureCount ?? 0) + 1;
    if (nextFailures >= WEBHOOK_CONFIG.maxConsecutiveFailures) {
      autoDisabled = true;
      await db
        .update(webhooks)
        .set({
          failureCount: nextFailures,
          active: false,
          disabledReason: `Disabled after ${WEBHOOK_CONFIG.maxConsecutiveFailures} consecutive failures`,
          lastTriggeredAt: new Date(nowMs),
        })
        .where(eq(webhooks.id, params.webhookId))
        .catch(() => {});

      // Notify owner via email provider if notifications enabled
      if (isNotificationsEnabled()) {
        const ownerRows = await db
          .select({ email: users.email })
          .from(users)
          .where(eq(users.id, params.userId))
          .limit(1);
        const ownerEmail = ownerRows[0]?.email;
        if (ownerEmail) {
          const provider = getEmailProvider();
          await provider
            .send({
              to: ownerEmail,
              subject: "SJr Short webhook disabled after repeated failures",
              text: `Your webhook endpoint (${params.url}) was automatically disabled after ${WEBHOOK_CONFIG.maxConsecutiveFailures} consecutive delivery failures. Re-enable it in Dashboard -> Developers after fixing the endpoint.`,
              html: `<p>Your webhook endpoint <code>${params.url}</code> was automatically disabled after ${WEBHOOK_CONFIG.maxConsecutiveFailures} consecutive delivery failures.</p>`,
            })
            .catch(() => {});
        }
      }
    } else {
      await db
        .update(webhooks)
        .set({
          failureCount: nextFailures,
          lastTriggeredAt: new Date(nowMs),
        })
        .where(eq(webhooks.id, params.webhookId))
        .catch(() => {});

      if (params.allowRetryQueue !== false) {
        const delaySec = getNextRetryDelaySeconds(params.attempt);
        if (delaySec !== null) {
          scheduledRetryInSeconds = delaySec;
          const job: RetryJobPayload = {
            webhookId: params.webhookId,
            eventId: params.eventId,
            eventType: params.eventType,
            data: params.data,
            attempt: params.attempt + 1,
          };
          await redis
            .zadd(REDIS_KEYS.webhookRetryQueue, {
              score: nowMs + delaySec * 1000,
              member: JSON.stringify(job),
            })
            .catch(() => {});
        }
      }
    }
  }

  return {
    success,
    statusCode,
    durationMs,
    errorMessage,
    signatureHeader,
    scheduledRetryInSeconds,
    autoDisabled,
  };
}

/**
 * Dispatches a subscribed webhook event to all active webhooks owned by `userId`.
 */
export async function dispatchWebhookEvent(
  userId: string,
  eventType: WebhookEventType,
  data: Record<string, unknown>,
): Promise<void> {
  try {
    const activeHooks = await db
      .select()
      .from(webhooks)
      .where(and(eq(webhooks.userId, userId), eq(webhooks.active, true)));

    const subscribed = activeHooks.filter(
      (h) => h.events.includes(eventType) && Boolean(h.secretEncrypted),
    );
    if (subscribed.length === 0) return;

    const eventId = `evt_${crypto.randomBytes(12).toString("hex")}`;
    await Promise.allSettled(
      subscribed.map(async (hook) => {
        const secret = decryptWebhookSecret(hook.secretEncrypted!);
        await executeWebhookDelivery({
          webhookId: hook.id,
          userId: hook.userId,
          url: hook.url,
          secret,
          eventId,
          eventType,
          data,
          attempt: 1,
        });
      }),
    );
  } catch {
    // Webhook dispatch must never break primary API mutations.
  }
}

/**
 * Sends a signed test event (`webhook.test`) to a specific user-owned webhook.
 */
export async function sendTestWebhookEvent(
  userId: string,
  webhookId: number,
  deps?: { fetchFn?: typeof fetch; lookup?: DnsLookupFn; skipSsrfCheck?: boolean },
): Promise<DeliveryAttemptOutcome | null> {
  const rows = await db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.id, webhookId), eq(webhooks.userId, userId)))
    .limit(1);

  const hook = rows[0];
  if (!hook || !hook.secretEncrypted) return null;

  const secret = decryptWebhookSecret(hook.secretEncrypted);
  const eventId = `evt_test_${crypto.randomBytes(8).toString("hex")}`;
  return executeWebhookDelivery(
    {
      webhookId: hook.id,
      userId: hook.userId,
      url: hook.url,
      secret,
      eventId,
      eventType: "webhook.test",
      data: {
        message: "Test webhook event from SJr Short",
        webhook_id: hook.id,
      },
      attempt: 1,
      allowRetryQueue: false,
    },
    deps,
  );
}

/**
 * Processes due webhook retry jobs from the Redis delay queue (`webhooks:retry:zset`).
 */
export async function processDueWebhookRetries(limit = 50): Promise<{
  processed: number;
  succeeded: number;
  failed: number;
}> {
  const nowMs = Date.now();
  const due = await redis
    .zrange<string[]>(REDIS_KEYS.webhookRetryQueue, 0, nowMs, {
      byScore: true,
      offset: 0,
      count: limit,
    })
    .catch(() => [] as string[]);

  let processed = 0;
  let succeeded = 0;
  let failed = 0;

  for (const raw of due) {
    // Atomically remove so concurrent workers don't double-deliver
    const removed = await redis
      .zrem(REDIS_KEYS.webhookRetryQueue, raw)
      .catch(() => 0);
    if (!removed) continue;

    let job: RetryJobPayload;
    try {
      job = typeof raw === "string" ? (JSON.parse(raw) as RetryJobPayload) : (raw as unknown as RetryJobPayload);
    } catch {
      continue;
    }

    const rows = await db
      .select()
      .from(webhooks)
      .where(and(eq(webhooks.id, job.webhookId), eq(webhooks.active, true)))
      .limit(1);
    const hook = rows[0];
    if (!hook || !hook.secretEncrypted) continue;

    const secret = decryptWebhookSecret(hook.secretEncrypted);
    const outcome = await executeWebhookDelivery({
      webhookId: hook.id,
      userId: hook.userId,
      url: hook.url,
      secret,
      eventId: job.eventId,
      eventType: job.eventType,
      data: job.data,
      attempt: job.attempt,
    });

    processed += 1;
    if (outcome.success) succeeded += 1;
    else failed += 1;
  }

  await redis
    .set(REDIS_KEYS.webhooksLastRunAt, new Date().toISOString())
    .catch(() => {});

  return { processed, succeeded, failed };
}

