"use client";

import { Eye, EyeOff, Loader2, Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface UnlockLinkFormProps {
  code: string;
}

export function UnlockLinkForm({ code }: UnlockLinkFormProps) {
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutSeconds((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutSeconds]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!password || submitting || lockoutSeconds > 0) return;

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/unlock/${encodeURIComponent(code)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        redirectTo?: string;
        error?: { code?: string; message?: string };
      };

      if (!res.ok) {
        const retryHeader = res.headers.get("retry-after");
        if (res.status === 429 && retryHeader) {
          const secs = Number(retryHeader);
          if (Number.isFinite(secs) && secs > 0) {
            setLockoutSeconds(Math.ceil(secs));
          }
        }
        setError(body.error?.message ?? "Could not unlock this link.");
        return;
      }

      const target = body.redirectTo || `/${encodeURIComponent(code)}`;
      window.location.assign(target);
    } catch {
      setError("Network error while verifying password. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 text-left" noValidate>
      <div className="space-y-1.5">
        <Label htmlFor="unlock-password" className="text-xs font-medium">
          Link password
        </Label>
        <div className="relative">
          <Input
            id="unlock-password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="off"
            autoFocus
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter password"
            disabled={submitting || lockoutSeconds > 0}
            aria-invalid={Boolean(error)}
            className="h-11 pr-11 text-sm"
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Hide password" : "Show password"}
            className="absolute top-0 right-0 flex h-11 w-11 items-center justify-center text-muted-foreground hover:text-foreground"
          >
            {showPassword ? (
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {error && (
        <p
          role="alert"
          aria-live="polite"
          className="rounded-[8px] border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
        >
          {error}
          {lockoutSeconds > 0 ? ` (${lockoutSeconds}s remaining)` : ""}
        </p>
      )}

      <Button
        type="submit"
        disabled={submitting || !password || lockoutSeconds > 0}
        className="h-11 w-full gap-2 rounded-[8px] bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary-hover"
      >
        {submitting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Verifying…</span>
          </>
        ) : lockoutSeconds > 0 ? (
          <span>Locked ({lockoutSeconds}s)</span>
        ) : (
          <>
            <Lock className="h-4 w-4" aria-hidden="true" />
            <span>Unlock link</span>
          </>
        )}
      </Button>
    </form>
  );
}

