import { serverEnv } from "@/lib/env";

export const runtime = "nodejs";

export async function GET() {
  const contactEmail =
    serverEnv.SECURITY_CONTACT_EMAIL ?? "security@sjrshort.com";
  const baseUrl = serverEnv.BASE_URL.replace(/\/+$/, "");
  const expires = new Date(
    Date.now() + 365 * 24 * 60 * 60 * 1000,
  ).toISOString();

  const body = [
    `Contact: mailto:${contactEmail}`,
    `Expires: ${expires}`,
    `Canonical: ${baseUrl}/.well-known/security.txt`,
    `Policy: ${baseUrl}/acceptable-use`,
    "Preferred-Languages: en",
    "",
  ].join("\n");

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
}

