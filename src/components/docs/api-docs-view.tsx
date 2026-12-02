"use client";

import {
  Check,
  Code2,
  Copy,
  Download,
  KeyRound,
  Loader2,
  Play,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { API_KEY_CONFIG } from "@/lib/config";
import { cn } from "@/lib/utils";

type CodeLang = "curl" | "javascript" | "python" | "php";

interface EndpointDoc {
  id: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  title: string;
  scope: string;
  description: string;
  sampleBody?: Record<string, unknown>;
  sampleResponse: Record<string, unknown>;
}

interface UserKeyMeta {
  id: number;
  name: string;
  prefix: string;
  scopes: string[];
  revokedAt: string | null;
}

const ENDPOINTS: EndpointDoc[] = [
  {
    id: "create-link",
    method: "POST",
    path: "/api/v1/links",
    title: "Create a short link",
    scope: "links:write",
    description:
      "Shortens a destination URL with optional custom alias, title, tags, expiry, and max-clicks cap. Supports the Idempotency-Key header (24h).",
    sampleBody: {
      url: "https://example.com/product-launch",
      title: "Spring Launch",
      tags: ["marketing", "launch"],
    },
    sampleResponse: {
      id: 42,
      code: "AbC1234",
      short_url: "https://sjrshort.com/AbC1234",
      long_url: "https://example.com/product-launch",
      title: "Spring Launch",
      status: "active",
      tags: ["marketing", "launch"],
      created_at: "2026-12-02T12:00:00.000Z",
      expires_at: null,
      click_count: 0,
    },
  },
  {
    id: "list-links",
    method: "GET",
    path: "/api/v1/links?limit=25",
    title: "List short links",
    scope: "links:read",
    description:
      "Returns your links with cursor pagination (`data`, `next_cursor`) and optional `query`, `status`, and `limit` parameters.",
    sampleResponse: {
      data: [
        {
          id: 42,
          code: "AbC1234",
          short_url: "https://sjrshort.com/AbC1234",
          long_url: "https://example.com/product-launch",
          title: "Spring Launch",
          status: "active",
          tags: ["marketing"],
          created_at: "2026-12-02T12:00:00.000Z",
          expires_at: null,
          click_count: 128,
        },
      ],
      next_cursor: null,
    },
  },
  {
    id: "get-link",
    method: "GET",
    path: "/api/v1/links/AbC1234",
    title: "Get link by code or ID",
    scope: "links:read",
    description:
      "Fetches a single link owned by the API key holder. Accepts either short code or numeric ID.",
    sampleResponse: {
      id: 42,
      code: "AbC1234",
      short_url: "https://sjrshort.com/AbC1234",
      long_url: "https://example.com/product-launch",
      title: "Spring Launch",
      status: "active",
      tags: ["marketing"],
      created_at: "2026-12-02T12:00:00.000Z",
      expires_at: null,
      click_count: 128,
    },
  },
  {
    id: "update-link",
    method: "PATCH",
    path: "/api/v1/links/AbC1234",
    title: "Update a link",
    scope: "links:write",
    description:
      "Updates destination URL, title, status (`active|disabled|archived`), or tags. Propagates immediately to Redis edge cache.",
    sampleBody: {
      title: "Updated Campaign",
      status: "active",
    },
    sampleResponse: {
      id: 42,
      code: "AbC1234",
      short_url: "https://sjrshort.com/AbC1234",
      long_url: "https://example.com/product-launch",
      title: "Updated Campaign",
      status: "active",
      tags: ["marketing"],
      created_at: "2026-12-02T12:00:00.000Z",
      expires_at: null,
      click_count: 128,
    },
  },
  {
    id: "delete-link",
    method: "DELETE",
    path: "/api/v1/links/AbC1234",
    title: "Delete a link",
    scope: "links:write",
    description:
      "Permanently removes the short link and purges the edge redirect cache.",
    sampleResponse: {
      deleted: true,
      code: "AbC1234",
    },
  },
  {
    id: "bulk-create",
    method: "POST",
    path: "/api/v1/links/bulk-create",
    title: "Bulk-create links (up to 100)",
    scope: "links:write",
    description:
      "Creates up to 100 short links in a single request and returns per-item results including partial failures.",
    sampleBody: {
      items: [
        { url: "https://example.com/page-1", title: "Page 1" },
        { url: "https://example.com/page-2", title: "Page 2" },
      ],
    },
    sampleResponse: {
      data: [
        {
          index: 0,
          link: {
            id: 43,
            code: "XyZ9876",
            short_url: "https://sjrshort.com/XyZ9876",
            long_url: "https://example.com/page-1",
            title: "Page 1",
            status: "active",
            tags: [],
            created_at: "2026-12-02T12:00:00.000Z",
            expires_at: null,
            click_count: 0,
          },
        },
      ],
      errors: [],
      summary: { total: 2, succeeded: 2, failed: 0 },
    },
  },
  {
    id: "link-stats",
    method: "GET",
    path: "/api/v1/links/AbC1234/stats?range=7d&tz=UTC",
    title: "Get link analytics",
    scope: "stats:read",
    description:
      "Returns totals, period comparison, zero-filled time series, geographic/device/referrer breakdowns, QR split, and 24x7 heatmap.",
    sampleResponse: {
      totals: { clicks: 128, uniqueVisitors: 96, botClicks: 4 },
      sourceSplit: { qrClicks: 22, linkClicks: 106, qrPct: 17.2, linkPct: 82.8 },
    },
  },
  {
    id: "overview-stats",
    method: "GET",
    path: "/api/v1/stats/overview?range=30d",
    title: "Get overview analytics",
    scope: "stats:read",
    description:
      "Aggregated click totals, trends, top country, top referrer, and top 10 links across your account.",
    sampleResponse: {
      totals: { clicks: 1420, uniqueVisitors: 980, botClicks: 41 },
      topLinks: [],
    },
  },
];

const ERROR_CODES = [
  ["400", "INVALID_REQUEST / INVALID_URL", "Malformed payload or unsupported destination URL."],
  ["400", "UNSAFE_URL / BLOCKED_DOMAIN", "Destination failed safety scanning or domain blocklist."],
  ["401", "INVALID_API_KEY / UNAUTHORIZED", "Missing, invalid, or revoked Bearer API key."],
  ["403", "INSUFFICIENT_SCOPE", "API key lacks the required scope (links:read, links:write, stats:read)."],
  ["404", "NOT_FOUND", "Link does not exist or belongs to another account."],
  ["409", "ALIAS_TAKEN", "Requested custom alias is already in use."],
  ["429", "RATE_LIMITED", "Per-key rate limit exceeded; honor the Retry-After header."],
];

function buildSnippet(
  lang: CodeLang,
  baseUrl: string,
  ep: EndpointDoc,
): string {
  const fullUrl = `${baseUrl}${ep.path}`;
  const bodyJson = ep.sampleBody ? JSON.stringify(ep.sampleBody, null, 2) : null;

  if (lang === "curl") {
    const lines = [
      `curl -X ${ep.method} "${fullUrl}" \\`,
      `  -H "Authorization: Bearer sjr_live_YOUR_API_KEY"`,
    ];
    if (bodyJson) {
      lines[lines.length - 1] += " \\";
      lines.push(`  -H "Content-Type: application/json" \\`);
      lines.push(`  -d '${JSON.stringify(ep.sampleBody)}'`);
    }
    return lines.join("\n");
  }

  if (lang === "javascript") {
    return `const response = await fetch("${fullUrl}", {
  method: "${ep.method}",
  headers: {
    "Authorization": "Bearer sjr_live_YOUR_API_KEY",${
      bodyJson ? '\n    "Content-Type": "application/json",' : ""
    }
  },${bodyJson ? `\n  body: JSON.stringify(${bodyJson}),` : ""}
});

const data = await response.json();
console.log(data);`;
  }

  if (lang === "python") {
    return `import requests

response = requests.request(
    "${ep.method}",
    "${fullUrl}",
    headers={
        "Authorization": "Bearer sjr_live_YOUR_API_KEY",${
          bodyJson ? '\n        "Content-Type": "application/json",' : ""
        }
    },${bodyJson ? `\n    json=${bodyJson},` : ""}
)
print(response.status_code, response.json())`;
  }

  // PHP
  return `<?php
$ch = curl_init("${fullUrl}");
curl_setopt_array($ch, [
  CURLOPT_CUSTOMREQUEST => "${ep.method}",
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => [
    "Authorization: Bearer sjr_live_YOUR_API_KEY",${
      bodyJson ? '\n    "Content-Type: application/json",' : ""
    }
  ],${bodyJson ? `\n  CURLOPT_POSTFIELDS => '${JSON.stringify(ep.sampleBody)}',` : ""}
]);
$result = curl_exec($ch);
echo $result;`;
}

export function ApiDocsView({ initialBaseUrl }: { initialBaseUrl: string }) {
  const [baseUrl, setBaseUrl] = useState(initialBaseUrl.replace(/\/+$/, ""));
  const [selectedId, setSelectedId] = useState(ENDPOINTS[0]!.id);
  const [lang, setLang] = useState<CodeLang>("curl");
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  // Try-it panel state (never auto-fills a secret key!)
  const [userKeys, setUserKeys] = useState<UserKeyMeta[]>([]);
  const [selectedKeyRef, setSelectedKeyRef] = useState("");
  const [tryApiKey, setTryApiKey] = useState("");
  const [tryPath, setTryPath] = useState(ENDPOINTS[0]!.path);
  const [tryBody, setTryBody] = useState(
    ENDPOINTS[0]!.sampleBody
      ? JSON.stringify(ENDPOINTS[0]!.sampleBody, null, 2)
      : "",
  );
  const [tryLoading, setTryLoading] = useState(false);
  const [tryOutput, setTryOutput] = useState<{
    status: number;
    headers: Record<string, string>;
    body: string;
  } | null>(null);

  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      if (window.location.origin) {
        setBaseUrl(window.location.origin);
      }
    });
    // Load signed-in user's key metadata (prefixes/names only, never secret keys)
    fetch("/api/v1/keys")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { items?: UserKeyMeta[] } | null) => {
        if (data?.items) {
          setUserKeys(data.items.filter((k) => !k.revokedAt));
        }
      })
      .catch(() => {});
    return () => window.cancelAnimationFrame(id);
  }, []);

  const currentEndpoint =
    ENDPOINTS.find((e) => e.id === selectedId) ?? ENDPOINTS[0]!;
  const snippet = buildSnippet(lang, baseUrl, currentEndpoint);

  function selectEndpoint(ep: EndpointDoc) {
    setSelectedId(ep.id);
    setTryPath(ep.path);
    setTryBody(ep.sampleBody ? JSON.stringify(ep.sampleBody, null, 2) : "");
    setTryOutput(null);
  }

  async function copyCode() {
    await navigator.clipboard.writeText(snippet);
    setCopiedSnippet(true);
    window.setTimeout(() => setCopiedSnippet(false), 1600);
  }

  async function runTryIt(e: React.FormEvent) {
    e.preventDefault();
    if (!tryApiKey.trim()) return;
    setTryLoading(true);
    setTryOutput(null);
    try {
      const targetPath = tryPath.startsWith("/") ? tryPath : `/${tryPath}`;
      const headers: Record<string, string> = {
        Authorization: `Bearer ${tryApiKey.trim()}`,
      };
      const init: RequestInit = {
        method: currentEndpoint.method,
        headers,
      };
      if (
        (currentEndpoint.method === "POST" ||
          currentEndpoint.method === "PATCH") &&
        tryBody.trim()
      ) {
        headers["Content-Type"] = "application/json";
        init.body = tryBody;
      }
      const res = await fetch(`${baseUrl}${targetPath}`, init);
      const text = await res.text();
      let formatted = text;
      try {
        formatted = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // Keep plain text
      }
      const pickedHeaders: Record<string, string> = {};
      for (const h of [
        "x-ratelimit-limit",
        "x-ratelimit-remaining",
        "x-ratelimit-reset",
        "retry-after",
        "idempotent-replayed",
      ]) {
        const val = res.headers.get(h);
        if (val) pickedHeaders[h] = val;
      }
      setTryOutput({
        status: res.status,
        headers: pickedHeaders,
        body: formatted,
      });
    } catch (err) {
      setTryOutput({
        status: 0,
        headers: {},
        body: err instanceof Error ? err.message : "Network error",
      });
    } finally {
      setTryLoading(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-10 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-border pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Badge
            variant="outline"
            className="rounded-full border-primary/30 bg-primary/10 px-3 py-0.5 font-mono text-xs text-primary"
          >
            OpenAPI 3.1 · REST API v1
          </Badge>
          <h1
            className="mt-3 font-bold tracking-tight text-foreground"
            style={{ fontSize: "clamp(1.75rem, 4vw, 2.5rem)" }}
          >
            SJr Short API Reference
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Create, manage, and measure short links programmatically with scoped
            Bearer API keys, idempotent retries, and HMAC-signed webhooks.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <a
            href="/api/v1/openapi.json"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center gap-1.5 rounded-[8px] border border-border bg-card px-3.5 text-xs font-medium text-foreground hover:bg-muted"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            openapi.json
          </a>
          <Link
            href="/dashboard/developers"
            className="inline-flex h-10 items-center gap-1.5 rounded-[8px] bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
          >
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            Manage API Keys
          </Link>
        </div>
      </div>

      {/* Main 2-column layout */}
      <div className="mt-8 grid gap-8 lg:grid-cols-[240px_minmax(0,1fr)]">
        {/* Left Navigation */}
        <aside aria-label="API endpoints" className="space-y-6">
          <div>
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Endpoints
            </p>
            <nav className="mt-2 space-y-1">
              {ENDPOINTS.map((ep) => (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => selectEndpoint(ep)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-xs font-medium transition-colors",
                    selectedId === ep.id
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "w-12 shrink-0 font-mono text-[10px] font-bold",
                      ep.method === "GET"
                        ? "text-emerald-700 dark:text-emerald-400"
                        : ep.method === "POST"
                          ? "text-primary"
                          : ep.method === "PATCH"
                            ? "text-amber-700 dark:text-amber-400"
                            : "text-red-700 dark:text-red-400",
                    )}
                  >
                    {ep.method}
                  </span>
                  <span className="truncate">{ep.title}</span>
                </button>
              ))}
            </nav>
          </div>

          <div>
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Guides
            </p>
            <ul className="mt-2 space-y-1 text-xs">
              <li>
                <a
                  href="#authentication"
                  className="block rounded-[6px] px-2.5 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  Authentication &amp; Scopes
                </a>
              </li>
              <li>
                <a
                  href="#rate-limits"
                  className="block rounded-[6px] px-2.5 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  Rate Limits &amp; Idempotency
                </a>
              </li>
              <li>
                <a
                  href="#webhooks-signing"
                  className="block rounded-[6px] px-2.5 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  Webhook Signatures
                </a>
              </li>
              <li>
                <a
                  href="#error-codes"
                  className="block rounded-[6px] px-2.5 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  Error Codes
                </a>
              </li>
              <li>
                <a
                  href="#changelog"
                  className="block rounded-[6px] px-2.5 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  Changelog
                </a>
              </li>
            </ul>
          </div>
        </aside>

        {/* Right Panels */}
        <div className="min-w-0 space-y-8">
          {/* Active Endpoint Request + Response Panel */}
          <section className="rounded-[12px] border border-border bg-card p-5 shadow-2xs sm:p-6">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="font-mono text-xs">{currentEndpoint.method}</Badge>
              <code className="break-all font-mono text-sm font-semibold text-foreground">
                {currentEndpoint.path}
              </code>
              <Badge variant="outline" className="ml-auto font-mono text-[11px]">
                scope: {currentEndpoint.scope}
              </Badge>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              {currentEndpoint.description}
            </p>

            {/* Language Tabs */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-[8px] border border-border bg-background p-1">
                {(
                  [
                    ["curl", "cURL"],
                    ["javascript", "JavaScript"],
                    ["python", "Python"],
                    ["php", "PHP"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setLang(id)}
                    className={cn(
                      "rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors",
                      lang === id
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void copyCode()}
                className="h-8 gap-1.5 rounded-[8px] text-xs"
              >
                {copiedSnippet ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-success" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </>
                )}
              </Button>
            </div>

            <pre className="mt-3 max-w-full overflow-x-auto rounded-[8px] border border-border bg-background p-4 font-mono text-xs leading-relaxed text-foreground">
              <code>{snippet}</code>
            </pre>

            <div className="mt-4">
              <p className="text-xs font-semibold text-muted-foreground uppercase">
                Example Response (JSON)
              </p>
              <pre className="mt-2 max-w-full overflow-x-auto rounded-[8px] border border-border bg-background p-4 font-mono text-xs leading-relaxed text-foreground">
                <code>{JSON.stringify(currentEndpoint.sampleResponse, null, 2)}</code>
              </pre>
            </div>
          </section>

          {/* Interactive Try-It Panel */}
          <section className="rounded-[12px] border border-border bg-card p-5 shadow-2xs sm:p-6">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-primary" aria-hidden="true" />
              <h2 className="text-base font-semibold text-foreground">
                Try it live
              </h2>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Execute this endpoint against your account. For security, SJr Short
              never stores or auto-fills your plaintext API key.
            </p>

            <form onSubmit={runTryIt} className="mt-4 space-y-3">
              {userKeys.length > 0 ? (
                <div>
                  <Label htmlFor="try-key-picker" className="text-xs">
                    Your active keys (reference picker — paste full secret below)
                  </Label>
                  <select
                    id="try-key-picker"
                    value={selectedKeyRef}
                    onChange={(e) => setSelectedKeyRef(e.target.value)}
                    className="mt-1 h-9 w-full rounded-[8px] border border-input bg-background px-3 font-mono text-xs"
                  >
                    <option value="">Select a key reference…</option>
                    {userKeys.map((k) => (
                      <option key={k.id} value={k.prefix}>
                        {k.name} ({k.prefix}… · {k.scopes.join(", ")})
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="try-api-key" className="text-xs">
                    API Key (Bearer token)
                  </Label>
                  <Input
                    id="try-api-key"
                    type="password"
                    autoComplete="off"
                    value={tryApiKey}
                    onChange={(e) => setTryApiKey(e.target.value)}
                    placeholder="sjr_live_…"
                    className="mt-1 h-9 font-mono text-xs"
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="try-path" className="text-xs">
                    Endpoint path
                  </Label>
                  <Input
                    id="try-path"
                    value={tryPath}
                    onChange={(e) => setTryPath(e.target.value)}
                    className="mt-1 h-9 font-mono text-xs"
                    required
                  />
                </div>
              </div>

              {currentEndpoint.method === "POST" ||
              currentEndpoint.method === "PATCH" ? (
                <div>
                  <Label htmlFor="try-body" className="text-xs">
                    JSON Request Body
                  </Label>
                  <Textarea
                    id="try-body"
                    rows={4}
                    value={tryBody}
                    onChange={(e) => setTryBody(e.target.value)}
                    className="mt-1 font-mono text-xs"
                  />
                </div>
              ) : null}

              <Button
                type="submit"
                disabled={tryLoading || !tryApiKey.trim()}
                className="h-10 gap-1.5 rounded-[8px] bg-primary text-xs text-primary-foreground hover:bg-primary-hover"
              >
                {tryLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                <span>Send {currentEndpoint.method} request</span>
              </Button>
            </form>

            {tryOutput ? (
              <div className="mt-4 space-y-2 rounded-[8px] border border-border bg-background p-4">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge
                    variant={
                      tryOutput.status >= 200 && tryOutput.status < 300
                        ? "default"
                        : "destructive"
                    }
                    className="font-mono"
                  >
                    HTTP {tryOutput.status}
                  </Badge>
                  {Object.entries(tryOutput.headers).map(([k, v]) => (
                    <span
                      key={k}
                      className="font-mono text-[11px] text-muted-foreground"
                    >
                      {k}: {v}
                    </span>
                  ))}
                </div>
                <pre className="max-h-72 overflow-auto font-mono text-xs text-foreground">
                  <code>{tryOutput.body}</code>
                </pre>
              </div>
            ) : null}
          </section>

          {/* Guides */}
          <section
            id="authentication"
            className="rounded-[12px] border border-border bg-card p-5 shadow-2xs"
          >
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
              <h2 className="text-base font-semibold">
                Authentication &amp; Scopes
              </h2>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              Pass your API key in the <code className="font-mono">Authorization</code>{" "}
              header as <code className="font-mono">Bearer sjr_live_...</code>.
              Keys are hashed with SHA-256 and a server pepper; the full key is
              displayed once at creation.
            </p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
              <li>
                <code className="font-mono text-foreground">links:read</code> —
                List and fetch your short links.
              </li>
              <li>
                <code className="font-mono text-foreground">links:write</code> —
                Create, bulk-create, update, and delete short links.
              </li>
              <li>
                <code className="font-mono text-foreground">stats:read</code> —
                Read link-level and account overview analytics.
              </li>
            </ul>
          </section>

          <section
            id="rate-limits"
            className="rounded-[12px] border border-border bg-card p-5 shadow-2xs"
          >
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
              <h2 className="text-base font-semibold">
                Rate Limits, CORS &amp; Idempotency
              </h2>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              Each API key allows{" "}
              <strong>{API_KEY_CONFIG.rateLimitPerMinute} requests/minute</strong>{" "}
              and{" "}
              <strong>
                {API_KEY_CONFIG.rateLimitPerDay.toLocaleString()} requests/day
              </strong>
              . Every response includes{" "}
              <code className="font-mono">X-RateLimit-Limit</code>,{" "}
              <code className="font-mono">X-RateLimit-Remaining</code>, and{" "}
              <code className="font-mono">X-RateLimit-Reset</code>. Include an{" "}
              <code className="font-mono">Idempotency-Key</code> header on{" "}
              <code className="font-mono">POST</code> create calls to safely retry
              for 24 hours.
            </p>
          </section>

          <section
            id="webhooks-signing"
            className="rounded-[12px] border border-border bg-card p-5 shadow-2xs"
          >
            <div className="flex items-center gap-2">
              <Code2 className="h-4 w-4 text-primary" aria-hidden="true" />
              <h2 className="text-base font-semibold">
                Verifying Webhook Signatures
              </h2>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              Every webhook POST includes{" "}
              <code className="font-mono">
                X-SJR-Signature: t=&lt;unix_ts&gt;,v1=&lt;hmac_sha256_hex&gt;
              </code>{" "}
              computed over <code className="font-mono">&quot;&#36;&#123;t&#125;.&#36;&#123;rawBody&#125;&quot;</code>{" "}
              using your webhook signing secret.
            </p>
            <pre className="mt-3 max-w-full overflow-x-auto rounded-[8px] border border-border bg-background p-4 font-mono text-xs text-foreground">
              <code>{`import crypto from "node:crypto";

const sig = req.headers["x-sjr-signature"]; // t=...,v1=...
const parts = Object.fromEntries(sig.split(",").map((p) => p.split("=")));
const expected = crypto
  .createHmac("sha256", process.env.WEBHOOK_SECRET)
  .update(\`\${parts.t}.\${rawBody}\`)
  .digest("hex");
const valid = crypto.timingSafeEqual(Buffer.from(parts.v1), Buffer.from(expected));`}</code>
            </pre>
          </section>

          <section
            id="error-codes"
            className="rounded-[12px] border border-border bg-card p-5 shadow-2xs"
          >
            <h2 className="text-base font-semibold">Error Codes</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-muted-foreground uppercase">
                  <tr>
                    <th className="py-2 pr-4">HTTP</th>
                    <th className="py-2 pr-4">Code</th>
                    <th className="py-2">Meaning</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {ERROR_CODES.map(([status, code, meaning]) => (
                    <tr key={code}>
                      <td className="py-2 pr-4 font-mono font-semibold">
                        {status}
                      </td>
                      <td className="py-2 pr-4 font-mono text-primary">{code}</td>
                      <td className="py-2 text-muted-foreground">{meaning}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section
            id="changelog"
            className="rounded-[12px] border border-border bg-card p-5 shadow-2xs"
          >
            <h2 className="text-base font-semibold">Changelog</h2>
            <div className="mt-3 text-xs text-muted-foreground">
              <p className="font-mono font-semibold text-foreground">
                v1.0.0 — Initial Public REST API
              </p>
              <p className="mt-1">
                Scoped API keys, cursor-paginated link endpoints, bulk-create (up
                to 100 URLs), idempotency keys, analytics endpoints, OpenAPI 3.1
                spec, and HMAC-signed webhooks with exponential retries.
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

