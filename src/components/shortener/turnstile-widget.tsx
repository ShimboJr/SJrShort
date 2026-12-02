"use client";

import { useEffect, useRef } from "react";
import { clientEnv } from "@/lib/env";

const CLOUDFLARE_TEST_SITE_KEY = "1x00000000000000000000AA";
const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          size?: "invisible" | "compact" | "normal" | "flexible";
          appearance?: "always" | "execute" | "interaction-only";
          callback?: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
        },
      ) => string;
      reset: (widgetId: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

interface TurnstileWidgetProps {
  /** Only loads & mounts Turnstile once true (after first focus or submit). */
  active: boolean;
  resetCounter: number;
  onToken: (token: string) => void;
}

/**
 * Lazy-loaded invisible Cloudflare Turnstile widget.
 * Never loads on initial page render; activates only after user focus/submit.
 * In non-production with Cloudflare's test site key (or offline test runner),
 * provides the `"dev-bypass"` token automatically.
 */
export function TurnstileWidget({
  active,
  resetCounter,
  onToken,
}: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);

  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  const siteKey = clientEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const isDevTestMode =
    process.env.NODE_ENV !== "production" &&
    (!siteKey || siteKey === CLOUDFLARE_TEST_SITE_KEY);

  useEffect(() => {
    if (!active) return;

    if (isDevTestMode) {
      onTokenRef.current("dev-bypass");
      return;
    }

    if (!siteKey) return;

    let cancelled = false;

    const mountWidget = () => {
      if (cancelled || !containerRef.current || !window.turnstile) return;
      if (widgetIdRef.current) {
        window.turnstile.reset(widgetIdRef.current);
        return;
      }

      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        size: "invisible",
        appearance: "interaction-only",
        callback: (token: string) => {
          if (!cancelled) onTokenRef.current(token);
        },
        "expired-callback": () => {
          if (!cancelled) onTokenRef.current("");
        },
        "error-callback": () => {
          if (!cancelled) {
            onTokenRef.current(
              process.env.NODE_ENV !== "production" ? "dev-bypass" : "",
            );
          }
        },
      });
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      const existingScript = document.querySelector<HTMLScriptElement>(
        `script[src="${TURNSTILE_SCRIPT_SRC}"]`,
      );
      if (existingScript) {
        existingScript.addEventListener("load", mountWidget, { once: true });
      } else {
        const script = document.createElement("script");
        script.src = TURNSTILE_SCRIPT_SRC;
        script.async = true;
        script.defer = true;
        script.onload = mountWidget;
        script.onerror = () => {
          if (!cancelled && process.env.NODE_ENV !== "production") {
            onTokenRef.current("dev-bypass");
          }
        };
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
    };
  }, [active, isDevTestMode, siteKey, resetCounter]);

  useEffect(() => {
    return () => {
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore cleanup errors.
        }
        widgetIdRef.current = null;
      }
    };
  }, []);

  if (!active || isDevTestMode) {
    return null;
  }

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="sr-only"
      data-testid="turnstile-container"
    />
  );
}

