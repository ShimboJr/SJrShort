import { notFound, redirect } from "next/navigation";
import { auth } from "./auth";
import type { UserRole } from "./policy";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  role: UserRole;
}

export class AuthGuardError extends Error {
  readonly code: "UNAUTHORIZED" | "NOT_FOUND";
  readonly httpStatus: 401 | 404;

  constructor(code: "UNAUTHORIZED" | "NOT_FOUND", message: string, httpStatus: 401 | 404) {
    super(message);
    this.name = "AuthGuardError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

/**
 * Route-handler / server helper returning the signed-in user or throwing a
 * 401 `AuthGuardError`.
 */
export async function requireUser(): Promise<AuthenticatedUser> {
  const session = await auth();
  if (!session?.user?.id) {
    throw new AuthGuardError(
      "UNAUTHORIZED",
      "You must be signed in to perform this action.",
      401,
    );
  }

  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name ?? null,
    image: session.user.image ?? null,
    role: session.user.role === "admin" ? "admin" : "user",
  };
}

/**
 * Route-handler / server helper returning the signed-in admin user or throwing
 * a 404 `AuthGuardError` (hides admin routes instead of returning 403).
 */
export async function requireAdmin(): Promise<AuthenticatedUser> {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "admin") {
    throw new AuthGuardError("NOT_FOUND", "Not found.", 404);
  }

  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name ?? null,
    image: session.user.image ?? null,
    role: "admin",
  };
}

/**
 * Server Component helper that redirects unauthenticated visitors to `/signin`
 * while preserving `callbackUrl`.
 */
export async function requireUserPage(
  callbackUrl: string = "/dashboard",
): Promise<AuthenticatedUser> {
  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/signin?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  }

  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name ?? null,
    image: session.user.image ?? null,
    role: session.user.role === "admin" ? "admin" : "user",
  };
}

/**
 * Server Component helper that returns 404 for non-admins (and unauthenticated
 * visitors) so `/admin/**` stays hidden.
 */
export async function requireAdminPage(): Promise<AuthenticatedUser> {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "admin") {
    notFound();
  }

  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name ?? null,
    image: session.user.image ?? null,
    role: "admin",
  };
}

