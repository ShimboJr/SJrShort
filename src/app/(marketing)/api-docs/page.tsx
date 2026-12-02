import type { Metadata } from "next";
import { ApiDocsView } from "@/components/docs/api-docs-view";
import { serverEnv } from "@/lib/env";

export const metadata: Metadata = {
  title: "API Reference — SJR Short",
  description:
    "Interactive REST API v1 documentation, OpenAPI 3.1 specification, code examples, and webhook verification guide for SJR Short.",
  alternates: { canonical: "/api-docs" },
};

export default function ApiDocsPage() {
  return <ApiDocsView initialBaseUrl={serverEnv.BASE_URL} />;
}
