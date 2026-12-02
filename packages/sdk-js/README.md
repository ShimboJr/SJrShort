# `@sjr-short/sdk`

Zero-dependency TypeScript client for the **SJR Short Public REST API (v1)**, built on standard `fetch`.

> **Note:** This package is a local workspace SDK stub (`"private": true`) and is not published to npm.

## Quick start

```ts
import { createClient, SjrApiError } from "./packages/sdk-js/src/index";

const sjr = createClient({
  apiKey: process.env.SJR_API_KEY!, // sjr_live_...
  baseUrl: process.env.SJR_BASE_URL!, // e.g. https://sjrshort.com
});

// Create a short link (idempotent)
const link = await sjr.links.create(
  {
    url: "https://example.com/pricing",
    alias: "pricing-2026",
    title: "Pricing Page",
    tags: ["marketing"],
  },
  { idempotencyKey: "pricing-2026-launch" },
);

console.log(link.short_url);

// List links with cursor pagination
const page = await sjr.links.list({ limit: 25, status: "active" });
console.log(page.data.length, page.next_cursor);

// Fetch link details & analytics
const details = await sjr.links.get(link.code);
const stats = await sjr.stats.get(link.code, "7d");
const overview = await sjr.stats.overview("30d");

// Bulk create (up to 100 URLs, partial success report)
const batch = await sjr.links.bulkCreate([
  { url: "https://example.com/a", title: "Page A" },
  { url: "https://example.com/b", title: "Page B" },
]);

// Update or delete a link
await sjr.links.update(link.code, { title: "Updated Pricing", status: "active" });
await sjr.links.delete(link.code);
```

## Error handling & rate limits

Every non-2xx response throws `SjrApiError` with:

- `error.status` — HTTP status code (`400`, `401`, `403`, `404`, `409`, `429`, ...)
- `error.code` — Stable machine-readable error code (e.g. `INSUFFICIENT_SCOPE`, `RATE_LIMITED`, `ALIAS_TAKEN`)
- `error.rateLimit` — Parsed `{ limit, remaining, reset }` from `X-RateLimit-*` response headers

```ts
try {
  await sjr.links.create({ url: "https://example.com" });
} catch (err) {
  if (err instanceof SjrApiError && err.status === 429) {
    console.error("Rate limited. Resets at epoch:", err.rateLimit.reset);
  }
}
```

