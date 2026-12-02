"use server";

import { signIn, signOut } from "@/lib/auth/auth";
import { sanitizeCallbackUrl } from "@/lib/auth/policy";

export async function signInWithGoogleAction(formData: FormData) {
  const rawCallbackUrl = formData.get("callbackUrl");
  const redirectTo = sanitizeCallbackUrl(
    typeof rawCallbackUrl === "string" ? rawCallbackUrl : undefined,
    "/dashboard",
  );
  await signIn("google", { redirectTo });
}

export async function signOutAction() {
  await signOut({ redirectTo: "/" });
}

