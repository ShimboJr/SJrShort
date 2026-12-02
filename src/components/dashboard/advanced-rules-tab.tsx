"use client";

import {
  AlertTriangle,
  CalendarClock,
  FlaskConical,
  Globe,
  Languages,
  Loader2,
  Lock,
  MousePointerClick,
  Play,
  Plus,
  Smartphone,
  Split,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { LINK_RULES_CONFIG } from "@/lib/config";
import type { LinkRules } from "@/lib/db/schema";
import type { DashboardLinkDto } from "@/lib/links/manage";
import { appendUtmToUrl } from "@/lib/redirect/rules";

export interface AdvancedLinkFormState {
  expirationEnabled: boolean;
  expiresAtLocal: string;
  scheduleStartLocal: string;
  scheduleEndLocal: string;
  fallbackUrl: string;

  clickLimitEnabled: boolean;
  maxClicks: string;

  passwordEnabled: boolean;
  hasExistingPassword: boolean;
  passwordInput: string;
  clearPassword: boolean;

  devicesEnabled: boolean;
  deviceIos: string;
  deviceAndroid: string;
  deviceDesktop: string;

  geoEnabled: boolean;
  geoRules: Array<{ countries: string[]; url: string }>;

  languagesEnabled: boolean;
  languageRules: Array<{ langsText: string; url: string }>;

  abEnabled: boolean;
  abVariants: Array<{ url: string; weight: number }>;

  deepLinkEnabled: boolean;
  deepLinkIos: string;
  deepLinkAndroid: string;
  deepLinkFallback: string;

  utmEnabled: boolean;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmTerm: string;
  utmContent: string;
}

const COUNTRY_OPTIONS: ReadonlyArray<{ code: string; name: string }> = [
  { code: "NG", name: "Nigeria" },
  { code: "GH", name: "Ghana" },
  { code: "KE", name: "Kenya" },
  { code: "ZA", name: "South Africa" },
  { code: "US", name: "United States" },
  { code: "GB", name: "United Kingdom" },
  { code: "CA", name: "Canada" },
  { code: "DE", name: "Germany" },
  { code: "FR", name: "France" },
  { code: "ES", name: "Spain" },
  { code: "IT", name: "Italy" },
  { code: "NL", name: "Netherlands" },
  { code: "AU", name: "Australia" },
  { code: "IN", name: "India" },
  { code: "BR", name: "Brazil" },
  { code: "MX", name: "Mexico" },
  { code: "JP", name: "Japan" },
  { code: "SG", name: "Singapore" },
  { code: "AE", name: "United Arab Emirates" },
  { code: "IE", name: "Ireland" },
  { code: "SE", name: "Sweden" },
  { code: "PL", name: "Poland" },
  { code: "EG", name: "Egypt" },
];

const UTM_PRESETS = [
  {
    label: "Facebook",
    source: "facebook",
    medium: "social",
    campaign: "organic",
  },
  {
    label: "WhatsApp",
    source: "whatsapp",
    medium: "messaging",
    campaign: "share",
  },
  {
    label: "Email",
    source: "newsletter",
    medium: "email",
    campaign: "digest",
  },
  {
    label: "QR",
    source: "print",
    medium: "qr",
    campaign: "offline",
  },
] as const;

const AB_BAR_COLORS = [
  "bg-primary",
  "bg-cyan-500",
  "bg-emerald-500",
  "bg-amber-500",
  "bg-rose-500",
  "bg-violet-500",
];

function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localInputToIso(localValue: string): string | null {
  if (!localValue.trim()) return null;
  const d = new Date(localValue);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export function createInitialAdvancedState(
  link: DashboardLinkDto | null,
): AdvancedLinkFormState {
  const rules = link?.rules ?? null;
  const hasExpiration = Boolean(
    link?.expiresAt ||
      link?.fallbackUrl ||
      rules?.schedule?.start ||
      rules?.schedule?.end,
  );
  const hasDevices = Boolean(
    rules?.devices?.ios || rules?.devices?.android || rules?.devices?.desktop,
  );
  const hasGeo = Boolean(rules?.geo && rules.geo.length > 0);
  const hasLanguages = Boolean(rules?.languages && rules.languages.length > 0);
  const hasAb = Boolean(rules?.ab && rules.ab.length >= 2);
  const hasDeepLink = Boolean(
    rules?.deepLink && (rules.deepLink.ios || rules.deepLink.android),
  );
  const hasUtm = Boolean(
    rules?.appendUtm &&
      Object.values(rules.appendUtm).some((v) => Boolean(v?.trim())),
  );

  return {
    expirationEnabled: hasExpiration,
    expiresAtLocal: isoToLocalInput(link?.expiresAt),
    scheduleStartLocal: isoToLocalInput(rules?.schedule?.start),
    scheduleEndLocal: isoToLocalInput(rules?.schedule?.end),
    fallbackUrl: link?.fallbackUrl ?? "",

    clickLimitEnabled: link?.maxClicks != null,
    maxClicks: link?.maxClicks != null ? String(link.maxClicks) : "",

    passwordEnabled: Boolean(link?.hasPassword),
    hasExistingPassword: Boolean(link?.hasPassword),
    passwordInput: "",
    clearPassword: false,

    devicesEnabled: hasDevices,
    deviceIos: rules?.devices?.ios ?? "",
    deviceAndroid: rules?.devices?.android ?? "",
    deviceDesktop: rules?.devices?.desktop ?? "",

    geoEnabled: hasGeo,
    geoRules: hasGeo
      ? rules!.geo!.map((g) => ({ countries: [...g.countries], url: g.url }))
      : [{ countries: ["NG"], url: "" }],

    languagesEnabled: hasLanguages,
    languageRules: hasLanguages
      ? rules!.languages!.map((l) => ({
          langsText: l.langs.join(", "),
          url: l.url,
        }))
      : [{ langsText: "fr, fr-CA", url: "" }],

    abEnabled: hasAb,
    abVariants: hasAb
      ? rules!.ab!.map((v) => ({ url: v.url, weight: v.weight }))
      : [
          { url: "", weight: 50 },
          { url: "", weight: 50 },
        ],

    deepLinkEnabled: hasDeepLink,
    deepLinkIos: rules?.deepLink?.ios ?? "",
    deepLinkAndroid: rules?.deepLink?.android ?? "",
    deepLinkFallback: rules?.deepLink?.fallback ?? "",

    utmEnabled: hasUtm,
    utmSource: rules?.appendUtm?.source ?? "",
    utmMedium: rules?.appendUtm?.medium ?? "",
    utmCampaign: rules?.appendUtm?.campaign ?? "",
    utmTerm: rules?.appendUtm?.term ?? "",
    utmContent: rules?.appendUtm?.content ?? "",
  };
}

/**
 * Converts UI form state into the API payload (`expiresAt`, `maxClicks`,
 * `fallbackUrl`, `password`, `rules`).
 */
export function buildAdvancedPayload(state: AdvancedLinkFormState): {
  expiresAt: string | null;
  maxClicks: number | null;
  fallbackUrl: string | null;
  password: string | null | undefined;
  rules: LinkRules | null;
} {
  const expiresAt = state.expirationEnabled
    ? localInputToIso(state.expiresAtLocal)
    : null;
  const fallbackUrl =
    state.expirationEnabled && state.fallbackUrl.trim()
      ? state.fallbackUrl.trim()
      : null;

  const parsedMax = state.clickLimitEnabled
    ? Number.parseInt(state.maxClicks, 10)
    : Number.NaN;
  const maxClicks =
    state.clickLimitEnabled && Number.isInteger(parsedMax) && parsedMax > 0
      ? parsedMax
      : null;

  let password: string | null | undefined = undefined;
  if (!state.passwordEnabled) {
    password = state.hasExistingPassword ? null : undefined;
  } else if (state.clearPassword) {
    password = null;
  } else if (state.passwordInput.length > 0) {
    password = state.passwordInput;
  }

  const rules: LinkRules = {};

  if (state.expirationEnabled) {
    const start = localInputToIso(state.scheduleStartLocal);
    const end = localInputToIso(state.scheduleEndLocal);
    if (start || end) {
      rules.schedule = {
        ...(start ? { start } : {}),
        ...(end ? { end } : {}),
      };
    }
  }

  if (state.devicesEnabled) {
    const devices: NonNullable<LinkRules["devices"]> = {};
    if (state.deviceIos.trim()) devices.ios = state.deviceIos.trim();
    if (state.deviceAndroid.trim()) devices.android = state.deviceAndroid.trim();
    if (state.deviceDesktop.trim()) devices.desktop = state.deviceDesktop.trim();
    if (Object.keys(devices).length > 0) rules.devices = devices;
  }

  if (state.geoEnabled) {
    const geo = state.geoRules
      .map((g) => ({
        countries: g.countries,
        url: g.url.trim(),
      }))
      .filter((g) => g.countries.length > 0 && g.url.length > 0);
    if (geo.length > 0) rules.geo = geo;
  }

  if (state.languagesEnabled) {
    const languages = state.languageRules
      .map((l) => ({
        langs: l.langsText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        url: l.url.trim(),
      }))
      .filter((l) => l.langs.length > 0 && l.url.length > 0);
    if (languages.length > 0) rules.languages = languages;
  }

  if (state.abEnabled) {
    const ab = state.abVariants
      .map((v) => ({ url: v.url.trim(), weight: Math.round(v.weight) }))
      .filter((v) => v.url.length > 0 && v.weight > 0);
    if (ab.length > 0) rules.ab = ab;
  }

  if (state.deepLinkEnabled) {
    const ios = state.deepLinkIos.trim();
    const android = state.deepLinkAndroid.trim();
    const fallback = state.deepLinkFallback.trim();
    if ((ios || android) && fallback) {
      rules.deepLink = {
        ...(ios ? { ios } : {}),
        ...(android ? { android } : {}),
        fallback,
      };
    }
  }

  if (state.utmEnabled) {
    const appendUtm: NonNullable<LinkRules["appendUtm"]> = {};
    if (state.utmSource.trim()) appendUtm.source = state.utmSource.trim();
    if (state.utmMedium.trim()) appendUtm.medium = state.utmMedium.trim();
    if (state.utmCampaign.trim()) appendUtm.campaign = state.utmCampaign.trim();
    if (state.utmTerm.trim()) appendUtm.term = state.utmTerm.trim();
    if (state.utmContent.trim()) appendUtm.content = state.utmContent.trim();
    if (Object.keys(appendUtm).length > 0) rules.appendUtm = appendUtm;
  }

  return {
    expiresAt,
    maxClicks,
    fallbackUrl,
    password,
    rules: Object.keys(rules).length > 0 ? rules : null,
  };
}

/**
 * Rebalances A/B variant weights so they always sum to 100 when one slider moves.
 */
function rebalanceAbWeights(
  variants: Array<{ url: string; weight: number }>,
  changedIndex: number,
  requestedWeight: number,
): Array<{ url: string; weight: number }> {
  const count = variants.length;
  if (count <= 1) return variants.map((v) => ({ ...v, weight: 100 }));

  const minOtherTotal = count - 1;
  const clamped = Math.max(
    1,
    Math.min(100 - minOtherTotal, Math.round(requestedWeight)),
  );
  const remaining = 100 - clamped;
  const otherIndices = variants
    .map((_, i) => i)
    .filter((i) => i !== changedIndex);
  const currentOtherSum = otherIndices.reduce(
    (sum, i) => sum + (variants[i]?.weight ?? 1),
    0,
  );

  const next = variants.map((v) => ({ ...v }));
  next[changedIndex]!.weight = clamped;

  let assigned = 0;
  for (let idx = 0; idx < otherIndices.length; idx += 1) {
    const targetIdx = otherIndices[idx]!;
    if (idx === otherIndices.length - 1) {
      next[targetIdx]!.weight = Math.max(1, remaining - assigned);
    } else {
      const proportion =
        currentOtherSum > 0
          ? (variants[targetIdx]!.weight / currentOtherSum) * remaining
          : remaining / otherIndices.length;
      const maxAllowable =
        remaining - assigned - (otherIndices.length - 1 - idx);
      const val = Math.max(1, Math.min(maxAllowable, Math.round(proportion)));
      next[targetIdx]!.weight = val;
      assigned += val;
    }
  }
  return next;
}

interface AdvancedRulesTabProps {
  value: AdvancedLinkFormState;
  onChange: (next: AdvancedLinkFormState) => void;
  longUrl: string;
}

export function AdvancedRulesTab({
  value,
  onChange,
  longUrl,
}: AdvancedRulesTabProps) {
  const [countryFilter, setCountryFilter] = useState<Record<number, string>>({});

  // "Test this link" simulator state
  const [simDevice, setSimDevice] = useState<"desktop" | "ios" | "android">(
    "desktop",
  );
  const [simCountry, setSimCountry] = useState("NG");
  const [simLang, setSimLang] = useState("en-US");
  const [simVisitor, setSimVisitor] = useState("visitor-1");
  const [simLoading, setSimLoading] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<{
    action: string;
    destination: string;
    matchedRule: string;
    abVariantIndex?: number;
    deepLinkUri?: string;
    ruleByteSize?: number;
  } | null>(null);

  const localTz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "Local";
    } catch {
      return "Local";
    }
  }, []);

  const utmPreviewUrl = useMemo(() => {
    const base = longUrl.trim() || "https://example.com/landing";
    const withScheme =
      base.startsWith("http://") || base.startsWith("https://")
        ? base
        : `https://${base}`;
    return appendUtmToUrl(withScheme, {
      source: value.utmSource || undefined,
      medium: value.utmMedium || undefined,
      campaign: value.utmCampaign || undefined,
      term: value.utmTerm || undefined,
      content: value.utmContent || undefined,
    });
  }, [
    longUrl,
    value.utmSource,
    value.utmMedium,
    value.utmCampaign,
    value.utmTerm,
    value.utmContent,
  ]);

  const ruleSizeBytes = useMemo(() => {
    const payload = buildAdvancedPayload(value);
    if (!payload.rules) return 0;
    return new TextEncoder().encode(JSON.stringify(payload.rules)).byteLength;
  }, [value]);

  function update(patch: Partial<AdvancedLinkFormState>) {
    onChange({ ...value, ...patch });
  }

  async function runSimulation() {
    setSimLoading(true);
    setSimError(null);
    setSimResult(null);
    try {
      const payload = buildAdvancedPayload(value);
      const base = longUrl.trim() || "https://example.com";
      const normalizedBase =
        base.startsWith("http://") || base.startsWith("https://")
          ? base
          : `https://${base}`;

      const res = await fetch("/api/v1/links/test-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          longUrl: normalizedBase,
          fallbackUrl: payload.fallbackUrl,
          expiresAt: payload.expiresAt,
          rules: payload.rules,
          device: simDevice,
          country: simCountry,
          acceptLanguage: simLang,
          visitorHash: simVisitor,
        }),
      });
      const json = (await res.json()) as {
        action?: string;
        destination?: string;
        matchedRule?: string;
        abVariantIndex?: number;
        deepLinkUri?: string;
        ruleByteSize?: number;
        error?: { message?: string };
      };
      if (!res.ok) {
        setSimError(json.error?.message ?? "Rule simulation failed.");
        return;
      }
      setSimResult({
        action: json.action ?? "redirect",
        destination: json.destination ?? normalizedBase,
        matchedRule: json.matchedRule ?? "default",
        abVariantIndex: json.abVariantIndex,
        deepLinkUri: json.deepLinkUri,
        ruleByteSize: json.ruleByteSize,
      });
    } catch {
      setSimError("Could not reach rule simulator.");
    } finally {
      setSimLoading(false);
    }
  }

  return (
    <div className="space-y-4 text-sm">
      {/* Cache size indicator */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-border bg-muted/40 px-3 py-2 text-xs">
        <span className="text-muted-foreground">
          Rules run at the Edge directly from Redis cache (0 DB lookups).
        </span>
        <Badge
          variant={
            ruleSizeBytes > LINK_RULES_CONFIG.maxSerializedBytes
              ? "destructive"
              : "outline"
          }
          className="font-mono text-[11px]"
        >
          {ruleSizeBytes.toLocaleString()} /{" "}
          {LINK_RULES_CONFIG.maxSerializedBytes.toLocaleString()} B
        </Badge>
      </div>

      {/* 1. Expiration & Schedule */}
      <section className="rounded-[10px] border border-border p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarClock
              className="h-4 w-4 text-primary"
              aria-hidden="true"
            />
            <span className="font-medium text-foreground">
              Expiration &amp; schedule
            </span>
          </div>
          <Switch
            checked={value.expirationEnabled}
            aria-label="Enable expiration and schedule"
            onCheckedChange={(checked) => update({ expirationEnabled: checked })}
          />
        </div>

        {value.expirationEnabled && (
          <div className="mt-3 space-y-3 border-t border-border pt-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label htmlFor="adv-expires-at" className="text-xs">
                  Expires at
                </Label>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {localTz}
                </span>
              </div>
              <Input
                id="adv-expires-at"
                type="datetime-local"
                value={value.expiresAtLocal}
                onChange={(e) => update({ expiresAtLocal: e.target.value })}
                className="h-9 text-xs"
              />
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="adv-sched-start" className="text-xs">
                  Active from (optional)
                </Label>
                <Input
                  id="adv-sched-start"
                  type="datetime-local"
                  value={value.scheduleStartLocal}
                  onChange={(e) =>
                    update({ scheduleStartLocal: e.target.value })
                  }
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="adv-sched-end" className="text-xs">
                  Active until (optional)
                </Label>
                <Input
                  id="adv-sched-end"
                  type="datetime-local"
                  value={value.scheduleEndLocal}
                  onChange={(e) => update({ scheduleEndLocal: e.target.value })}
                  className="h-9 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="adv-fallback-url" className="text-xs">
                Expired fallback URL (optional)
              </Label>
              <Input
                id="adv-fallback-url"
                type="url"
                placeholder="https://example.com/offer-ended"
                value={value.fallbackUrl}
                onChange={(e) => update({ fallbackUrl: e.target.value })}
                className="h-9 text-xs"
              />
            </div>
          </div>
        )}
      </section>

      {/* 2. Click Limit */}
      <section className="rounded-[10px] border border-border p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MousePointerClick
              className="h-4 w-4 text-primary"
              aria-hidden="true"
            />
            <span className="font-medium text-foreground">Click limit</span>
          </div>
          <Switch
            checked={value.clickLimitEnabled}
            aria-label="Enable click limit"
            onCheckedChange={(checked) => update({ clickLimitEnabled: checked })}
          />
        </div>
        {value.clickLimitEnabled && (
          <div className="mt-3 space-y-1 border-t border-border pt-3">
            <Label htmlFor="adv-max-clicks" className="text-xs">
              Maximum redirects allowed
            </Label>
            <Input
              id="adv-max-clicks"
              type="number"
              min={1}
              max={100000000}
              placeholder="e.g. 500"
              value={value.maxClicks}
              onChange={(e) => update({ maxClicks: e.target.value })}
              className="h-9 text-xs"
            />
            <p className="text-[11px] text-muted-foreground">
              Enforced atomically in Redis. Excess clicks go to your fallback
              URL or <code>/expired</code>.
            </p>
          </div>
        )}
      </section>

      {/* 3. Password Protection */}
      <section className="rounded-[10px] border border-border p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-primary" aria-hidden="true" />
            <span className="font-medium text-foreground">
              Password protection
            </span>
            {value.hasExistingPassword && !value.clearPassword && (
              <Badge variant="secondary" className="text-[10px]">
                Active
              </Badge>
            )}
          </div>
          <Switch
            checked={value.passwordEnabled}
            aria-label="Enable password protection"
            onCheckedChange={(checked) =>
              update({
                passwordEnabled: checked,
                clearPassword: !checked && value.hasExistingPassword,
              })
            }
          />
        </div>
        {value.passwordEnabled && (
          <div className="mt-3 space-y-2 border-t border-border pt-3">
            <Label htmlFor="adv-password" className="text-xs">
              {value.hasExistingPassword
                ? "New password (leave blank to keep current)"
                : "Link password (min 4 characters)"}
            </Label>
            <Input
              id="adv-password"
              type="password"
              minLength={LINK_RULES_CONFIG.minPasswordLength}
              maxLength={LINK_RULES_CONFIG.maxPasswordLength}
              placeholder="Enter password (min 4 chars)"
              value={value.passwordInput}
              onChange={(e) =>
                update({ passwordInput: e.target.value, clearPassword: false })
              }
              className="h-9 text-xs"
            />
            {value.passwordInput.length > 0 &&
              value.passwordInput.length <
                LINK_RULES_CONFIG.minPasswordLength && (
                <p className="text-[11px] text-destructive">
                  Must be at least {LINK_RULES_CONFIG.minPasswordLength}{" "}
                  characters.
                </p>
              )}
          </div>
        )}
      </section>

      {/* 4. Smart Routing — Device */}
      <section className="rounded-[10px] border border-border p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-primary" aria-hidden="true" />
            <span className="font-medium text-foreground">Device routing</span>
          </div>
          <Switch
            checked={value.devicesEnabled}
            aria-label="Enable device routing"
            onCheckedChange={(checked) => update({ devicesEnabled: checked })}
          />
        </div>
        {value.devicesEnabled && (
          <div className="mt-3 space-y-2.5 border-t border-border pt-3">
            {(
              [
                ["ios", "iOS URL", value.deviceIos, "deviceIos"],
                ["android", "Android URL", value.deviceAndroid, "deviceAndroid"],
                ["desktop", "Desktop URL", value.deviceDesktop, "deviceDesktop"],
              ] as const
            ).map(([id, label, val, field]) => (
              <div
                key={id}
                className="grid items-center gap-1.5 sm:grid-cols-[84px_1fr]"
              >
                <Label htmlFor={`adv-dev-${id}`} className="text-xs">
                  {label}
                </Label>
                <Input
                  id={`adv-dev-${id}`}
                  type="url"
                  placeholder={`https://example.com/${id}`}
                  value={val}
                  onChange={(e) => update({ [field]: e.target.value })}
                  className="h-9 text-xs"
                />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 5. Smart Routing — Geo */}
      <section className="rounded-[10px] border border-border p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-primary" aria-hidden="true" />
            <span className="font-medium text-foreground">
              Country (Geo) routing
            </span>
          </div>
          <Switch
            checked={value.geoEnabled}
            aria-label="Enable country routing"
            onCheckedChange={(checked) => update({ geoEnabled: checked })}
          />
        </div>
        {value.geoEnabled && (
          <div className="mt-3 space-y-3 border-t border-border pt-3">
            {value.geoRules.map((rule, idx) => {
              const q = (countryFilter[idx] ?? "").trim().toLowerCase();
              const filteredCountries = COUNTRY_OPTIONS.filter(
                (c) =>
                  !q ||
                  c.name.toLowerCase().includes(q) ||
                  c.code.toLowerCase().includes(q),
              );
              return (
                <div
                  key={idx}
                  className="space-y-2 rounded-[8px] border border-border bg-muted/20 p-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium">
                      Geo rule #{idx + 1}
                    </span>
                    {value.geoRules.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-destructive"
                        onClick={() =>
                          update({
                            geoRules: value.geoRules.filter((_, i) => i !== idx),
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>

                  {/* Selected countries chips */}
                  <div className="flex flex-wrap gap-1">
                    {rule.countries.map((code) => (
                      <Badge
                        key={code}
                        variant="secondary"
                        className="gap-1 font-mono text-[11px]"
                      >
                        {code}
                        <button
                          type="button"
                          aria-label={`Remove ${code}`}
                          onClick={() => {
                            const next = value.geoRules.map((r, i) =>
                              i === idx
                                ? {
                                    ...r,
                                    countries: r.countries.filter(
                                      (c) => c !== code,
                                    ),
                                  }
                                : r,
                            );
                            update({ geoRules: next });
                          }}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    ))}
                  </div>

                  {/* Country multi-select combobox */}
                  <Input
                    type="search"
                    placeholder="Filter countries (e.g. Nigeria, GH, US)…"
                    value={countryFilter[idx] ?? ""}
                    onChange={(e) =>
                      setCountryFilter((prev) => ({
                        ...prev,
                        [idx]: e.target.value,
                      }))
                    }
                    className="h-8 text-xs"
                    aria-label={`Search countries for geo rule ${idx + 1}`}
                  />
                  <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto rounded-[6px] border border-border bg-background p-1.5">
                    {filteredCountries.map((c) => {
                      const active = rule.countries.includes(c.code);
                      return (
                        <button
                          key={c.code}
                          type="button"
                          onClick={() => {
                            const next = value.geoRules.map((r, i) => {
                              if (i !== idx) return r;
                              return {
                                ...r,
                                countries: active
                                  ? r.countries.filter((x) => x !== c.code)
                                  : [...r.countries, c.code],
                              };
                            });
                            update({ geoRules: next });
                          }}
                          className={`rounded px-2 py-0.5 text-[11px] transition-colors ${
                            active
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted text-foreground hover:bg-muted/80"
                          }`}
                        >
                          {c.code} · {c.name}
                        </button>
                      );
                    })}
                  </div>

                  <Input
                    type="url"
                    placeholder="https://ng.example.com"
                    value={rule.url}
                    aria-label={`Geo rule ${idx + 1} destination URL`}
                    onChange={(e) => {
                      const next = value.geoRules.map((r, i) =>
                        i === idx ? { ...r, url: e.target.value } : r,
                      );
                      update({ geoRules: next });
                    }}
                    className="h-9 text-xs"
                  />
                </div>
              );
            })}

            {value.geoRules.length < LINK_RULES_CONFIG.maxRulesPerType && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={() =>
                  update({
                    geoRules: [...value.geoRules, { countries: [], url: "" }],
                  })
                }
              >
                <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Add country group
              </Button>
            )}
          </div>
        )}
      </section>

      {/* 6. Smart Routing — Language */}
      <section className="rounded-[10px] border border-border p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Languages className="h-4 w-4 text-primary" aria-hidden="true" />
            <span className="font-medium text-foreground">
              Language routing
            </span>
          </div>
          <Switch
            checked={value.languagesEnabled}
            aria-label="Enable language routing"
            onCheckedChange={(checked) => update({ languagesEnabled: checked })}
          />
        </div>
        {value.languagesEnabled && (
          <div className="mt-3 space-y-2.5 border-t border-border pt-3">
            {value.languageRules.map((rule, idx) => (
              <div
                key={idx}
                className="space-y-2 rounded-[8px] border border-border bg-muted/20 p-2.5"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium">
                    Language rule #{idx + 1}
                  </span>
                  {value.languageRules.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-destructive"
                      onClick={() =>
                        update({
                          languageRules: value.languageRules.filter(
                            (_, i) => i !== idx,
                          ),
                        })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  )}
                </div>
                <Input
                  placeholder="fr, fr-CA"
                  value={rule.langsText}
                  aria-label={`Language codes for rule ${idx + 1}`}
                  onChange={(e) => {
                    const next = value.languageRules.map((r, i) =>
                      i === idx ? { ...r, langsText: e.target.value } : r,
                    );
                    update({ languageRules: next });
                  }}
                  className="h-8 font-mono text-xs"
                />
                <Input
                  type="url"
                  placeholder="https://fr.example.com"
                  value={rule.url}
                  aria-label={`Language rule ${idx + 1} destination URL`}
                  onChange={(e) => {
                    const next = value.languageRules.map((r, i) =>
                      i === idx ? { ...r, url: e.target.value } : r,
                    );
                    update({ languageRules: next });
                  }}
                  className="h-9 text-xs"
                />
              </div>
            ))}
            {value.languageRules.length < LINK_RULES_CONFIG.maxRulesPerType && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={() =>
                  update({
                    languageRules: [
                      ...value.languageRules,
                      { langsText: "", url: "" },
                    ],
                  })
                }
              >
                <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Add language rule
              </Button>
            )}
          </div>
        )}
      </section>

      {/* 7. A/B Split Testing */}
      <section className="rounded-[10px] border border-border p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Split className="h-4 w-4 text-primary" aria-hidden="true" />
            <span className="font-medium text-foreground">
              A/B split testing
            </span>
          </div>
          <Switch
            checked={value.abEnabled}
            aria-label="Enable A/B split testing"
            onCheckedChange={(checked) => update({ abEnabled: checked })}
          />
        </div>
        {value.abEnabled && (
          <div className="mt-3 space-y-3 border-t border-border pt-3">
            {/* Visual distribution bar */}
            <div
              className="flex h-3 w-full overflow-hidden rounded-full bg-muted"
              aria-label="A/B traffic split distribution"
            >
              {value.abVariants.map((v, idx) => (
                <div
                  key={idx}
                  className={`${AB_BAR_COLORS[idx % AB_BAR_COLORS.length]} transition-all`}
                  style={{ width: `${v.weight}%` }}
                  title={`Variant ${idx + 1}: ${v.weight}%`}
                />
              ))}
            </div>

            {value.abVariants.map((variant, idx) => (
              <div
                key={idx}
                className="space-y-1.5 rounded-[8px] border border-border bg-muted/20 p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-block h-2.5 w-2.5 rounded-full ${AB_BAR_COLORS[idx % AB_BAR_COLORS.length]}`}
                      aria-hidden="true"
                    />
                    <span className="text-xs font-medium">
                      Variant {idx + 1}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-primary">
                      {variant.weight}%
                    </span>
                    {value.abVariants.length > 2 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-1.5 text-destructive"
                        onClick={() => {
                          const filtered = value.abVariants.filter(
                            (_, i) => i !== idx,
                          );
                          const rebalanced = rebalanceAbWeights(
                            filtered,
                            0,
                            filtered[0]!.weight,
                          );
                          update({ abVariants: rebalanced });
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </div>
                <Input
                  type="url"
                  placeholder={`https://example.com/variant-${idx + 1}`}
                  value={variant.url}
                  aria-label={`A/B variant ${idx + 1} URL`}
                  onChange={(e) => {
                    const next = value.abVariants.map((v, i) =>
                      i === idx ? { ...v, url: e.target.value } : v,
                    );
                    update({ abVariants: next });
                  }}
                  className="h-9 text-xs"
                />
                <input
                  type="range"
                  min={1}
                  max={100 - (value.abVariants.length - 1)}
                  value={variant.weight}
                  aria-label={`A/B variant ${idx + 1} weight percentage`}
                  onChange={(e) =>
                    update({
                      abVariants: rebalanceAbWeights(
                        value.abVariants,
                        idx,
                        Number(e.target.value),
                      ),
                    })
                  }
                  className="w-full accent-primary"
                />
              </div>
            ))}

            {value.abVariants.length < LINK_RULES_CONFIG.maxRulesPerType && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={() => {
                  const nextCount = value.abVariants.length + 1;
                  const equal = Math.floor(100 / nextCount);
                  const remainder = 100 - equal * nextCount;
                  const added = [
                    ...value.abVariants,
                    { url: "", weight: equal },
                  ].map((v, i) => ({
                    ...v,
                    weight: equal + (i === 0 ? remainder : 0),
                  }));
                  update({ abVariants: added });
                }}
              >
                <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Add variant
              </Button>
            )}
          </div>
        )}
      </section>

      {/* 8. Deep Linking */}
      <section className="rounded-[10px] border border-border p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-primary" aria-hidden="true" />
            <span className="font-medium text-foreground">
              Mobile deep link
            </span>
          </div>
          <Switch
            checked={value.deepLinkEnabled}
            aria-label="Enable mobile deep linking"
            onCheckedChange={(checked) => update({ deepLinkEnabled: checked })}
          />
        </div>
        {value.deepLinkEnabled && (
          <div className="mt-3 space-y-2.5 border-t border-border pt-3">
            <div className="space-y-1">
              <Label htmlFor="adv-dl-ios" className="text-xs">
                iOS app URI (optional)
              </Label>
              <Input
                id="adv-dl-ios"
                placeholder="myapp://product/123"
                value={value.deepLinkIos}
                onChange={(e) => update({ deepLinkIos: e.target.value })}
                className="h-9 font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="adv-dl-android" className="text-xs">
                Android app URI (optional)
              </Label>
              <Input
                id="adv-dl-android"
                placeholder="myapp://product/123"
                value={value.deepLinkAndroid}
                onChange={(e) => update({ deepLinkAndroid: e.target.value })}
                className="h-9 font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="adv-dl-fallback" className="text-xs">
                Web fallback URL (required)
              </Label>
              <Input
                id="adv-dl-fallback"
                type="url"
                placeholder="https://example.com/app-download"
                value={value.deepLinkFallback}
                onChange={(e) => update({ deepLinkFallback: e.target.value })}
                className="h-9 text-xs"
              />
            </div>
          </div>
        )}
      </section>

      {/* 9. UTM Builder */}
      <section className="rounded-[10px] border border-border p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Tag className="h-4 w-4 text-primary" aria-hidden="true" />
            <span className="font-medium text-foreground">UTM builder</span>
          </div>
          <Switch
            checked={value.utmEnabled}
            aria-label="Enable UTM builder"
            onCheckedChange={(checked) => update({ utmEnabled: checked })}
          />
        </div>
        {value.utmEnabled && (
          <div className="mt-3 space-y-3 border-t border-border pt-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">Presets:</span>
              {UTM_PRESETS.map((preset) => (
                <Button
                  key={preset.label}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() =>
                    update({
                      utmSource: preset.source,
                      utmMedium: preset.medium,
                      utmCampaign: preset.campaign,
                    })
                  }
                >
                  {preset.label}
                </Button>
              ))}
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="adv-utm-source" className="text-xs">
                  utm_source
                </Label>
                <Input
                  id="adv-utm-source"
                  placeholder="newsletter"
                  value={value.utmSource}
                  onChange={(e) => update({ utmSource: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="adv-utm-medium" className="text-xs">
                  utm_medium
                </Label>
                <Input
                  id="adv-utm-medium"
                  placeholder="email"
                  value={value.utmMedium}
                  onChange={(e) => update({ utmMedium: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="adv-utm-campaign" className="text-xs">
                  utm_campaign
                </Label>
                <Input
                  id="adv-utm-campaign"
                  placeholder="spring_launch"
                  value={value.utmCampaign}
                  onChange={(e) => update({ utmCampaign: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="adv-utm-term" className="text-xs">
                  utm_term
                </Label>
                <Input
                  id="adv-utm-term"
                  placeholder="url-shortener"
                  value={value.utmTerm}
                  onChange={(e) => update({ utmTerm: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="adv-utm-content" className="text-xs">
                  utm_content
                </Label>
                <Input
                  id="adv-utm-content"
                  placeholder="hero_cta"
                  value={value.utmContent}
                  onChange={(e) => update({ utmContent: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="rounded-[8px] border border-border bg-muted/40 p-2.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                Final URL preview (never overrides existing UTM params)
              </p>
              <p
                data-testid="utm-preview-url"
                className="mt-1 break-all font-mono text-[11px] text-foreground"
              >
                {utmPreviewUrl}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* 10. Test this link simulator */}
      <section className="rounded-[10px] border border-primary/30 bg-primary/5 p-3.5">
        <div className="flex items-center gap-2">
          <FlaskConical className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-foreground">
            Test this link
          </h3>
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Simulate a visitor&apos;s device, country, and browser language using
          the exact Edge rule engine.
        </p>

        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="sim-device" className="text-[11px]">
              Device
            </Label>
            <select
              id="sim-device"
              value={simDevice}
              onChange={(e) =>
                setSimDevice(e.target.value as "desktop" | "ios" | "android")
              }
              className="h-9 w-full rounded-[8px] border border-input bg-background px-2.5 text-xs text-foreground"
            >
              <option value="desktop">Desktop</option>
              <option value="ios">iOS</option>
              <option value="android">Android</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="sim-country" className="text-[11px]">
              Country
            </Label>
            <select
              id="sim-country"
              value={simCountry}
              onChange={(e) => setSimCountry(e.target.value)}
              className="h-9 w-full rounded-[8px] border border-input bg-background px-2.5 text-xs text-foreground"
            >
              <option value="">Unknown</option>
              {COUNTRY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="sim-lang" className="text-[11px]">
              Language
            </Label>
            <Input
              id="sim-lang"
              value={simLang}
              onChange={(e) => setSimLang(e.target.value)}
              placeholder="fr-CA,fr;q=0.9"
              className="h-9 font-mono text-xs"
            />
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Input
            value={simVisitor}
            onChange={(e) => setSimVisitor(e.target.value)}
            placeholder="Visitor seed (A/B)"
            aria-label="Visitor seed for A/B testing"
            className="h-9 flex-1 font-mono text-xs"
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={simLoading}
            onClick={() => void runSimulation()}
            className="h-9 gap-1.5 text-xs"
          >
            {simLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Simulate
          </Button>
        </div>

        {simError && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-destructive">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {simError}
          </p>
        )}

        {simResult && (
          <div
            data-testid="rule-sim-result"
            className="mt-3 rounded-[8px] border border-border bg-card p-2.5 text-xs"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" className="font-mono text-[11px]">
                matched: {simResult.matchedRule}
              </Badge>
              <Badge variant="secondary" className="font-mono text-[11px]">
                action: {simResult.action}
              </Badge>
              {simResult.abVariantIndex !== undefined && (
                <Badge variant="outline" className="font-mono text-[11px]">
                  utm_content=ab:{simResult.abVariantIndex}
                </Badge>
              )}
            </div>
            {simResult.deepLinkUri && (
              <p className="mt-1.5 break-all font-mono text-[11px] text-primary">
                App URI: {simResult.deepLinkUri}
              </p>
            )}
            <p className="mt-1 break-all font-mono text-[11px] text-foreground">
              {simResult.destination}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

