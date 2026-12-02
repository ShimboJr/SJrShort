import { auth } from "./auth";

export type Actor =
  | {
      type: "anonymous";
    }
  | {
      type: "user";
      userId: string;
      email: string;
      role: "user" | "admin";
    };

/**
 * Resolves the caller identity from the Auth.js v5 session.
 * Signed-in callers receive higher rate limits, custom alias privileges,
 * and automatic `owner_id` assignment on newly created links.
 */
export async function getActor(_request: Request): Promise<Actor> {
  void _request;
  const session = await auth();
  if (session?.user?.id) {
    return {
      type: "user",
      userId: session.user.id,
      email: session.user.email,
      role: session.user.role === "admin" ? "admin" : "user",
    };
  }
  return { type: "anonymous" };
}
