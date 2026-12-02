"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Loader2,
  Lock,
  Plus,
  X,
} from "lucide-react";
import type QRCodeStylingType from "qr-code-styling";
import { useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ALIAS_REGEX } from "@/lib/config";
import type { LinkQrStyle } from "@/lib/db/schema";
import type { DashboardLinkDto, TagSummary } from "@/lib/links/manage";
import {
  buildQrTrackingUrl,
  DEFAULT_QR_STYLE,
  getContrastRatio,
} from "@/lib/qr/contrast";

const linkFormSchema = z.object({
  longUrl: z
    .string()
    .trim()
    .min(1, "Destination URL is required.")
    .max(2048, "URL must be at most 2,048 characters."),
  title: z.string().trim().max(200, "Title must be at most 200 characters."),
  alias: z
    .string()
    .trim()
    .refine(
      (v) => v === "" || ALIAS_REGEX.test(v),
      "3–32 characters using letters, numbers, hyphens, or underscores.",
    ),
  notes: z.string().trim().max(2000, "Notes must be at most 2,000 characters."),
  status: z.enum(["active", "disabled", "archived"]),
});

type LinkFormValues = z.infer<typeof linkFormSchema>;

interface LinkEditorSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingLink: DashboardLinkDto | null;
  baseUrl: string;
}

interface AliasCheckState {
  status: "idle" | "checking" | "available" | "unavailable";
  message?: string;
}

export function LinkEditorSheet({
  open,
  onOpenChange,
  editingLink,
  baseUrl,
}: LinkEditorSheetProps) {
  const queryClient = useQueryClient();
  const isEditing = Boolean(editingLink);
  const cleanBase = baseUrl.replace(/\/+$/, "");

  const [selectedTagIds, setSelectedTagIds] = useState<number[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [aliasCheck, setAliasCheck] = useState<AliasCheckState>({
    status: "idle",
  });
  const [qrFg, setQrFg] = useState(DEFAULT_QR_STYLE.fgColor);
  const [qrBg, setQrBg] = useState(DEFAULT_QR_STYLE.bgColor);
  const [qrDot, setQrDot] = useState<"square" | "rounded" | "dots">("rounded");
  const [qrCorner, setQrCorner] = useState<"square" | "dot" | "extra-rounded">(
    "extra-rounded",
  );
  const [qrDirty, setQrDirty] = useState(false);
  const [tagsDirty, setTagsDirty] = useState(false);

  const qrContainerRef = useRef<HTMLDivElement | null>(null);
  const qrRef = useRef<QRCodeStylingType | null>(null);

  const form = useForm<LinkFormValues>({
    resolver: zodResolver(linkFormSchema),
    defaultValues: {
      longUrl: "",
      title: "",
      alias: "",
      notes: "",
      status: "active",
    },
    mode: "onChange",
  });

  const watchedAlias = useWatch({ control: form.control, name: "alias" });
  const watchedLongUrl = useWatch({ control: form.control, name: "longUrl" });

  // Load user's tags
  const tagsQuery = useQuery({
    queryKey: ["dashboard-tags"],
    queryFn: async () => {
      const res = await fetch("/api/v1/tags");
      if (!res.ok) throw new Error("Failed to load tags");
      const data = (await res.json()) as {
        items: Array<TagSummary & { linkCount: number }>;
      };
      return data.items;
    },
    enabled: open,
  });

  // Sync form when opening for create vs edit
  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      if (editingLink) {
        form.reset({
          longUrl: editingLink.longUrl,
          title: editingLink.title ?? "",
          alias: editingLink.code,
          notes: editingLink.notes ?? "",
          status:
            editingLink.status === "disabled" || editingLink.status === "archived"
              ? editingLink.status
              : "active",
        });
        setSelectedTagIds(editingLink.tags.map((t) => t.id));
        setQrFg(editingLink.qrStyle?.fgColor ?? DEFAULT_QR_STYLE.fgColor);
        setQrBg(editingLink.qrStyle?.bgColor ?? DEFAULT_QR_STYLE.bgColor);
        setQrDot(
          editingLink.qrStyle?.dotStyle === "square" ||
            editingLink.qrStyle?.dotStyle === "dots" ||
            editingLink.qrStyle?.dotStyle === "rounded"
            ? editingLink.qrStyle.dotStyle
            : "rounded",
        );
        setQrCorner(editingLink.qrStyle?.cornerStyle ?? "extra-rounded");
      } else {
        form.reset({
          longUrl: "",
          title: "",
          alias: "",
          notes: "",
          status: "active",
        });
        setSelectedTagIds([]);
        setQrFg(DEFAULT_QR_STYLE.fgColor);
        setQrBg(DEFAULT_QR_STYLE.bgColor);
        setQrDot("rounded");
        setQrCorner("extra-rounded");
      }
      setTagInput("");
      setAliasCheck({ status: "idle" });
      setQrDirty(false);
      setTagsDirty(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, editingLink, form]);

  // Debounced alias availability check
  const aliasLocked = Boolean(editingLink?.aliasChangedAt);
  useEffect(() => {
    const trimmed = (watchedAlias ?? "").trim();
    if (!open || !trimmed || aliasLocked || trimmed === editingLink?.code) {
      const id = window.requestAnimationFrame(() =>
        setAliasCheck({ status: "idle" }),
      );
      return () => window.cancelAnimationFrame(id);
    }

    if (!ALIAS_REGEX.test(trimmed)) {
      const id = window.requestAnimationFrame(() =>
        setAliasCheck({
          status: "unavailable",
          message: "Must be 3–32 chars (letters, numbers, -, _).",
        }),
      );
      return () => window.cancelAnimationFrame(id);
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setAliasCheck({ status: "checking" });
      try {
        const res = await fetch(
          `/api/v1/links/check-alias?alias=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal },
        );
        if (!res.ok) {
          setAliasCheck({ status: "idle" });
          return;
        }
        const data = (await res.json()) as {
          available: boolean;
          reason?: string;
        };
        if (data.available) {
          setAliasCheck({ status: "available", message: "Alias is available" });
        } else {
          setAliasCheck({
            status: "unavailable",
            message:
              data.reason === "reserved"
                ? "This alias is reserved."
                : data.reason === "taken"
                  ? "This alias is already taken."
                  : "Invalid alias format.",
          });
        }
      } catch {
        // Ignore aborted check.
      }
    }, 300);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [watchedAlias, open, aliasLocked, editingLink?.code]);

  // Live QR preview inside QR tab
  const previewShortUrl = `${cleanBase}/${(watchedAlias ?? "").trim() || editingLink?.code || "preview"}`;
  const qrTargetUrl = buildQrTrackingUrl(previewShortUrl);
  const qrContrast = getContrastRatio(qrFg, qrBg);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function renderPreview() {
      const QRCodeStyling = (await import("qr-code-styling")).default;
      if (cancelled) return;
      const qr = new QRCodeStyling({
        width: 192,
        height: 192,
        type: "svg",
        data: qrTargetUrl,
        margin: 6,
        qrOptions: { errorCorrectionLevel: "M" },
        dotsOptions: { color: qrFg, type: qrDot },
        cornersSquareOptions: { color: qrFg, type: qrCorner },
        cornersDotOptions: {
          color: qrFg,
          type: qrCorner === "square" ? "square" : "dot",
        },
        backgroundOptions: { color: qrBg },
      });
      qrRef.current = qr;
      if (qrContainerRef.current) {
        qrContainerRef.current.innerHTML = "";
        qr.append(qrContainerRef.current);
      }
    }
    void renderPreview();
    return () => {
      cancelled = true;
    };
  }, [open, qrTargetUrl, qrFg, qrBg, qrDot, qrCorner]);

  // Create-on-type tag mutation
  const createTagMutation = useMutation({
    mutationFn: async (name: string) => {
      const res = await fetch("/api/v1/tags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = (await res.json()) as TagSummary & {
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new Error(data.error?.message ?? "Failed to create tag");
      }
      return data;
    },
    onSuccess: (tag) => {
      setSelectedTagIds((prev) =>
        prev.includes(tag.id) ? prev : [...prev, tag.id],
      );
      setTagsDirty(true);
      setTagInput("");
      void queryClient.invalidateQueries({ queryKey: ["dashboard-tags"] });
      toast.success(`Tag "${tag.name}" created`);
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  // Save link mutation (create or patch)
  const saveMutation = useMutation({
    mutationFn: async (values: LinkFormValues) => {
      const qrStyle: LinkQrStyle = {
        fgColor: qrFg,
        bgColor: qrBg,
        dotStyle: qrDot,
        cornerStyle: qrCorner,
      };

      if (editingLink) {
        const res = await fetch(`/api/v1/links/${editingLink.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            longUrl: values.longUrl,
            title: values.title || null,
            notes: values.notes || null,
            status: editingLink.status === "blocked" ? undefined : values.status,
            ...(values.alias && values.alias !== editingLink.code && !aliasLocked
              ? { alias: values.alias }
              : {}),
            tagIds: selectedTagIds,
            qrStyle,
          }),
        });
        const data = (await res.json()) as DashboardLinkDto & {
          error?: { message?: string };
        };
        if (!res.ok) {
          throw new Error(data.error?.message ?? "Failed to update link");
        }
        return data;
      }

      const res = await fetch("/api/v1/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: values.longUrl,
          title: values.title || undefined,
          notes: values.notes || undefined,
          alias: values.alias || undefined,
          tagIds: selectedTagIds,
          qrStyle,
        }),
      });
      const data = (await res.json()) as {
        code?: string;
        shortUrl?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new Error(data.error?.message ?? "Failed to create link");
      }
      return data;
    },
    onSuccess: () => {
      toast.success(isEditing ? "Link updated" : "Short link created");
      void queryClient.invalidateQueries({ queryKey: ["dashboard-links"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-tags"] });
      onOpenChange(false);
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const isDirty = form.formState.isDirty || qrDirty || tagsDirty;

  function handleRequestOpenChange(nextOpen: boolean) {
    if (!nextOpen && isDirty && !saveMutation.isPending) {
      const confirmed = window.confirm(
        "You have unsaved changes. Discard them and close?",
      );
      if (!confirmed) return;
    }
    onOpenChange(nextOpen);
  }

  const allTags = tagsQuery.data ?? [];
  const filteredTags = allTags.filter(
    (t) =>
      !selectedTagIds.includes(t.id) &&
      t.name.toLowerCase().includes(tagInput.trim().toLowerCase()),
  );
  const canCreateTag =
    tagInput.trim().length > 0 &&
    !allTags.some(
      (t) => t.name.toLowerCase() === tagInput.trim().toLowerCase(),
    );

  return (
    <Sheet open={open} onOpenChange={handleRequestOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col overflow-hidden p-0 sm:max-w-xl"
      >
        <SheetHeader className="border-b border-border px-6 py-4">
          <SheetTitle className="text-base font-semibold">
            {isEditing ? "Edit link" : "Create link"}
          </SheetTitle>
          <SheetDescription className="text-xs text-muted-foreground">
            {isEditing
              ? "Destination and status updates propagate to edge redirects immediately."
              : "Shorten a destination URL with an optional custom back-half, tags, and QR style."}
          </SheetDescription>
        </SheetHeader>

        <form
          id="link-editor-form"
          onSubmit={form.handleSubmit((vals) => saveMutation.mutate(vals))}
          className="flex flex-1 flex-col overflow-hidden"
          noValidate
        >
          <Tabs
            defaultValue="basics"
            className="flex flex-1 flex-col overflow-hidden"
          >
            <div className="border-b border-border px-6 py-2.5">
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="basics">Basics</TabsTrigger>
                <TabsTrigger value="qr">QR</TabsTrigger>
                <TabsTrigger value="advanced">Advanced</TabsTrigger>
              </TabsList>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5">
              {/* BASICS TAB */}
              <TabsContent value="basics" className="mt-0 space-y-4">
                <div>
                  <Label htmlFor="editor-long-url" className="text-xs font-medium">
                    Destination URL <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="editor-long-url"
                    type="url"
                    placeholder="https://example.com/your-page"
                    {...form.register("longUrl")}
                    aria-invalid={Boolean(form.formState.errors.longUrl)}
                    className="mt-1.5 h-10 text-sm"
                  />
                  {form.formState.errors.longUrl ? (
                    <p
                      role="alert"
                      className="mt-1 text-xs font-medium text-destructive"
                    >
                      {form.formState.errors.longUrl.message}
                    </p>
                  ) : watchedLongUrl ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Validated on save against unsafe schemes and blocked domains.
                    </p>
                  ) : null}
                </div>

                <div>
                  <Label htmlFor="editor-title" className="text-xs font-medium">
                    Title
                  </Label>
                  <Input
                    id="editor-title"
                    placeholder="Spring campaign landing page"
                    {...form.register("title")}
                    className="mt-1.5 h-10 text-sm"
                  />
                  {form.formState.errors.title ? (
                    <p className="mt-1 text-xs text-destructive">
                      {form.formState.errors.title.message}
                    </p>
                  ) : null}
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <Label htmlFor="editor-alias" className="text-xs font-medium">
                      Custom back-half{" "}
                      <span className="font-normal text-muted-foreground">
                        (optional)
                      </span>
                    </Label>
                    {aliasLocked ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                        <Lock className="h-3 w-3" aria-hidden="true" />
                        Already changed once
                      </span>
                    ) : null}
                  </div>

                  <div className="relative mt-1.5">
                    <Input
                      id="editor-alias"
                      placeholder="launch-2026"
                      disabled={aliasLocked}
                      {...form.register("alias")}
                      className="h-10 pr-9 font-mono text-sm"
                    />
                    <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2">
                      {aliasCheck.status === "checking" ? (
                        <Loader2
                          className="h-4 w-4 animate-spin text-muted-foreground"
                          aria-hidden="true"
                        />
                      ) : aliasCheck.status === "available" ? (
                        <Check
                          className="h-4 w-4 text-success"
                          aria-label="Alias available"
                        />
                      ) : aliasCheck.status === "unavailable" ? (
                        <X
                          className="h-4 w-4 text-destructive"
                          aria-label="Alias unavailable"
                        />
                      ) : null}
                    </span>
                  </div>

                  <p className="mt-1.5 break-all font-mono text-xs text-muted-foreground">
                    Preview: <span className="text-foreground">{previewShortUrl}</span>
                  </p>

                  {form.formState.errors.alias ? (
                    <p
                      role="alert"
                      className="mt-1 text-xs font-medium text-destructive"
                    >
                      {form.formState.errors.alias.message}
                    </p>
                  ) : aliasCheck.message ? (
                    <p
                      role="status"
                      data-testid="alias-availability-status"
                      className={
                        aliasCheck.status === "available"
                          ? "mt-1 text-xs font-medium text-success"
                          : "mt-1 text-xs font-medium text-destructive"
                      }
                    >
                      {aliasCheck.status === "available" ? "✓ " : "✗ "}
                      {aliasCheck.message}
                    </p>
                  ) : null}
                </div>

                {isEditing && editingLink?.status !== "blocked" ? (
                  <div>
                    <Label htmlFor="editor-status" className="text-xs font-medium">
                      Status
                    </Label>
                    <select
                      id="editor-status"
                      {...form.register("status")}
                      className="mt-1.5 h-10 w-full rounded-[8px] border border-input bg-background px-3 text-sm"
                    >
                      <option value="active">Active</option>
                      <option value="disabled">Disabled</option>
                      <option value="archived">Archived</option>
                    </select>
                  </div>
                ) : null}

                {/* Tags combobox with create-on-type */}
                <div>
                  <Label htmlFor="editor-tags-input" className="text-xs font-medium">
                    Tags
                  </Label>
                  {selectedTagIds.length > 0 ? (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {selectedTagIds.map((tagId) => {
                        const tag = allTags.find((t) => t.id === tagId);
                        if (!tag) return null;
                        return (
                          <Badge
                            key={tag.id}
                            variant="secondary"
                            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs"
                          >
                            <span>{tag.name}</span>
                            <button
                              type="button"
                              aria-label={`Remove tag ${tag.name}`}
                              onClick={() => {
                                setSelectedTagIds((prev) =>
                                  prev.filter((id) => id !== tag.id),
                                );
                                setTagsDirty(true);
                              }}
                              className="rounded-full p-0.5 hover:bg-muted-foreground/20"
                            >
                              <X className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </Badge>
                        );
                      })}
                    </div>
                  ) : null}

                  <div className="mt-2 flex gap-2">
                    <Input
                      id="editor-tags-input"
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && canCreateTag) {
                          e.preventDefault();
                          createTagMutation.mutate(tagInput.trim());
                        }
                      }}
                      placeholder="Filter or type a new tag…"
                      className="h-9 flex-1 text-sm"
                    />
                    {canCreateTag ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={createTagMutation.isPending}
                        onClick={() => createTagMutation.mutate(tagInput.trim())}
                        className="h-9 gap-1 rounded-[8px] text-xs"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        Create &ldquo;{tagInput.trim()}&rdquo;
                      </Button>
                    ) : null}
                  </div>

                  {filteredTags.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {filteredTags.slice(0, 12).map((tag) => (
                        <button
                          key={tag.id}
                          type="button"
                          onClick={() => {
                            setSelectedTagIds((prev) => [...prev, tag.id]);
                            setTagsDirty(true);
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-background px-2.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          {tag.name}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div>
                  <Label htmlFor="editor-notes" className="text-xs font-medium">
                    Notes
                  </Label>
                  <Textarea
                    id="editor-notes"
                    rows={3}
                    placeholder="Internal notes about this link or campaign…"
                    {...form.register("notes")}
                    className="mt-1.5 text-sm"
                  />
                </div>
              </TabsContent>

              {/* QR TAB */}
              <TabsContent value="qr" className="mt-0 space-y-4">
                <div className="flex flex-col items-center rounded-[12px] border border-border bg-background p-4">
                  <div
                    className="rounded-[10px] border border-border p-2.5"
                    style={{ backgroundColor: qrBg }}
                  >
                    <div ref={qrContainerRef} className="h-[192px] w-[192px]" />
                  </div>
                  <p className="mt-2 font-mono text-xs text-muted-foreground">
                    Encodes <span className="text-foreground">?qr=1</span> for
                    separate QR scan tracking
                  </p>
                  {qrContrast < 3 ? (
                    <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-warning">
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                      Low contrast ({qrContrast}:1) — aim for at least 3:1
                    </p>
                  ) : null}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="sheet-qr-fg" className="text-xs font-medium">
                      Foreground
                    </Label>
                    <div className="mt-1.5 flex items-center gap-2">
                      <input
                        id="sheet-qr-fg"
                        type="color"
                        value={qrFg}
                        onChange={(e) => {
                          setQrFg(e.target.value);
                          setQrDirty(true);
                        }}
                        className="h-9 w-10 cursor-pointer rounded border border-input p-0.5"
                      />
                      <Input
                        value={qrFg}
                        onChange={(e) => {
                          setQrFg(e.target.value);
                          setQrDirty(true);
                        }}
                        className="h-9 font-mono text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="sheet-qr-bg" className="text-xs font-medium">
                      Background
                    </Label>
                    <div className="mt-1.5 flex items-center gap-2">
                      <input
                        id="sheet-qr-bg"
                        type="color"
                        value={qrBg}
                        onChange={(e) => {
                          setQrBg(e.target.value);
                          setQrDirty(true);
                        }}
                        className="h-9 w-10 cursor-pointer rounded border border-input p-0.5"
                      />
                      <Input
                        value={qrBg}
                        onChange={(e) => {
                          setQrBg(e.target.value);
                          setQrDirty(true);
                        }}
                        className="h-9 font-mono text-xs"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="sheet-qr-dot" className="text-xs font-medium">
                      Dot style
                    </Label>
                    <select
                      id="sheet-qr-dot"
                      value={qrDot}
                      onChange={(e) => {
                        setQrDot(e.target.value as "square" | "rounded" | "dots");
                        setQrDirty(true);
                      }}
                      className="mt-1.5 h-9 w-full rounded-[8px] border border-input bg-background px-2.5 text-sm"
                    >
                      <option value="rounded">Rounded</option>
                      <option value="square">Square</option>
                      <option value="dots">Dots</option>
                    </select>
                  </div>
                  <div>
                    <Label
                      htmlFor="sheet-qr-corner"
                      className="text-xs font-medium"
                    >
                      Corner style
                    </Label>
                    <select
                      id="sheet-qr-corner"
                      value={qrCorner}
                      onChange={(e) => {
                        setQrCorner(
                          e.target.value as "square" | "dot" | "extra-rounded",
                        );
                        setQrDirty(true);
                      }}
                      className="mt-1.5 h-9 w-full rounded-[8px] border border-input bg-background px-2.5 text-sm"
                    >
                      <option value="extra-rounded">Rounded</option>
                      <option value="square">Square</option>
                      <option value="dot">Dot</option>
                    </select>
                  </div>
                </div>
              </TabsContent>

              {/* ADVANCED TAB (P09 layout preview) */}
              <TabsContent value="advanced" className="mt-0 space-y-4">
                <div className="rounded-[8px] border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                  Advanced link controls arrive in <strong className="text-foreground">P09</strong>.
                  Fields below are shown disabled to preview the final layout.
                </div>

                <div className="space-y-4 opacity-60">
                  <div>
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-medium">Expiration date</Label>
                      <Badge variant="outline" className="text-[10px]">
                        Coming in P09
                      </Badge>
                    </div>
                    <Input
                      type="datetime-local"
                      disabled
                      className="mt-1.5 h-10 cursor-not-allowed"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-medium">Max clicks cap</Label>
                      <Badge variant="outline" className="text-[10px]">
                        Coming in P09
                      </Badge>
                    </div>
                    <Input
                      type="number"
                      disabled
                      placeholder="Unlimited"
                      className="mt-1.5 h-10 cursor-not-allowed"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-medium">
                        Password protection
                      </Label>
                      <Badge variant="outline" className="text-[10px]">
                        Coming in P09
                      </Badge>
                    </div>
                    <Input
                      type="password"
                      disabled
                      placeholder="Set optional link password"
                      className="mt-1.5 h-10 cursor-not-allowed"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-medium">
                        Geo / Device / A-B Routing rules
                      </Label>
                      <Badge variant="outline" className="text-[10px]">
                        Coming in P09
                      </Badge>
                    </div>
                    <Textarea
                      disabled
                      rows={2}
                      placeholder="Route iOS, Android, or specific countries to tailored destinations"
                      className="mt-1.5 cursor-not-allowed"
                    />
                  </div>
                </div>
              </TabsContent>
            </div>
          </Tabs>

          <div className="flex items-center justify-end gap-2.5 border-t border-border bg-card px-6 py-4">
            <Button
              type="button"
              variant="outline"
              disabled={saveMutation.isPending}
              onClick={() => handleRequestOpenChange(false)}
              className="h-10 rounded-[8px]"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                saveMutation.isPending || aliasCheck.status === "unavailable"
              }
              className="h-10 min-w-[96px] gap-2 rounded-[8px] bg-primary text-primary-foreground hover:bg-primary-hover"
            >
              {saveMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Saving…</span>
                </>
              ) : (
                <span>Save</span>
              )}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

