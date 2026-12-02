"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { Loader2, Plus, QrCode, Search, SlidersHorizontal } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { DashboardLinkDto } from "@/lib/links/manage";
import {
  buildQrTrackingUrl,
  DEFAULT_QR_STYLE,
  resolveQrErrorCorrection,
} from "@/lib/qr/contrast";
import { useDashboard } from "./dashboard-context";

interface LinksPagePayload {
  items: DashboardLinkDto[];
  totalCount: number;
  nextCursor: string | null;
}

function QrMiniPreview({ link }: { link: DashboardLinkDto }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const fg = link.qrStyle?.fgColor ?? DEFAULT_QR_STYLE.fgColor;
  const bg = link.qrStyle?.bgColor ?? DEFAULT_QR_STYLE.bgColor;
  const dot = link.qrStyle?.dotStyle ?? DEFAULT_QR_STYLE.dotStyle;
  const corner = link.qrStyle?.cornerStyle ?? DEFAULT_QR_STYLE.cornerStyle;
  const logoDataUrl = link.qrStyle?.logoDataUrl;
  const ecLevel = resolveQrErrorCorrection(link.qrStyle);
  const trackingUrl = buildQrTrackingUrl(link.shortUrl);

  useEffect(() => {
    let cancelled = false;
    async function draw() {
      const QRCodeStyling = (await import("qr-code-styling")).default;
      if (cancelled) return;
      const qr = new QRCodeStyling({
        width: 148,
        height: 148,
        type: "svg",
        data: trackingUrl,
        margin: 4,
        qrOptions: { errorCorrectionLevel: ecLevel },
        dotsOptions: { color: fg, type: dot },
        cornersSquareOptions: { color: fg, type: corner },
        cornersDotOptions: {
          color: fg,
          type: corner === "square" ? "square" : "dot",
        },
        backgroundOptions: { color: bg },
        ...(logoDataUrl
          ? {
              image: logoDataUrl,
              imageOptions: {
                saveAsBlob: false,
                imageSize: 0.42,
                margin: 3,
                hideBackgroundDots: true,
              },
            }
          : {}),
      });
      if (ref.current) {
        ref.current.innerHTML = "";
        qr.append(ref.current);
      }
    }
    void draw();
    return () => {
      cancelled = true;
    };
  }, [trackingUrl, fg, bg, dot, corner, logoDataUrl, ecLevel]);

  return (
    <div
      className="flex flex-col items-center rounded-[10px] border border-border p-3"
      style={{ backgroundColor: bg }}
    >
      <div ref={ref} className="h-[148px] w-[148px]" />
      {link.qrStyle?.frameText ? (
        <p
          className="mt-1.5 max-w-[140px] truncate text-xs font-semibold"
          style={{ color: fg }}
        >
          {link.qrStyle.frameText}
        </p>
      ) : null}
    </div>
  );
}

export function QrGalleryView() {
  const { globalSearch, setGlobalSearch, openCreateSheet, openQrStudio } =
    useDashboard();

  const query = useInfiniteQuery({
    queryKey: ["dashboard-links", { view: "qr", query: globalSearch.trim() }],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams();
      if (globalSearch.trim()) params.set("query", globalSearch.trim());
      params.set("limit", "12");
      if (pageParam) params.set("cursor", pageParam);
      const res = await fetch(`/api/v1/links?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to load QR codes");
      return (await res.json()) as LinksPagePayload;
    },
    getNextPageParam: (last) => last.nextCursor,
  });

  const items = useMemo(
    () => query.data?.pages.flatMap((p) => p.items) ?? [],
    [query.data],
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            QR Codes
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Customise colours, dots, logos, and frames — every QR encodes{" "}
            <code className="font-mono">?qr=1</code> for separate scan tracking.
          </p>
        </div>

        <div className="relative w-full sm:w-64">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={globalSearch}
            onChange={(e) => setGlobalSearch(e.target.value)}
            placeholder="Filter QR codes…"
            aria-label="Filter QR codes"
            className="h-9 pl-9 text-sm"
          />
        </div>
      </div>

      {query.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="space-y-3 rounded-[12px] border border-border bg-card p-5"
            >
              <Skeleton className="mx-auto h-40 w-40 rounded-[10px]" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-9 w-full rounded-[8px]" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-[12px] border border-border bg-card px-6 py-14 text-center">
          <QrCode
            className="mx-auto h-10 w-10 text-muted-foreground"
            aria-hidden="true"
          />
          <h2 className="mt-4 text-base font-semibold">No QR codes yet</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Create a short link to generate a customisable QR code.
          </p>
          <Button
            type="button"
            onClick={openCreateSheet}
            className="mt-5 h-10 gap-1.5 rounded-[8px] bg-primary text-primary-foreground hover:bg-primary-hover"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Create link
          </Button>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((link) => (
              <article
                key={link.id}
                data-testid={`qr-card-${link.code}`}
                className="flex flex-col justify-between rounded-[12px] border border-border bg-card p-5 shadow-2xs"
              >
                <div className="flex flex-col items-center">
                  <QrMiniPreview link={link} />
                  <h2 className="mt-3 w-full truncate text-center text-sm font-semibold text-foreground">
                    {link.title || link.code}
                  </h2>
                  <p className="mt-0.5 w-full truncate text-center font-mono text-xs text-primary">
                    {link.shortUrl}
                  </p>
                  <p className="mt-1 w-full truncate text-center text-xs text-muted-foreground">
                    {link.longUrl}
                  </p>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => openQrStudio(link)}
                  data-testid={`open-qr-studio-${link.code}`}
                  className="mt-4 h-10 w-full gap-2 rounded-[8px] text-xs font-medium"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open QR Studio</span>
                </Button>
              </article>
            ))}
          </div>

          {query.hasNextPage ? (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
                className="h-10 gap-2 rounded-[8px]"
              >
                {query.isFetchingNextPage ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : null}
                <span>Load more</span>
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

