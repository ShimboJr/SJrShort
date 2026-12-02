"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Download, Loader2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useDashboard } from "./dashboard-context";

interface DeletePreviewData {
  email: string;
  counts: {
    links: number;
    tags: number;
    apiKeys: number;
    webhooks: number;
    clickEvents: number;
  };
}

interface NotificationPreferencesData {
  milestoneEmails: boolean;
  weeklyDigest: boolean;
  notificationsFeatureEnabled: boolean;
  updatedAt: string | null;
}

export function SettingsView() {
  const { user } = useDashboard();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [exporting, setExporting] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState("");

  const prefsQuery = useQuery({
    queryKey: ["user-preferences"],
    queryFn: async () => {
      const res = await fetch("/api/v1/me/preferences");
      if (!res.ok) throw new Error("Could not load notification preferences");
      return (await res.json()) as NotificationPreferencesData;
    },
  });

  const updatePrefsMutation = useMutation({
    mutationFn: async (patch: {
      milestoneEmails?: boolean;
      weeklyDigest?: boolean;
    }) => {
      const res = await fetch("/api/v1/me/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        throw new Error("Could not save notification preferences");
      }
      return (await res.json()) as NotificationPreferencesData;
    },
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: ["user-preferences"] });
      const prev = queryClient.getQueryData<NotificationPreferencesData>([
        "user-preferences",
      ]);
      if (prev) {
        queryClient.setQueryData<NotificationPreferencesData>(
          ["user-preferences"],
          {
            ...prev,
            ...patch,
          },
        );
      }
      return { prev };
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(["user-preferences"], updated);
      toast.success("Notification preferences saved");
    },
    onError: (err: Error, _vars, ctx) => {
      if (ctx?.prev) {
        queryClient.setQueryData(["user-preferences"], ctx.prev);
      }
      toast.error(err.message);
    },
  });

  const previewQuery = useQuery({
    queryKey: ["account-delete-preview"],
    queryFn: async () => {
      const res = await fetch("/api/v1/me/delete-preview");
      if (!res.ok) throw new Error("Could not load deletion preview");
      return (await res.json()) as DeletePreviewData;
    },
    enabled: deleteDialogOpen,
  });

  const deleteAccountMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/v1/me", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmEmail: confirmEmail.trim() }),
      });
      const data = (await res.json()) as {
        deleted?: boolean;
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new Error(data.error?.message ?? "Failed to delete account");
      }
      return data;
    },
    onSuccess: () => {
      toast.success("Account deleted. Redirecting…");
      router.push("/");
      router.refresh();
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  async function handleExport() {
    setExporting(true);
    try {
      const res = await fetch("/api/v1/me/export");
      if (res.status === 429) {
        const retry = res.headers.get("Retry-After");
        toast.error(
          `Exports are limited to once per hour${retry ? ` (try again in ${Math.ceil(Number(retry) / 60)}m)` : ""}.`,
        );
        return;
      }
      if (!res.ok) {
        toast.error("Failed to export account data.");
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sjr-short-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Account data export downloaded.");
    } catch {
      toast.error("Network error while exporting data.");
    } finally {
      setExporting(false);
    }
  }

  const emailMatches =
    confirmEmail.trim().toLowerCase() === user.email.trim().toLowerCase();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          Settings
        </h1>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Manage your profile, export your data, or permanently remove your
          account.
        </p>
      </div>

      {/* Profile (read-only Google identity) */}
      <section className="rounded-[12px] border border-border bg-card p-6 shadow-2xs">
        <h2 className="text-base font-semibold text-foreground">Profile</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Managed via your Google account (OAuth only — no passwords stored).
        </p>

        <div className="mt-5 flex items-center gap-4">
          {user.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={user.image}
              alt=""
              className="h-14 w-14 rounded-full border border-border object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/15 text-base font-semibold text-primary">
              {(user.name ?? user.email).slice(0, 2).toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="truncate text-sm font-semibold text-foreground">
                {user.name ?? "Google User"}
              </p>
              <Badge variant="outline" className="text-[11px] capitalize">
                {user.role}
              </Badge>
            </div>
            <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
              {user.email}
            </p>
          </div>
        </div>
      </section>

      {/* Default preferences */}
      <section className="rounded-[12px] border border-border bg-card p-6 shadow-2xs">
        <h2 className="text-base font-semibold text-foreground">
          Default preferences
        </h2>
        <div className="mt-4 flex items-center justify-between gap-4 text-sm">
          <div>
            <p className="font-medium text-foreground">Default tags</p>
            <p className="text-xs text-muted-foreground">
              Automatically applied when creating new links.
            </p>
          </div>
          <Badge variant="secondary" className="text-xs">
            None
          </Badge>
        </div>
      </section>

      {/* Notifications */}
      <section className="rounded-[12px] border border-border bg-card p-6 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Notifications
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Receive milestone alerts (100, 1k, 10k clicks) and weekly click
              digests by email.
            </p>
          </div>
          <Badge variant="outline" className="text-[11px]">
            {prefsQuery.data?.notificationsFeatureEnabled
              ? "Active"
              : "Flagged off"}
          </Badge>
        </div>

        <div className="mt-4 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label
                htmlFor="notif-milestones"
                className="cursor-pointer text-sm font-medium"
              >
                Link click milestones (100, 1k, 10k)
              </Label>
              <p className="text-xs text-muted-foreground">
                Get notified once when any of your links hits a click milestone.
              </p>
            </div>
            <Switch
              id="notif-milestones"
              checked={prefsQuery.data?.milestoneEmails ?? false}
              disabled={prefsQuery.isLoading || updatePrefsMutation.isPending}
              onCheckedChange={(checked) =>
                updatePrefsMutation.mutate({ milestoneEmails: checked })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label
                htmlFor="notif-digest"
                className="cursor-pointer text-sm font-medium"
              >
                Weekly click analytics summary
              </Label>
              <p className="text-xs text-muted-foreground">
                A concise 7-day recap of total clicks and top links.
              </p>
            </div>
            <Switch
              id="notif-digest"
              checked={prefsQuery.data?.weeklyDigest ?? false}
              disabled={prefsQuery.isLoading || updatePrefsMutation.isPending}
              onCheckedChange={(checked) =>
                updatePrefsMutation.mutate({ weeklyDigest: checked })
              }
            />
          </div>
        </div>
      </section>

      {/* Data Export */}
      <section className="rounded-[12px] border border-border bg-card p-6 shadow-2xs">
        <h2 className="text-base font-semibold text-foreground">
          Export my data
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Download a JSON archive of your profile, links, tags, and 90-day daily
          click aggregates (limited to 1 export per hour).
        </p>
        <Button
          type="button"
          variant="outline"
          disabled={exporting}
          onClick={() => void handleExport()}
          className="mt-4 h-10 gap-2 rounded-[8px]"
        >
          {exporting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="h-4 w-4" aria-hidden="true" />
          )}
          <span>{exporting ? "Preparing export…" : "Export my data"}</span>
        </Button>
      </section>

      {/* Danger Zone */}
      <section className="rounded-[12px] border border-destructive/40 bg-destructive/5 p-6">
        <div className="flex items-start gap-3">
          <AlertTriangle
            className="mt-0.5 h-5 w-5 shrink-0 text-destructive"
            aria-hidden="true"
          />
          <div>
            <h2 className="text-base font-semibold text-destructive">
              Danger zone: Delete account
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Permanently deletes your account, cascades all owned short links,
              tags, API keys, webhooks, and analytics, and immediately purges
              all edge redirect caches. This cannot be undone.
            </p>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setConfirmEmail("");
                setDeleteDialogOpen(true);
              }}
              className="mt-4 h-10 gap-2 rounded-[8px]"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>Delete account</span>
            </Button>
          </div>
        </div>
      </section>

      {/* Account Delete Confirm Dialog with Dry-Run Preview */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent className="rounded-[12px] border border-border bg-card p-6 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive">
              Delete your account permanently?
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Review the items that will be permanently removed, then re-type{" "}
              <code className="font-mono font-semibold text-foreground">
                {user.email}
              </code>{" "}
              to confirm.
            </DialogDescription>
          </DialogHeader>

          {previewQuery.isLoading ? (
            <p className="py-2 text-xs text-muted-foreground">
              Calculating account data…
            </p>
          ) : previewQuery.data ? (
            <dl className="grid grid-cols-2 gap-2 rounded-[8px] border border-border bg-background p-3 text-xs">
              <div>
                <dt className="text-muted-foreground">Short links</dt>
                <dd className="font-mono font-semibold text-foreground">
                  {previewQuery.data.counts.links}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Tags</dt>
                <dd className="font-mono font-semibold text-foreground">
                  {previewQuery.data.counts.tags}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Click events</dt>
                <dd className="font-mono font-semibold text-foreground">
                  {previewQuery.data.counts.clickEvents}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">API keys / Webhooks</dt>
                <dd className="font-mono font-semibold text-foreground">
                  {previewQuery.data.counts.apiKeys} /{" "}
                  {previewQuery.data.counts.webhooks}
                </dd>
              </div>
            </dl>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="confirm-delete-email" className="text-xs">
              Type your email to confirm
            </Label>
            <Input
              id="confirm-delete-email"
              type="email"
              value={confirmEmail}
              onChange={(e) => setConfirmEmail(e.target.value)}
              placeholder={user.email}
              className="h-10 font-mono text-sm"
            />
          </div>

          <DialogFooter className="mt-2 gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteDialogOpen(false)}
              className="h-10 rounded-[8px]"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!emailMatches || deleteAccountMutation.isPending}
              onClick={() => deleteAccountMutation.mutate()}
              className="h-10 gap-1.5 rounded-[8px]"
            >
              {deleteAccountMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : null}
              <span>Permanently delete</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
