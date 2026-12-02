import type { NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";

/**
 * Edge-safe Auth.js v5 base configuration (NO database adapter).
 * Imported by `src/proxy.ts` so route protection runs with zero DB imports.
 */
export const authConfig: NextAuthConfig = {
  trustHost: true,
  session: {
    strategy: "jwt",
  },
  pages: {
    signIn: "/signin",
    error: "/signin",
  },
  providers: [
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        if (user.id) {
          token.id = user.id;
        }
        token.role = user.role === "admin" ? "admin" : "user";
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
    session({ session, token }) {
      if (session.user) {
        session.user.id = String(token.id ?? token.sub ?? "");
        session.user.email = String(token.email ?? session.user.email ?? "");
        session.user.name =
          typeof token.name === "string" ? token.name : null;
        session.user.image =
          typeof token.picture === "string" ? token.picture : null;
        session.user.role = token.role === "admin" ? "admin" : "user";
      }
      return session;
    },
  },
};

