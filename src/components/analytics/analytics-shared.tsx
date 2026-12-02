"use client";

import {
  ArrowDownRight,
  ArrowUpRight,
  Clock,
  Loader2,
  QrCode,
  Link2,
  Table2,
} from "lucide-react";
import { useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  BreakdownItem,
  HeatmapCell,
  StatsRangePreset,
  TimeSeriesPoint,
} from "@/lib/analytics/query";
import { cn } from "@/lib/utils";

const CHART_PALETTE = [
  "#4F46E5",
  "#06B6D4",
  "#10B981",
  "#F59E0B",
  "#818CF8",
  "#64748B",
];

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function countryCodeToFlag(code: string): string {
  const upper = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return "🌐";
  const offset = 0x1f1e6;
  return String.fromCodePoint(
    offset + upper.charCodeAt(0) - 65,
    offset + upper.charCodeAt(1) - 65,
  );
}

export function formatRelativeFlushTime(iso: string | null): string {
  if (!iso) return "Awaiting first flush";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return "Awaiting first flush";
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return "Updated just now";
  if (diffMin === 1) return "Updated 1 min ago";
  if (diffMin < 60) return `Updated ${diffMin} min ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs === 1) return "Updated 1 hr ago";
  if (diffHrs < 24) return `Updated ${diffHrs} hrs ago`;
  return `Updated ${Math.floor(diffHrs / 24)}d ago`;
}

export function RangeSelector({
  range,
  onRangeChange,
  customFrom,
  customTo,
  onCustomFromChange,
  onCustomToChange,
  lastFlushAt,
  isLoading = false,
  isFetching = false,
}: {
  range: StatsRangePreset;
  onRangeChange: (next: StatsRangePreset) => void;
  customFrom: string;
  customTo: string;
  onCustomFromChange: (val: string) => void;
  onCustomToChange: (val: string) => void;
  lastFlushAt: string | null;
  isLoading?: boolean;
  isFetching?: boolean;
}) {
  const presets: Array<{ value: StatsRangePreset; label: string }> = [
    { value: "24h", label: "24h" },
    { value: "7d", label: "7d" },
    { value: "30d", label: "30d" },
    { value: "90d", label: "90d" },
    { value: "custom", label: "Custom" },
  ];

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="Analytics time range"
          className="inline-flex rounded-[8px] border border-border bg-card p-1"
        >
          {presets.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => onRangeChange(p.value)}
              aria-pressed={range === p.value}
              className={cn(
                "min-h-[36px] rounded-[6px] px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                range === p.value
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {p.label}
            </button>
          ))}
        </div>

        {range === "custom" ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              aria-label="Start date"
              value={customFrom}
              onChange={(e) => onCustomFromChange(e.target.value)}
              className="h-9 w-auto text-xs"
            />
            <span className="text-xs text-muted-foreground">to</span>
            <Input
              type="date"
              aria-label="End date"
              value={customTo}
              onChange={(e) => onCustomToChange(e.target.value)}
              className="h-9 w-auto text-xs"
            />
          </div>
        ) : null}
      </div>

      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        {isLoading || isFetching ? (
          <Loader2
            className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : (
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>
          {isLoading && !lastFlushAt
            ? "Loading analytics…"
            : formatRelativeFlushTime(lastFlushAt)}
        </span>
      </span>
    </div>
  );
}

export function ComparisonChip({ pct }: { pct: number | null }) {
  if (pct === null) {
    return (
      <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
        —
      </span>
    );
  }
  const positive = pct >= 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold",
        positive
          ? "bg-success/15 text-success"
          : "bg-destructive/15 text-destructive",
      )}
    >
      {positive ? (
        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
      ) : (
        <ArrowDownRight className="h-3 w-3" aria-hidden="true" />
      )}
      <span>
        {positive ? "+" : ""}
        {pct.toFixed(1)}%
      </span>
    </span>
  );
}

export function KpiCard({
  label,
  value,
  subtext,
  comparisonPct,
  testId,
}: {
  label: string;
  value: string;
  subtext?: string;
  comparisonPct?: number | null;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className="rounded-[12px] border border-border bg-card p-5 shadow-2xs"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        {comparisonPct !== undefined ? (
          <ComparisonChip pct={comparisonPct} />
        ) : null}
      </div>
      <p className="mt-2 truncate text-2xl font-bold tracking-tight text-foreground">
        {value}
      </p>
      {subtext ? (
        <p className="mt-1 truncate text-xs text-muted-foreground">{subtext}</p>
      ) : null}
    </div>
  );
}

export function ClicksAreaChart({
  series,
  title = "Clicks over time",
}: {
  series: TimeSeriesPoint[];
  title?: string;
}) {
  const [showTable, setShowTable] = useState(false);

  return (
    <section className="rounded-[12px] border border-border bg-card p-5 shadow-2xs">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          <p className="text-xs text-muted-foreground">
            Clicks and unique visitors across the selected window
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setShowTable((prev) => !prev)}
          className="h-9 gap-1.5 rounded-[8px] text-xs"
        >
          <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{showTable ? "Show chart" : "View data table"}</span>
        </Button>
      </div>

      {!showTable ? (
        <div
          className="min-h-[220px] w-full"
          style={{ height: 260 }}
          role="img"
          aria-label={`${title} area chart`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={series}
              margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
            >
              <defs>
                <linearGradient id="sjrClicksFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#4F46E5" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--border)"
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                axisLine={false}
                tickLine={false}
                minTickGap={28}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                axisLine={false}
                tickLine={false}
                width={36}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "var(--card)",
                  borderColor: "var(--border)",
                  borderRadius: "8px",
                  fontSize: "12px",
                  color: "var(--foreground)",
                }}
              />
              <Area
                type="monotone"
                dataKey="clicks"
                name="Clicks"
                stroke="#4F46E5"
                strokeWidth={2}
                fillOpacity={1}
                fill="url(#sjrClicksFill)"
                isAnimationActive={false}
              />
              <Area
                type="monotone"
                dataKey="uniqueVisitors"
                name="Unique visitors"
                stroke="#06B6D4"
                strokeWidth={1.75}
                fillOpacity={0}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : null}

      {/* Accessible table fallback (visible when toggled, sr-only otherwise) */}
      <div
        className={cn(
          showTable
            ? "max-h-72 overflow-y-auto rounded-[8px] border border-border"
            : "sr-only",
        )}
      >
        <table className="w-full text-left text-xs">
          <thead className="border-b border-border bg-muted/40">
            <tr>
              <th scope="col" className="px-3 py-2 font-semibold">
                Period
              </th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">
                Clicks
              </th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">
                Unique visitors
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {series.map((pt) => (
              <tr key={pt.bucket}>
                <td className="px-3 py-1.5 font-mono">{pt.label}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">
                  {pt.clicks.toLocaleString()}
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums">
                  {pt.uniqueVisitors.toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function BreakdownBarCard({
  title,
  items,
  isCountry = false,
}: {
  title: string;
  items: BreakdownItem[];
  isCountry?: boolean;
}) {
  const maxClicks = Math.max(1, ...items.map((i) => i.clicks));

  return (
    <section className="rounded-[12px] border border-border bg-card p-5 shadow-2xs">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      {items.length === 0 ? (
        <p className="mt-4 text-xs text-muted-foreground">No data yet.</p>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {items.map((item) => {
            const widthPct = Math.max(4, Math.round((item.clicks / maxClicks) * 100));
            return (
              <li key={item.value} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex min-w-0 items-center gap-1.5 truncate font-medium text-foreground">
                    {isCountry ? (
                      <span aria-hidden="true">
                        {countryCodeToFlag(item.value)}
                      </span>
                    ) : null}
                    <span className="truncate">{item.value}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {item.clicks.toLocaleString()} ({item.pct.toFixed(1)}%)
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary/80"
                    style={{ width: `${widthPct}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function DevicesDonutCard({ items }: { items: BreakdownItem[] }) {
  return (
    <section className="rounded-[12px] border border-border bg-card p-5 shadow-2xs">
      <h3 className="text-sm font-semibold text-foreground">Devices</h3>
      {items.length === 0 ? (
        <p className="mt-4 text-xs text-muted-foreground">No data yet.</p>
      ) : (
        <div className="mt-3 grid items-center gap-4 sm:grid-cols-[180px_1fr]">
          <div className="mx-auto h-[180px] w-[180px]" role="img" aria-label="Device breakdown donut chart">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={items}
                  dataKey="clicks"
                  nameKey="value"
                  innerRadius={48}
                  outerRadius={76}
                  paddingAngle={2}
                  isAnimationActive={false}
                >
                  {items.map((entry, idx) => (
                    <Cell
                      key={entry.value}
                      fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                    />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--card)",
                    borderColor: "var(--border)",
                    borderRadius: "8px",
                    fontSize: "12px",
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className="space-y-2 text-xs">
            {items.map((item, idx) => (
              <li
                key={item.value}
                className="flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-2 capitalize text-foreground">
                  <span
                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor:
                        CHART_PALETTE[idx % CHART_PALETTE.length],
                    }}
                  />
                  <span>{item.value}</span>
                </span>
                <span className="tabular-nums text-muted-foreground">
                  {item.clicks.toLocaleString()} ({item.pct.toFixed(1)}%)
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function QrVsLinkSplitCard({
  qrClicks,
  linkClicks,
  qrPct,
  linkPct,
}: {
  qrClicks: number;
  linkClicks: number;
  qrPct: number;
  linkPct: number;
}) {
  return (
    <section className="rounded-[12px] border border-border bg-card p-5 shadow-2xs">
      <h3 className="text-sm font-semibold text-foreground">
        QR scans vs Direct links
      </h3>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Tracked automatically via <code className="font-mono">?qr=1</code>
      </p>

      <div className="mt-4 flex h-3 w-full overflow-hidden rounded-full bg-muted">
        <div
          className="h-full bg-primary transition-all"
          style={{ width: `${linkPct}%` }}
          title={`Direct links: ${linkPct}%`}
        />
        <div
          className="h-full bg-accent transition-all"
          style={{ width: `${qrPct}%` }}
          title={`QR scans: ${qrPct}%`}
        />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
        <div className="rounded-[8px] border border-border bg-background p-3">
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            <Link2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span>Direct links</span>
          </div>
          <p className="mt-1 text-base font-bold tabular-nums text-foreground">
            {linkClicks.toLocaleString()}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {linkPct.toFixed(1)}%
          </p>
        </div>
        <div className="rounded-[8px] border border-border bg-background p-3">
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            <QrCode className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span>QR scans</span>
          </div>
          <p className="mt-1 text-base font-bold tabular-nums text-foreground">
            {qrClicks.toLocaleString()}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {qrPct.toFixed(1)}%
          </p>
        </div>
      </div>
    </section>
  );
}

export function HourOfDayHeatmap({ cells }: { cells: HeatmapCell[] }) {
  const maxVal = Math.max(1, ...cells.map((c) => c.clicks));
  const byKey = new Map(cells.map((c) => [`${c.dayOfWeek}:${c.hour}`, c.clicks]));

  function cellBg(clicks: number): string {
    if (clicks <= 0) return "bg-muted/70";
    const ratio = clicks / maxVal;
    if (ratio < 0.25) return "bg-primary/20";
    if (ratio < 0.5) return "bg-primary/45";
    if (ratio < 0.75) return "bg-primary/70";
    return "bg-primary";
  }

  return (
    <section className="rounded-[12px] border border-border bg-card p-5 shadow-2xs">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            Activity heatmap (24 × 7)
          </h3>
          <p className="text-xs text-muted-foreground">
            Click intensity by day of week and hour
          </p>
        </div>
        <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
          <span>Less</span>
          <span className="h-2.5 w-2.5 rounded-[2px] bg-muted/70" />
          <span className="h-2.5 w-2.5 rounded-[2px] bg-primary/30" />
          <span className="h-2.5 w-2.5 rounded-[2px] bg-primary/65" />
          <span className="h-2.5 w-2.5 rounded-[2px] bg-primary" />
          <span>More</span>
        </div>
      </div>

      <div className="mt-4 space-y-1">
        {DAY_LABELS.map((dayLabel, dow) => (
          <div key={dayLabel} className="flex items-center gap-1.5">
            <span className="w-7 shrink-0 text-[10px] font-medium text-muted-foreground">
              {dayLabel}
            </span>
            <div
              className="grid flex-1 gap-0.5"
              style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}
            >
              {Array.from({ length: 24 }).map((_, hr) => {
                const clicks = byKey.get(`${dow}:${hr}`) ?? 0;
                return (
                  <div
                    key={hr}
                    title={`${dayLabel} ${hr}:00 — ${clicks} clicks`}
                    aria-label={`${dayLabel} ${hr}:00: ${clicks} clicks`}
                    className={cn(
                      "aspect-square min-h-[10px] w-full rounded-[2px]",
                      cellBg(clicks),
                    )}
                  />
                );
              })}
            </div>
          </div>
        ))}
        <div className="flex items-center gap-1.5 pt-1 text-[10px] text-muted-foreground">
          <span className="w-7 shrink-0" />
          <div className="flex flex-1 justify-between">
            <span>0h</span>
            <span>6h</span>
            <span>12h</span>
            <span>18h</span>
            <span>23h</span>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Lightweight 7-day SVG sparkline rendered inside the Dashboard Links table on `lg+`.
 */
export function Sparkline7d({ values }: { values: number[] }) {
  const safe = values.length === 7 ? values : [0, 0, 0, 0, 0, 0, 0];
  const max = Math.max(1, ...safe);
  const width = 76;
  const height = 24;
  const pad = 2;
  const stepX = (width - pad * 2) / (safe.length - 1);

  const points = safe
    .map((v, i) => {
      const x = pad + i * stepX;
      const y = height - pad - (v / max) * (height - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const hasActivity = safe.some((v) => v > 0);
  const total = safe.reduce((a, b) => a + b, 0);

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`7-day click trend: ${total} clicks`}
      className="overflow-visible"
    >
      <polyline
        fill="none"
        stroke={hasActivity ? "#4F46E5" : "var(--muted-foreground)"}
        strokeOpacity={hasActivity ? 1 : 0.35}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}
