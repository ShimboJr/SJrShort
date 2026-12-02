import { after } from "next/server";
import { handleRedirectRequest } from "@/lib/redirect/handler";

export const runtime = "edge";

interface RouteContext {
  params: Promise<{ code: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  const { code } = await context.params;
  return handleRedirectRequest(request, code, {
    method: "GET",
    scheduleAfter: (task) => after(task),
  });
}

export async function HEAD(request: Request, context: RouteContext) {
  const { code } = await context.params;
  return handleRedirectRequest(request, code, {
    method: "HEAD",
  });
}

