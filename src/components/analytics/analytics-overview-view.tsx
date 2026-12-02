"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  BarChart3,
  ExternalLink,
  Plus,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  OverviewStatsResponse,
  StatsRangePreset,
} from "@/lib/analytics/query";
import {
  ClicksAreaChart,
  countryCodeToFlag,
  KpiCard,
  RangeSelector,
} from "./analytics-shared";

function defaultDateOffset(daysAgo: number): string {
  const dt = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  return dt.toISOString().slice(0, 10);
}

export function AnalyticsOverviewView() {
  const { openCreateSheet } = useDashboard();
  const [range, setRange] = useState<StatsRangePreset>("7d");
  const [customFrom, setCustomFrom] = useState(() => defaultDateOffset(14));
  const [customTo, setCustomTo] = useState(() => defaultDateOffset(0));

  const tz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }, []);

  const query = useQuery({
    queryKey: ["analytics-overview", range, customFrom, customTo, tz],
    queryFn: async () => {
      const params = new URLSearchParams({ range, tz });
      if (range === "custom") {
        if (customFrom) params.set("from", customFrom);
        if (customTo) params.set("to", customTo);
      }
      const res = await fetch(`/api/v1/stats/overview?${params.toString()}`);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(
          body?.error?.message || "Could not load analytics overview.",
        );
      }
      return (await res.json()) as OverviewStatsResponse;
    },
    placeholderData: keepPreviousData,
    staleTime: 25_000,
  });

  const data = query.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            Click Analytics
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Aggregated traffic, visitors, and top-performing short links
          </p>
        </div>
      </div>

      <RangeSelector
        range={range}
        onRangeChange={setRange}
        customFrom={customFrom}
        customTo={customTo}
        onCustomFromChange={setCustomFrom}
        onCustomToChange={setCustomTo}
        lastFlushAt={data?.lastFlushAt ?? null}
        isLoading={query.isLoading}
        isFetching={query.isFetching}
      />

      {query.isLoading ? (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-28 rounded-[12px]" />
            ))}
          </div>
          <Skeleton className="h-72 rounded-[12px]" />
          <Skeleton className="h-60 rounded-[12px]" />
        </div>
      ) : query.isError || !data ? (
        <div
          role="alert"
          className="rounded-[12px] border border-destructive/30 bg-destructive/5 p-6 text-center"
        >
          <AlertCircle
            className="mx-auto h-8 w-8 text-destructive"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-sm font-semibold text-foreground">
            Failed to load analytics
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {query.error instanceof Error
              ? query.error.message
              : "Please retry in a moment."}
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void query.refetch()}
            className="mt-4 h-10 gap-2 rounded-[8px]"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : data.totals.clicks === 0 ? (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="Total clicks"
              value="0"
              comparisonPct={data.comparison.clicksPct}
              testId="overview-kpi-clicks"
            />
            <KpiCard
              label="Unique visitors"
              value="0"
              comparisonPct={data.comparison.uniqueVisitorsPct}
              testId="overview-kpi-visitors"
            />
            <KpiCard label="Top country" value="—" />
            <KpiCard label="Top referrer" value="—" />
          </div>

          <div className="rounded-[12px] border border-border bg-card px-6 py-14 text-center">
            <BarChart3
              className="mx-auto h-10 w-10 text-muted-foreground"
              aria-hidden="true"
            />
            <h2 className="mt-4 text-base font-semibold text-foreground">
              No clicks yet — share your links!
            </h2>
            <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
              Click activity appears here automatically after visitors open your
              short links and the click pipeline flushes.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Button
                type="button"
                onClick={openCreateSheet}
                className="h-10 gap-1.5 rounded-[8px] bg-primary text-primary-foreground hover:bg-primary-hover"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Create link
              </Button>
              <Link
                href="/dashboard"
                className="inline-flex h-10 items-center justify-center rounded-[8px] border border-border bg-background px-4 text-sm font-medium text-foreground hover:bg-muted"
              >
                View my links
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* KPI Cards */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="Total clicks"
              value={data.totals.clicks.toLocaleString()}
              subtext={
                data.totals.botClicks > 0
                  ? `${data.totals.botClicks.toLocaleString()} bot clicks filtered`
                  : "Human clicks"
              }
              comparisonPct={data.comparison.clicksPct}
              testId="overview-kpi-clicks"
            />
            <KpiCard
              label="Unique visitors"
              value={data.totals.uniqueVisitors.toLocaleString()}
              subtext="Cookie-less daily estimate"
              comparisonPct={data.comparison.uniqueVisitorsPct}
              testId="overview-kpi-visitors"
            />
            <KpiCard
              label="Top country"
              value={
                data.topCountry
                  ? `${countryCodeToFlag(data.topCountry.value)} ${data.topCountry.value}`
                  : "—"
              }
              subtext={
                data.topCountry
                  ? `${data.topCountry.clicks.toLocaleString()} clicks (${data.topCountry.pct.toFixed(1)}%)`
                  : undefined
              }
              testId="overview-kpi-country"
            />
            <KpiCard
              label="Top referrer"
              value={data.topReferrer ? data.topReferrer.value : "—"}
              subtext={
                data.topReferrer
                  ? `${data.topReferrer.clicks.toLocaleString()} clicks (${data.topReferrer.pct.toFixed(1)}%)`
                  : undefined
              }
              testId="overview-kpi-referrer"
            />
          </div>

          {/* Time-series area chart */}
          <ClicksAreaChart series={data.series} />

          {/* Top Links */}
          <section className="rounded-[12px] border border-border bg-card p-5 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">
                Top links
              </h2>
              <Link
                href="/dashboard"
                className="text-xs font-medium text-primary hover:underline"
              >
                Manage all links
              </Link>
            </div>

            <ul className="mt-4 divide-y divide-border">
              {data.topLinks.map((item) => (
                <li
                  key={item.id}
                  data-testid={`top-link-${item.code}`}
                  className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/dashboard/links/${item.id}`}
                      className="inline-flex max-w-full items-center gap-1.5 text-sm font-semibold text-foreground hover:text-primary"
                    >
                      <span className="truncate">
                        {item.title || item.code}
                      </span>
                      <ExternalLink
                        className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    </Link>
                    <p className="truncate font-mono text-xs text-muted-foreground">
                      {item.shortUrl}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-4 text-xs tabular-nums">
                    <span className="font-semibold text-foreground">
                      {item.clicks.toLocaleString()} clicks
                    </span>
                    <span className="text-muted-foreground">
                      {item.uniqueVisitors.toLocaleString()} visitors
                    </span>
                    <span className="w-12 text-right font-medium text-primary">
                      {item.pct.toFixed(1)}%
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}

