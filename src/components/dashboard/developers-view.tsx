"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
  Webhook,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  API_KEY_CONFIG,
  API_KEY_SCOPES,
  WEBHOOK_CONFIG,
  WEBHOOK_EVENTS,
  type ApiKeyScope,
  type WebhookEventType,
} from "@/lib/config";

interface ApiKeySummary {
  id: number;
  name: string;
  prefix: string;
  scopes: ApiKeyScope[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

interface ApiKeyUsageStats {
  requestsToday: number;
  requestsThisMonth: number;
  limits: {
    perMinute: number;
    perDay: number;
  };
}

interface KeysResponse {
  items: ApiKeySummary[];
  usage: ApiKeyUsageStats;
}

interface WebhookDeliveryItem {
  id: number;
  eventId: string;
  eventType: string;
  attempt: number;
  statusCode: number | null;
  success: boolean;
  errorMessage: string | null;
  durationMs: number | null;
  createdAt: string;
}

interface WebhookItem {
  id: number;
  url: string;
  events: WebhookEventType[];
  active: boolean;
  failureCount: number;
  disabledReason: string | null;
  lastTriggeredAt: string | null;
  createdAt: string;
  recentDeliveries: WebhookDeliveryItem[];
}

interface WebhooksResponse {
  items: WebhookItem[];
}

const SCOPE_META: Record<ApiKeyScope, { label: string; description: string }> = {
  "links:read": {
    label: "links:read",
    description: "List links and inspect link details by code or ID.",
  },
  "links:write": {
    label: "links:write",
    description: "Create, bulk-create, update, and delete short links.",
  },
  "stats:read": {
    label: "stats:read",
    description: "Read per-link click analytics and account overview metrics.",
  },
};

const EVENT_META: Record<
  WebhookEventType,
  { label: string; description: string }
> = {
  "link.created": {
    label: "link.created",
    description: "Fired whenever a new short link is created in your account.",
  },
  "link.clicked.milestone": {
    label: "link.clicked.milestone",
    description: "Fired when a link crosses 100, 1K, 10K, or 100K total clicks.",
  },
  "link.blocked": {
    label: "link.blocked",
    description: "Fired if a link is blocked by safety scanning or moderation.",
  },
};

function formatDate(iso: string | null): string {
  if (!iso) return "Never";
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as {
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(body.error?.message ?? `Request failed (${res.status})`);
  }
  return body as T;
}

export function DevelopersView() {
  const queryClient = useQueryClient();

  // Create API Key modal state
  const [createKeyOpen, setCreateKeyOpen] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<ApiKeyScope[]>([
    "links:read",
    "links:write",
    "stats:read",
  ]);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [keyStoredConfirmed, setKeyStoredConfirmed] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);

  // Revoke API Key confirm dialog
  const [revokeTarget, setRevokeTarget] = useState<ApiKeySummary | null>(null);

  // Create Webhook modal state
  const [createWebhookOpen, setCreateWebhookOpen] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [selectedEvents, setSelectedEvents] = useState<WebhookEventType[]>([
    "link.created",
    "link.clicked.milestone",
    "link.blocked",
  ]);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [secretStoredConfirmed, setSecretStoredConfirmed] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Delete Webhook confirm dialog
  const [deleteWebhookTarget, setDeleteWebhookTarget] =
    useState<WebhookItem | null>(null);

  // Expanded delivery logs per webhook ID
  const [expandedWebhooks, setExpandedWebhooks] = useState<
    Record<number, boolean>
  >({});

  const keysQuery = useQuery<KeysResponse>({
    queryKey: ["developer-api-keys"],
    queryFn: () => fetchJson<KeysResponse>("/api/v1/keys"),
  });

  const webhooksQuery = useQuery<WebhooksResponse>({
    queryKey: ["developer-webhooks"],
    queryFn: () => fetchJson<WebhooksResponse>("/api/v1/webhooks"),
  });

  const createKeyMutation = useMutation({
    mutationFn: (payload: { name: string; scopes: ApiKeyScope[] }) =>
      fetchJson<{ item: ApiKeySummary; key: string }>("/api/v1/keys", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (data) => {
      setRevealedKey(data.key);
      setKeyStoredConfirmed(false);
      setCopiedKey(false);
      void queryClient.invalidateQueries({ queryKey: ["developer-api-keys"] });
      toast.success("API key created. Copy it now — it will only be shown once.");
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const revokeKeyMutation = useMutation({
    mutationFn: (id: number) =>
      fetchJson<{ revoked: boolean }>(`/api/v1/keys/${id}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      setRevokeTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["developer-api-keys"] });
      toast.success("API key revoked.");
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const createWebhookMutation = useMutation({
    mutationFn: (payload: { url: string; events: WebhookEventType[] }) =>
      fetchJson<{ webhook: WebhookItem; secret: string }>("/api/v1/webhooks", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (data) => {
      setRevealedSecret(data.secret);
      setSecretStoredConfirmed(false);
      setCopiedSecret(false);
      void queryClient.invalidateQueries({ queryKey: ["developer-webhooks"] });
      toast.success("Webhook endpoint added.");
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const toggleWebhookMutation = useMutation({
    mutationFn: ({ id, active }: { id: number; active: boolean }) =>
      fetchJson<{ webhook: WebhookItem }>(`/api/v1/webhooks/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ active }),
      }),
    onSuccess: (_, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["developer-webhooks"] });
      toast.success(vars.active ? "Webhook enabled." : "Webhook paused.");
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const deleteWebhookMutation = useMutation({
    mutationFn: (id: number) =>
      fetchJson<{ deleted: boolean }>(`/api/v1/webhooks/${id}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      setDeleteWebhookTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["developer-webhooks"] });
      toast.success("Webhook deleted.");
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const testWebhookMutation = useMutation({
    mutationFn: (id: number) =>
      fetchJson<{
        success: boolean;
        statusCode: number | null;
        durationMs: number;
        errorMessage: string | null;
      }>(`/api/v1/webhooks/${id}/test`, {
        method: "POST",
      }),
    onSuccess: (res, id) => {
      setExpandedWebhooks((prev) => ({ ...prev, [id]: true }));
      void queryClient.invalidateQueries({ queryKey: ["developer-webhooks"] });
      if (res.success) {
        toast.success(
          `Test event delivered (HTTP ${res.statusCode ?? 200} in ${res.durationMs}ms).`,
        );
      } else {
        toast.error(
          `Test delivery failed${res.statusCode ? ` (HTTP ${res.statusCode})` : ""}: ${res.errorMessage ?? "Endpoint unreachable"}`,
        );
      }
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const activeKeysCount =
    keysQuery.data?.items.filter((k) => !k.revokedAt).length ?? 0;
  const usage = keysQuery.data?.usage;
  const dailyPct = usage
    ? Math.min(100, Math.round((usage.requestsToday / usage.limits.perDay) * 100))
    : 0;

  function resetCreateKeyDialog() {
    setCreateKeyOpen(false);
    setKeyName("");
    setSelectedScopes(["links:read", "links:write", "stats:read"]);
    setRevealedKey(null);
    setKeyStoredConfirmed(false);
    setCopiedKey(false);
  }

  function resetCreateWebhookDialog() {
    setCreateWebhookOpen(false);
    setWebhookUrl("");
    setSelectedEvents(["link.created", "link.clicked.milestone", "link.blocked"]);
    setRevealedSecret(null);
    setSecretStoredConfirmed(false);
    setCopiedSecret(false);
  }

  function toggleScope(scope: ApiKeyScope, checked: boolean) {
    setSelectedScopes((prev) =>
      checked
        ? Array.from(new Set([...prev, scope]))
        : prev.filter((s) => s !== scope),
    );
  }

  function toggleEvent(event: WebhookEventType, checked: boolean) {
    setSelectedEvents((prev) =>
      checked
        ? Array.from(new Set([...prev, event]))
        : prev.filter((e) => e !== event),
    );
  }

  async function copyText(text: string, which: "key" | "secret") {
    try {
      await navigator.clipboard.writeText(text);
      if (which === "key") {
        setCopiedKey(true);
        setTimeout(() => setCopiedKey(false), 2000);
      } else {
        setCopiedSecret(true);
        setTimeout(() => setCopiedSecret(false), 2000);
      }
      toast.success("Copied to clipboard.");
    } catch {
      toast.error("Could not copy automatically. Please select and copy manually.");
    }
  }

  return (
    <div className="mx-auto max-w-[1200px] space-y-6 text-sm">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            Developers
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage scoped API keys, monitor REST API usage, and configure signed
            webhook endpoints.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/api-docs"
            className="inline-flex h-10 min-h-[44px] items-center gap-2 rounded-[8px] border border-border bg-card px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-muted sm:min-h-0"
          >
            <BookOpen className="h-4 w-4 text-primary" aria-hidden="true" />
            API Reference
          </Link>
          <a
            href="/api/v1/openapi.json"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 min-h-[44px] items-center gap-1.5 rounded-[8px] border border-border bg-card px-3.5 font-mono text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:min-h-0"
          >
            OpenAPI 3.1
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      </div>

      {/* Usage Card */}
      <section
        aria-labelledby="api-usage-heading"
        className="rounded-[12px] border border-border bg-card p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2
              id="api-usage-heading"
              className="text-sm font-semibold text-foreground"
            >
              API Usage &amp; Rate Limits
            </h2>
          </div>
          <Badge variant="outline" className="font-mono text-xs">
            {API_KEY_CONFIG.rateLimitPerMinute}/min ·{" "}
            {API_KEY_CONFIG.rateLimitPerDay.toLocaleString()}/day per key
          </Badge>
        </div>

        {keysQuery.isLoading ? (
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <Skeleton className="h-20 rounded-[8px]" />
            <Skeleton className="h-20 rounded-[8px]" />
            <Skeleton className="h-20 rounded-[8px]" />
          </div>
        ) : keysQuery.isError ? (
          <p className="mt-3 text-sm text-destructive">
            Failed to load usage metrics.
          </p>
        ) : (
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <div className="rounded-[8px] border border-border bg-background/60 p-4">
              <p className="text-xs font-medium text-muted-foreground">
                Requests today (UTC)
              </p>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <p className="font-mono text-2xl font-bold text-foreground">
                  {(usage?.requestsToday ?? 0).toLocaleString()}
                </p>
                <span className="font-mono text-xs text-muted-foreground">
                  / {(usage?.limits.perDay ?? API_KEY_CONFIG.rateLimitPerDay).toLocaleString()}
                </span>
              </div>
              <div
                className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuenow={dailyPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Daily API quota usage"
              >
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{ width: `${dailyPct}%` }}
                />
              </div>
            </div>

            <div className="rounded-[8px] border border-border bg-background/60 p-4">
              <p className="text-xs font-medium text-muted-foreground">
                Requests this month (UTC)
              </p>
              <p className="mt-1 font-mono text-2xl font-bold text-foreground">
                {(usage?.requestsThisMonth ?? 0).toLocaleString()}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Across all Bearer API keys
              </p>
            </div>

            <div className="rounded-[8px] border border-border bg-background/60 p-4">
              <p className="text-xs font-medium text-muted-foreground">
                Active API keys
              </p>
              <p className="mt-1 font-mono text-2xl font-bold text-foreground">
                {activeKeysCount}{" "}
                <span className="text-sm font-normal text-muted-foreground">
                  / {API_KEY_CONFIG.maxActiveKeysPerUser}
                </span>
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Send via{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                  Authorization: Bearer
                </code>
              </p>
            </div>
          </div>
        )}
      </section>

      {/* API Keys Section */}
      <section
        aria-labelledby="api-keys-heading"
        className="rounded-[12px] border border-border bg-card"
      >
        <div className="flex flex-col gap-3 border-b border-border p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
              <h2
                id="api-keys-heading"
                className="text-base font-semibold text-foreground"
              >
                API Keys
              </h2>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Secret keys are hashed immediately and shown only once at creation.
            </p>
          </div>
          <Button
            type="button"
            onClick={() => setCreateKeyOpen(true)}
            disabled={activeKeysCount >= API_KEY_CONFIG.maxActiveKeysPerUser}
            className="h-10 min-h-[44px] sm:min-h-0"
          >
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Create API key
          </Button>
        </div>

        <div className="p-5">
          {keysQuery.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-12 w-full rounded-[8px]" />
              <Skeleton className="h-12 w-full rounded-[8px]" />
            </div>
          ) : keysQuery.isError ? (
            <div className="rounded-[8px] border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
              Could not load API keys.{" "}
              <button
                type="button"
                onClick={() => void keysQuery.refetch()}
                className="underline"
              >
                Retry
              </button>
            </div>
          ) : keysQuery.data && keysQuery.data.items.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-[8px] border border-dashed border-border px-4 py-10 text-center">
              <KeyRound
                className="h-8 w-8 text-muted-foreground/60"
                aria-hidden="true"
              />
              <p className="mt-3 text-sm font-medium text-foreground">
                No API keys yet
              </p>
              <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                Create a scoped API key to shorten links, bulk-import URLs, and
                query click statistics programmatically.
              </p>
              <Button
                type="button"
                variant="outline"
                className="mt-4 h-9"
                onClick={() => setCreateKeyOpen(true)}
              >
                <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Create your first key
              </Button>
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                      <th className="pb-2.5 pr-4">Name</th>
                      <th className="pb-2.5 pr-4">Prefix</th>
                      <th className="pb-2.5 pr-4">Scopes</th>
                      <th className="pb-2.5 pr-4">Last used</th>
                      <th className="pb-2.5 pr-4">Status</th>
                      <th className="pb-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {keysQuery.data?.items.map((item) => {
                      const isRevoked = Boolean(item.revokedAt);
                      return (
                        <tr key={item.id} className={isRevoked ? "opacity-60" : ""}>
                          <td className="py-3 pr-4 font-medium text-foreground">
                            {item.name}
                            <div className="text-xs font-normal text-muted-foreground">
                              Created {formatDate(item.createdAt)}
                            </div>
                          </td>
                          <td className="py-3 pr-4 font-mono text-xs text-foreground">
                            {item.prefix}••••••••
                          </td>
                          <td className="py-3 pr-4">
                            <div className="flex flex-wrap gap-1">
                              {item.scopes.map((scope) => (
                                <Badge
                                  key={scope}
                                  variant="secondary"
                                  className="font-mono text-[11px]"
                                >
                                  {scope}
                                </Badge>
                              ))}
                            </div>
                          </td>
                          <td className="py-3 pr-4 text-xs text-muted-foreground">
                            {formatDate(item.lastUsedAt)}
                          </td>
                          <td className="py-3 pr-4">
                            {isRevoked ? (
                              <Badge variant="destructive" className="text-xs">
                                Revoked
                              </Badge>
                            ) : (
                              <Badge
                                variant="outline"
                                className="border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-400"
                              >
                                Active
                              </Badge>
                            )}
                          </td>
                          <td className="py-3 text-right">
                            {!isRevoked && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                                onClick={() => setRevokeTarget(item)}
                              >
                                <Trash2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                                Revoke
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Card List (< md) */}
              <div className="space-y-3 md:hidden">
                {keysQuery.data?.items.map((item) => {
                  const isRevoked = Boolean(item.revokedAt);
                  return (
                    <div
                      key={item.id}
                      className={`rounded-[10px] border border-border p-4 ${isRevoked ? "opacity-60" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">
                            {item.name}
                          </p>
                          <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                            {item.prefix}••••••••
                          </p>
                        </div>
                        {isRevoked ? (
                          <Badge variant="destructive" className="text-xs">
                            Revoked
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-400"
                          >
                            Active
                          </Badge>
                        )}
                      </div>
                      <div className="mt-3 flex flex-wrap gap-1">
                        {item.scopes.map((scope) => (
                          <Badge
                            key={scope}
                            variant="secondary"
                            className="font-mono text-[11px]"
                          >
                            {scope}
                          </Badge>
                        ))}
                      </div>
                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                        <span>Last used: {formatDate(item.lastUsedAt)}</span>
                        {!isRevoked && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="min-h-[44px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => setRevokeTarget(item)}
                          >
                            Revoke
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </section>

      {/* Webhooks Section */}
      <section
        aria-labelledby="webhooks-heading"
        className="rounded-[12px] border border-border bg-card"
      >
        <div className="flex flex-col gap-3 border-b border-border p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Webhook className="h-4 w-4 text-primary" aria-hidden="true" />
              <h2
                id="webhooks-heading"
                className="text-base font-semibold text-foreground"
              >
                Webhooks
              </h2>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              HTTPS endpoints receive HMAC-SHA256 signed JSON payloads (
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                X-SJR-Signature
              </code>
              ) with automatic retries up to 12 hours.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => setCreateWebhookOpen(true)}
            disabled={
              (webhooksQuery.data?.items.length ?? 0) >=
              WEBHOOK_CONFIG.maxWebhooksPerUser
            }
            className="h-10 min-h-[44px] sm:min-h-0"
          >
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Add webhook
          </Button>
        </div>

        <div className="p-5">
          {webhooksQuery.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-24 w-full rounded-[8px]" />
            </div>
          ) : webhooksQuery.isError ? (
            <div className="rounded-[8px] border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
              Could not load webhooks.{" "}
              <button
                type="button"
                onClick={() => void webhooksQuery.refetch()}
                className="underline"
              >
                Retry
              </button>
            </div>
          ) : webhooksQuery.data && webhooksQuery.data.items.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-[8px] border border-dashed border-border px-4 py-10 text-center">
              <Webhook
                className="h-8 w-8 text-muted-foreground/60"
                aria-hidden="true"
              />
              <p className="mt-3 text-sm font-medium text-foreground">
                No webhooks configured
              </p>
              <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                Receive real-time signed notifications when links are created,
                reach click milestones, or get blocked.
              </p>
              <Button
                type="button"
                variant="outline"
                className="mt-4 h-9"
                onClick={() => setCreateWebhookOpen(true)}
              >
                <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Add endpoint
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              {webhooksQuery.data?.items.map((hook) => {
                const isExpanded = Boolean(expandedWebhooks[hook.id]);
                return (
                  <div
                    key={hook.id}
                    className="rounded-[10px] border border-border bg-background/50 p-4"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="break-all font-mono text-xs font-semibold text-foreground sm:text-sm">
                            {hook.url}
                          </span>
                          {hook.active ? (
                            <Badge
                              variant="outline"
                              className="border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-400"
                            >
                              Active
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="text-xs">
                              Disabled
                            </Badge>
                          )}
                          {hook.failureCount > 0 && (
                            <Badge
                              variant="outline"
                              className="border-amber-500/30 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-400"
                            >
                              {hook.failureCount} consecutive failure
                              {hook.failureCount === 1 ? "" : "s"}
                            </Badge>
                          )}
                        </div>

                        {hook.disabledReason && (
                          <p className="flex items-center gap-1.5 text-xs text-destructive">
                            <ShieldAlert
                              className="h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                            {hook.disabledReason}
                          </p>
                        )}

                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {hook.events.map((ev) => (
                            <Badge
                              key={ev}
                              variant="secondary"
                              className="font-mono text-[11px]"
                            >
                              {ev}
                            </Badge>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-2 pr-1">
                          <Switch
                            checked={hook.active}
                            aria-label={`Toggle webhook ${hook.url}`}
                            disabled={toggleWebhookMutation.isPending}
                            onCheckedChange={(checked) =>
                              toggleWebhookMutation.mutate({
                                id: hook.id,
                                active: checked,
                              })
                            }
                          />
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-[44px] sm:min-h-0"
                          disabled={testWebhookMutation.isPending}
                          onClick={() => testWebhookMutation.mutate(hook.id)}
                        >
                          {testWebhookMutation.isPending &&
                          testWebhookMutation.variables === hook.id ? (
                            <Loader2
                              className="mr-1.5 h-3.5 w-3.5 animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <Send
                              className="mr-1.5 h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                          )}
                          Send test event
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="min-h-[44px] text-destructive hover:bg-destructive/10 hover:text-destructive sm:min-h-0"
                          onClick={() => setDeleteWebhookTarget(hook)}
                          aria-label={`Delete webhook ${hook.url}`}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>

                    {/* Recent Deliveries toggle */}
                    <div className="mt-3 border-t border-border pt-3">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedWebhooks((prev) => ({
                            ...prev,
                            [hook.id]: !prev[hook.id],
                          }))
                        }
                        className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                        aria-expanded={isExpanded}
                      >
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Recent deliveries ({hook.recentDeliveries.length})
                      </button>

                      {isExpanded && (
                        <div className="mt-3">
                          {hook.recentDeliveries.length === 0 ? (
                            <p className="text-xs text-muted-foreground">
                              No deliveries yet. Use &ldquo;Send test event&rdquo;
                              to verify your endpoint.
                            </p>
                          ) : (
                            <div className="overflow-x-auto rounded-[8px] border border-border">
                              <table className="w-full border-collapse text-left text-xs">
                                <thead className="bg-muted/50 text-muted-foreground">
                                  <tr>
                                    <th className="px-3 py-2 font-medium">Event</th>
                                    <th className="px-3 py-2 font-medium">Status</th>
                                    <th className="px-3 py-2 font-medium">Attempt</th>
                                    <th className="px-3 py-2 font-medium">Latency</th>
                                    <th className="px-3 py-2 font-medium">Time</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-border bg-card">
                                  {hook.recentDeliveries.map((d) => (
                                    <tr key={d.id}>
                                      <td className="px-3 py-2 font-mono text-foreground">
                                        {d.eventType}
                                        {d.errorMessage && (
                                          <p className="mt-0.5 font-sans text-[11px] text-destructive">
                                            {d.errorMessage}
                                          </p>
                                        )}
                                      </td>
                                      <td className="px-3 py-2">
                                        {d.success ? (
                                          <Badge
                                            variant="outline"
                                            className="border-emerald-500/30 bg-emerald-500/10 font-mono text-[11px] text-emerald-700 dark:text-emerald-400"
                                          >
                                            {d.statusCode ?? 200}
                                          </Badge>
                                        ) : (
                                          <Badge
                                            variant="destructive"
                                            className="font-mono text-[11px]"
                                          >
                                            {d.statusCode ?? "ERR"}
                                          </Badge>
                                        )}
                                      </td>
                                      <td className="px-3 py-2 font-mono text-muted-foreground">
                                        #{d.attempt}
                                      </td>
                                      <td className="px-3 py-2 font-mono text-muted-foreground">
                                        {d.durationMs != null ? `${d.durationMs}ms` : "—"}
                                      </td>
                                      <td className="px-3 py-2 text-muted-foreground">
                                        {formatDate(d.createdAt)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Create API Key Dialog */}
      <Dialog
        open={createKeyOpen}
        onOpenChange={(open) => {
          if (!open) {
            if (revealedKey && !keyStoredConfirmed) {
              return;
            }
            resetCreateKeyDialog();
          } else {
            setCreateKeyOpen(true);
          }
        }}
      >
        <DialogContent
          className="sm:max-w-lg"
          showCloseButton={!revealedKey || keyStoredConfirmed}
        >
          {!revealedKey ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!keyName.trim()) {
                  toast.error("Please enter a key name.");
                  return;
                }
                if (selectedScopes.length === 0) {
                  toast.error("Select at least one scope.");
                  return;
                }
                createKeyMutation.mutate({
                  name: keyName.trim(),
                  scopes: selectedScopes,
                });
              }}
            >
              <DialogHeader>
                <DialogTitle>Create API key</DialogTitle>
                <DialogDescription>
                  Choose a descriptive name and the minimum scopes this
                  integration requires.
                </DialogDescription>
              </DialogHeader>

              <div className="mt-4 space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="api-key-name">Key name</Label>
                  <Input
                    id="api-key-name"
                    placeholder="e.g. Production CMS, Zapier sync"
                    value={keyName}
                    onChange={(e) => setKeyName(e.target.value)}
                    maxLength={80}
                    required
                  />
                </div>

                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium text-foreground">
                    Scopes
                  </legend>
                  <div className="space-y-2">
                    {API_KEY_SCOPES.map((scope) => {
                      const checked = selectedScopes.includes(scope);
                      return (
                        <label
                          key={scope}
                          className="flex cursor-pointer items-start gap-3 rounded-[8px] border border-border p-3 hover:bg-muted/40"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(val) =>
                              toggleScope(scope, Boolean(val))
                            }
                            aria-label={scope}
                            className="mt-0.5"
                          />
                          <div className="space-y-0.5">
                            <span className="block font-mono text-xs font-semibold text-foreground">
                              {SCOPE_META[scope].label}
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {SCOPE_META[scope].description}
                            </span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </div>

              <DialogFooter className="mt-6">
                <Button
                  type="button"
                  variant="outline"
                  onClick={resetCreateKeyDialog}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={createKeyMutation.isPending}>
                  {createKeyMutation.isPending && (
                    <Loader2
                      className="mr-1.5 h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  )}
                  Generate key
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <div>
              <DialogHeader>
                <DialogTitle>Store your API key now</DialogTitle>
                <DialogDescription>
                  This is the only time your secret key will be displayed. We
                  store only a salted cryptographic hash.
                </DialogDescription>
              </DialogHeader>

              <div className="mt-4 space-y-4">
                <div className="rounded-[8px] border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                  <div className="flex items-start gap-2">
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>
                      Keep this key secret. Anyone holding it can act within its
                      granted scopes. If lost, revoke it and generate a new one.
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="revealed-api-key">Secret API key</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="revealed-api-key"
                      readOnly
                      value={revealedKey}
                      data-testid="revealed-api-key"
                      className="font-mono text-xs"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void copyText(revealedKey, "key")}
                      aria-label="Copy API key"
                    >
                      {copiedKey ? (
                        <Check className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2.5 rounded-[8px] border border-border bg-muted/40 p-3 text-xs font-medium text-foreground">
                  <Checkbox
                    checked={keyStoredConfirmed}
                    onCheckedChange={(val) =>
                      setKeyStoredConfirmed(Boolean(val))
                    }
                    data-testid="confirm-key-stored"
                  />
                  <span>I have stored this key securely</span>
                </label>
              </div>

              <DialogFooter className="mt-6">
                <Button
                  type="button"
                  disabled={!keyStoredConfirmed}
                  onClick={resetCreateKeyDialog}
                >
                  Done
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Revoke API Key Confirm Dialog */}
      <Dialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Revoke API key?</DialogTitle>
            <DialogDescription>
              Any application using{" "}
              <strong className="text-foreground">{revokeTarget?.name}</strong>{" "}
              (
              <code className="font-mono text-xs">
                {revokeTarget?.prefix}••••••••
              </code>
              ) will immediately receive HTTP 401 errors. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setRevokeTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={revokeKeyMutation.isPending}
              onClick={() => {
                if (revokeTarget) revokeKeyMutation.mutate(revokeTarget.id);
              }}
            >
              {revokeKeyMutation.isPending && (
                <Loader2
                  className="mr-1.5 h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              )}
              Revoke key
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create Webhook Dialog */}
      <Dialog
        open={createWebhookOpen}
        onOpenChange={(open) => {
          if (!open) {
            if (revealedSecret && !secretStoredConfirmed) return;
            resetCreateWebhookDialog();
          } else {
            setCreateWebhookOpen(true);
          }
        }}
      >
        <DialogContent
          className="sm:max-w-lg"
          showCloseButton={!revealedSecret || secretStoredConfirmed}
        >
          {!revealedSecret ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!webhookUrl.trim()) {
                  toast.error("Please enter an HTTPS webhook URL.");
                  return;
                }
                if (selectedEvents.length === 0) {
                  toast.error("Select at least one event.");
                  return;
                }
                createWebhookMutation.mutate({
                  url: webhookUrl.trim(),
                  events: selectedEvents,
                });
              }}
            >
              <DialogHeader>
                <DialogTitle>Add webhook endpoint</DialogTitle>
                <DialogDescription>
                  Must be a public HTTPS URL. Private networks, localhost, and
                  redirects are blocked.
                </DialogDescription>
              </DialogHeader>

              <div className="mt-4 space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="webhook-url">Endpoint URL</Label>
                  <Input
                    id="webhook-url"
                    type="url"
                    placeholder="https://example.com/webhooks/sjr"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    required
                  />
                </div>

                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium text-foreground">
                    Subscribed events
                  </legend>
                  <div className="space-y-2">
                    {WEBHOOK_EVENTS.map((ev) => {
                      const checked = selectedEvents.includes(ev);
                      return (
                        <label
                          key={ev}
                          className="flex cursor-pointer items-start gap-3 rounded-[8px] border border-border p-3 hover:bg-muted/40"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(val) =>
                              toggleEvent(ev, Boolean(val))
                            }
                            aria-label={ev}
                            className="mt-0.5"
                          />
                          <div className="space-y-0.5">
                            <span className="block font-mono text-xs font-semibold text-foreground">
                              {EVENT_META[ev].label}
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {EVENT_META[ev].description}
                            </span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </div>

              <DialogFooter className="mt-6">
                <Button
                  type="button"
                  variant="outline"
                  onClick={resetCreateWebhookDialog}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={createWebhookMutation.isPending}
                >
                  {createWebhookMutation.isPending && (
                    <Loader2
                      className="mr-1.5 h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  )}
                  Create webhook
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <div>
              <DialogHeader>
                <DialogTitle>Save your webhook signing secret</DialogTitle>
                <DialogDescription>
                  Use this secret to verify the{" "}
                  <code className="font-mono text-xs">X-SJR-Signature</code>{" "}
                  HMAC-SHA256 header on incoming webhook requests.
                </DialogDescription>
              </DialogHeader>

              <div className="mt-4 space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="revealed-webhook-secret">Signing secret</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="revealed-webhook-secret"
                      readOnly
                      value={revealedSecret}
                      data-testid="revealed-webhook-secret"
                      className="font-mono text-xs"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void copyText(revealedSecret, "secret")}
                      aria-label="Copy signing secret"
                    >
                      {copiedSecret ? (
                        <Check className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2.5 rounded-[8px] border border-border bg-muted/40 p-3 text-xs font-medium text-foreground">
                  <Checkbox
                    checked={secretStoredConfirmed}
                    onCheckedChange={(val) =>
                      setSecretStoredConfirmed(Boolean(val))
                    }
                  />
                  <span>I have stored this signing secret securely</span>
                </label>
              </div>

              <DialogFooter className="mt-6">
                <Button
                  type="button"
                  disabled={!secretStoredConfirmed}
                  onClick={resetCreateWebhookDialog}
                >
                  Done
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Webhook Confirm Dialog */}
      <Dialog
        open={Boolean(deleteWebhookTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteWebhookTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete webhook?</DialogTitle>
            <DialogDescription>
              Stop sending events to{" "}
              <code className="break-all font-mono text-xs text-foreground">
                {deleteWebhookTarget?.url}
              </code>
              ? Delivery logs for this endpoint will also be removed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteWebhookTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteWebhookMutation.isPending}
              onClick={() => {
                if (deleteWebhookTarget) {
                  deleteWebhookMutation.mutate(deleteWebhookTarget.id);
                }
              }}
            >
              {deleteWebhookMutation.isPending && (
                <Loader2
                  className="mr-1.5 h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              )}
              Delete webhook
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

