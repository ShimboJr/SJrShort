export type UserRole = "user" | "admin";
export type UserStatus = "active" | "suspended";

/**
 * Normalizes an email address for case-insensitive matching.
 */
export function normalizeEmail(email: string | null | undefined): string {
  return (email ?? "").trim().toLowerCase();
}

/**
 * Returns true if `email` matches an entry in `adminEmails` (case-insensitive).
 */
export function isAdminEmail(
  email: string | null | undefined,
  adminEmails: readonly string[],
): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) {
    return false;
  }
  return adminEmails.some((entry) => normalizeEmail(entry) === normalized);
}

/**
 * Resolves the role to assign on sign-in based on `ADMIN_EMAILS`.
 */
export function resolveRoleForEmail(
  email: string | null | undefined,
  adminEmails: readonly string[],
): UserRole {
  return isAdminEmail(email, adminEmails) ? "admin" : "user";
}

export type SignInEligibility =
  | { allowed: true }
  | { allowed: false; redirectPath: string; reason: "suspended" | "deleted" };

/**
 * Checks whether an existing user record is allowed to sign in.
 * Suspended users are redirected to a friendly error state on `/signin`.
 */
export function evaluateSignInEligibility(
  existingUser: {
    status?: UserStatus | string | null;
    deletedAt?: Date | null;
  } | null,
): SignInEligibility {
  if (!existingUser) {
    return { allowed: true };
  }

  if (existingUser.status === "suspended") {
    return {
      allowed: false,
      redirectPath: "/signin?error=Suspended",
      reason: "suspended",
    };
  }

  if (existingUser.deletedAt) {
    return {
      allowed: false,
      redirectPath: "/signin?error=AccountDeleted",
      reason: "deleted",
    };
  }

  return { allowed: true };
}

/**
 * Sanitizes a post-login `callbackUrl` so only same-origin relative paths are
 * accepted (prevents open-redirect attacks).
 */
export function sanitizeCallbackUrl(
  raw: string | null | undefined,
  fallback: string = "/dashboard",
): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return fallback;
  }
  if (/^\/[\\]/.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

export interface RouteProtectionSession {
  user?: {
    id?: string;
    role?: UserRole;
  } | null;
}

export type RouteProtectionDecision =
  | { action: "allow" }
  | { action: "redirect"; location: string }
  | { action: "not_found" };

/**
 * Pure route-protection decision used by `src/proxy.ts` and unit tests:
 * - `/dashboard` & `/dashboard/**`: requires signed-in user; redirects to
 *   `/signin?callbackUrl=...` otherwise.
 * - `/admin` & `/admin/**`: requires `role === "admin"`; returns 404 for
 *   non-admins and unauthenticated requests to hide the route.
 * - All other paths: allow untouched.
 */
export function evaluateProtectedRoute(
  pathname: string,
  search: string,
  session: RouteProtectionSession | null,
): RouteProtectionDecision {
  const isDashboard =
    pathname === "/dashboard" || pathname.startsWith("/dashboard/");
  const isAdmin = pathname === "/admin" || pathname.startsWith("/admin/");

  if (isDashboard) {
    if (!session?.user?.id) {
      const callbackUrl = encodeURIComponent(`${pathname}${search}`);
      return {
        action: "redirect",
        location: `/signin?callbackUrl=${callbackUrl}`,
      };
    }
    return { action: "allow" };
  }

  if (isAdmin) {
    if (!session?.user?.id || session.user.role !== "admin") {
      return { action: "not_found" };
    }
    return { action: "allow" };
  }

  return { action: "allow" };
}

