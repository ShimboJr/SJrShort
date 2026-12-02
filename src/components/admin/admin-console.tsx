"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  Eye,
  FileWarning,
  Globe,
  Link2,
  Loader2,
  ScrollText,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { BrandMark } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { AdminOverviewData } from "@/lib/admin/service";
import type { AuthenticatedUser } from "@/lib/auth/guards";
import {
  RATE_LIMITS,
  RESERVED_CODES_LIST,
  SAFETY_CONFIG,
} from "@/lib/config";
import { PROTECTED_BRANDS, SUSPICIOUS_TLDS } from "@/lib/safety/lists";
import { cn } from "@/lib/utils";

type AdminTab =
  | "overview"
  | "reports"
  | "links"
  | "users"
  | "blocklist"
  | "audit"
  | "settings";

interface AdminReportRow {
  id: number;
  linkId: number;
  code: string;
  shortUrl: string;
  longUrl: string;
  linkStatus: string;
  safetyStatus: string;
  clickCount: number;
  ownerId: string | null;
  ownerEmail: string | null;
  ownerStatus: string | null;
  reason: string;
  details: string | null;
  reporterEmail: string | null;
  status: string;
  resolutionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
  openReportersOnLink: number;
}

interface AdminLinkRow {
  id: number;
  code: string;
  shortUrl: string;
  longUrl: string;
  title: string | null;
  status: string;
  safetyStatus: string;
  clickCount: number;
  ownerEmail: string | null;
  createdAt: string;
}

interface AdminUserRow {
  id: string;
  email: string;
  name: string | null;
  role: string;
  status: string;
  createdAt: string;
  linkCount: number;
}

interface AdminBlocklistsPayload {
  blocked: Array<{
    domain: string;
    reason: string;
    createdByEmail: string | null;
    createdAt: string;
  }>;
  allowed: Array<{
    domain: string;
    reason: string;
    createdByEmail: string | null;
    createdAt: string;
  }>;
  watched: Array<{
    domain: string;
    reason: string;
    hitCount: number;
    lastSeenAt: string;
  }>;
}

interface AdminAuditRow {
  id: number;
  actorId: string | null;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  meta: Record<string, unknown> | null;
  createdAt: string;
}

function StatusDot({ state }: { state: "ok" | "warn" | "error" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block h-2.5 w-2.5 shrink-0 rounded-full",
        state === "ok"
          ? "bg-success"
          : state === "warn"
            ? "bg-warning"
            : "bg-destructive",
      )}
    />
  );
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Never";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function AdminConsole({ admin }: { admin: AuthenticatedUser }) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<AdminTab>("overview");

  // Reports filters + drawer
  const [reportStatus, setReportStatus] = useState("open");
  const [reportReason, setReportReason] = useState("all");
  const [selectedReport, setSelectedReport] = useState<AdminReportRow | null>(
    null,
  );
  const [reportNote, setReportNote] = useState("");

  // Links filters
  const [linkSearch, setLinkSearch] = useState("");
  const [linkStatus, setLinkStatus] = useState("all");

  // Users filters
  const [userSearch, setUserSearch] = useState("");
  const [userStatus, setUserStatus] = useState("all");

  // Blocklist form
  const [blocklistSubTab, setBlocklistSubTab] = useState<
    "blocklist" | "allowlist" | "watchlist"
  >("blocklist");
  const [domainsInput, setDomainsInput] = useState("");
  const [domainReason, setDomainReason] = useState("");

  // Audit filters
  const [auditQuery, setAuditQuery] = useState("");
  const [auditTargetType, setAuditTargetType] = useState("all");

  const overviewQuery = useQuery({
    queryKey: ["admin-overview"],
    queryFn: async () => {
      const res = await fetch("/api/v1/admin/overview");
      if (!res.ok) throw new Error("Failed to load overview");
      return (await res.json()) as AdminOverviewData;
    },
    enabled: tab === "overview",
  });

  const reportsQuery = useQuery({
    queryKey: ["admin-reports", reportStatus, reportReason],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (reportStatus !== "all") params.set("status", reportStatus);
      if (reportReason !== "all") params.set("reason", reportReason);
      const res = await fetch(`/api/v1/admin/reports?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to load reports");
      return ((await res.json()) as { items: AdminReportRow[] }).items;
    },
    enabled: tab === "reports",
  });

  const linksQuery = useQuery({
    queryKey: ["admin-links", linkSearch, linkStatus],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (linkSearch.trim()) params.set("query", linkSearch.trim());
      if (linkStatus !== "all") params.set("status", linkStatus);
      const res = await fetch(`/api/v1/admin/links?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to load links");
      return ((await res.json()) as { items: AdminLinkRow[] }).items;
    },
    enabled: tab === "links",
  });

  const usersQuery = useQuery({
    queryKey: ["admin-users", userSearch, userStatus],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (userSearch.trim()) params.set("query", userSearch.trim());
      if (userStatus !== "all") params.set("status", userStatus);
      const res = await fetch(`/api/v1/admin/users?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to load users");
      return ((await res.json()) as { items: AdminUserRow[] }).items;
    },
    enabled: tab === "users",
  });

  const blocklistQuery = useQuery({
    queryKey: ["admin-blocklist"],
    queryFn: async () => {
      const res = await fetch("/api/v1/admin/blocklist");
      if (!res.ok) throw new Error("Failed to load blocklists");
      return (await res.json()) as AdminBlocklistsPayload;
    },
    enabled: tab === "blocklist",
  });

  const auditQueryHook = useQuery({
    queryKey: ["admin-audit", auditQuery, auditTargetType],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (auditQuery.trim()) params.set("query", auditQuery.trim());
      if (auditTargetType !== "all") params.set("targetType", auditTargetType);
      const res = await fetch(`/api/v1/admin/audit?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to load audit log");
      return ((await res.json()) as { items: AdminAuditRow[] }).items;
    },
    enabled: tab === "audit",
  });

  const reportActionMutation = useMutation({
    mutationFn: async (vars: {
      reportId: number;
      action: "block_link" | "block_domain" | "suspend_owner" | "dismiss";
      note: string;
    }) => {
      const res = await fetch(`/api/v1/admin/reports/${vars.reportId}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: vars.action, note: vars.note }),
      });
      const data = (await res.json()) as {
        summary?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new Error(data.error?.message ?? "Moderation action failed.");
      }
      return data;
    },
    onSuccess: (data) => {
      toast.success(data.summary ?? "Action completed");
      setSelectedReport(null);
      setReportNote("");
      void queryClient.invalidateQueries({ queryKey: ["admin-reports"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-audit"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const linkStatusMutation = useMutation({
    mutationFn: async (vars: {
      id: number;
      status: "active" | "disabled" | "blocked";
    }) => {
      const res = await fetch(`/api/v1/admin/links/${vars.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: vars.status }),
      });
      if (!res.ok) throw new Error("Failed to update link status.");
      return res.json();
    },
    onSuccess: () => {
      toast.success("Link status updated");
      void queryClient.invalidateQueries({ queryKey: ["admin-links"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-audit"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const linkDeleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await fetch(`/api/v1/admin/links/${id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to delete link.");
      return res.json();
    },
    onSuccess: () => {
      toast.success("Link deleted and cache purged");
      void queryClient.invalidateQueries({ queryKey: ["admin-links"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-audit"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const userStatusMutation = useMutation({
    mutationFn: async (vars: { id: string; status: "active" | "suspended" }) => {
      const res = await fetch(`/api/v1/admin/users/${vars.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: vars.status }),
      });
      const data = (await res.json()) as {
        disabledLinks?: number;
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new Error(data.error?.message ?? "Failed to update user.");
      }
      return data;
    },
    onSuccess: (data, vars) => {
      toast.success(
        vars.status === "suspended"
          ? `User suspended (${data.disabledLinks ?? 0} link(s) disabled)`
          : "User restored",
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-audit"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const addDomainMutation = useMutation({
    mutationFn: async (vars: {
      list: "blocklist" | "allowlist";
      domains: string;
      reason: string;
    }) => {
      const res = await fetch("/api/v1/admin/blocklist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(vars),
      });
      const data = (await res.json()) as {
        added?: number;
        affectedLinks?: number;
        skippedAllowlisted?: string[];
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new Error(data.error?.message ?? "Failed to save domain(s).");
      }
      return data;
    },
    onSuccess: (data, vars) => {
      if (vars.list === "allowlist") {
        toast.success(`Added ${data.added ?? 0} domain(s) to allowlist`);
      } else {
        const extra =
          data.skippedAllowlisted && data.skippedAllowlisted.length > 0
            ? ` (skipped allowlisted: ${data.skippedAllowlisted.join(", ")})`
            : "";
        toast.success(
          `Blocked ${data.added ?? 0} domain(s), disabled ${data.affectedLinks ?? 0} link(s)${extra}`,
        );
      }
      setDomainsInput("");
      setDomainReason("");
      void queryClient.invalidateQueries({ queryKey: ["admin-blocklist"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-audit"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const removeDomainMutation = useMutation({
    mutationFn: async (vars: {
      list: "blocklist" | "allowlist";
      domain: string;
    }) => {
      const res = await fetch("/api/v1/admin/blocklist", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(vars),
      });
      if (!res.ok) throw new Error("Failed to remove domain.");
      return res.json();
    },
    onSuccess: (_d, vars) => {
      toast.success(`Removed ${vars.domain}`);
      void queryClient.invalidateQueries({ queryKey: ["admin-blocklist"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-audit"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const navItems: Array<{
    id: AdminTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: "overview", label: "Overview", icon: Activity },
    { id: "reports", label: "Reports", icon: FileWarning },
    { id: "links", label: "Links", icon: Link2 },
    { id: "users", label: "Users", icon: Users },
    { id: "blocklist", label: "Blocklist", icon: Globe },
    { id: "audit", label: "Audit Log", icon: ScrollText },
    { id: "settings", label: "Settings", icon: Settings },
  ];

  function executeReportAction(
    action: "block_link" | "block_domain" | "suspend_owner" | "dismiss",
  ) {
    if (!selectedReport) return;
    if (reportNote.trim().length < 3) {
      toast.error("Please enter a moderation note (at least 3 characters).");
      return;
    }
    const labels: Record<typeof action, string> = {
      block_link: `Block link ${selectedReport.code}`,
      block_domain: `Block destination domain for ${selectedReport.code} and all matching links`,
      suspend_owner: `Suspend owner ${selectedReport.ownerEmail ?? ""} and disable all their links`,
      dismiss: `Dismiss report #${selectedReport.id}`,
    };
    if (!window.confirm(`Confirm: ${labels[action]}?`)) return;
    reportActionMutation.mutate({
      reportId: selectedReport.id,
      action,
      note: reportNote.trim(),
    });
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-sm text-foreground">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-border bg-card/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-[1200px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              href="/admin"
              className="flex min-w-0 items-center gap-2.5 rounded-[8px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <BrandMark size={30} className="drop-shadow-xs" />
              <span className="truncate text-base font-bold tracking-tight">
                SJr Short Admin
              </span>
            </Link>
            <Badge
              variant="outline"
              className="hidden border-primary/30 bg-primary/10 font-mono text-[11px] text-primary sm:inline-flex"
            >
              {admin.email}
            </Badge>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/dashboard"
              className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-muted"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Dashboard</span>
            </Link>
            <ThemeToggle />
            <SignOutButton />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1200px] flex-1 space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Navigation Pills */}
        <nav
          aria-label="Admin sections"
          className="flex flex-wrap gap-1.5 rounded-[12px] border border-border bg-card p-1.5"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`admin-tab-${item.id}`}
                onClick={() => setTab(item.id)}
                className={cn(
                  "inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* OVERVIEW TAB */}
        {tab === "overview" ? (
          <div className="space-y-6">
            {overviewQuery.isLoading ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {Array.from({ length: 8 }).map((_, i) => (
                  <Skeleton key={i} className="h-24 rounded-[12px]" />
                ))}
              </div>
            ) : overviewQuery.data ? (
              <>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-[12px] border border-border bg-card p-4">
                    <p className="text-xs text-muted-foreground">Links created</p>
                    <p className="mt-1 text-2xl font-bold tabular-nums">
                      {overviewQuery.data.kpis.linksToday.toLocaleString()}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Today · {overviewQuery.data.kpis.links7d.toLocaleString()} (7d)
                    </p>
                  </div>
                  <div className="rounded-[12px] border border-border bg-card p-4">
                    <p className="text-xs text-muted-foreground">Clicks</p>
                    <p className="mt-1 text-2xl font-bold tabular-nums">
                      {overviewQuery.data.kpis.clicksToday.toLocaleString()}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Today · {overviewQuery.data.kpis.clicks7d.toLocaleString()} (7d)
                    </p>
                  </div>
                  <div className="rounded-[12px] border border-border bg-card p-4">
                    <p className="text-xs text-muted-foreground">Open reports</p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-warning">
                      {overviewQuery.data.kpis.openReports.toLocaleString()}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Pending moderation
                    </p>
                  </div>
                  <div className="rounded-[12px] border border-border bg-card p-4">
                    <p className="text-xs text-muted-foreground">Blocked / Flagged</p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-destructive">
                      {overviewQuery.data.kpis.blockedLinks.toLocaleString()} /{" "}
                      {overviewQuery.data.kpis.flaggedLinks.toLocaleString()}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {overviewQuery.data.kpis.watchedDomains} watched domain(s)
                    </p>
                  </div>
                  <div className="rounded-[12px] border border-border bg-card p-4">
                    <p className="text-xs text-muted-foreground">New users (7d)</p>
                    <p className="mt-1 text-2xl font-bold tabular-nums">
                      {overviewQuery.data.kpis.newUsers7d.toLocaleString()}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {overviewQuery.data.kpis.totalUsers.toLocaleString()} total
                    </p>
                  </div>
                </div>

                {/* System Health */}
                <section className="rounded-[12px] border border-border bg-card p-5">
                  <h2 className="text-sm font-semibold">System Health</h2>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <div className="flex items-center justify-between rounded-[8px] border border-border bg-background p-3">
                      <div className="flex items-center gap-2">
                        <StatusDot state={overviewQuery.data.health.postgres.status} />
                        <span className="font-medium">PostgreSQL</span>
                      </div>
                      <span className="font-mono text-xs text-muted-foreground">
                        {overviewQuery.data.health.postgres.latencyMs} ms
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-[8px] border border-border bg-background p-3">
                      <div className="flex items-center gap-2">
                        <StatusDot state={overviewQuery.data.health.redis.status} />
                        <span className="font-medium">Upstash Redis</span>
                      </div>
                      <span className="font-mono text-xs text-muted-foreground">
                        {overviewQuery.data.health.redis.latencyMs} ms
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-[8px] border border-border bg-background p-3">
                      <div className="flex items-center gap-2">
                        <StatusDot
                          state={
                            overviewQuery.data.health.backpressure
                              ? "error"
                              : overviewQuery.data.health.streamLag > 10_000
                                ? "warn"
                                : "ok"
                          }
                        />
                        <span className="font-medium">Click stream lag</span>
                      </div>
                      <span className="font-mono text-xs text-muted-foreground">
                        {overviewQuery.data.health.streamLag.toLocaleString()}
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-[8px] border border-border bg-background p-3">
                      <div className="flex items-center gap-2">
                        <StatusDot
                          state={
                            overviewQuery.data.health.crons.flushClicksLastAt
                              ? "ok"
                              : "warn"
                          }
                        />
                        <span className="font-medium">Flush cron</span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {formatDateTime(
                          overviewQuery.data.health.crons.flushClicksLastAt,
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-[8px] border border-border bg-background p-3">
                      <div className="flex items-center gap-2">
                        <StatusDot
                          state={
                            overviewQuery.data.health.crons.rescanLinksLastAt
                              ? "ok"
                              : "warn"
                          }
                        />
                        <span className="font-medium">Rescan cron</span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {formatDateTime(
                          overviewQuery.data.health.crons.rescanLinksLastAt,
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-[8px] border border-border bg-background p-3">
                      <div className="flex items-center gap-2">
                        <StatusDot
                          state={
                            overviewQuery.data.health.crons.maintenanceLastAt
                              ? "ok"
                              : "warn"
                          }
                        />
                        <span className="font-medium">Maintenance cron</span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {formatDateTime(
                          overviewQuery.data.health.crons.maintenanceLastAt,
                        )}
                      </span>
                    </div>
                  </div>
                </section>
              </>
            ) : (
              <p className="text-xs text-destructive">Failed to load overview.</p>
            )}
          </div>
        ) : null}

        {/* REPORTS TAB */}
        {tab === "reports" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter report status"
                value={reportStatus}
                onChange={(e) => setReportStatus(e.target.value)}
                className="h-9 rounded-[8px] border border-input bg-card px-3 text-xs font-medium"
              >
                <option value="open">Open</option>
                <option value="actioned">Actioned</option>
                <option value="dismissed">Dismissed</option>
                <option value="all">All statuses</option>
              </select>
              <select
                aria-label="Filter report reason"
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="h-9 rounded-[8px] border border-input bg-card px-3 text-xs font-medium"
              >
                <option value="all">All reasons</option>
                <option value="phishing">Phishing</option>
                <option value="malware">Malware</option>
                <option value="spam">Spam</option>
                <option value="illegal">Illegal</option>
                <option value="copyright">Copyright</option>
                <option value="other">Other</option>
              </select>
            </div>

            {reportsQuery.isLoading ? (
              <Skeleton className="h-64 rounded-[12px]" />
            ) : !reportsQuery.data || reportsQuery.data.length === 0 ? (
              <div className="rounded-[12px] border border-border bg-card p-10 text-center text-xs text-muted-foreground">
                No abuse reports matching these filters.
              </div>
            ) : (
              <div className="overflow-hidden rounded-[12px] border border-border bg-card">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-muted-foreground uppercase">
                      <tr>
                        <th className="px-4 py-3">Report</th>
                        <th className="px-4 py-3">Destination</th>
                        <th className="px-4 py-3">Reason</th>
                        <th className="px-4 py-3">Safety</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3 text-right">Review</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {reportsQuery.data.map((r) => (
                        <tr key={r.id} className="hover:bg-muted/40">
                          <td className="px-4 py-3">
                            <p className="font-mono font-semibold text-foreground">
                              /{r.code}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              #{r.id} · {formatDateTime(r.createdAt)}
                            </p>
                          </td>
                          <td className="max-w-[260px] truncate px-4 py-3 text-muted-foreground">
                            {r.longUrl}
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant="outline" className="capitalize">
                              {r.reason}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 capitalize">
                            {r.safetyStatus}
                          </td>
                          <td className="px-4 py-3 capitalize">{r.status}</td>
                          <td className="px-4 py-3 text-right">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setSelectedReport(r);
                                setReportNote(r.resolutionNote ?? "");
                              }}
                              className="h-8 rounded-[8px] text-xs"
                            >
                              Inspect
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        ) : null}

        {/* LINKS TAB */}
        {tab === "links" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px]">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  value={linkSearch}
                  onChange={(e) => setLinkSearch(e.target.value)}
                  placeholder="Search by code, URL substring, or owner email…"
                  aria-label="Search all links"
                  className="h-9 pl-9 text-xs"
                />
              </div>
              <select
                aria-label="Filter link status"
                value={linkStatus}
                onChange={(e) => setLinkStatus(e.target.value)}
                className="h-9 rounded-[8px] border border-input bg-card px-3 text-xs font-medium"
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="disabled">Disabled</option>
                <option value="blocked">Blocked</option>
                <option value="archived">Archived</option>
              </select>
            </div>

            {linksQuery.isLoading ? (
              <Skeleton className="h-64 rounded-[12px]" />
            ) : !linksQuery.data || linksQuery.data.length === 0 ? (
              <div className="rounded-[12px] border border-border bg-card p-10 text-center text-xs text-muted-foreground">
                No matching links found.
              </div>
            ) : (
              <div className="overflow-hidden rounded-[12px] border border-border bg-card">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-muted-foreground uppercase">
                      <tr>
                        <th className="px-4 py-3">Code</th>
                        <th className="px-4 py-3">Destination</th>
                        <th className="px-4 py-3">Owner</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Clicks</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {linksQuery.data.map((item) => (
                        <tr key={item.id} className="hover:bg-muted/40">
                          <td className="px-4 py-3 font-mono font-semibold">
                            /{item.code}
                          </td>
                          <td className="max-w-[260px] truncate px-4 py-3 text-muted-foreground">
                            {item.longUrl}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">
                            {item.ownerEmail ?? "Anonymous"}
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant="outline" className="capitalize">
                              {item.status}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 tabular-nums">
                            {item.clickCount.toLocaleString()}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              <Link
                                href={`/preview/${item.code}`}
                                target="_blank"
                                className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-border px-2 text-xs hover:bg-muted"
                              >
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                Preview
                              </Link>
                              {item.status === "blocked" ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    linkStatusMutation.mutate({
                                      id: item.id,
                                      status: "active",
                                    })
                                  }
                                  className="h-8 rounded-[6px] px-2 text-xs"
                                >
                                  Unblock
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    linkStatusMutation.mutate({
                                      id: item.id,
                                      status: "blocked",
                                    })
                                  }
                                  className="h-8 rounded-[6px] px-2 text-xs text-destructive"
                                >
                                  Block
                                </Button>
                              )}
                              {item.status !== "disabled" ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    linkStatusMutation.mutate({
                                      id: item.id,
                                      status: "disabled",
                                    })
                                  }
                                  className="h-8 rounded-[6px] px-2 text-xs"
                                >
                                  Disable
                                </Button>
                              ) : null}
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                aria-label={`Delete ${item.code}`}
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `Permanently delete /${item.code}?`,
                                    )
                                  ) {
                                    linkDeleteMutation.mutate(item.id);
                                  }
                                }}
                                className="h-8 rounded-[6px] px-2 text-destructive hover:text-destructive"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        ) : null}

        {/* USERS TAB */}
        {tab === "users" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px]">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search users by email or name…"
                  aria-label="Search users"
                  className="h-9 pl-9 text-xs"
                />
              </div>
              <select
                aria-label="Filter user status"
                value={userStatus}
                onChange={(e) => setUserStatus(e.target.value)}
                className="h-9 rounded-[8px] border border-input bg-card px-3 text-xs font-medium"
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
              </select>
            </div>

            {usersQuery.isLoading ? (
              <Skeleton className="h-64 rounded-[12px]" />
            ) : !usersQuery.data || usersQuery.data.length === 0 ? (
              <div className="rounded-[12px] border border-border bg-card p-10 text-center text-xs text-muted-foreground">
                No users matched.
              </div>
            ) : (
              <div className="overflow-hidden rounded-[12px] border border-border bg-card">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-muted-foreground uppercase">
                      <tr>
                        <th className="px-4 py-3">User</th>
                        <th className="px-4 py-3">Role</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Links</th>
                        <th className="px-4 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {usersQuery.data.map((u) => (
                        <tr key={u.id} className="hover:bg-muted/40">
                          <td className="px-4 py-3">
                            <p className="font-medium text-foreground">
                              {u.email}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {u.name ?? "—"} · Joined {formatDateTime(u.createdAt)}
                            </p>
                          </td>
                          <td className="px-4 py-3 capitalize">{u.role}</td>
                          <td className="px-4 py-3">
                            <Badge variant="outline" className="capitalize">
                              {u.status}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 tabular-nums">
                            {u.linkCount.toLocaleString()}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {u.id === admin.id ? (
                              <span className="text-[11px] text-muted-foreground">
                                Current admin
                              </span>
                            ) : u.status === "suspended" ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  userStatusMutation.mutate({
                                    id: u.id,
                                    status: "active",
                                  })
                                }
                                className="h-8 rounded-[6px] text-xs"
                              >
                                Restore
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant="destructive"
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `Suspend ${u.email} and disable all ${u.linkCount} of their links?`,
                                    )
                                  ) {
                                    userStatusMutation.mutate({
                                      id: u.id,
                                      status: "suspended",
                                    });
                                  }
                                }}
                                className="h-8 rounded-[6px] text-xs"
                              >
                                Suspend
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        ) : null}

        {/* BLOCKLIST / ALLOWLIST / WATCHLIST TAB */}
        {tab === "blocklist" ? (
          <div className="space-y-5">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["blocklist", "Blocked domains"],
                  ["allowlist", "Allowlist"],
                  ["watchlist", "Watchlist"],
                ] as const
              ).map(([id, label]) => (
                <Button
                  key={id}
                  type="button"
                  size="sm"
                  variant={blocklistSubTab === id ? "default" : "outline"}
                  onClick={() => setBlocklistSubTab(id)}
                  className="h-9 rounded-[8px] text-xs"
                >
                  {label}
                </Button>
              ))}
            </div>

            {blocklistSubTab !== "watchlist" ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addDomainMutation.mutate({
                    list: blocklistSubTab,
                    domains: domainsInput,
                    reason: domainReason,
                  });
                }}
                className="space-y-3 rounded-[12px] border border-border bg-card p-5"
              >
                <h2 className="text-sm font-semibold">
                  {blocklistSubTab === "blocklist"
                    ? "Block domain(s) (bulk CSV or newline supported)"
                    : "Add protected domain(s) to allowlist"}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {blocklistSubTab === "blocklist"
                    ? "Blocking evil.com immediately blocks *.evil.com, disables matching existing links, and updates Redis."
                    : "Allowlisted domains are never auto-blocked by heuristics or rescans."}
                </p>
                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <Label htmlFor="admin-domains-input" className="text-xs">
                      Domain(s)
                    </Label>
                    <Textarea
                      id="admin-domains-input"
                      rows={3}
                      value={domainsInput}
                      onChange={(e) => setDomainsInput(e.target.value)}
                      placeholder={"evil.example\nphish-site.xyz"}
                      className="mt-1 font-mono text-xs"
                      required
                    />
                  </div>
                  <div className="flex flex-col justify-between gap-3">
                    <div>
                      <Label htmlFor="admin-domain-reason" className="text-xs">
                        Reason
                      </Label>
                      <Input
                        id="admin-domain-reason"
                        value={domainReason}
                        onChange={(e) => setDomainReason(e.target.value)}
                        placeholder={
                          blocklistSubTab === "blocklist"
                            ? "Phishing campaign"
                            : "Verified partner domain"
                        }
                        className="mt-1 h-9 text-xs"
                        required
                      />
                    </div>
                    <Button
                      type="submit"
                      disabled={addDomainMutation.isPending}
                      className="h-10 gap-2 self-start rounded-[8px] bg-primary text-xs text-primary-foreground hover:bg-primary-hover"
                    >
                      {addDomainMutation.isPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : blocklistSubTab === "blocklist" ? (
                        <Ban className="h-4 w-4" />
                      ) : (
                        <ShieldCheck className="h-4 w-4" />
                      )}
                      <span>
                        {blocklistSubTab === "blocklist"
                          ? "Block & propagate"
                          : "Add to allowlist"}
                      </span>
                    </Button>
                  </div>
                </div>
              </form>
            ) : null}

            {blocklistQuery.isLoading ? (
              <Skeleton className="h-48 rounded-[12px]" />
            ) : blocklistQuery.data ? (
              <div className="overflow-hidden rounded-[12px] border border-border bg-card">
                <div className="overflow-x-auto">
                  {blocklistSubTab === "watchlist" ? (
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border bg-muted/40 text-muted-foreground uppercase">
                        <tr>
                          <th className="px-4 py-3">Domain</th>
                          <th className="px-4 py-3">Reason</th>
                          <th className="px-4 py-3">Hits</th>
                          <th className="px-4 py-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {blocklistQuery.data.watched.length === 0 ? (
                          <tr>
                            <td
                              colSpan={4}
                              className="px-4 py-8 text-center text-muted-foreground"
                            >
                              Watchlist is empty.
                            </td>
                          </tr>
                        ) : (
                          blocklistQuery.data.watched.map((w) => (
                            <tr key={w.domain}>
                              <td className="px-4 py-3 font-mono font-semibold">
                                {w.domain}
                              </td>
                              <td className="px-4 py-3 text-muted-foreground">
                                {w.reason}
                              </td>
                              <td className="px-4 py-3 tabular-nums">
                                {w.hitCount}
                              </td>
                              <td className="px-4 py-3 text-right">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="destructive"
                                  onClick={() =>
                                    addDomainMutation.mutate({
                                      list: "blocklist",
                                      domains: w.domain,
                                      reason: `Promoted from watchlist: ${w.reason}`,
                                    })
                                  }
                                  className="h-8 rounded-[6px] text-xs"
                                >
                                  Block domain
                                </Button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border bg-muted/40 text-muted-foreground uppercase">
                        <tr>
                          <th className="px-4 py-3">Domain</th>
                          <th className="px-4 py-3">Reason</th>
                          <th className="px-4 py-3">Added by</th>
                          <th className="px-4 py-3 text-right">Remove</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {(blocklistSubTab === "blocklist"
                          ? blocklistQuery.data.blocked
                          : blocklistQuery.data.allowed
                        ).map((entry) => (
                          <tr key={entry.domain}>
                            <td className="px-4 py-3 font-mono font-semibold">
                              {entry.domain}
                            </td>
                            <td className="px-4 py-3 text-muted-foreground">
                              {entry.reason}
                            </td>
                            <td className="px-4 py-3 text-muted-foreground">
                              {entry.createdByEmail ?? "system"}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  removeDomainMutation.mutate({
                                    list: blocklistSubTab,
                                    domain: entry.domain,
                                  })
                                }
                                className="h-8 rounded-[6px] text-xs"
                              >
                                Remove
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* AUDIT LOG TAB */}
        {tab === "audit" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={auditQuery}
                onChange={(e) => setAuditQuery(e.target.value)}
                placeholder="Filter by action, target ID, or actor email…"
                aria-label="Filter audit logs"
                className="h-9 max-w-sm text-xs"
              />
              <select
                aria-label="Filter target type"
                value={auditTargetType}
                onChange={(e) => setAuditTargetType(e.target.value)}
                className="h-9 rounded-[8px] border border-input bg-card px-3 text-xs font-medium"
              >
                <option value="all">All target types</option>
                <option value="link">Link</option>
                <option value="domain">Domain</option>
                <option value="user">User</option>
                <option value="abuse_report">Abuse report</option>
                <option value="url">URL</option>
              </select>
            </div>

            {auditQueryHook.isLoading ? (
              <Skeleton className="h-64 rounded-[12px]" />
            ) : (
              <div className="overflow-hidden rounded-[12px] border border-border bg-card">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-muted-foreground uppercase">
                      <tr>
                        <th className="px-4 py-3">Time</th>
                        <th className="px-4 py-3">Actor</th>
                        <th className="px-4 py-3">Action</th>
                        <th className="px-4 py-3">Target</th>
                        <th className="px-4 py-3">Metadata</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {(auditQueryHook.data ?? []).map((row) => (
                        <tr key={row.id}>
                          <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                            {formatDateTime(row.createdAt)}
                          </td>
                          <td className="px-4 py-3">{row.actorEmail}</td>
                          <td className="px-4 py-3 font-mono font-semibold text-primary">
                            {row.action}
                          </td>
                          <td className="px-4 py-3 font-mono">
                            {row.targetType}:{row.targetId}
                          </td>
                          <td className="max-w-[320px] truncate px-4 py-3 font-mono text-[11px] text-muted-foreground">
                            {row.meta ? JSON.stringify(row.meta) : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        ) : null}

        {/* SETTINGS TAB (READ-ONLY CONFIG) */}
        {tab === "settings" ? (
          <div className="grid gap-4 md:grid-cols-2">
            <section className="rounded-[12px] border border-border bg-card p-5">
              <h2 className="text-sm font-semibold">
                Rate-limit budgets (read-only)
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Configured in <code className="font-mono">src/lib/config.ts</code>.
              </p>
              <dl className="mt-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Anonymous create</dt>
                  <dd className="font-mono">
                    {RATE_LIMITS.createAnonymous.perMinute.requests}/min ·{" "}
                    {RATE_LIMITS.createAnonymous.perHour.requests}/hr
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Signed-in create</dt>
                  <dd className="font-mono">
                    {RATE_LIMITS.createAuthenticated.perMinute.requests}/min ·{" "}
                    {RATE_LIMITS.createAuthenticated.perHour.requests}/hr
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Redirect safety cap</dt>
                  <dd className="font-mono">
                    {RATE_LIMITS.redirect.perMinute.requests}/min ·{" "}
                    {RATE_LIMITS.redirect.perHour.requests}/hr
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Safety timeout</dt>
                  <dd className="font-mono">
                    {SAFETY_CONFIG.providerTimeoutMs} ms
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Auto-escalate threshold</dt>
                  <dd className="font-mono">
                    {SAFETY_CONFIG.autoEscalateReporterThreshold} distinct reporters
                  </dd>
                </div>
              </dl>
            </section>

            <section className="rounded-[12px] border border-border bg-card p-5">
              <h2 className="text-sm font-semibold">
                Heuristic watch lists (read-only)
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Configured in{" "}
                <code className="font-mono">src/lib/safety/lists.ts</code>.
              </p>
              <div className="mt-3 space-y-3 text-xs">
                <div>
                  <p className="font-medium text-foreground">
                    Protected brands ({PROTECTED_BRANDS.length})
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                    {PROTECTED_BRANDS.map((b) => b.name).join(", ")}
                  </p>
                </div>
                <div>
                  <p className="font-medium text-foreground">
                    Suspicious TLDs ({SUSPICIOUS_TLDS.size})
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                    {[...SUSPICIOUS_TLDS].map((t) => `.${t}`).join(", ")}
                  </p>
                </div>
              </div>
            </section>

            <section className="rounded-[12px] border border-border bg-card p-5 md:col-span-2">
              <h2 className="text-sm font-semibold">
                Reserved short codes ({RESERVED_CODES_LIST.length})
              </h2>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {RESERVED_CODES_LIST.map((code) => (
                  <Badge
                    key={code}
                    variant="secondary"
                    className="font-mono text-[11px]"
                  >
                    {code}
                  </Badge>
                ))}
              </div>
            </section>
          </div>
        ) : null}
      </main>

      {/* Report Detail Moderation Drawer */}
      <Sheet
        open={Boolean(selectedReport)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedReport(null);
            setReportNote("");
          }
        }}
      >
        <SheetContent
          side="right"
          className="flex w-full flex-col overflow-y-auto sm:max-w-lg"
        >
          <SheetHeader>
            <SheetTitle>Report #{selectedReport?.id}</SheetTitle>
            <SheetDescription>
              Review destination safety context and record a moderation decision.
            </SheetDescription>
          </SheetHeader>

          {selectedReport ? (
            <div className="mt-4 space-y-4 text-xs">
              <div className="space-y-2 rounded-[10px] border border-border bg-muted/30 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sm font-bold text-primary">
                    /{selectedReport.code}
                  </span>
                  <Badge variant="outline" className="capitalize">
                    {selectedReport.reason}
                  </Badge>
                </div>
                <p className="break-all font-mono text-[11px] text-foreground">
                  {selectedReport.longUrl}
                </p>
                <div className="grid grid-cols-2 gap-2 pt-2 text-[11px] text-muted-foreground">
                  <span>Link status: {selectedReport.linkStatus}</span>
                  <span>Safety: {selectedReport.safetyStatus}</span>
                  <span>
                    Clicks: {selectedReport.clickCount.toLocaleString()}
                  </span>
                  <span>
                    Open reporters: {selectedReport.openReportersOnLink}
                  </span>
                  <span className="col-span-2">
                    Owner: {selectedReport.ownerEmail ?? "Anonymous"}{" "}
                    {selectedReport.ownerStatus
                      ? `(${selectedReport.ownerStatus})`
                      : ""}
                  </span>
                </div>
                {selectedReport.details ? (
                  <div className="border-t border-border pt-2">
                    <p className="font-semibold text-foreground">
                      Reporter details:
                    </p>
                    <p className="mt-0.5 text-muted-foreground">
                      {selectedReport.details}
                    </p>
                  </div>
                ) : null}
              </div>

              <div>
                <Label htmlFor="moderation-note" className="text-xs font-medium">
                  Moderation note <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  id="moderation-note"
                  rows={3}
                  value={reportNote}
                  onChange={(e) => setReportNote(e.target.value)}
                  placeholder="Required audit note explaining this moderation action…"
                  className="mt-1.5 text-xs"
                />
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <Button
                  type="button"
                  variant="destructive"
                  disabled={reportActionMutation.isPending}
                  onClick={() => executeReportAction("block_link")}
                  className="h-10 gap-1.5 rounded-[8px] text-xs"
                >
                  <ShieldAlert className="h-4 w-4" />
                  Block link
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={reportActionMutation.isPending}
                  onClick={() => executeReportAction("block_domain")}
                  className="h-10 gap-1.5 rounded-[8px] text-xs"
                >
                  <Ban className="h-4 w-4" />
                  Block domain
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    reportActionMutation.isPending || !selectedReport.ownerId
                  }
                  onClick={() => executeReportAction("suspend_owner")}
                  className="h-10 gap-1.5 rounded-[8px] text-xs text-destructive"
                >
                  <AlertTriangle className="h-4 w-4" />
                  Suspend owner
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={reportActionMutation.isPending}
                  onClick={() => executeReportAction("dismiss")}
                  className="h-10 gap-1.5 rounded-[8px] text-xs"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Dismiss
                </Button>
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

