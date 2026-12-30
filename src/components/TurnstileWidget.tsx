import { useEffect, useRef, useCallback } from "react";

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          callback?: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: (code: string) => void;
          theme?: "light" | "dark" | "auto";
          size?: "normal" | "compact" | "invisible";
          appearance?: "always" | "execute" | "interaction-only";
        },
      ) => string;
      reset: (widgetId: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

interface TurnstileWidgetProps {
  siteKey: string;
  onVerify: (token: string) => void;
  onExpire?: () => void;
  onError?: (code: string) => void;
  size?: "normal" | "compact" | "invisible";
  appearance?: "always" | "execute" | "interaction-only";
}

export default function TurnstileWidget({
  siteKey,
  onVerify,
  onExpire,
  onError,
  size = "normal",
  appearance = "always",
}: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onVerifyRef = useRef(onVerify);
  const onExpireRef = useRef(onExpire);
  const onErrorRef = useRef(onError);

  onVerifyRef.current = onVerify;
  onExpireRef.current = onExpire;
  onErrorRef.current = onError;

  const renderWidget = useCallback(() => {
    if (!containerRef.current || !window.turnstile || widgetIdRef.current !== null) return;
    widgetIdRef.current = window.turnstile.render(containerRef.current, {
      sitekey: siteKey,
      callback: (token: string) => onVerifyRef.current(token),
      "expired-callback": () => onExpireRef.current?.(),
      "error-callback": (code: string) => onErrorRef.current?.(code),
      theme: "light",
      size,
      appearance,
    });
  }, [siteKey, size, appearance]);

  useEffect(() => {
    if (window.turnstile) {
      renderWidget();
      return;
    }

    const handleScriptError = () => {
      onErrorRef.current?.("script_load_failed");
    };

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src*="challenges.cloudflare.com/turnstile"]',
    );
    if (existing) {
      existing.addEventListener("load", renderWidget);
      existing.addEventListener("error", handleScriptError);
      const tickId = window.setTimeout(renderWidget, 0);
      const pollId = window.setInterval(() => {
        if (window.turnstile) {
          renderWidget();
          window.clearInterval(pollId);
        }
      }, 100);
      return () => {
        existing.removeEventListener("load", renderWidget);
        existing.removeEventListener("error", handleScriptError);
        window.clearTimeout(tickId);
        window.clearInterval(pollId);
      };
    }

    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.addEventListener("load", renderWidget);
    script.addEventListener("error", handleScriptError);
    document.head.appendChild(script);

    return () => {
      script.removeEventListener("load", renderWidget);
      script.removeEventListener("error", handleScriptError);
    };
  }, [renderWidget]);

  useEffect(() => {
    return () => {
      if (widgetIdRef.current !== null && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, []);

  return <div ref={containerRef} className="max-w-full" />;
}
