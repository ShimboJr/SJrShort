"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Download,
  FileText,
  ImagePlus,
  Loader2,
  Save,
  Trash2,
} from "lucide-react";
import type QRCodeStylingType from "qr-code-styling";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { LinkQrStyle } from "@/lib/db/schema";
import type { DashboardLinkDto } from "@/lib/links/manage";
import {
  buildQrTrackingUrl,
  DEFAULT_QR_STYLE,
  getContrastRatio,
  resolveQrErrorCorrection,
} from "@/lib/qr/contrast";

const MAX_LOGO_BYTES = 200 * 1024; // 200 KB
const ALLOWED_LOGO_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/svg+xml",
]);

interface QrStudioDialogProps {
  link: DashboardLinkDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function QrStudioDialog({
  link,
  open,
  onOpenChange,
}: QrStudioDialogProps) {
  const queryClient = useQueryClient();
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const qrRef = useRef<QRCodeStylingType | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const initialStyle = useMemo<LinkQrStyle>(
    () => ({
      fgColor: link?.qrStyle?.fgColor ?? DEFAULT_QR_STYLE.fgColor,
      bgColor: link?.qrStyle?.bgColor ?? DEFAULT_QR_STYLE.bgColor,
      dotStyle: link?.qrStyle?.dotStyle ?? DEFAULT_QR_STYLE.dotStyle,
      cornerStyle: link?.qrStyle?.cornerStyle ?? DEFAULT_QR_STYLE.cornerStyle,
      size: link?.qrStyle?.size ?? DEFAULT_QR_STYLE.size,
      frameText: link?.qrStyle?.frameText ?? "",
      logoDataUrl: link?.qrStyle?.logoDataUrl,
    }),
    [link],
  );

  const [fgColor, setFgColor] = useState(initialStyle.fgColor ?? "#0F172A");
  const [bgColor, setBgColor] = useState(initialStyle.bgColor ?? "#FFFFFF");
  const [dotStyle, setDotStyle] = useState<"square" | "rounded" | "dots">(
    initialStyle.dotStyle === "square" ||
      initialStyle.dotStyle === "dots" ||
      initialStyle.dotStyle === "rounded"
      ? initialStyle.dotStyle
      : "rounded",
  );
  const [cornerStyle, setCornerStyle] = useState<
    "square" | "dot" | "extra-rounded"
  >(initialStyle.cornerStyle ?? "extra-rounded");
  const [frameText, setFrameText] = useState(initialStyle.frameText ?? "");
  const [size, setSize] = useState<number>(initialStyle.size ?? 512);
  const [logoDataUrl, setLogoDataUrl] = useState<string | undefined>(
    initialStyle.logoDataUrl,
  );
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  // Reset form state when opening a different link
  const linkId = link?.id ?? null;
  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      setFgColor(initialStyle.fgColor ?? "#0F172A");
      setBgColor(initialStyle.bgColor ?? "#FFFFFF");
      setDotStyle(
        initialStyle.dotStyle === "square" ||
          initialStyle.dotStyle === "dots" ||
          initialStyle.dotStyle === "rounded"
          ? initialStyle.dotStyle
          : "rounded",
      );
      setCornerStyle(initialStyle.cornerStyle ?? "extra-rounded");
      setFrameText(initialStyle.frameText ?? "");
      setSize(initialStyle.size ?? 512);
      setLogoDataUrl(initialStyle.logoDataUrl);
    });
    return () => window.cancelAnimationFrame(id);
  }, [linkId, initialStyle]);

  const contrastRatio = getContrastRatio(fgColor, bgColor);
  const lowContrast = contrastRatio < 3;
  const ecLevel = resolveQrErrorCorrection({ logoDataUrl });
  const trackingUrl = link ? buildQrTrackingUrl(link.shortUrl) : "";

  // Render live 240px preview using qr-code-styling
  useEffect(() => {
    if (!open || !trackingUrl) return;
    let cancelled = false;

    async function buildPreview() {
      const QRCodeStyling = (await import("qr-code-styling")).default;
      if (cancelled) return;

      const qr = new QRCodeStyling({
        width: 240,
        height: 240,
        type: "svg",
        data: trackingUrl,
        margin: 8,
        qrOptions: {
          errorCorrectionLevel: ecLevel,
        },
        dotsOptions: {
          color: fgColor,
          type: dotStyle,
        },
        cornersSquareOptions: {
          color: fgColor,
          type: cornerStyle,
        },
        cornersDotOptions: {
          color: fgColor,
          type: cornerStyle === "square" ? "square" : "dot",
        },
        backgroundOptions: {
          color: bgColor,
        },
        ...(logoDataUrl
          ? {
              image: logoDataUrl,
              imageOptions: {
                // logoDataUrl is already an inline data: URI; disabling saveAsBlob avoids
                // qr-code-styling issuing an XHR("GET", "data:...") blocked by CSP connect-src.
                saveAsBlob: false,
                // 0.42 linear ratio -> ~17.6% of QR area (<= 22% cap)
                imageSize: 0.42,
                margin: 4,
                hideBackgroundDots: true,
              },
            }
          : {}),
      });

      qrRef.current = qr;
      if (previewContainerRef.current) {
        previewContainerRef.current.innerHTML = "";
        qr.append(previewContainerRef.current);
      }
    }

    void buildPreview();
    return () => {
      cancelled = true;
    };
  }, [open, trackingUrl, fgColor, bgColor, dotStyle, cornerStyle, logoDataUrl, ecLevel]);

  const saveStyleMutation = useMutation({
    mutationFn: async () => {
      if (!link) throw new Error("No link selected");
      const payload: LinkQrStyle = {
        fgColor,
        bgColor,
        dotStyle,
        cornerStyle,
        size,
        ecLevel,
        ...(frameText.trim() ? { frameText: frameText.trim() } : {}),
        ...(logoDataUrl ? { logoDataUrl } : {}),
      };

      const res = await fetch(`/api/v1/links/${link.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ qrStyle: payload }),
      });

      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        throw new Error(err.error?.message ?? "Failed to save QR style");
      }
      return (await res.json()) as DashboardLinkDto;
    },
    onSuccess: () => {
      toast.success("QR style saved");
      void queryClient.invalidateQueries({ queryKey: ["dashboard-links"] });
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Reset input value so picking the same file again after removing fires onChange
    e.target.value = "";
    if (!file) return;

    const normalizedType = file.type.toLowerCase();
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    const validByType = ALLOWED_LOGO_TYPES.has(normalizedType);
    const validByExt =
      !normalizedType && (ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "svg");

    if (!validByType && !validByExt) {
      toast.error("Logo must be a PNG, JPG, or SVG image.");
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      toast.error("Logo image must be 200 KB or smaller.");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      let dataUrl = reader.result;
      // Normalize non-standard mobile MIME prefixes (e.g. image/jpg or empty type -> octet-stream)
      // so both SVG rendering and server-side Zod validation succeed.
      const canonicalMime =
        normalizedType === "image/png" || ext === "png"
          ? "image/png"
          : normalizedType === "image/svg+xml" || ext === "svg"
            ? "image/svg+xml"
            : "image/jpeg";
      const base64Idx = dataUrl.indexOf(";base64,");
      if (base64Idx !== -1) {
        dataUrl = `data:${canonicalMime}${dataUrl.slice(base64Idx)}`;
      }
      setLogoDataUrl(dataUrl);
      toast.info("Logo added — error correction raised to H for reliable scanning.");
    };
    reader.onerror = () => {
      toast.error("Could not read logo file. Please try another image.");
    };
    reader.readAsDataURL(file);
  }

  async function buildSizedQrInstance(renderSize: number, type: "canvas" | "svg") {
    const QRCodeStyling = (await import("qr-code-styling")).default;
    return new QRCodeStyling({
      width: renderSize,
      height: renderSize,
      type,
      data: trackingUrl,
      margin: Math.round(renderSize * 0.03),
      qrOptions: { errorCorrectionLevel: ecLevel },
      dotsOptions: { color: fgColor, type: dotStyle },
      cornersSquareOptions: { color: fgColor, type: cornerStyle },
      cornersDotOptions: {
        color: fgColor,
        type: cornerStyle === "square" ? "square" : "dot",
      },
      backgroundOptions: { color: bgColor },
      ...(logoDataUrl
        ? {
            image: logoDataUrl,
            imageOptions: {
              saveAsBlob: false,
              imageSize: 0.42,
              margin: 6,
              hideBackgroundDots: true,
            },
          }
        : {}),
    });
  }

  async function handleDownload(extension: "png" | "svg") {
    if (!link) return;
    const qr = await buildSizedQrInstance(size, extension === "svg" ? "svg" : "canvas");
    await qr.download({
      name: `sjr-${link.code}`,
      extension,
    });
  }

  async function handleDownloadPdf() {
    if (!link) return;
    setDownloadingPdf(true);
    try {
      const [{ jsPDF }, qr] = await Promise.all([
        import("jspdf"),
        buildSizedQrInstance(size, "canvas"),
      ]);

      const rawBlob = await qr.getRawData("png");
      if (!rawBlob || !(rawBlob instanceof Blob)) {
        throw new Error("Could not render QR image for PDF.");
      }

      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(rawBlob);
      });

      const doc = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4",
      });

      const qrSizeMm = 90;
      const x = (210 - qrSizeMm) / 2;
      const y = 40;

      doc.setFillColor(bgColor);
      doc.roundedRect(x - 6, y - 6, qrSizeMm + 12, qrSizeMm + (frameText.trim() ? 24 : 12), 4, 4, "F");
      doc.addImage(dataUrl, "PNG", x, y, qrSizeMm, qrSizeMm);

      if (frameText.trim()) {
        doc.setTextColor(fgColor);
        doc.setFontSize(16);
        doc.text(frameText.trim(), 105, y + qrSizeMm + 11, { align: "center" });
      }

      doc.setTextColor("#64748B");
      doc.setFontSize(10);
      doc.text(link.shortUrl, 105, y + qrSizeMm + 28, { align: "center" });

      doc.save(`sjr-${link.code}.pdf`);
    } catch {
      toast.error("Failed to generate PDF.");
    } finally {
      setDownloadingPdf(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-[12px] border border-border bg-card p-6 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">QR Studio</DialogTitle>
          <DialogDescription className="break-all font-mono text-xs text-muted-foreground">
            {trackingUrl}
          </DialogDescription>
        </DialogHeader>

        {link ? (
          <div className="mt-2 grid gap-6 md:grid-cols-[260px_1fr]">
            {/* Preview column */}
            <div className="flex flex-col items-center gap-3">
              <div
                className="flex flex-col items-center rounded-[12px] border border-border p-3 shadow-xs"
                style={{ backgroundColor: bgColor }}
              >
                <div
                  ref={previewContainerRef}
                  className="h-[240px] w-[240px]"
                  aria-label={`QR preview for ${link.shortUrl}`}
                />
                {frameText.trim() ? (
                  <p
                    className="mt-2 max-w-[230px] truncate text-center text-sm font-semibold"
                    style={{ color: fgColor }}
                  >
                    {frameText.trim()}
                  </p>
                ) : null}
              </div>

              <div className="flex w-full items-center justify-between text-xs text-muted-foreground">
                <span>Error correction: {ecLevel}</span>
                <span>Contrast: {contrastRatio}:1</span>
              </div>

              {lowContrast ? (
                <div
                  role="alert"
                  className="flex w-full items-start gap-2 rounded-[8px] border border-warning/40 bg-warning/10 p-2.5 text-xs text-foreground"
                >
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                    aria-hidden="true"
                  />
                  <span>
                    Low contrast ({contrastRatio}:1). Use at least 3:1 so phone
                    cameras can scan reliably.
                  </span>
                </div>
              ) : null}

              <div className="grid w-full grid-cols-3 gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleDownload("png")}
                  className="h-10 gap-1.5 rounded-[8px] bg-primary text-xs text-primary-foreground hover:bg-primary-hover"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  PNG
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleDownload("svg")}
                  className="h-10 gap-1.5 rounded-[8px] text-xs"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  SVG
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={downloadingPdf}
                  onClick={() => void handleDownloadPdf()}
                  className="h-10 gap-1.5 rounded-[8px] text-xs"
                >
                  {downloadingPdf ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  PDF
                </Button>
              </div>
            </div>

            {/* Controls column */}
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="qr-fg-color" className="text-xs font-medium">
                    Foreground
                  </Label>
                  <div className="mt-1.5 flex items-center gap-2">
                    <input
                      id="qr-fg-color"
                      type="color"
                      value={fgColor}
                      onChange={(e) => setFgColor(e.target.value)}
                      className="h-9 w-11 cursor-pointer rounded-[6px] border border-input bg-transparent p-0.5"
                    />
                    <Input
                      value={fgColor}
                      onChange={(e) => setFgColor(e.target.value)}
                      aria-label="Foreground hex color"
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                </div>
                <div>
                  <Label htmlFor="qr-bg-color" className="text-xs font-medium">
                    Background
                  </Label>
                  <div className="mt-1.5 flex items-center gap-2">
                    <input
                      id="qr-bg-color"
                      type="color"
                      value={bgColor}
                      onChange={(e) => setBgColor(e.target.value)}
                      className="h-9 w-11 cursor-pointer rounded-[6px] border border-input bg-transparent p-0.5"
                    />
                    <Input
                      value={bgColor}
                      onChange={(e) => setBgColor(e.target.value)}
                      aria-label="Background hex color"
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="qr-dot-style" className="text-xs font-medium">
                    Dot style
                  </Label>
                  <select
                    id="qr-dot-style"
                    value={dotStyle}
                    onChange={(e) =>
                      setDotStyle(e.target.value as "square" | "rounded" | "dots")
                    }
                    className="mt-1.5 h-9 w-full rounded-[8px] border border-input bg-background px-2.5 text-sm"
                  >
                    <option value="rounded">Rounded</option>
                    <option value="square">Square</option>
                    <option value="dots">Dots</option>
                  </select>
                </div>

                <div>
                  <Label htmlFor="qr-corner-style" className="text-xs font-medium">
                    Corner style
                  </Label>
                  <select
                    id="qr-corner-style"
                    value={cornerStyle}
                    onChange={(e) =>
                      setCornerStyle(
                        e.target.value as "square" | "dot" | "extra-rounded",
                      )
                    }
                    className="mt-1.5 h-9 w-full rounded-[8px] border border-input bg-background px-2.5 text-sm"
                  >
                    <option value="extra-rounded">Rounded</option>
                    <option value="square">Square</option>
                    <option value="dot">Dot</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="qr-frame-text" className="text-xs font-medium">
                    Frame caption (optional)
                  </Label>
                  <Input
                    id="qr-frame-text"
                    value={frameText}
                    maxLength={40}
                    onChange={(e) => setFrameText(e.target.value)}
                    placeholder="Scan me"
                    className="mt-1.5 h-9 text-sm"
                  />
                </div>
                <div>
                  <Label htmlFor="qr-export-size" className="text-xs font-medium">
                    Export size
                  </Label>
                  <select
                    id="qr-export-size"
                    value={size}
                    onChange={(e) => setSize(Number(e.target.value))}
                    className="mt-1.5 h-9 w-full rounded-[8px] border border-input bg-background px-2.5 text-sm"
                  >
                    <option value={256}>256 × 256 px</option>
                    <option value={512}>512 × 512 px</option>
                    <option value={1024}>1024 × 1024 px</option>
                  </select>
                </div>
              </div>

              <div>
                <Label className="text-xs font-medium">
                  Centre logo (optional, PNG/JPG/SVG, max 200 KB)
                </Label>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/svg+xml"
                    onChange={handleLogoUpload}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    className="h-9 gap-1.5 rounded-[8px] text-xs"
                  >
                    <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{logoDataUrl ? "Replace logo" : "Upload logo"}</span>
                  </Button>
                  {logoDataUrl ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setLogoDataUrl(undefined);
                        if (fileInputRef.current) fileInputRef.current.value = "";
                      }}
                      className="h-9 gap-1 text-xs text-destructive hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Remove
                    </Button>
                  ) : null}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onOpenChange(false)}
                  className="h-10 rounded-[8px]"
                >
                  Close
                </Button>
                <Button
                  type="button"
                  disabled={saveStyleMutation.isPending}
                  onClick={() => saveStyleMutation.mutate()}
                  className="h-10 gap-2 rounded-[8px] bg-primary text-primary-foreground hover:bg-primary-hover"
                >
                  {saveStyleMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Save className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>Save style</span>
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

