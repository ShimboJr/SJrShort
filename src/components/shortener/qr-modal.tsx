"use client";

import { Download, Lock } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type QRCodeStylingType from "qr-code-styling";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface QrModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  code: string;
  shortUrl: string;
}

export function QrModal({ open, onOpenChange, code, shortUrl }: QrModalProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const qrInstanceRef = useRef<QRCodeStylingType | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!open || !shortUrl) return;
    let cancelled = false;

    async function renderQr() {
      const QRCodeStyling = (await import("qr-code-styling")).default;
      if (cancelled) return;

      const qr = new QRCodeStyling({
        width: 256,
        height: 256,
        type: "svg",
        data: shortUrl,
        margin: 8,
        qrOptions: {
          errorCorrectionLevel: "M",
        },
        dotsOptions: {
          color: "#0F172A",
          type: "rounded",
        },
        cornersSquareOptions: {
          color: "#0F172A",
          type: "extra-rounded",
        },
        cornersDotOptions: {
          color: "#0F172A",
          type: "dot",
        },
        backgroundOptions: {
          color: "#FFFFFF",
        },
      });

      qrInstanceRef.current = qr;
      if (containerRef.current) {
        containerRef.current.innerHTML = "";
        qr.append(containerRef.current);
      }
      setReady(true);
    }

    void renderQr();

    return () => {
      cancelled = true;
    };
  }, [open, shortUrl]);

  async function handleDownload(extension: "png" | "svg") {
    if (!qrInstanceRef.current) return;
    await qrInstanceRef.current.download({
      name: `sjr-${code}`,
      extension,
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-[12px] border border-border bg-card p-6 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold text-foreground">
            QR Code
          </DialogTitle>
          <DialogDescription className="break-all font-mono text-xs text-muted-foreground">
            {shortUrl}
          </DialogDescription>
        </DialogHeader>

        <div className="mt-2 flex flex-col items-center gap-5">
          <div
            className="flex h-[272px] w-[272px] items-center justify-center rounded-[12px] border border-border bg-white p-2 shadow-xs"
            aria-label={`QR code for ${shortUrl}`}
          >
            <div ref={containerRef} className="h-[256px] w-[256px]" />
          </div>

          {/* Download actions */}
          <div className="grid w-full grid-cols-2 gap-3">
            <Button
              type="button"
              disabled={!ready}
              onClick={() => void handleDownload("png")}
              className="h-11 gap-2 rounded-[8px] bg-primary text-primary-foreground hover:bg-primary-hover"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Download PNG</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!ready}
              onClick={() => void handleDownload("svg")}
              className="h-11 gap-2 rounded-[8px] border-border"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Download SVG</span>
            </Button>
          </div>

          {/* Customisation teaser */}
          <div className="w-full rounded-[8px] border border-border bg-background/70 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Custom colours &amp; logo
              </span>
              <Link
                href="/signin"
                className="text-xs font-medium text-primary underline-offset-4 hover:underline"
              >
                Sign in to customise
              </Link>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 opacity-55">
              <label className="flex items-center justify-between rounded-[8px] border border-border bg-card px-2.5 py-2 text-xs text-muted-foreground">
                <span>Foreground</span>
                <input
                  type="color"
                  defaultValue="#0F172A"
                  disabled
                  aria-label="Foreground color (sign in to customise)"
                  className="h-6 w-8 cursor-not-allowed rounded border-0 bg-transparent"
                />
              </label>
              <label className="flex items-center justify-between rounded-[8px] border border-border bg-card px-2.5 py-2 text-xs text-muted-foreground">
                <span>Background</span>
                <input
                  type="color"
                  defaultValue="#FFFFFF"
                  disabled
                  aria-label="Background color (sign in to customise)"
                  className="h-6 w-8 cursor-not-allowed rounded border-0 bg-transparent"
                />
              </label>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

