"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArchiveRestore,
  BarChart3,
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Sparkline7d } from "@/components/analytics/analytics-shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { DashboardLinkDto, TagSummary } from "@/lib/links/manage";
import type { CachedLinkStatus } from "@/lib/redirect/types";
import {
  loadRecentLinks,
  saveRecentLinks,
  type RecentLinkItem,
} from "@/lib/storage/recent-links";
import { useDashboard } from "./dashboard-context";

interface LinksPagePayload {
  items: DashboardLinkDto[];
  totalCount: number;
  nextCursor: string | null;
}

const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, DashboardLinkDto>();

function getStatusBadgeClass(status: CachedLinkStatus): string {
  switch (status) {
    case "active":
      return "border-success/30 bg-success/10 text-success";
    case "disabled":
      return "border-border bg-muted text-muted-foreground";
    case "blocked":
      return "border-destructive/30 bg-destructive/10 text-destructive";
    case "expired":
      return "border-warning/40 bg-warning/15 text-warning";
    case "archived":
    default:
      return "border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300";
  }
}

function getDateRangeBounds(range: string): { from?: string } {
  if (range === "all") return {};
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 90;
  const from = new Date(Date.now() - days * 86_400_000).toISOString();
  return { from };
}

function EmptyLinksIllustration() {
  return (
    <svg
      width="88"
      height="88"
      viewBox="0 0 88 88"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="mx-auto h-20 w-20"
    >
      <circle cx="44" cy="44" r="40" fill="#4F46E5" fillOpacity="0.1" />
      <path
        d="M36 52L52 36"
        stroke="#4F46E5"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M39 33L44 28C48.4 23.6 55.6 23.6 60 28C64.4 32.4 64.4 39.6 60 44L55 49"
        stroke="#4F46E5"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M49 55L44 60C39.6 64.4 32.4 64.4 28 60C23.6 55.6 23.6 48.4 28 44L33 39"
        stroke="#4F46E5"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function LinksView() {
  const queryClient = useQueryClient();
  const { globalSearch, setGlobalSearch, openCreateSheet, openEditSheet, openQrStudio } =
    useDashboard();

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [selectedTagIds, setSelectedTagIds] = useState<number[]>([]);
  const [dateRange, setDateRange] = useState<string>("all");
  const [sortOption, setSortOption] = useState<string>("createdAt:desc");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DashboardLinkDto | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [claimableLinks, setClaimableLinks] = useState<RecentLinkItem[]>([]);
  const [claimingLocal, setClaimingLocal] = useState(false);

  // Check if localStorage has unclaimed anonymous tokens
  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      const stored = loadRecentLinks().filter((item) => Boolean(item.manageToken));
      setClaimableLinks(stored);
    });
    return () => window.cancelAnimationFrame(id);
  }, []);

  const [sortField, sortOrder] = sortOption.split(":") as [string, string];
  const { from } = getDateRangeBounds(dateRange);

  const queryKey = useMemo(
    () => [
      "dashboard-links",
      {
        query: globalSearch.trim(),
        status: statusFilter,
        tags: [...selectedTagIds].sort().join(","),
        from: from ?? "",
        sort: sortField,
        order: sortOrder,
      },
    ],
    [globalSearch, statusFilter, selectedTagIds, from, sortField, sortOrder],
  );

  const linksQuery = useInfiniteQuery({
    queryKey,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams();
      if (globalSearch.trim()) params.set("query", globalSearch.trim());
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (selectedTagIds.length > 0) params.set("tag", selectedTagIds.join(","));
      if (from) params.set("from", from);
      params.set("sort", sortField);
      params.set("order", sortOrder);
      params.set("limit", "25");
      if (pageParam) params.set("cursor", pageParam);

      const res = await fetch(`/api/v1/links?${params.toString()}`);
      if (!res.ok) {
        throw new Error("Could not load links.");
      }
      return (await res.json()) as LinksPagePayload;
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

  const tagsQuery = useQuery({
    queryKey: ["dashboard-tags"],
    queryFn: async () => {
      const res = await fetch("/api/v1/tags");
      if (!res.ok) throw new Error("Failed to load tags");
      const data = (await res.json()) as { items: TagSummary[] };
      return data.items;
    },
  });

  const rows = useMemo(
    () => linksQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [linksQuery.data],
  );
  const totalCount = linksQuery.data?.pages[0]?.totalCount ?? 0;

  // Optimistic status toggle (archive / restore) with 8s undo toast
  const statusMutation = useMutation({
    mutationFn: async (params: {
      id: number;
      status: "active" | "disabled" | "archived";
    }) => {
      const res = await fetch(`/api/v1/links/${params.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: params.status }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        throw new Error(err.error?.message ?? "Failed to update status");
      }
      return (await res.json()) as DashboardLinkDto;
    },
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey });
      const previous =
        queryClient.getQueryData<InfiniteData<LinksPagePayload>>(queryKey);
      if (previous) {
        queryClient.setQueryData<InfiniteData<LinksPagePayload>>(queryKey, {
          ...previous,
          pages: previous.pages.map((page) => ({
            ...page,
            items: page.items.map((item) =>
              item.id === vars.id ? { ...item, status: vars.status } : item,
            ),
          })),
        });
      }
      return { previous };
    },
    onError: (err: Error, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(queryKey, ctx.previous);
      }
      toast.error(err.message);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["dashboard-links"] });
    },
  });

  // Permanent single delete mutation with optimistic removal & rollback
  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await fetch(`/api/v1/links/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        throw new Error(err.error?.message ?? "Failed to delete link");
      }
      return id;
    },
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey });
      const previous =
        queryClient.getQueryData<InfiniteData<LinksPagePayload>>(queryKey);
      if (previous) {
        queryClient.setQueryData<InfiniteData<LinksPagePayload>>(queryKey, {
          ...previous,
          pages: previous.pages.map((page) => ({
            ...page,
            totalCount: Math.max(0, page.totalCount - 1),
            items: page.items.filter((item) => item.id !== id),
          })),
        });
      }
      return { previous };
    },
    onSuccess: (id) => {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setDeleteTarget(null);
      setDeleteConfirmText("");
      toast.success("Link permanently deleted");
    },
    onError: (err: Error, _id, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(queryKey, ctx.previous);
      }
      toast.error(err.message);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["dashboard-links"] });
    },
  });

  // Bulk mutation (archive, unarchive, delete, tag, untag)
  const bulkMutation = useMutation({
    mutationFn: async (payload: {
      action: "archive" | "unarchive" | "delete" | "tag" | "untag";
      ids: number[];
      tagId?: number;
    }) => {
      const res = await fetch("/api/v1/links/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        throw new Error(err.error?.message ?? "Bulk action failed");
      }
      return (await res.json()) as { action: string; affected: number };
    },
    onSuccess: (data, vars) => {
      setSelectedIds(new Set());
      setBulkDeleteOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["dashboard-links"] });

      if (vars.action === "archive") {
        toast.success(`Archived ${data.affected} link(s)`, {
          duration: 8000,
          action: {
            label: "Undo",
            onClick: () => {
              bulkMutation.mutate({ action: "unarchive", ids: vars.ids });
            },
          },
        });
      } else {
        toast.success(
          `${vars.action === "delete" ? "Deleted" : "Updated"} ${data.affected} link(s)`,
        );
      }
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  async function handleCopy(link: DashboardLinkDto) {
    try {
      await navigator.clipboard.writeText(link.shortUrl);
      setCopiedId(link.id);
      toast.success("Short URL copied");
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === link.id ? null : prev));
      }, 2000);
    } catch {
      toast.error("Could not copy URL");
    }
  }

  function handleArchiveWithUndo(link: DashboardLinkDto) {
    const previousStatus =
      link.status === "disabled" ? "disabled" : "active";
    const nextStatus = link.status === "archived" ? "active" : "archived";
    statusMutation.mutate(
      { id: link.id, status: nextStatus },
      {
        onSuccess: () => {
          if (nextStatus === "archived") {
            toast("Link archived", {
              description: link.shortUrl,
              duration: 8000,
              action: {
                label: "Undo",
                onClick: () => {
                  statusMutation.mutate({
                    id: link.id,
                    status: previousStatus,
                  });
                },
              },
            });
          } else {
            toast.success("Link restored");
          }
        },
      },
    );
  }

  async function handleClaimLocalLinks() {
    if (claimableLinks.length === 0) return;
    setClaimingLocal(true);
    try {
      const res = await fetch("/api/v1/links/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: claimableLinks.map((item) => ({
            code: item.code,
            manageToken: item.manageToken!,
          })),
        }),
      });
      if (!res.ok) throw new Error("Failed to claim links");
      const data = (await res.json()) as {
        results: Array<{ code: string; status: string }>;
      };
      const done = new Set(
        data.results
          .filter((r) => r.status === "claimed" || r.status === "already_owned")
          .map((r) => r.code),
      );
      const remaining = loadRecentLinks().filter((x) => !done.has(x.code));
      saveRecentLinks(remaining);
      setClaimableLinks(remaining.filter((x) => Boolean(x.manageToken)));
      const claimedCount = data.results.filter(
        (r) => r.status === "claimed",
      ).length;
      toast.success(`Claimed ${claimedCount} link(s) into your dashboard`);
      void queryClient.invalidateQueries({ queryKey: ["dashboard-links"] });
    } catch {
      toast.error("Could not claim browser links");
    } finally {
      setClaimingLocal(false);
    }
  }

  const allVisibleSelected =
    rows.length > 0 && rows.every((r) => selectedIds.has(r.id));

  function toggleSelectAll() {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(rows.map((r) => r.id)));
    }
  }

  function toggleSelectRow(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.display({
        id: "select",
        header: () => (
          <Checkbox
            checked={allVisibleSelected}
            onCheckedChange={toggleSelectAll}
            aria-label="Select all visible links"
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={selectedIds.has(row.original.id)}
            onCheckedChange={() => toggleSelectRow(row.original.id)}
            aria-label={`Select ${row.original.code}`}
          />
        ),
      }),
      columnHelper.accessor("code", {
        header: "Link",
        cell: ({ row }) => {
          const item = row.original;
          const isCopied = copiedId === item.id;
          return (
            <div className="min-w-[200px] max-w-[280px]">
              <Link
                href={`/dashboard/links/${item.id}`}
                className="block truncate font-medium text-foreground hover:text-primary"
              >
                {item.title || item.code}
              </Link>
              <div className="mt-0.5 flex items-center gap-1.5">
                <a
                  href={item.shortUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="truncate font-mono text-xs font-medium text-primary hover:underline"
                >
                  {item.shortUrl}
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopy(item)}
                  aria-label={`Copy ${item.shortUrl}`}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-muted"
                >
                  {isCopied ? (
                    <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                  ) : (
                    <Copy
                      className="h-3.5 w-3.5 text-muted-foreground"
                      aria-hidden="true"
                    />
                  )}
                </button>
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {new Date(item.createdAt).toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })}
              </p>
            </div>
          );
        },
      }),
      columnHelper.accessor("longUrl", {
        header: "Destination",
        cell: ({ row }) => (
          <Tooltip>
            <TooltipTrigger
              render={
                <span className="block max-w-[240px] truncate text-xs text-muted-foreground" />
              }
            >
              {row.original.longUrl}
            </TooltipTrigger>
            <TooltipContent className="max-w-sm break-all">
              {row.original.longUrl}
            </TooltipContent>
          </Tooltip>
        ),
      }),
      columnHelper.accessor("clickCount", {
        header: "Clicks",
        cell: ({ row }) => (
          <Link
            href={`/dashboard/links/${row.original.id}`}
            className="font-mono text-xs font-medium text-foreground hover:text-primary"
          >
            {row.original.clickCount.toLocaleString()}
          </Link>
        ),
      }),
      columnHelper.display({
        id: "trend",
        header: "7d trend",
        cell: ({ row }) => (
          <Link
            href={`/dashboard/links/${row.original.id}`}
            aria-label={`View 7-day trend for ${row.original.code}`}
            className="inline-flex items-center"
          >
            <Sparkline7d values={row.original.sparkline7d} />
          </Link>
        ),
      }),
      columnHelper.accessor("status", {
        header: "Status",
        cell: ({ row }) => (
          <div className="flex flex-col items-start gap-1">
            <Badge
              variant="outline"
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium capitalize ${getStatusBadgeClass(row.original.status)}`}
            >
              {row.original.status}
            </Badge>
            {row.original.health === "broken" && (
              <div className="flex items-center gap-1.5">
                <Badge
                  variant="outline"
                  className="gap-1 rounded-full border-amber-500/40 bg-amber-500/10 px-2 py-0 text-[10px] font-medium text-amber-700 dark:text-amber-400"
                >
                  <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                  Broken
                </Badge>
                <button
                  type="button"
                  onClick={() => openEditSheet(row.original)}
                  className="text-[11px] font-medium text-primary underline-offset-2 hover:underline"
                >
                  Fix destination
                </button>
              </div>
            )}
          </div>
        ),
      }),
      columnHelper.display({
        id: "tags",
        header: "Tags",
        cell: ({ row }) => (
          <div className="flex max-w-[180px] flex-wrap gap-1">
            {row.original.tags.length === 0 ? (
              <span className="text-xs text-muted-foreground">—</span>
            ) : (
              row.original.tags.slice(0, 3).map((t) => (
                <Badge
                  key={t.id}
                  variant="secondary"
                  className="rounded-full px-2 py-0 text-[11px]"
                >
                  {t.name}
                </Badge>
              ))
            )}
          </div>
        ),
      }),
      columnHelper.display({
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="flex justify-end">
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Actions for ${item.code}`}
                      className="h-9 w-9 rounded-[8px]"
                    />
                  }
                >
                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuItem onClick={() => void handleCopy(item)}>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    <span>Copy short URL</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => openQrStudio(item)}>
                    <QrCode className="h-4 w-4" aria-hidden="true" />
                    <span>QR Studio</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    render={
                      <a
                        href={item.shortUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex w-full items-center gap-2"
                      />
                    }
                  >
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                    <span>Open link</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => openEditSheet(item)}>
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                    <span>Edit</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    render={
                      <Link
                        href={`/dashboard/links/${item.id}`}
                        className="flex w-full items-center gap-2"
                      />
                    }
                  >
                    <BarChart3 className="h-4 w-4" aria-hidden="true" />
                    <span>Analytics</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {item.status !== "blocked" ? (
                    <DropdownMenuItem
                      onClick={() => handleArchiveWithUndo(item)}
                    >
                      {item.status === "archived" ? (
                        <>
                          <ArchiveRestore className="h-4 w-4" aria-hidden="true" />
                          <span>Unarchive</span>
                        </>
                      ) : (
                        <>
                          <Archive className="h-4 w-4" aria-hidden="true" />
                          <span>Archive</span>
                        </>
                      )}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => {
                      setDeleteTarget(item);
                      setDeleteConfirmText("");
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>Delete</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      }),
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allVisibleSelected, selectedIds, copiedId],
  );

  const table = useTable<typeof features, DashboardLinkDto>({
    features,
    data: rows,
    columns,
  });

  const allTags = tagsQuery.data ?? [];
  const selectedIdsList = [...selectedIds];

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            Links
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {totalCount} {totalCount === 1 ? "link" : "links"} in your workspace
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {claimableLinks.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={claimingLocal}
              onClick={() => void handleClaimLocalLinks()}
              className="h-9 gap-1.5 rounded-[8px] border-primary/30 text-xs text-primary hover:bg-primary/10"
            >
              {claimingLocal ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Claim {claimableLinks.length} browser link(s)</span>
            </Button>
          ) : null}
          <Link
            href="/dashboard/import"
            className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Import CSV
          </Link>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void fetch("/api/v1/links/export?format=csv")
                .then((r) => r.blob())
                .then((blob) => {
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = "sjr-links.csv";
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  URL.revokeObjectURL(url);
                });
            }}
            className="h-9 gap-1.5 rounded-[8px] text-xs font-medium"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export CSV
          </Button>
        </div>
      </div>

      {/* Filters Row */}
      <div className="flex flex-wrap items-center gap-2.5">
        {/* Mobile search input */}
        <div className="relative w-full sm:hidden">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={globalSearch}
            onChange={(e) => setGlobalSearch(e.target.value)}
            placeholder="Search links…"
            aria-label="Search links"
            className="h-10 pl-9 text-sm"
          />
        </div>

        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 rounded-[8px] border border-input bg-card px-3 text-xs font-medium text-foreground"
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="disabled">Disabled</option>
          <option value="archived">Archived</option>
          <option value="expired">Expired</option>
          <option value="blocked">Blocked</option>
        </select>

        {/* Tag multi-select popover */}
        <Popover>
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 gap-1.5 rounded-[8px] border-input bg-card text-xs font-medium"
              />
            }
          >
            <Tag className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            <span>
              {selectedTagIds.length > 0
                ? `Tags (${selectedTagIds.length})`
                : "All tags"}
            </span>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-56 p-2">
            {allTags.length === 0 ? (
              <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                No tags yet. Create tags while adding or editing a link.
              </p>
            ) : (
              <div className="max-h-56 space-y-1 overflow-y-auto">
                {allTags.map((tag) => {
                  const checked = selectedTagIds.includes(tag.id);
                  return (
                    <label
                      key={tag.id}
                      className="flex cursor-pointer items-center gap-2 rounded-[6px] px-2 py-1.5 text-xs hover:bg-muted"
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => {
                          setSelectedTagIds((prev) =>
                            checked
                              ? prev.filter((id) => id !== tag.id)
                              : [...prev, tag.id],
                          );
                        }}
                      />
                      <span className="truncate">{tag.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
            {selectedTagIds.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSelectedTagIds([])}
                className="mt-1 h-8 w-full text-xs"
              >
                Clear tag filter
              </Button>
            ) : null}
          </PopoverContent>
        </Popover>

        <select
          aria-label="Filter by date range"
          value={dateRange}
          onChange={(e) => setDateRange(e.target.value)}
          className="h-9 rounded-[8px] border border-input bg-card px-3 text-xs font-medium text-foreground"
        >
          <option value="all">Any time</option>
          <option value="7d">Last 7 days</option>
          <option value="30d">Last 30 days</option>
          <option value="90d">Last 90 days</option>
        </select>

        <select
          aria-label="Sort links"
          value={sortOption}
          onChange={(e) => setSortOption(e.target.value)}
          className="h-9 rounded-[8px] border border-input bg-card px-3 text-xs font-medium text-foreground sm:ml-auto"
        >
          <option value="createdAt:desc">Newest first</option>
          <option value="createdAt:asc">Oldest first</option>
          <option value="clickCount:desc">Most clicks</option>
          <option value="title:asc">Title (A–Z)</option>
        </select>
      </div>

      {/* Bulk Action Bar */}
      {selectedIdsList.length > 0 ? (
        <div
          data-testid="bulk-action-bar"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-primary/30 bg-primary/5 px-4 py-2.5"
        >
          <span className="text-xs font-semibold text-foreground">
            {selectedIdsList.length} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={bulkMutation.isPending}
              onClick={() =>
                bulkMutation.mutate({
                  action: "archive",
                  ids: selectedIdsList,
                })
              }
              className="h-8 gap-1.5 rounded-[8px] bg-card text-xs"
            >
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              Archive
            </Button>

            {allTags.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={bulkMutation.isPending}
                      className="h-8 gap-1.5 rounded-[8px] bg-card text-xs"
                    />
                  }
                >
                  <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tag</span>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {allTags.map((tag) => (
                    <DropdownMenuItem
                      key={tag.id}
                      onClick={() =>
                        bulkMutation.mutate({
                          action: "tag",
                          ids: selectedIdsList,
                          tagId: tag.id,
                        })
                      }
                    >
                      Add &ldquo;{tag.name}&rdquo;
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}

            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={bulkMutation.isPending}
              onClick={() => setBulkDeleteOpen(true)}
              className="h-8 gap-1.5 rounded-[8px] text-xs"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Delete
            </Button>
          </div>
        </div>
      ) : null}

      {/* Data View States: Loading, Error, Empty, Success */}
      {linksQuery.isLoading ? (
        <div className="space-y-3 rounded-[12px] border border-border bg-card p-4">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="flex items-center gap-4 py-2">
              <Skeleton className="h-4 w-4 rounded" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-3 w-72" />
              </div>
              <Skeleton className="hidden h-5 w-16 rounded-full sm:block" />
            </div>
          ))}
        </div>
      ) : linksQuery.isError ? (
        <div
          role="alert"
          className="rounded-[12px] border border-destructive/30 bg-card p-8 text-center"
        >
          <AlertCircle
            className="mx-auto h-8 w-8 text-destructive"
            aria-hidden="true"
          />
          <p className="mt-3 font-semibold text-foreground">
            Failed to load your links
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Please check your connection and try again.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void linksQuery.refetch()}
            className="mt-4 h-9 gap-1.5 rounded-[8px]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <div
          data-testid="links-empty-state"
          className="rounded-[12px] border border-border bg-card px-6 py-14 text-center shadow-2xs"
        >
          <EmptyLinksIllustration />
          <h2 className="mt-5 text-base font-semibold text-foreground">
            {globalSearch || statusFilter !== "all" || selectedTagIds.length > 0
              ? "No links match these filters"
              : "Create your first link"}
          </h2>
          <p className="mx-auto mt-1.5 max-w-sm text-xs text-muted-foreground">
            {globalSearch || statusFilter !== "all" || selectedTagIds.length > 0
              ? "Try clearing your search or status filter."
              : "Shorten a URL with a custom back-half, tags, and customisable QR code."}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Button
              type="button"
              onClick={openCreateSheet}
              className="h-10 gap-1.5 rounded-[8px] bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Create your first link
            </Button>
            {claimableLinks.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                disabled={claimingLocal}
                onClick={() => void handleClaimLocalLinks()}
                className="h-10 gap-1.5 rounded-[8px]"
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                Claim links from this browser ({claimableLinks.length})
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <>
          {/* Desktop Table (md+) */}
          <div className="hidden overflow-hidden rounded-[12px] border border-border bg-card shadow-2xs md:block">
            <div className="max-h-[70vh] overflow-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="sticky top-0 z-10 border-b border-border bg-card/95 backdrop-blur-sm">
                  {table.getHeaderGroups().map((headerGroup) => (
                    <tr key={headerGroup.id}>
                      {headerGroup.headers.map((header) => (
                        <th
                          key={header.id}
                          scope="col"
                          className={`px-4 py-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase ${header.column.id === "trend" ? "hidden lg:table-cell" : ""}`}
                        >
                          {header.isPlaceholder ? null : (
                            <table.FlexRender header={header} />
                          )}
                        </th>
                      ))}
                    </tr>
                  ))}
                </thead>
                <tbody className="divide-y divide-border">
                  {table.getRowModel().rows.map((row) => (
                    <tr
                      key={row.id}
                      data-testid={`link-row-${row.original.code}`}
                      className="transition-colors hover:bg-muted/50"
                    >
                      {row.getAllCells().map((cell) => (
                        <td
                          key={cell.id}
                          className={`px-4 py-3 align-middle ${cell.column.id === "trend" ? "hidden lg:table-cell" : ""}`}
                        >
                          <table.FlexRender cell={cell} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card List (<md, zero horizontal scroll) */}
          <ul
            data-testid="mobile-links-card-list"
            className="space-y-3 md:hidden"
          >
            {rows.map((item) => {
              const isCopied = copiedId === item.id;
              return (
                <li
                  key={item.id}
                  data-testid={`mobile-link-card-${item.code}`}
                  className="rounded-[12px] border border-border bg-card p-4 shadow-2xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Checkbox
                        checked={selectedIds.has(item.id)}
                        onCheckedChange={() => toggleSelectRow(item.id)}
                        aria-label={`Select ${item.code}`}
                        className="mt-1"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">
                          {item.title || item.code}
                        </p>
                        {item.health === "broken" && (
                          <div className="mt-1 flex items-center gap-2">
                            <Badge
                              variant="outline"
                              className="gap-1 rounded-full border-amber-500/40 bg-amber-500/10 px-2 py-0 text-[10px] text-amber-700 dark:text-amber-400"
                            >
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              Broken
                            </Badge>
                            <button
                              type="button"
                              onClick={() => openEditSheet(item)}
                              className="text-xs font-medium text-primary underline"
                            >
                              Fix destination
                            </button>
                          </div>
                        )}
                        <a
                          href={item.shortUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-0.5 block break-all font-mono text-xs font-medium text-primary hover:underline"
                        >
                          {item.shortUrl}
                        </a>
                      </div>
                    </div>
                    <Badge
                      variant="outline"
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] capitalize ${getStatusBadgeClass(item.status)}`}
                    >
                      {item.status}
                    </Badge>
                  </div>

                  <p className="mt-2 truncate text-xs text-muted-foreground">
                    {item.longUrl}
                  </p>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="font-mono">
                      {item.clickCount.toLocaleString()} clicks
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {item.tags.slice(0, 2).map((t) => (
                        <Badge
                          key={t.id}
                          variant="secondary"
                          className="rounded-full px-2 py-0 text-[10px]"
                        >
                          {t.name}
                        </Badge>
                      ))}
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-4 gap-2 border-t border-border pt-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleCopy(item)}
                      className="h-11 gap-1 rounded-[8px] px-2 text-xs"
                    >
                      {isCopied ? (
                        <Check className="h-3.5 w-3.5 text-success" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{isCopied ? "Done" : "Copy"}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => openQrStudio(item)}
                      className="h-11 gap-1 rounded-[8px] px-2 text-xs"
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      <span>QR</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => openEditSheet(item)}
                      className="h-11 gap-1 rounded-[8px] px-2 text-xs"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span>Edit</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setDeleteTarget(item);
                        setDeleteConfirmText("");
                      }}
                      className="h-11 gap-1 rounded-[8px] px-2 text-xs text-destructive hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Delete</span>
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>

          {/* Load More (Cursor Pagination) */}
          {linksQuery.hasNextPage ? (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={linksQuery.isFetchingNextPage}
                onClick={() => void linksQuery.fetchNextPage()}
                className="h-10 gap-2 rounded-[8px]"
              >
                {linksQuery.isFetchingNextPage ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : null}
                <span>Load more links</span>
              </Button>
            </div>
          ) : null}
        </>
      )}

      {/* Single Delete Confirm Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setDeleteConfirmText("");
          }
        }}
      >
        <DialogContent className="rounded-[12px] border border-border bg-card p-6 sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete link permanently?</DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              This permanently removes{" "}
              <code className="font-mono font-semibold text-foreground">
                {deleteTarget?.code}
              </code>{" "}
              and purges its redirect cache immediately. Type{" "}
              <code className="font-mono font-semibold text-foreground">
                {deleteTarget?.code}
              </code>{" "}
              to confirm, or archive it instead.
            </DialogDescription>
          </DialogHeader>

          <Input
            value={deleteConfirmText}
            onChange={(e) => setDeleteConfirmText(e.target.value)}
            placeholder={deleteTarget?.code ?? ""}
            aria-label="Confirm link code to delete"
            className="h-10 font-mono text-sm"
          />

          <DialogFooter className="mt-2 gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDeleteTarget(null);
                setDeleteConfirmText("");
              }}
              className="h-10 rounded-[8px]"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={
                deleteMutation.isPending ||
                deleteConfirmText.trim() !== deleteTarget?.code
              }
              onClick={() => {
                if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
              }}
              className="h-10 gap-1.5 rounded-[8px]"
            >
              {deleteMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : null}
              <span>Delete permanently</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Delete Confirm Dialog */}
      <Dialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <DialogContent className="rounded-[12px] border border-border bg-card p-6 sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Delete {selectedIdsList.length} selected link(s)?
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              This action permanently deletes the selected links and purges
              their edge redirect cache entries.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-2 gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setBulkDeleteOpen(false)}
              className="h-10 rounded-[8px]"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={bulkMutation.isPending}
              onClick={() =>
                bulkMutation.mutate({
                  action: "delete",
                  ids: selectedIdsList,
                })
              }
              className="h-10 gap-1.5 rounded-[8px]"
            >
              {bulkMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : null}
              <span>Delete {selectedIdsList.length} link(s)</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
