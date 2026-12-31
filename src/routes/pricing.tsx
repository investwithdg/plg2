import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { usePlanTier } from "@/hooks/usePlanTier";
import { supabase } from "@/integrations/supabase/client";
import AuthModal from "@/components/AuthModal";
import { toast as sonnerToast } from "sonner";

const PENDING_CHECKOUT_KEY = "plg_pending_checkout";
const PENDING_CHECKOUT_TTL_MS = 30 * 60 * 1000;

interface PendingCheckout {
  plan: "pro" | "elite";
  interval: "month" | "year";
  expiresAt: number;
}

export const Route = createFileRoute("/pricing")({
  head: () => ({
    meta: [
      { title: "PLG Pricing — Pro & Elite (7-Day Free Trial)" },
      {
        name: "description",
        content:
          "Try PropertyListingGenerator.com free on / with no account needed (5/mo on SFR, FSBO, ROW + 1 Pro sample). Start a 7-day free trial on Pro ($49/mo or $39/mo annual) or Elite ($99/mo or $79/mo annual).",
      },
      { property: "og:title", content: "PLG Pricing — Pro & Elite (7-Day Free Trial)" },
      {
        property: "og:description",
        content:
          "Try free on / with no account needed, or start a 7-day free trial on Pro ($49/mo) or Elite ($99/mo) with Research+ dossiers and Vision+ photo analysis.",
      },
      { property: "og:url", content: "https://propertylistinggenerator.com/pricing" },
    ],
    links: [{ rel: "canonical", href: "https://propertylistinggenerator.com/pricing" }],
  }),
  component: Pricing,
});

function Pricing() {
  const { user, loading: authLoading, signIn, signUp } = useAuth();
  const { plan, loading: planLoading, isProUser, isEliteUser } = usePlanTier(user);
  const [billingInterval, setBillingInterval] = useState<"month" | "year">("month");
  const [proLoading, setProLoading] = useState(false);
  const [eliteLoading, setEliteLoading] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [pendingPlanLabel, setPendingPlanLabel] = useState<"pro" | "elite">("pro");
  const checkoutInFlightRef = useRef(false);

  const startCheckout = async (targetPlan: "pro" | "elite", interval: "month" | "year") => {
    if (targetPlan === "pro") setProLoading(true);
    else setEliteLoading(true);

    try {
      const { data, error } = await supabase.functions.invoke("create-checkout", {
        body: { interval, plan: targetPlan },
      });
      if (error) throw error;
      if (data?.url) {
        window.location.href = data.url;
        return;
      }
      throw new Error("No checkout URL returned");
    } catch (err) {
      console.error(`${targetPlan} checkout error:`, err);
      sonnerToast.error(
        targetPlan === "elite"
          ? "Failed to start Elite trial checkout"
          : "Failed to start Pro trial checkout",
      );
      if (targetPlan === "pro") setProLoading(false);
      else setEliteLoading(false);
    }
  };

  useEffect(() => {
    if (user && showAuthModal) {
      setShowAuthModal(false);
    }
  }, [user, showAuthModal]);

  useEffect(() => {
    if (authLoading || planLoading || !user || checkoutInFlightRef.current) return;

    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(PENDING_CHECKOUT_KEY);
    } catch {
      return;
    }
    if (!raw) return;

    try {
      window.localStorage.removeItem(PENDING_CHECKOUT_KEY);
    } catch {
      // ignore storage errors
    }

    let pending: Partial<PendingCheckout> | null = null;
    try {
      pending = JSON.parse(raw) as Partial<PendingCheckout>;
    } catch {
      return;
    }

    if (
      !pending ||
      (pending.plan !== "pro" && pending.plan !== "elite") ||
      (pending.interval !== "month" && pending.interval !== "year") ||
      typeof pending.expiresAt !== "number" ||
      Date.now() > pending.expiresAt
    ) {
      return;
    }

    if ((pending.plan === "pro" && isProUser) || (pending.plan === "elite" && isEliteUser)) {
      return;
    }

    checkoutInFlightRef.current = true;
    const targetPlan = pending.plan;
    const targetInterval = pending.interval;
    if (targetPlan === "pro") setProLoading(true);
    else setEliteLoading(true);

    supabase.functions
      .invoke("create-checkout", {
        body: { plan: targetPlan, interval: targetInterval },
      })
      .then(({ data, error }) => {
        if (error) throw error;
        if (data?.url) {
          window.location.href = data.url;
          return;
        }
        throw new Error("No checkout URL returned");
      })
      .catch((err) => {
        console.error("Pending checkout error:", err);
        sonnerToast.error(
          targetPlan === "elite"
            ? "Failed to start Elite trial checkout"
            : "Failed to start Pro trial checkout",
        );
        checkoutInFlightRef.current = false;
        setProLoading(false);
        setEliteLoading(false);
      });
  }, [authLoading, planLoading, user, isProUser, isEliteUser]);

  const handleTrialClick = async (targetPlan: "pro" | "elite") => {
    if (!user) {
      const payload: PendingCheckout = {
        plan: targetPlan,
        interval: billingInterval,
        expiresAt: Date.now() + PENDING_CHECKOUT_TTL_MS,
      };
      try {
        window.localStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify(payload));
      } catch {
        // ignore storage errors
      }
      setPendingPlanLabel(targetPlan);
      setShowAuthModal(true);
      return;
    }

    await startCheckout(targetPlan, billingInterval);
  };

  const handleAuth = async (email: string, password: string, mode: "signin" | "signup") => {
    return mode === "signin"
      ? await signIn(email, password)
      : (await signUp(email, password)).error;
  };

  const proPrice = billingInterval === "year" ? "$39" : "$49";
  const elitePrice = billingInterval === "year" ? "$79" : "$99";

  return (
    <div className="min-h-screen bg-[var(--background)] p-4 flex flex-col items-center">
      <div className="w-full max-w-3xl space-y-4">
        {/* Page header */}
        <div className="win95-window">
          <div className="win95-titlebar">
            <span className="font-bold text-win95-12 truncate pl-1">PLG Pricing</span>
            <div className="flex gap-[2px]">
              <Link to="/" className="win95-control-btn no-underline" aria-label="Close">
                x
              </Link>
            </div>
          </div>
          <div className="p-4 space-y-3">
            <h1 className="text-win95-16 font-bold">
              Try free without an account. Upgrade when you want more.
            </h1>
            <div className="win95-inset bg-[#ffffe1] text-black p-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-win95-12 max-w-lg leading-snug">
                <strong>No account or plan required to try PLG:</strong> use the generator free
                right on the homepage for <strong>5 monthly generations</strong> on SFR, FSBO, and
                ROW plus <strong>1 Pro-tier property sample</strong>, complete with MLS, Social,
                Email copy and a PLG-branded FHA Compliance PDF.
              </p>
              <Link to="/" className="no-underline shrink-0">
                <span className="win95-raised px-3 py-1.5 text-win95-12 font-bold inline-block text-[#000080] cursor-pointer active:win95-pressed">
                  Try Generator Free →
                </span>
              </Link>
            </div>

            {/* Billing interval toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-win95-11 text-muted-foreground">
                Both Pro and Elite start with a <strong>7-day free trial (card required)</strong>.
                Cancel anytime.
              </span>
              <div className="flex items-center gap-1" role="group" aria-label="Billing interval">
                <button
                  type="button"
                  onClick={() => setBillingInterval("month")}
                  aria-pressed={billingInterval === "month"}
                  className={`px-3 py-1 text-win95-11 font-bold cursor-pointer ${
                    billingInterval === "month"
                      ? "win95-pressed bg-[var(--win95-gray-light)] text-foreground"
                      : "win95-raised text-muted-foreground"
                  }`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setBillingInterval("year")}
                  aria-pressed={billingInterval === "year"}
                  className={`px-3 py-1 text-win95-11 font-bold cursor-pointer ${
                    billingInterval === "year"
                      ? "win95-pressed bg-[var(--win95-gray-light)] text-foreground"
                      : "win95-raised text-muted-foreground"
                  }`}
                >
                  Annual (Save 20%)
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* 2-plan comparison: Pro vs Elite */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Pro plan */}
          <div className="win95-window flex flex-col h-full">
            <div
              className="win95-titlebar"
              style={{
                background: "linear-gradient(to right, #800000, #c04040)",
                color: "white",
              }}
            >
              <span className="font-bold text-win95-12 truncate pl-1">Pro Plan</span>
              <span className="text-win95-11 opacity-90">7-day free trial</span>
            </div>
            <div className="p-4 space-y-3 flex flex-col flex-1">
              <div className="text-center">
                <span className="text-win95-16 font-bold">{proPrice}</span>
                <span className="text-win95-11 text-muted-foreground"> / month</span>
                <div className="text-[10px] text-muted-foreground mt-0.5">
                  {billingInterval === "year"
                    ? "7-day free trial (card required) · $468 billed annually"
                    : "7-day free trial (card required) · or $39/mo billed annually"}
                </div>
              </div>
              <div className="win95-inset p-3 flex-grow">
                <ul className="space-y-1.5 text-win95-11">
                  <li className="flex gap-2">
                    <span className="font-bold text-[#800000]">+</span>
                    <span>
                      <strong>7-day free trial</strong> (card required, cancel anytime)
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#800000]">+</span>
                    <span>Unlimited generation volume</span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#800000]">+</span>
                    <span>
                      All 11 property types (SFR, Multi-Family, STR, MTR, LTR, Commercial)
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#800000]">+</span>
                    <span>
                      <strong>Research+</strong> — live property &amp; neighborhood dossier
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#800000]">+</span>
                    <span>
                      <strong>Unbranded &amp; custom-branded</strong> FHA Compliance PDFs
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#800000]">+</span>
                    <span>
                      <strong>Listing history</strong> — save &amp; edit past generations
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#800000]">+</span>
                    <span>
                      <strong>Connect PLG to Claude (MCP)</strong> — generate from chat
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#800000]">+</span>
                    <span>
                      <strong>Priority support</strong>
                    </span>
                  </li>
                </ul>
              </div>
              <div className="text-center pt-1 mt-auto">
                {plan === "pro" ? (
                  <button
                    type="button"
                    disabled
                    className="win95-raised px-4 py-1.5 text-win95-12 font-bold cursor-default opacity-60"
                  >
                    Current Plan
                  </button>
                ) : isEliteUser ? (
                  <button
                    type="button"
                    disabled
                    className="win95-raised px-4 py-1.5 text-win95-12 font-bold cursor-default opacity-60"
                  >
                    Included in Elite
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleTrialClick("pro")}
                    disabled={proLoading || eliteLoading}
                    className="win95-raised px-4 py-1.5 text-win95-12 font-bold cursor-pointer active:win95-pressed"
                    style={{ color: "#800000" }}
                  >
                    {proLoading ? "Loading..." : "Start 7-Day Free Trial"}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Elite plan */}
          <div className="win95-window flex flex-col h-full">
            <div
              className="win95-titlebar"
              style={{
                background: "linear-gradient(to right, #334155, #64748b)",
                color: "white",
              }}
            >
              <span className="font-bold text-win95-12 truncate pl-1">Elite Plan</span>
              <span className="text-win95-11 opacity-90">7-day free trial</span>
            </div>
            <div className="p-4 space-y-3 flex flex-col flex-1">
              <div className="text-center">
                <span className="text-win95-16 font-bold">{elitePrice}</span>
                <span className="text-win95-11 text-muted-foreground"> / month</span>
                <div className="text-[10px] text-muted-foreground mt-0.5">
                  {billingInterval === "year"
                    ? "7-day free trial (card required) · $948 billed annually"
                    : "7-day free trial (card required) · or $79/mo billed annually"}
                </div>
              </div>
              <div className="win95-inset p-3 flex-grow">
                <ul className="space-y-1.5 text-win95-11">
                  <li className="flex gap-2">
                    <span className="font-bold text-[#334155]">+</span>
                    <span>Everything in Pro, plus:</span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#334155]">+</span>
                    <span>
                      <strong>7-day free trial</strong> (card required, cancel anytime)
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#334155]">+</span>
                    <span>
                      <strong>Vision+</strong> — photo analysis &amp; feature extraction
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#334155]">+</span>
                    <span>
                      <strong>Brand Voice</strong> — custom tone, banned words, signature
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#334155]">+</span>
                    <span>
                      <strong>Static API keys</strong> — script PLG from anywhere
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#334155]">+</span>
                    <span>Elite Slate desktop theme</span>
                  </li>
                </ul>
              </div>
              <div className="text-center pt-1 mt-auto">
                {isEliteUser ? (
                  <button
                    type="button"
                    disabled
                    className="win95-raised px-4 py-1.5 text-win95-12 font-bold cursor-default opacity-60"
                  >
                    Current Plan
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleTrialClick("elite")}
                    disabled={eliteLoading || proLoading}
                    className="win95-raised px-4 py-1.5 text-win95-12 font-bold cursor-pointer active:win95-pressed"
                    style={{ color: "#334155" }}
                  >
                    {eliteLoading ? "Loading..." : "Start 7-Day Free Trial"}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Expanded Research+ and Vision+ breakdown */}
        <div className="win95-window">
          <div className="win95-titlebar">
            <span className="font-bold text-win95-12 truncate pl-1">
              What Research+ (Pro) &amp; Vision+ (Elite) Deliver
            </span>
          </div>
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="win95-inset p-3 space-y-2">
              <div className="flex items-center justify-between border-b border-[var(--win95-gray-dark)] pb-1">
                <h2 className="text-win95-12 font-bold text-[#800000]">
                  Research+ (Included in Pro &amp; Elite)
                </h2>
              </div>
              <p className="text-win95-11 text-muted-foreground leading-snug">
                Full-stack property &amp; neighborhood intelligence generated alongside your listing
                copy — built so you walk into seller presentations and MLS uploads with verified
                context.
              </p>
              <ul className="space-y-1 text-win95-11">
                <li className="flex gap-2">
                  <span className="font-bold text-[#800000]">•</span>
                  <span>
                    <strong>Live Perplexity Dossier:</strong> Architectural specs, recent sale
                    context, parcel details, and hyper-local neighborhood summary.
                  </span>
                </li>
                <li className="flex gap-2">
                  <span className="font-bold text-[#800000]">•</span>
                  <span>
                    <strong>Schools, Transit &amp; Commute:</strong> Assigned school directory,
                    walkability/transit notes, nearby employers, and area amenities.
                  </span>
                </li>
                <li className="flex gap-2">
                  <span className="font-bold text-[#800000]">•</span>
                  <span>
                    <strong>Unbranded / Custom FHA PDFs:</strong> Print or save Fair Housing Audit
                    Certificates with PLG branding removed and your own brokerage &amp; agent name
                    applied.
                  </span>
                </li>
                <li className="flex gap-2">
                  <span className="font-bold text-[#800000]">•</span>
                  <span>
                    <strong>Claude MCP &amp; History:</strong> Cloud archive of every generation
                    plus native MCP access inside Claude.
                  </span>
                </li>
              </ul>
            </div>

            <div className="win95-inset p-3 space-y-2">
              <div className="flex items-center justify-between border-b border-[var(--win95-gray-dark)] pb-1">
                <h2 className="text-win95-12 font-bold text-[#334155]">
                  Vision+ (Included in Elite)
                </h2>
              </div>
              <p className="text-win95-11 text-muted-foreground leading-snug">
                Computer-vision photo intelligence right inside the homepage generator — upload
                property photos and let PLG see the upgrades public records miss.
              </p>
              <ul className="space-y-1 text-win95-11">
                <li className="flex gap-2">
                  <span className="font-bold text-[#334155]">•</span>
                  <span>
                    <strong>Automated Photo Analysis:</strong> Drop listing photos into the Vision+
                    tray before generating to inspect kitchens, baths, flooring, lighting, and curb
                    appeal.
                  </span>
                </li>
                <li className="flex gap-2">
                  <span className="font-bold text-[#334155]">•</span>
                  <span>
                    <strong>Verified Detail Extraction:</strong> Surfaces finishes and architectural
                    highlights (e.g., waterfall islands, wide-plank oak, vaulted beams, covered
                    patios) directly into MLS, Social, and Email copy.
                  </span>
                </li>
                <li className="flex gap-2">
                  <span className="font-bold text-[#334155]">•</span>
                  <span>
                    <strong>Custom Brand Voice:</strong> Enforce your brokerage&apos;s tone, banned
                    words, and custom email/listing signature on every run.
                  </span>
                </li>
                <li className="flex gap-2">
                  <span className="font-bold text-[#334155]">•</span>
                  <span>
                    <strong>Static API Keys:</strong> Automate listing copy pipelines from your CRM
                    or custom scripts.
                  </span>
                </li>
              </ul>
            </div>
          </div>
        </div>

        {/* FAQ / details */}
        <div className="win95-window">
          <div className="win95-titlebar">
            <span className="font-bold text-win95-12 truncate pl-1">
              Frequently Asked Questions
            </span>
          </div>
          <div className="p-4 space-y-3">
            <div>
              <p className="text-win95-12 font-bold">Do I need an account or plan to try PLG?</p>
              <p className="text-win95-11 text-muted-foreground">
                No. Anyone can use the generator free right on the{" "}
                <Link to="/" className="underline">
                  homepage
                </Link>{" "}
                without creating an account or picking a plan — you get 5 monthly generations on
                SFR, FSBO, and ROW plus 1 Pro-tier property sample, with full MLS, Social, Email
                copy and PLG-branded FHA compliance PDFs.
              </p>
            </div>
            <div>
              <p className="text-win95-12 font-bold">
                What do the 7-day Pro and Elite free trials include?
              </p>
              <p className="text-win95-11 text-muted-foreground">
                Both Pro ($49/mo or $39/mo annual) and Elite ($99/mo or $79/mo annual) begin with a
                7-day free trial (credit card required). Pro unlocks unlimited generations across
                all 11 property types, Research+ dossiers, unbranded/custom-branded FHA PDFs,
                listing history, and Claude MCP. Elite adds Vision+ photo analysis, Custom Brand
                Voice, static API keys, and the Elite theme.
              </p>
            </div>
            <div>
              <p className="text-win95-12 font-bold">Can I cancel my trial or subscription?</p>
              <p className="text-win95-11 text-muted-foreground">
                Yes. Cancel anytime from the Stripe customer portal. If you cancel during your 7-day
                trial you won&apos;t be charged; after any paid period ends, you can still use the
                free homepage tryout (5 generations per month) without an active paid plan.
              </p>
            </div>
            <div>
              <p className="text-win95-12 font-bold">What does FHA compliance mean?</p>
              <p className="text-win95-11 text-muted-foreground">
                Every listing generated by PLG is screened to avoid language that violates the Fair
                Housing Act — discriminatory terms, steering language, and restricted phrases are
                automatically filtered out.
              </p>
            </div>
          </div>
        </div>
      </div>

      {showAuthModal && (
        <AuthModal
          onClose={() => setShowAuthModal(false)}
          onAuth={handleAuth}
          initialMode="signup"
          subtitle={`Sign in or create an account to start your 7-day free ${
            pendingPlanLabel === "elite" ? "Elite" : "Pro"
          } trial.`}
        />
      )}
    </div>
  );
}
