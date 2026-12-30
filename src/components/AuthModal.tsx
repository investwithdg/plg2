import { useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { RetroButton, RetroInput } from "@/components/retro";
import TurnstileWidget from "@/components/TurnstileWidget";

const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;

type EmailPasswordMode = "signin" | "signup";
type AuthMode = EmailPasswordMode | "magic";

interface AuthModalProps {
  onClose: () => void;
  onAuth: (email: string, password: string, mode: EmailPasswordMode) => Promise<string | null>;
  initialMode?: EmailPasswordMode;
  subtitle?: string;
}

const MODE_TITLES: Record<AuthMode, string> = {
  signin: "Sign In",
  magic: "Magic Link",
  signup: "Create Account",
};

export default function AuthModal({
  onClose,
  onAuth,
  initialMode = "signin",
  subtitle,
}: AuthModalProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmationMessage, setConfirmationMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileWidgetKey, setTurnstileWidgetKey] = useState(0);

  const resetTurnstile = useCallback(() => {
    setTurnstileToken(null);
    setTurnstileWidgetKey((k) => k + 1);
  }, []);

  const handleTurnstileVerify = useCallback((token: string) => {
    setTurnstileToken(token);
    setError(null);
  }, []);

  const handleTurnstileExpire = useCallback(() => {
    resetTurnstile();
  }, [resetTurnstile]);

  const handleTurnstileError = useCallback(() => {
    setTurnstileToken(null);
    setError(
      "Security check couldn't load — please disable adblockers or use Google / Magic Link.",
    );
  }, []);

  const requiresTurnstile = mode === "signup" && !!TURNSTILE_SITE_KEY;
  const canSubmit =
    mode === "magic"
      ? !!email.trim()
      : !!email.trim() && !!password.trim() && (!requiresTurnstile || !!turnstileToken);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    setConfirmationMessage(null);
    resetTurnstile();
  };

  const handleSubmit = async () => {
    if (!canSubmit || submitting) return;
    setError(null);
    setConfirmationMessage(null);
    setSubmitting(true);

    const trimmedEmail = email.trim();

    if (mode === "magic") {
      const { error: otpError } = await supabase.auth.signInWithOtp({
        email: trimmedEmail,
        options: { emailRedirectTo: window.location.origin + window.location.pathname },
      });
      setSubmitting(false);
      if (otpError) {
        setError(otpError.message);
      } else {
        setConfirmationMessage("Check your inbox — click the 1-click sign-in link to continue.");
      }
      return;
    }

    if (requiresTurnstile && turnstileToken) {
      try {
        const { data, error: verifyError } = await supabase.functions.invoke("verify-turnstile", {
          body: { token: turnstileToken },
        });
        if (verifyError || !data?.success) {
          setError("Security check failed. Please try again.");
          resetTurnstile();
          setSubmitting(false);
          return;
        }
      } catch {
        setError("Security check unavailable. Please try again.");
        resetTurnstile();
        setSubmitting(false);
        return;
      }
    }

    const err = await onAuth(trimmedEmail, password, mode);
    if (err) {
      if (requiresTurnstile) {
        resetTurnstile();
      }
      setSubmitting(false);
      setError(err);
      return;
    }

    if (mode === "signup") {
      const { data } = await supabase.auth.getSession();
      const activeSession = data?.session ?? null;
      setSubmitting(false);
      if (activeSession === null) {
        setConfirmationMessage("Check your email to confirm your account before signing in.");
        return;
      }
      onClose();
      return;
    }

    setSubmitting(false);
    onClose();
  };

  const handleGoogleSignIn = async () => {
    if (submitting) return;
    setError(null);
    setConfirmationMessage(null);
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin + window.location.pathname },
    });
    if (oauthError) setError(oauthError.message);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50"
    >
      <div className="win95-window w-full max-w-md">
        <div className="win95-titlebar">
          <span id="auth-modal-title" className="font-bold text-win95-12">
            {MODE_TITLES[mode]}
          </span>
          <button type="button" className="win95-control-btn" onClick={onClose} aria-label="Close">
            x
          </button>
        </div>
        <div className="p-4 bg-card space-y-3 max-h-[85vh] overflow-y-auto">
          {subtitle && (
            <div className="win95-inset bg-[#ffffe1] text-black p-2 text-win95-11 leading-snug">
              {subtitle}
            </div>
          )}

          {confirmationMessage ? (
            <div className="space-y-3">
              <div
                role="status"
                className="win95-inset bg-[#ffffe1] text-black p-3 text-win95-12 leading-snug"
              >
                {confirmationMessage}
              </div>
              <div className="flex justify-between items-center gap-2">
                <button
                  type="button"
                  className="text-win95-11 underline cursor-pointer bg-transparent border-none text-muted-foreground"
                  onClick={() => setConfirmationMessage(null)}
                >
                  Use another method
                </button>
                <RetroButton variant="primary" onClick={onClose}>
                  Done
                </RetroButton>
              </div>
            </div>
          ) : (
            <>
              <RetroButton onClick={handleGoogleSignIn} disabled={submitting} className="w-full">
                Continue with Google
              </RetroButton>

              <div className="flex items-center gap-2">
                <div className="flex-1 h-px bg-[var(--win95-gray-dark)]" />
                <span className="text-win95-11 text-muted-foreground">or</span>
                <div className="flex-1 h-px bg-[var(--win95-gray-dark)]" />
              </div>

              <div role="tablist" aria-label="Authentication method" className="flex gap-1">
                {(
                  [
                    { id: "signin", label: "Sign In" },
                    { id: "magic", label: "Magic Link" },
                    { id: "signup", label: "Sign Up" },
                  ] as const
                ).map((tab) => {
                  const selected = mode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => switchMode(tab.id)}
                      className={`flex-1 px-2 py-1 text-win95-11 cursor-pointer ${
                        selected
                          ? "win95-pressed bg-[var(--win95-gray)] font-bold text-black"
                          : "win95-raised bg-[var(--win95-gray)] text-black"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-2">
                <label htmlFor="auth-email" className="text-win95-11 block">
                  Email:
                </label>
                <RetroInput
                  id="auth-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="agent@example.com"
                  onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
                />
              </div>

              {mode !== "magic" && (
                <div className="space-y-2">
                  <label htmlFor="auth-password" className="text-win95-11 block">
                    Password:
                  </label>
                  <RetroInput
                    id="auth-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="min 6 characters"
                    onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
                  />
                </div>
              )}

              {mode === "magic" && (
                <p className="text-win95-11 text-muted-foreground leading-snug">
                  We&apos;ll email you a 1-click sign-in link — no password required.
                </p>
              )}

              {requiresTurnstile && (
                <div className="flex justify-center w-full min-h-[65px] overflow-hidden">
                  <TurnstileWidget
                    key={turnstileWidgetKey}
                    siteKey={TURNSTILE_SITE_KEY!}
                    appearance="interaction-only"
                    onVerify={handleTurnstileVerify}
                    onExpire={handleTurnstileExpire}
                    onError={handleTurnstileError}
                  />
                </div>
              )}

              <p className="text-[10px] leading-tight text-muted-foreground">
                By continuing, you agree to our{" "}
                <a
                  href="/terms"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline text-[color:var(--win95-blue)]"
                >
                  Terms of Service
                </a>{" "}
                and{" "}
                <a
                  href="/privacy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline text-[color:var(--win95-blue)]"
                >
                  Privacy Policy
                </a>
                , including PLG&apos;s use of submitted listing data to deliver and improve our AI
                models.
              </p>

              {error && <p className="text-win95-11 text-[color:var(--destructive)]">{error}</p>}

              <div className="flex gap-2 justify-between items-center">
                <button
                  type="button"
                  className="text-win95-11 underline cursor-pointer bg-transparent border-none text-muted-foreground"
                  onClick={() => switchMode(mode === "signin" ? "signup" : "signin")}
                >
                  {mode === "signin" ? "Need an account?" : "Already have an account?"}
                </button>
                <RetroButton
                  variant="primary"
                  onClick={handleSubmit}
                  disabled={submitting || !canSubmit}
                >
                  {submitting
                    ? "..."
                    : mode === "magic"
                      ? "Send Magic Link"
                      : mode === "signin"
                        ? "Sign In"
                        : "Sign Up"}
                </RetroButton>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
