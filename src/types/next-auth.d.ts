import type { DefaultSession } from "next-auth";

export type AppUserRole = "user" | "admin";
export type AppUserStatus = "active" | "suspended";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      email: string;
      name: string | null;
      image: string | null;
      role: AppUserRole;
    } & DefaultSession["user"];
  }

  interface User {
    role?: AppUserRole;
    status?: AppUserStatus;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id?: string;
    role?: AppUserRole;
  }
}

