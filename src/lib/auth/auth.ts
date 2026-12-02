import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { eq } from "drizzle-orm";
import NextAuth from "next-auth";
import { accounts, db, getDb, users, verificationTokens } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { authConfig } from "./auth.config";
import {
  evaluateSignInEligibility,
  normalizeEmail,
  resolveRoleForEmail,
} from "./policy";

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  secret: serverEnv.AUTH_SECRET,
  adapter: DrizzleAdapter(getDb(), {
    usersTable: users,
    accountsTable: accounts,
    verificationTokensTable: verificationTokens,
  }),
  callbacks: {
    ...authConfig.callbacks,
    async signIn({ user, profile }) {
      const email = normalizeEmail(user.email ?? profile?.email);
      if (!email) {
        return "/signin?error=AccessDenied";
      }

      const existingRows = await db
        .select({
          id: users.id,
          role: users.role,
          status: users.status,
          deletedAt: users.deletedAt,
        })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      const existing = existingRows[0] ?? null;
      const eligibility = evaluateSignInEligibility(existing);
      if (!eligibility.allowed) {
        return eligibility.redirectPath;
      }

      const desiredRole = resolveRoleForEmail(email, serverEnv.ADMIN_EMAILS);
      user.role = desiredRole;

      // Re-evaluate and sync role in Postgres on each sign-in for existing users.
      if (existing && existing.role !== desiredRole) {
        await db
          .update(users)
          .set({ role: desiredRole })
          .where(eq(users.id, existing.id));
      }

      return true;
    },
    async jwt({ token, user }) {
      if (user) {
        const desiredRole = resolveRoleForEmail(
          user.email ?? token.email,
          serverEnv.ADMIN_EMAILS,
        );
        token.id = user.id ?? token.sub;
        token.role = desiredRole;
        if (user.email) {
          token.email = user.email;
        }
        if (user.name !== undefined) {
          token.name = user.name;
        }
        if (user.image !== undefined) {
          token.picture = user.image;
        }
      }
      return token;
    },
  },
  events: {
    async createUser({ user }) {
      if (!user.id || !user.email) return;
      const desiredRole = resolveRoleForEmail(
        user.email,
        serverEnv.ADMIN_EMAILS,
      );
      if (desiredRole === "admin") {
        await db
          .update(users)
          .set({ role: "admin" })
          .where(eq(users.id, user.id));
      }
    },
  },
});

