import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { usePlanTier } from "@/hooks/usePlanTier";
import { supabase } from "@/integrations/supabase/client";
import { toast as sonnerToast } from "sonner";

export const Route = createFileRoute("/pricing")({
  head: () => ({
    meta: [
      { title: "PLG Pricing — Free, Pro (7-Day Free Trial) & Elite Plans" },
      {
        name: "description",
        content:
          "PropertyListingGenerator.com pricing: 5 free monthly generations (free account, no card), Pro at $49/mo with a 7-day free trial, or Elite at $99/mo with Vision+ photo analysis and custom brand voice.",
      },
      { property: "og:title", content: "PLG Pricing — Free, Pro (7-Day Free Trial) & Elite Plans" },
      {
        property: "og:description",
        content:
          "Free: 5 generations/month (free account). Pro: 7-day free trial, then $49/mo unlimited. Elite: $99/mo with Vision+ photo analysis and brand voice.",
      },
      { property: "og:url", content: "https://propertylistinggenerator.com/pricing" },
    ],
    links: [{ rel: "canonical", href: "https://propertylistinggenerator.com/pricing" }],
  }),
  component: Pricing,
});

function Pricing() {
  const { user } = useAuth();
  const { plan } = usePlanTier(user);
  const isProUser = plan === "pro" || plan === "elite";
  const isEliteUser = plan === "elite";
  const [proLoading, setProLoading] = useState(false);
  const [eliteLoading, setEliteLoading] = useState(false);

  const handleProTrialCheckout = async () => {
    if (!user) {
      window.location.href = "/?upgrade=true";
      return;
    }
    setProLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("create-checkout", {
        body: { interval: "month", plan: "pro" },
      });
      if (error) throw error;
      if (data?.url) {
        window.location.href = data.url;
      } else {
        throw new Error("No checkout URL returned");
      }
    } catch (err) {
      console.error("Pro checkout error:", err);
      sonnerToast.error("Failed to start Pro trial checkout");
      setProLoading(false);
    }
  };

  const handleEliteCheckout = async () => {
    if (!user) {
      sonnerToast.error("Sign in before upgrading to Elite");
      return;
    }
    setEliteLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("create-checkout", {
        body: { interval: "month", plan: "elite" },
      });
      if (error) throw error;
      if (data?.url) {
        window.location.href = data.url;
      } else {
        throw new Error("No checkout URL returned");
      }
    } catch (err) {
      console.error("Elite checkout error:", err);
      sonnerToast.error("Failed to start Elite checkout");
      setEliteLoading(false);
    }
  };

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
          <div className="p-4">
            <h1 className="text-win95-16 font-bold mb-2">Simple pricing. Start free.</h1>
            <p className="text-win95-12">
              Create a free account (no credit card required) for 5 monthly generations. Upgrade to
              Pro with a 7-day free trial when you need unlimited volume across all 11 property
              types, Research+ dossiers, and official FHA certificates.
            </p>
          </div>
        </div>

        {/* Pricing cards side by side */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Free plan */}
          <div className="win95-window flex flex-col h-full">
            <div
              className="win95-titlebar"
              style={{
                background: "linear-gradient(to right, #000080, #1084d0)",
                color: "white",
              }}
            >
              <span className="font-bold text-win95-12 truncate pl-1">Free Plan</span>
            </div>
            <div className="p-4 space-y-3 flex flex-col flex-1">
              <div className="text-center">
                <span className="text-win95-16 font-bold">$0</span>
                <span className="text-win95-11 text-muted-foreground"> / month</span>
                <div className="text-[10px] text-muted-foreground mt-0.5">
                  free account · no card required
                </div>
              </div>
              <div className="win95-inset p-3 flex-grow">
                <ul className="space-y-1.5 text-win95-11">
                  <li className="flex gap-2">
                    <span className="font-bold text-[#000080]">+</span>
                    <span>5 free generations / month</span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#000080]">+</span>
                    <span>SFR, FSBO &amp; ROW included</span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#000080]">+</span>
                    <span>1 Pro-tier property sample / month</span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#000080]">+</span>
                    <span>MLS, Social, Email copy</span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#000080]">+</span>
                    <span>FHA Fair Housing compliant</span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#000080]">+</span>
                    <span>Automated property research</span>
                  </li>
                  <li className="flex gap-2 text-muted-foreground">
                    <span className="font-bold">-</span>
                    <span>Unlimited generation volume</span>
                  </li>
                  <li className="flex gap-2 text-muted-foreground">
                    <span className="font-bold">-</span>
                    <span>Research+ &amp; official FHA PDFs</span>
                  </li>
                </ul>
              </div>
              <div className="text-center pt-1 mt-auto">
                {user && !isProUser ? (
                  <button
                    type="button"
                    disabled
                    className="win95-raised px-4 py-1 text-win95-12 font-bold cursor-default opacity-60"
                  >
                    Current Plan
                  </button>
                ) : (
                  <Link to="/">
                    <button
                      type="button"
                      className="win95-raised px-4 py-1 text-win95-12 font-bold cursor-pointer active:win95-pressed"
                    >
                      Start Free
                    </button>
                  </Link>
                )}
              </div>
            </div>
          </div>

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
                <span className="text-win95-16 font-bold">$49</span>
                <span className="text-win95-11 text-muted-foreground"> / month</span>
                <div className="text-[10px] text-muted-foreground mt-0.5">
                  7-day free trial (card required) · or $39/mo annual
                </div>
              </div>
              <div className="win95-inset p-3 flex-grow">
                <ul className="space-y-1.5 text-win95-11">
                  <li className="flex gap-2">
                    <span className="font-bold text-[#800000]">+</span>
                    <span>Everything in Free, plus:</span>
                  </li>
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
                    <span>Unlimited Pro-tier property types (all 11)</span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#800000]">+</span>
                    <span>
                      <strong>Research+</strong> &amp; official FHA certificates (PDF)
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#800000]">+</span>
                    <span>
                      <strong>Listing history</strong> — access past generations
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#800000]">+</span>
                    <span>
                      <strong>Connect PLG to Claude</strong> — generate from chat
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
                    className="win95-raised px-4 py-1 text-win95-12 font-bold cursor-default opacity-60"
                  >
                    Current Plan
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleProTrialCheckout}
                    disabled={proLoading}
                    className="win95-raised px-4 py-1 text-win95-12 font-bold cursor-pointer active:win95-pressed"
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
                background: "linear-gradient(to right, #404040, #808080)",
                color: "white",
              }}
            >
              <span className="font-bold text-win95-12 truncate pl-1">Elite Plan</span>
              <span className="text-win95-11 opacity-90">top tier</span>
            </div>
            <div className="p-4 space-y-3 flex flex-col flex-1">
              <div className="text-center">
                <span className="text-win95-16 font-bold">$99</span>
                <span className="text-win95-11 text-muted-foreground"> / month</span>
                <div className="text-[10px] text-muted-foreground mt-0.5">
                  or $79/mo billed annually
                </div>
              </div>
              <div className="win95-inset p-3 flex-grow">
                <ul className="space-y-1.5 text-win95-11">
                  <li className="flex gap-2">
                    <span className="font-bold text-[#404040]">+</span>
                    <span>Everything in Pro, plus:</span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#404040]">+</span>
                    <span>
                      <strong>Vision+</strong> — photo analysis &amp; feature extraction
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#404040]">+</span>
                    <span>
                      <strong>Brand Voice</strong> — custom tone, banned words, signature
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#404040]">+</span>
                    <span>
                      <strong>Static API keys</strong> — script PLG from anywhere
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-bold text-[#404040]">+</span>
                    <span>Elite desktop theme</span>
                  </li>
                </ul>
              </div>
              <div className="text-center pt-1 mt-auto">
                {isEliteUser ? (
                  <button
                    type="button"
                    disabled
                    className="win95-raised px-4 py-1 text-win95-12 font-bold cursor-default opacity-60"
                  >
                    Current Plan
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleEliteCheckout}
                    disabled={eliteLoading}
                    className="win95-raised px-4 py-1 text-win95-12 font-bold cursor-pointer active:win95-pressed"
                    style={{ color: "#404040" }}
                  >
                    {eliteLoading ? "Loading..." : "Go Elite"}
                  </button>
                )}
              </div>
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
              <p className="text-win95-12 font-bold">
                What do I get with a Free account vs. the 7-day Pro trial?
              </p>
              <p className="text-win95-11 text-muted-foreground">
                Creating a free account (no credit card required) gives you 5 generations per month
                on SFR, FSBO, and ROW — plus 1 monthly Pro-tier property sample. Starting the 7-day
                free Pro trial (card required) unlocks unlimited generations across all 11 property
                types, Research+ dossiers, and official FHA compliance certificates.
              </p>
            </div>
            <div>
              <p className="text-win95-12 font-bold">Can I cancel my Pro trial or subscription?</p>
              <p className="text-win95-11 text-muted-foreground">
                Yes. Cancel anytime from the Stripe customer portal. If you cancel during your 7-day
                trial you won&apos;t be charged; after any paid period ends, your account returns to
                the Free plan.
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
    </div>
  );
}
