import { z } from "zod";
import { API_KEY_CONFIG, API_KEY_SCOPES, WEBHOOK_EVENTS } from "@/lib/config";

// ============================================================================
// Canonical Public REST API v1 Zod Schemas (single source of truth for OpenAPI)
// ============================================================================

export const PublicLinkSchema = z.object({
  id: z.number().int().positive(),
  code: z.string().min(3).max(32),
  short_url: z.string().url(),
  long_url: z.string().url(),
  title: z.string().nullable(),
  status: z.enum(["active", "disabled", "blocked", "expired", "archived"]),
  tags: z.array(z.string()),
  created_at: z.string(),
  expires_at: z.string().nullable(),
  click_count: z.number().int().nonnegative(),
});

export const CreateLinkRequestSchema = z.object({
  url: z.string().url().max(2048),
  alias: z.string().min(3).max(32).optional(),
  title: z.string().max(200).optional(),
  tags: z.array(z.string().max(64)).max(20).optional(),
  expires_at: z.string().optional(),
  max_clicks: z.number().int().positive().max(100_000_000).optional(),
});

export const UpdateLinkRequestSchema = z.object({
  url: z.string().url().max(2048).optional(),
  title: z.string().max(200).nullable().optional(),
  status: z.enum(["active", "disabled", "archived"]).optional(),
  alias: z.string().min(3).max(32).optional(),
  tags: z.array(z.string().max(64)).max(20).optional(),
});

export const LinkListResponseSchema = z.object({
  data: z.array(PublicLinkSchema),
  next_cursor: z.string().nullable(),
});

export const BulkCreateRequestSchema = z.object({
  items: z
    .array(CreateLinkRequestSchema)
    .min(1)
    .max(API_KEY_CONFIG.bulkCreateMaxItems),
});

export const BulkCreateResponseSchema = z.object({
  data: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      link: PublicLinkSchema,
    }),
  ),
  errors: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      url: z.string(),
      code: z.string(),
      message: z.string(),
    }),
  ),
  summary: z.object({
    total: z.number().int().nonnegative(),
    succeeded: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
  }),
});

export const ErrorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export const CreateApiKeyRequestSchema = z.object({
  name: z.string().min(1).max(80),
  scopes: z.array(z.enum(API_KEY_SCOPES)).min(1),
});

export const CreateWebhookRequestSchema = z.object({
  url: z.string().url(),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1),
});

function toOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const jsonSchema = z.toJSONSchema(schema, {
    target: "draft-2020-12",
  }) as Record<string, unknown>;
  // Remove top-level `$schema` meta key for clean OpenAPI 3.1 component embedding
  const cleaned = { ...jsonSchema };
  delete cleaned.$schema;
  return cleaned;
}

const RATE_LIMIT_HEADERS_SPEC = {
  "X-RateLimit-Limit": {
    description: "Maximum requests allowed in the active window.",
    schema: { type: "integer" },
  },
  "X-RateLimit-Remaining": {
    description: "Remaining requests in the active window.",
    schema: { type: "integer" },
  },
  "X-RateLimit-Reset": {
    description: "Unix epoch timestamp (seconds) when the window resets.",
    schema: { type: "integer" },
  },
};

/**
 * Generates a valid OpenAPI 3.1.0 specification directly from Zod schemas.
 */
export function buildOpenApiSpec(baseUrl: string): Record<string, unknown> {
  const cleanBase = baseUrl.replace(/\/+$/, "");

  return {
    openapi: "3.1.0",
    info: {
      title: "SJr Short Public REST API",
      version: "1.0.0",
      description:
        "Programmatic URL shortening, link management, click analytics, and signed webhook deliveries for SJr Short.",
    },
    servers: [
      {
        url: cleanBase,
        description: "Active SJr Short deployment",
      },
    ],
    security: [{ BearerAuth: [] }],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "sjr_live_<32-char-base62>",
          description:
            "Scoped API key generated in Dashboard -> Developers. Format: `Authorization: Bearer sjr_live_...`.",
        },
      },
      parameters: {
        IdempotencyKey: {
          name: "Idempotency-Key",
          in: "header",
          required: false,
          description:
            "Optional unique key (stored 24h in Redis) to safely retry create requests without creating duplicate links.",
          schema: { type: "string", maxLength: 128 },
        },
      },
      schemas: {
        Link: toOpenApiSchema(PublicLinkSchema),
        CreateLinkRequest: toOpenApiSchema(CreateLinkRequestSchema),
        UpdateLinkRequest: toOpenApiSchema(UpdateLinkRequestSchema),
        LinkListResponse: toOpenApiSchema(LinkListResponseSchema),
        BulkCreateRequest: toOpenApiSchema(BulkCreateRequestSchema),
        BulkCreateResponse: toOpenApiSchema(BulkCreateResponseSchema),
        CreateApiKeyRequest: toOpenApiSchema(CreateApiKeyRequestSchema),
        CreateWebhookRequest: toOpenApiSchema(CreateWebhookRequestSchema),
        ErrorResponse: toOpenApiSchema(ErrorResponseSchema),
      },
    },
    paths: {
      "/api/v1/links": {
        get: {
          operationId: "listLinks",
          summary: "List your short links",
          tags: ["Links"],
          description: "Requires `links:read` scope. Uses cursor pagination.",
          parameters: [
            { name: "query", in: "query", schema: { type: "string" } },
            {
              name: "status",
              in: "query",
              schema: {
                type: "string",
                enum: ["all", "active", "disabled", "blocked", "expired", "archived"],
              },
            },
            { name: "cursor", in: "query", schema: { type: "string" } },
            {
              name: "limit",
              in: "query",
              schema: { type: "integer", minimum: 1, maximum: 100, default: 25 },
            },
          ],
          responses: {
            "200": {
              description: "Paginated list of short links",
              headers: RATE_LIMIT_HEADERS_SPEC,
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/LinkListResponse" },
                },
              },
            },
            "401": {
              description: "Invalid or revoked API key",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/ErrorResponse" },
                },
              },
            },
            "403": {
              description: "Missing `links:read` scope",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/ErrorResponse" },
                },
              },
            },
            "429": {
              description: "Rate limit exceeded",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/ErrorResponse" },
                },
              },
            },
          },
        },
        post: {
          operationId: "createLink",
          summary: "Create a short link",
          tags: ["Links"],
          description:
            "Requires `links:write` scope for API key callers (no Turnstile required). Supports `Idempotency-Key` header (24h TTL).",
          parameters: [{ $ref: "#/components/parameters/IdempotencyKey" }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/CreateLinkRequest" },
              },
            },
          },
          responses: {
            "201": {
              description: "Short link created",
              headers: RATE_LIMIT_HEADERS_SPEC,
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/Link" },
                },
              },
            },
            "400": {
              description: "Validation or safety rejection (e.g. UNSAFE_URL, BLOCKED_DOMAIN)",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/ErrorResponse" },
                },
              },
            },
            "409": {
              description: "Custom alias already taken",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/ErrorResponse" },
                },
              },
            },
          },
        },
      },
      "/api/v1/links/bulk-create": {
        post: {
          operationId: "bulkCreateLinks",
          summary: "Bulk-create up to 100 short links",
          tags: ["Links"],
          description:
            "Requires `links:write` scope. Returns partial success details for valid and invalid items.",
          parameters: [{ $ref: "#/components/parameters/IdempotencyKey" }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/BulkCreateRequest" },
              },
            },
          },
          responses: {
            "201": {
              description: "All links created",
              headers: RATE_LIMIT_HEADERS_SPEC,
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/BulkCreateResponse" },
                },
              },
            },
            "200": {
              description: "Partial success report",
              headers: RATE_LIMIT_HEADERS_SPEC,
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/BulkCreateResponse" },
                },
              },
            },
          },
        },
      },
      "/api/v1/links/{code}": {
        get: {
          operationId: "getLink",
          summary: "Retrieve a single link by code or ID",
          tags: ["Links"],
          description: "Requires `links:read` scope.",
          parameters: [
            {
              name: "code",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          responses: {
            "200": {
              description: "Short link details",
              headers: RATE_LIMIT_HEADERS_SPEC,
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/Link" },
                },
              },
            },
            "404": {
              description: "Link not found",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/ErrorResponse" },
                },
              },
            },
          },
        },
        patch: {
          operationId: "updateLink",
          summary: "Update a link by code or ID",
          tags: ["Links"],
          description:
            "Requires `links:write` scope. Updates Postgres and propagates immediately to Redis.",
          parameters: [
            {
              name: "code",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/UpdateLinkRequest" },
              },
            },
          },
          responses: {
            "200": {
              description: "Updated link",
              headers: RATE_LIMIT_HEADERS_SPEC,
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/Link" },
                },
              },
            },
          },
        },
        delete: {
          operationId: "deleteLink",
          summary: "Delete a link by code or ID",
          tags: ["Links"],
          description: "Requires `links:write` scope. Purges Redis immediately.",
          parameters: [
            {
              name: "code",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          responses: {
            "200": {
              description: "Link deleted",
              headers: RATE_LIMIT_HEADERS_SPEC,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      deleted: { type: "boolean" },
                      code: { type: "string" },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/api/v1/links/{code}/stats": {
        get: {
          operationId: "getLinkStats",
          summary: "Get click analytics for a single link",
          tags: ["Analytics"],
          description: "Requires `stats:read` scope. Cached for 30s.",
          parameters: [
            {
              name: "code",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
            {
              name: "range",
              in: "query",
              schema: {
                type: "string",
                enum: ["24h", "7d", "30d", "90d", "custom"],
                default: "7d",
              },
            },
            { name: "tz", in: "query", schema: { type: "string", default: "UTC" } },
            {
              name: "includeBots",
              in: "query",
              schema: { type: "string", enum: ["0", "1"], default: "0" },
            },
          ],
          responses: {
            "200": {
              description: "Link analytics payload",
              headers: RATE_LIMIT_HEADERS_SPEC,
              content: { "application/json": { schema: { type: "object" } } },
            },
          },
        },
      },
      "/api/v1/stats/overview": {
        get: {
          operationId: "getOverviewStats",
          summary: "Get aggregated click analytics across all links",
          tags: ["Analytics"],
          description: "Requires `stats:read` scope.",
          parameters: [
            {
              name: "range",
              in: "query",
              schema: {
                type: "string",
                enum: ["24h", "7d", "30d", "90d", "custom"],
                default: "7d",
              },
            },
            { name: "tz", in: "query", schema: { type: "string", default: "UTC" } },
          ],
          responses: {
            "200": {
              description: "Aggregated overview stats",
              headers: RATE_LIMIT_HEADERS_SPEC,
              content: { "application/json": { schema: { type: "object" } } },
            },
          },
        },
      },
      "/api/v1/webhooks": {
        get: {
          operationId: "listWebhooks",
          summary: "List configured webhooks (session auth)",
          tags: ["Webhooks"],
          responses: {
            "200": {
              description: "Webhook endpoints and recent deliveries",
              content: { "application/json": { schema: { type: "object" } } },
            },
          },
        },
        post: {
          operationId: "createWebhook",
          summary: "Register an HTTPS webhook endpoint (session auth)",
          tags: ["Webhooks"],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/CreateWebhookRequest" },
              },
            },
          },
          responses: {
            "201": {
              description: "Webhook registered with one-time signing secret",
              content: { "application/json": { schema: { type: "object" } } },
            },
          },
        },
      },
    },
  };
}

