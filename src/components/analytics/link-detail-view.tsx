"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Check,
  Copy,
  Download,
  ExternalLink,
  Pencil,
  QrCode,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type {
  LinkStatsResponse,
  StatsRangePreset,
} from "@/lib/analytics/query";
import type { DashboardLinkDto } from "@/lib/links/manage";
import {
  BreakdownBarCard,
  ClicksAreaChart,
  DevicesDonutCard,
  HourOfDayHeatmap,
  KpiCard,
  QrVsLinkSplitCard,
  RangeSelector,
} from "./analytics-shared";

function defaultDateOffset(daysAgo: number): string {
  const dt = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  return dt.toISOString().slice(0, 10);
}

export function LinkDetailView({ linkId }: { linkId: number }) {
  const { openEditSheet, openQrStudio } = useDashboard();
  const [range, setRange] = useState<StatsRangePreset>("7d");
  const [customFrom, setCustomFrom] = useState(() => defaultDateOffset(14));
  const [customTo, setCustomTo] = useState(() => defaultDateOffset(0));
  const [includeBots, setIncludeBots] = useState(false);
  const [copied, setCopied] = useState(false);

  const tz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }, []);

  // Load full link metadata for Edit / QR actions
  const linkQuery = useQuery({
    queryKey: ["dashboard-link-detail", linkId],
    queryFn: async () => {
      const res = await fetch(`/api/v1/links/${linkId}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("Failed to load link details.");
      return (await res.json()) as DashboardLinkDto;
    },
  });

  const statsQuery = useQuery({
    queryKey: [
      "analytics-link-stats",
      linkId,
      range,
      customFrom,
      customTo,
      tz,
      includeBots,
    ],
    queryFn: async () => {
      const params = new URLSearchParams({
        range,
        tz,
        includeBots: includeBots ? "1" : "0",
      });
      if (range === "custom") {
        if (customFrom) params.set("from", customFrom);
        if (customTo) params.set("to", customTo);
      }
      const res = await fetch(
        `/api/v1/links/${linkId}/stats?${params.toString()}`,
      );
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("Failed to load link analytics.");
      return (await res.json()) as LinkStatsResponse;
    },
    placeholderData: keepPreviousData,
    staleTime: 25_000,
  });

  async function handleCopy(shortUrl: string) {
    try {
      await navigator.clipboard.writeText(shortUrl);
      setCopied(true);
      toast.success("Short link copied");
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  }

  function getExportUrl(type: "aggregates" | "raw"): string {
    const params = new URLSearchParams({
      type,
      range,
      tz,
      includeBots: includeBots ? "1" : "0",
    });
    if (range === "custom") {
      if (customFrom) params.set("from", customFrom);
      if (customTo) params.set("to", customTo);
    }
    return `/api/v1/links/${linkId}/export.csv?${params.toString()}`;
  }

  const stats = statsQuery.data;
  const linkDto = linkQuery.data;

  if (statsQuery.isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-24 rounded-[12px]" />
        <Skeleton className="h-10 w-72 rounded-[8px]" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-[12px]" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-[12px]" />
      </div>
    );
  }

  if (statsQuery.isError) {
    return (
      <div
        role="alert"
        className="rounded-[12px] border border-destructive/30 bg-destructive/5 p-6 text-center"
      >
        <AlertCircle
          className="mx-auto h-8 w-8 text-destructive"
          aria-hidden="true"
        />
        <h2 className="mt-3 text-sm font-semibold text-foreground">
          Could not load link analytics
        </h2>
        <Button
          type="button"
          variant="outline"
          onClick={() => void statsQuery.refetch()}
          className="mt-4 h-10 gap-2 rounded-[8px]"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Retry
        </Button>
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="rounded-[12px] border border-border bg-card p-8 text-center">
        <h1 className="text-base font-semibold text-foreground">
          Link not found
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">
          This short link does not exist or belongs to another account.
        </p>
        <Link
          href="/dashboard"
          className="mt-4 inline-flex h-10 items-center justify-center rounded-[8px] bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
        >
          Back to Links
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <div>
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Links
        </Link>
      </div>

      {/* Header card */}
      <header className="rounded-[12px] border border-border bg-card p-5 shadow-2xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-lg font-bold tracking-tight text-foreground sm:text-xl">
                {stats.link.title || stats.link.code}
              </h1>
              <Badge variant="outline" className="text-[11px] capitalize">
                {stats.link.status}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="break-all font-mono text-sm font-semibold text-primary">
                {stats.link.shortUrl}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleCopy(stats.link.shortUrl)}
                className="h-8 gap-1.5 rounded-[8px] px-2.5 text-xs"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </Button>
            </div>

            <a
              href={stats.link.longUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex max-w-full items-center gap-1 break-all text-xs text-muted-foreground hover:text-foreground"
            >
              <span className="truncate">{stats.link.longUrl}</span>
              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
            </a>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {linkDto ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => openEditSheet(linkDto)}
                  className="h-10 gap-1.5 rounded-[8px] text-xs"
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Edit</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => openQrStudio(linkDto)}
                  className="h-10 gap-1.5 rounded-[8px] text-xs"
                >
                  <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>QR Code</span>
                </Button>
              </>
            ) : null}

            <a
              href={getExportUrl("aggregates")}
              download
              data-testid="export-csv-aggregates-btn"
              className="inline-flex h-10 items-center gap-1.5 rounded-[8px] border border-border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </a>
            <a
              href={getExportUrl("raw")}
              download
              className="inline-flex h-10 items-center gap-1.5 rounded-[8px] border border-border bg-background px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              title="Download raw click events (last 30 days, max 100k rows)"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Raw CSV (30d)</span>
            </a>
          </div>
        </div>
      </header>

      {/* Range & Include Bots controls */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <RangeSelector
          range={range}
          onRangeChange={setRange}
          customFrom={customFrom}
          customTo={customTo}
          onCustomFromChange={setCustomFrom}
          onCustomToChange={setCustomTo}
          lastFlushAt={stats.lastFlushAt}
          isLoading={statsQuery.isLoading}
          isFetching={statsQuery.isFetching}
        />

        <div className="flex items-center gap-2 self-start md:self-auto">
          <Switch
            id="include-bots-toggle"
            checked={includeBots}
            onCheckedChange={setIncludeBots}
          />
          <Label
            htmlFor="include-bots-toggle"
            className="cursor-pointer text-xs font-medium text-foreground"
          >
            Include bots ({stats.totals.botClicks.toLocaleString()})
          </Label>
        </div>
      </div>

      {/* Empty state */}
      {stats.totals.clicks === 0 ? (
        <div
          data-testid="link-stats-empty"
          className="rounded-[12px] border border-border bg-card px-6 py-14 text-center"
        >
          <BarChart3
            className="mx-auto h-10 w-10 text-muted-foreground"
            aria-hidden="true"
          />
          <h2 className="mt-4 text-base font-semibold text-foreground">
            No clicks yet — share your link!
          </h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
            Copy and share your short URL to start seeing real-time geographic,
            referrer, device, and QR scan breakdowns.
          </p>
          <Button
            type="button"
            onClick={() => void handleCopy(stats.link.shortUrl)}
            className="mt-5 h-10 gap-1.5 rounded-[8px] bg-primary text-primary-foreground hover:bg-primary-hover"
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
            <span>Copy short link</span>
          </Button>
        </div>
      ) : (
        <div className="space-y-6">
          {/* KPIs */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="Total clicks"
              value={stats.totals.clicks.toLocaleString()}
              subtext={
                includeBots
                  ? "Including bot traffic"
                  : `${stats.totals.botClicks.toLocaleString()} bots excluded`
              }
              comparisonPct={stats.comparison.clicksPct}
              testId="detail-kpi-clicks"
            />
            <KpiCard
              label="Unique visitors"
              value={stats.totals.uniqueVisitors.toLocaleString()}
              subtext="Cookie-less estimate"
              comparisonPct={stats.comparison.uniqueVisitorsPct}
              testId="detail-kpi-visitors"
            />
            <KpiCard
              label="Peak hour"
              value={stats.peakHour ? stats.peakHour.label : "—"}
              subtext={
                stats.peakHour
                  ? `${stats.peakHour.clicks.toLocaleString()} clicks (${stats.window.tz})`
                  : undefined
              }
            />
            <KpiCard
              label="QR scan share"
              value={`${stats.sourceSplit.qrPct.toFixed(1)}%`}
              subtext={`${stats.sourceSplit.qrClicks.toLocaleString()} QR / ${stats.sourceSplit.linkClicks.toLocaleString()} link`}
            />
          </div>

          {/* Main time-series chart */}
          <ClicksAreaChart series={stats.series} />

          {/* Breakdowns Grid */}
          <div className="grid gap-4 md:grid-cols-2">
            <BreakdownBarCard
              title="Countries"
              items={stats.breakdowns.countries}
              isCountry
            />
            <BreakdownBarCard
              title="Cities"
              items={stats.breakdowns.cities}
            />
            <BreakdownBarCard
              title="Referrers"
              items={stats.breakdowns.referrers}
            />
            <DevicesDonutCard items={stats.breakdowns.devices} />
            <BreakdownBarCard
              title="Operating systems"
              items={stats.breakdowns.os}
            />
            <BreakdownBarCard
              title="Browsers"
              items={stats.breakdowns.browsers}
            />
            <QrVsLinkSplitCard
              qrClicks={stats.sourceSplit.qrClicks}
              linkClicks={stats.sourceSplit.linkClicks}
              qrPct={stats.sourceSplit.qrPct}
              linkPct={stats.sourceSplit.linkPct}
            />
            <HourOfDayHeatmap cells={stats.heatmap} />
          </div>
        </div>
      )}
    </div>
  );
}

