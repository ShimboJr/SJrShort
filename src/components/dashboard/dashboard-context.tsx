"use client";

import { createContext, useContext } from "react";
import type { AuthenticatedUser } from "@/lib/auth/guards";
import type { DashboardLinkDto } from "@/lib/links/manage";

export interface DashboardContextValue {
  user: AuthenticatedUser;
  baseUrl: string;
  globalSearch: string;
  setGlobalSearch: (value: string) => void;
  focusSearch: () => void;
  openCreateSheet: () => void;
  openEditSheet: (link: DashboardLinkDto) => void;
  openQrStudio: (link: DashboardLinkDto) => void;
  openCommandPalette: () => void;
}

export const DashboardContext = createContext<DashboardContextValue | null>(
  null,
);

export function useDashboard(): DashboardContextValue {
  const ctx = useContext(DashboardContext);
  if (!ctx) {
    throw new Error("useDashboard must be used within DashboardShell.");
  }
  return ctx;
}

