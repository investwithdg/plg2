import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { toast as sonnerToast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { usePropertyPolling } from "@/hooks/usePropertyPolling";
import { useAuth } from "@/hooks/useAuth";
import { usePlanTier } from "@/hooks/usePlanTier";
import type { CopyGeneration } from "@/hooks/usePropertyPolling";
import OutputTabsWindow, { type OutputTabKey } from "@/components/OutputTabsWindow";
import GenerationProgressModal from "@/components/GenerationProgressModal";
import AuthModal from "@/components/AuthModal";
import ListingHistory from "@/components/ListingHistory";
import PhotoAttachmentTray from "@/components/PhotoAttachmentTray";
import TurnstileWidget from "@/components/TurnstileWidget";
import { RetroButton, RetroInput, RetroWindow } from "@/components/retro";
import ResearchDossier from "@/components/ResearchDossier";
import { analyzePropertyPhotos, uploadPropertyPhotos } from "@/lib/propertyPhotos";
import { describeFunctionInvokeError, parsePropertyInput } from "@/lib/parsePropertyInput";
import { track } from "@/lib/posthog";
import { buildExportFilename, downloadTextFile } from "@/lib/export/listing-export";
import { formatDisplayName } from "@/lib/formatDisplayName";
import { useGoogleAutocomplete } from "@/hooks/useGoogleAutocomplete";
import {
  FREE_LIMIT,
  FREE_PRO_TIER_LIMIT,
  FREE_PROPERTY_TYPES,
  isProTierPropertyType,
  getUtcMonthWindow,
  getOrCreateAnonymousId,
  loadAnonymousRuns,
  saveAnonymousRun,
  getAnonymousMonthlyUsage,
  syncAnonymousQuotaMirrors,
  savePendingDraft,
  consumePendingDraft,
  savePendingCheckout,
  consumePendingCheckout,
  type AnonymousRunRecord,
} from "@/lib/anonymousRuns";

type PropertyType =
  "sfr" | "mf" | "str" | "mtr" | "ltr" | "fsbo" | "estate" | "lux" | "commercial" | "lease" | "row";

type PaywallReason = "free_limit" | "pro_tier_limit" | "upgrade_intent";

/** Vision+ background photo pipeline state (Elite only). */
type PhotoEnhancementStatus = "idle" | "uploading" | "analyzing" | "complete" | "error";

const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;

function isDevHost(): boolean {
  if (typeof window === "undefined") return true;
  const host = window.location?.hostname || "";
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host.endsWith(".lovable.app") ||
    host.endsWith(".lovableproject.com")
  );
}

async function readFunctionInvokeErrorBody(
  error: unknown,
): Promise<Record<string, unknown> | null> {
  if (!error || typeof error !== "object") return null;
  const err = error as { context?: { json?: () => Promise<unknown> } };
  if (!err.context?.json) return null;

  try {
    const body = await err.context.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export default function RetroGenerator() {
  const { user, signIn, signUp, loading: authLoading } = useAuth();

  const [query, setQuery] = useState("");
  const [propertyType, setPropertyType] = useState<PropertyType>("sfr");
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const [showProgress, setShowProgress] = useState(false);

  // Autocomplete state
  const { predictions, getPredictions, clearPredictions, refreshSessionToken } =
    useGoogleAutocomplete();
  const [showPredictions, setShowPredictions] = useState(false);
  const [focusedPredictionIdx, setFocusedPredictionIdx] = useState(-1);
  const [showPaywall, setShowPaywall] = useState(false);
  const [paywallReason, setPaywallReason] = useState<PaywallReason>("free_limit");
  const [activePromoCode, setActivePromoCode] = useState<string | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<"signin" | "signup">("signin");
  const [authModalSubtitle, setAuthModalSubtitle] = useState<string | undefined>(undefined);
  const [generationsUsed, setGenerationsUsed] = useState<number>(0);
  const [proTierGenerationsUsed, setProTierGenerationsUsed] = useState<number>(0);
  const [outputs, setOutputs] = useState<Partial<Record<OutputTabKey, ReactNode>> | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [portalLoading, setPortalLoading] = useState(false);
  const [totalGenerations, setTotalGenerations] = useState<number | null>(null);
  const [mounted, setMounted] = useState(false);
  const isGeneratingRef = useRef(false);
  const [showMismatchWarning, setShowMismatchWarning] = useState(false);
  const [anonymousRuns, setAnonymousRuns] = useState<AnonymousRunRecord[]>([]);
  const [viewedRun, setViewedRun] = useState<AnonymousRunRecord | null>(null);
  const [brandSignature, setBrandSignature] = useState<string | null>(null);
  const [brandTone, setBrandTone] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState(false);
  const [turnstileWidgetKey, setTurnstileWidgetKey] = useState(0);
  const [turnstilePendingNotice, setTurnstilePendingNotice] = useState(false);

  const { plan, isLoading: planLoading } = usePlanTier(user);
  const isProUser = plan === "pro" || plan === "elite";
  // Vision+ is Elite-exclusive. Non-Elite users don't see the tray at all —
  // this stays a clean upsell surface rather than a locked/disabled control.
  const isEliteUser = plan === "elite" && !!user;
  const anonymousTurnstileRequired = Boolean(
    mounted && !user && !isDevHost() && TURNSTILE_SITE_KEY,
  );

  useEffect(() => {
    setMounted(true);
  }, []);

  const resetTurnstileWidget = useCallback(() => {
    setTurnstileToken(null);
    setTurnstileError(false);
    setTurnstilePendingNotice(false);
    setTurnstileWidgetKey((k) => k + 1);
  }, []);

  // Sync monthly generation usage:
  // - Anonymous (!user): derived from localStorage plg_anonymous_runs_v1 in current UTC calendar month
  // - Signed-in free user: queried from Supabase properties table in the same UTC calendar month
  useEffect(() => {
    if (!user) {
      const runs = loadAnonymousRuns();
      setAnonymousRuns(runs);
      const { used, proTierUsed } = getAnonymousMonthlyUsage(runs);
      setGenerationsUsed(used);
      setProTierGenerationsUsed(proTierUsed);
      syncAnonymousQuotaMirrors(used, proTierUsed);
      return;
    }
    if (isProUser) return;
    let cancelled = false;

    (async () => {
      const { monthStartIso } = getUtcMonthWindow();
      const [totalRes, proTierRes] = await Promise.all([
        supabase
          .from("properties")
          .select("id", { count: "exact", head: true })
          .eq("user_id", user.id)
          .neq("status", "error")
          .gte("created_at", monthStartIso),
        supabase
          .from("properties")
          .select("id", { count: "exact", head: true })
          .not("property_type", "in", `(${FREE_PROPERTY_TYPES.join(",")})`)
          .eq("user_id", user.id)
          .neq("status", "error")
          .gte("created_at", monthStartIso),
      ]);

      if (!cancelled) {
        if (!totalRes.error && totalRes.count !== null) {
          setGenerationsUsed(totalRes.count);
        }
        if (!proTierRes.error && proTierRes.count !== null) {
          setProTierGenerationsUsed(proTierRes.count);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user, isProUser]);

  // Fetch Elite brand signature & tone for personalized workspace + certificate branding.
  useEffect(() => {
    if (!isEliteUser || !user) {
      setBrandSignature(null);
      setBrandTone(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const builder = supabase
          .from("brand_profiles")
          .select("signature, tone")
          .eq("user_id", user.id);
        if (typeof builder?.maybeSingle !== "function") return;
        const { data } = await builder.maybeSingle();
        if (!cancelled) {
          setBrandSignature(data?.signature ?? null);
          setBrandTone(data?.tone ?? null);
        }
      } catch {
        /* ignore if brand_profiles is unavailable */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isEliteUser, user]);

  // Files currently sitting in the attachment tray (pre-upload), plus a key we
  // bump to remount — and therefore clear — the tray after a successful submit.
  const [attachedPhotos, setAttachedPhotos] = useState<File[]>([]);
  const [photoTrayKey, setPhotoTrayKey] = useState(0);
  const [photoEnhancement, setPhotoEnhancement] = useState<{
    status: PhotoEnhancementStatus;
    count: number;
  }>({ status: "idle", count: 0 });

  const activeEditedCopiesRef = useRef<{ mls: string; social: string; email: string }>({
    mls: "",
    social: "",
    email: "",
  });
  const trackedGenerationPropertyIdRef = useRef<string | null>(null);
  const persistedAnonPropertyIdRef = useRef<string | null>(null);
  const pendingCheckoutTriggeredRef = useRef(false);
  const pendingDraftTriggeredRef = useRef(false);

  const {
    status,
    enrichmentStep,
    property,
    copies,
    enrichmentData,
    error: pollingError,
    stopPolling,
  } = usePropertyPolling(propertyId);

  const activePropertyId = propertyId ?? viewedRun?.propertyId ?? null;
  const activeProperty = property ?? viewedRun?.property ?? null;
  const selectedProTier = isProTierPropertyType(propertyType);
  const generationsLeft = Math.max(0, FREE_LIMIT - generationsUsed);
  const proTierGenerationsLeft = Math.max(0, FREE_PRO_TIER_LIMIT - proTierGenerationsUsed);
  const generationCountLabel = isProUser ? "unlimited" : `${generationsLeft} left`;
  const generateDisabled = showProgress || !query.trim() || authLoading || (!!user && planLoading);

  // --- Checkout success/cancel toast handling ---
  const checkoutToastShown = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined" || checkoutToastShown.current) return;
    const params = new URLSearchParams(window.location.search);
    const checkoutStatus = params.get("checkout");
    if (checkoutStatus === "success") {
      checkoutToastShown.current = true;
      sonnerToast.success("Welcome to PLG Pro! Your 7-day trial / subscription is active.");
      window.history.replaceState({}, "", window.location.pathname);
    } else if (checkoutStatus === "cancel") {
      checkoutToastShown.current = true;
      sonnerToast("Checkout cancelled. You can start your 7-day Pro trial anytime.");
      window.history.replaceState({}, "", window.location.pathname);
    } else if (params.get("upgrade") === "true") {
      const promo = params.get("promo");
      if (promo) setActivePromoCode(promo.toUpperCase());
      setPaywallReason("upgrade_intent");
      setShowPaywall(true);
      window.history.replaceState({}, "", window.location.pathname);
    } else {
      const promo = params.get("promo");
      if (promo) setActivePromoCode(promo.toUpperCase());
    }
  }, []);

  const fireLoopsEvent = useCallback(
    (eventName: string, properties?: Record<string, unknown>) => {
      if (!user?.email) return;
      supabase.functions
        .invoke("send-loops-event", { body: { email: user.email, eventName, properties } })
        .catch(console.error);
    },
    [user?.email],
  );

  /**
   * Vision+ background pipeline. Runs only after `receive-property` has handed
   * back a real propertyId (the photos need a property_id to attach to), and is
   * never awaited by the generation flow — the fast text-only listing renders on
   * its normal ~15s timeline regardless of what happens in here. Any failure
   * (bucket/table/function not deployed yet, RLS, network) is swallowed into a
   * non-blocking toast.
   */
  const attachPhotos = useCallback(async (propId: string, userId: string, files: File[]) => {
    setPhotoEnhancement({ status: "uploading", count: files.length });
    try {
      const { uploaded, failed } = await uploadPropertyPhotos({
        propertyId: propId,
        userId,
        files,
      });

      if (uploaded === 0) {
        setPhotoEnhancement({ status: "error", count: 0 });
        sonnerToast.error("Couldn't attach your photos", {
          description: "Your listing was generated without them.",
        });
        return;
      }

      if (failed > 0) {
        sonnerToast.error(`${failed} photo${failed === 1 ? "" : "s"} failed to upload`, {
          description: `Continuing with ${uploaded}.`,
        });
      }

      setPhotoEnhancement({ status: "analyzing", count: uploaded });
      track("vision_photos_uploaded", { property_id: propId, photo_count: uploaded });

      await analyzePropertyPhotos(propId);

      setPhotoEnhancement({ status: "complete", count: uploaded });
      // Cheap refresh so the photo-enhanced copy shows up in listing history.
      setHistoryKey((k) => k + 1);
    } catch (err) {
      console.error("Vision+ photo enhancement failed:", err);
      setPhotoEnhancement({ status: "error", count: files.length });
      sonnerToast.error("Photo enhancement unavailable", {
        description: await describeFunctionInvokeError(err),
      });
    }
  }, []);

  // --- Social proof: total generation count ---
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { count, error: countError } = await supabase
        .from("properties")
        .select("*", { count: "exact", head: true });
      if (!cancelled && !countError && count !== null) {
        setTotalGenerations(count);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (status === "complete" && copies.length > 0) {
      const outputMap: Partial<Record<OutputTabKey, ReactNode>> = {
        mls: "",
        social: "",
        email: "",
      };
      copies.forEach((copy: CopyGeneration) => {
        const key = copy.copy_type as OutputTabKey;
        if (key in outputMap) outputMap[key] = copy.content;
      });

      if (enrichmentData || property) {
        outputMap.research = (
          <ResearchDossier
            enrichmentData={enrichmentData || {}}
            property={property}
            isProUser={isProUser}
            brandSignature={brandSignature}
            onUpgradeIntent={() => {
              setPaywallReason("upgrade_intent");
              setShowPaywall(true);
            }}
          />
        );
      }

      setOutputs(outputMap);
      setShowProgress(false);
      setHistoryKey((k) => k + 1);

      if (!user && propertyId && persistedAnonPropertyIdRef.current !== propertyId) {
        persistedAnonPropertyIdRef.current = propertyId;
        const savedRuns = saveAnonymousRun({
          propertyId,
          address: property?.address || query,
          propertyType: property?.property_type || propertyType,
          createdAt: property?.created_at || new Date().toISOString(),
          property,
          copies: {
            mls: typeof outputMap.mls === "string" ? outputMap.mls : "",
            social: typeof outputMap.social === "string" ? outputMap.social : "",
            email: typeof outputMap.email === "string" ? outputMap.email : "",
          },
          enrichmentData,
        });
        setAnonymousRuns(savedRuns);
        const { used, proTierUsed } = getAnonymousMonthlyUsage(savedRuns);
        setGenerationsUsed(used);
        setProTierGenerationsUsed(proTierUsed);
      }

      // Check for property type mismatch warning (e.g. user selected residential/lux but search says raw land)
      if (property && property.property_type) {
        const ext = property.property_type.toLowerCase();
        const isExtLand =
          ext.includes("land") ||
          ext.includes("lot") ||
          ext.includes("raw") ||
          ext.includes("vacant");
        const isSelResidential = ["sfr", "lux", "row", "mf"].includes(propertyType);
        if (isExtLand && isSelResidential) {
          setShowMismatchWarning(true);
        }
      }

      if (propertyId && trackedGenerationPropertyIdRef.current !== propertyId) {
        trackedGenerationPropertyIdRef.current = propertyId;
        track("generation_completed", { property_type: propertyType, property_id: propertyId });
        fireLoopsEvent("generation_created", { property_type: propertyType });
      }
    }
  }, [
    status,
    copies,
    property,
    enrichmentData,
    isProUser,
    brandSignature,
    propertyType,
    propertyId,
    user,
    query,
    fireLoopsEvent,
  ]);

  const runGeneration = useCallback(
    async (override?: { query?: string; propertyType?: PropertyType }) => {
      if (isGeneratingRef.current) return;
      const effectiveQuery = override?.query ?? query;
      const effectivePropertyType = override?.propertyType ?? propertyType;
      const effectiveSelectedProTier = isProTierPropertyType(effectivePropertyType);
      if (!effectiveQuery.trim()) return;

      // Monthly quota checks (applies equally to anonymous visitors and signed-in free users).
      if (!isProUser && effectiveSelectedProTier && proTierGenerationsUsed >= FREE_PRO_TIER_LIMIT) {
        setPaywallReason("pro_tier_limit");
        setShowPaywall(true);
        track("paywall_shown", {
          reason: "pro_tier_limit_local",
          property_type: effectivePropertyType,
        });
        return;
      }

      if (!isProUser && generationsUsed >= FREE_LIMIT) {
        setPaywallReason("free_limit");
        setShowPaywall(true);
        track("paywall_shown", {
          reason: "free_limit_exceeded_local",
          property_type: effectivePropertyType,
        });
        return;
      }

      // Invisible Turnstile check for anonymous visitors on non-dev hosts.
      if (anonymousTurnstileRequired) {
        if (turnstileError) {
          sonnerToast.error(
            "Security check couldn't load — please disable adblockers or refresh to try again.",
          );
          return;
        }
        if (!turnstileToken) {
          setTurnstilePendingNotice(true);
          sonnerToast("Completing security check...");
          return;
        }
      }

      setViewedRun(null);
      setOutputs(null);
      setPropertyId(null);
      setShowMismatchWarning(false);
      setPhotoEnhancement({ status: "idle", count: 0 });
      setShowProgress(true);
      isGeneratingRef.current = true;

      track("generation_started", {
        property_type: effectivePropertyType,
        is_authenticated: !!user,
      });

      try {
        const parsed = parsePropertyInput(effectiveQuery);
        if (!parsed.url && !parsed.address) {
          throw new Error("Enter an address or paste a listing URL.");
        }

        const invokeBody: Record<string, unknown> = {
          ...parsed,
          propertyType: effectivePropertyType,
          source: "generator",
          // When outputs already exist, this is a regeneration — bypass dedup
          ...(outputs ? { regenerate: true } : {}),
        };

        if (!user) {
          invokeBody.anonymousId = getOrCreateAnonymousId();
          if (turnstileToken) {
            invokeBody.turnstileToken = turnstileToken;
          }
        }

        const { data, error } = await supabase.functions.invoke("receive-property", {
          body: invokeBody,
        });

        if (error) throw error;

        if (data?.error && !data?.propertyId) {
          if (data.error === "auth_required") {
            setShowProgress(false);
            savePendingDraft({
              query: effectiveQuery,
              propertyType: effectivePropertyType,
              autoStart: true,
            });
            setAuthModalMode("signup");
            setAuthModalSubtitle(
              `Sign in or create a free account to continue generating (${FREE_LIMIT}/mo free).`,
            );
            setShowAuthModal(true);
            return;
          }
          if (data.error === "pro_required" || data.error === "free_limit_exceeded") {
            setShowProgress(false);
            if (data.error === "pro_required") {
              setProTierGenerationsUsed(FREE_PRO_TIER_LIMIT);
              if (!user) syncAnonymousQuotaMirrors(generationsUsed, FREE_PRO_TIER_LIMIT);
            } else {
              setGenerationsUsed(FREE_LIMIT);
              if (!user) syncAnonymousQuotaMirrors(FREE_LIMIT, proTierGenerationsUsed);
            }
            setPaywallReason(data.error === "pro_required" ? "pro_tier_limit" : "free_limit");
            setShowPaywall(true);
            track("paywall_shown", { reason: data.error, property_type: effectivePropertyType });
            fireLoopsEvent("limit_reached", {
              reason: data.error,
              property_type: effectivePropertyType,
            });
            return;
          }
          throw new Error(typeof data.message === "string" ? data.message : String(data.error));
        }

        if (data?.propertyId) {
          setPropertyId(data.propertyId);

          // Vision+: the property row now exists, so photos have something to
          // attach to. Fire-and-forget — never awaited, never blocks the listing.
          if (isEliteUser && user && attachedPhotos.length > 0) {
            const pendingPhotos = attachedPhotos;
            setAttachedPhotos([]);
            setPhotoTrayKey((k) => k + 1); // remount the tray => clears its state
            void attachPhotos(data.propertyId as string, user.id, pendingPhotos);
          }

          if (!isProUser) {
            setGenerationsUsed((prev) => prev + 1);
            if (effectiveSelectedProTier) {
              setProTierGenerationsUsed((prev) => prev + 1);
            }
          }
        } else {
          throw new Error("No property ID returned");
        }
      } catch (err) {
        console.error("Error starting generation:", err);
        setShowProgress(false);
        const errorBody = await readFunctionInvokeErrorBody(err);
        const errorCode = typeof errorBody?.error === "string" ? errorBody.error : null;

        if (errorCode === "auth_required") {
          savePendingDraft({
            query: effectiveQuery,
            propertyType: effectivePropertyType,
            autoStart: true,
          });
          setAuthModalMode("signup");
          setAuthModalSubtitle(
            `Sign in or create a free account to continue generating (${FREE_LIMIT}/mo free).`,
          );
          setShowAuthModal(true);
          return;
        }

        if (errorCode === "pro_required" || errorCode === "free_limit_exceeded") {
          if (errorCode === "pro_required") {
            setProTierGenerationsUsed(FREE_PRO_TIER_LIMIT);
            if (!user) syncAnonymousQuotaMirrors(generationsUsed, FREE_PRO_TIER_LIMIT);
          } else {
            setGenerationsUsed(FREE_LIMIT);
            if (!user) syncAnonymousQuotaMirrors(FREE_LIMIT, proTierGenerationsUsed);
          }
          setPaywallReason(errorCode === "pro_required" ? "pro_tier_limit" : "free_limit");
          setShowPaywall(true);
          track("paywall_shown", { reason: errorCode, property_type: effectivePropertyType });
          return;
        }

        const description =
          typeof errorBody?.message === "string" && errorBody.message
            ? errorBody.message
            : typeof errorBody?.error === "string" && errorBody.error
              ? errorBody.error
              : await describeFunctionInvokeError(err);
        sonnerToast.error("Failed to start generation", {
          description,
        });
      } finally {
        isGeneratingRef.current = false;
        if (anonymousTurnstileRequired) {
          resetTurnstileWidget();
        }
      }
    },
    [
      query,
      propertyType,
      isProUser,
      proTierGenerationsUsed,
      generationsUsed,
      anonymousTurnstileRequired,
      turnstileError,
      turnstileToken,
      user,
      outputs,
      isEliteUser,
      attachedPhotos,
      attachPhotos,
      fireLoopsEvent,
      resetTurnstileWidget,
    ],
  );

  const handleGenerate = () => {
    void runGeneration();
  };

  // Post-auth continuation:
  // - If plg_pending_checkout exists (30-min TTL) and user isn't already on that tier, invoke create-checkout & redirect.
  // - Else if plg_pending_draft exists (30-min TTL), restore query/propertyType and auto-start if autoStart === true.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!user) {
      pendingCheckoutTriggeredRef.current = false;
      pendingDraftTriggeredRef.current = false;
      return;
    }
    if (authLoading || planLoading) return;

    const pendingCheckout = consumePendingCheckout();
    if (pendingCheckout) {
      const pendingDraft = consumePendingDraft();
      if (pendingDraft) {
        setQuery(pendingDraft.query);
        setPropertyType(pendingDraft.propertyType as PropertyType);
      }

      const alreadyOnTier =
        (pendingCheckout.plan === "pro" && isProUser) ||
        (pendingCheckout.plan === "elite" && isEliteUser);

      if (!alreadyOnTier && !pendingCheckoutTriggeredRef.current) {
        pendingCheckoutTriggeredRef.current = true;
        (async () => {
          try {
            const { data, error } = await supabase.functions.invoke("create-checkout", {
              body: { plan: pendingCheckout.plan, interval: pendingCheckout.interval },
            });
            if (error) throw error;
            if (data?.url) {
              window.location.href = data.url;
            } else {
              throw new Error("No checkout URL returned");
            }
          } catch (err) {
            console.error("Post-auth checkout error:", err);
            sonnerToast.error("Failed to start checkout");
          }
        })();
      }
      return;
    }

    const pendingDraft = consumePendingDraft();
    if (pendingDraft) {
      setQuery(pendingDraft.query);
      setPropertyType(pendingDraft.propertyType as PropertyType);
      if (pendingDraft.autoStart && !pendingDraftTriggeredRef.current) {
        pendingDraftTriggeredRef.current = true;
        void runGeneration({
          query: pendingDraft.query,
          propertyType: pendingDraft.propertyType as PropertyType,
        });
      }
    }
  }, [user, authLoading, planLoading, isProUser, isEliteUser, runGeneration]);

  const handleCancelProgress = () => {
    stopPolling();
    setShowProgress(false);
    setPropertyId(null);
  };

  const handleRetry = () => {
    setShowProgress(false);
    setPropertyId(null);
    handleGenerate();
  };

  const onCopy = (text: string, tabKey?: string) => {
    try {
      navigator.clipboard?.writeText?.(text);
    } catch {
      /* ignore clipboard error */
    }
    sonnerToast.success("Copied!", { description: "Text copied to clipboard" });
    track("copy_clicked", { tab: tabKey ?? "unknown", property_id: activePropertyId });
  };

  const onCopyAll = () => {
    if (!outputs) return;
    const edited = activeEditedCopiesRef.current;
    const mlsText = edited.mls || (typeof outputs.mls === "string" ? outputs.mls : "");
    const socialText = edited.social || (typeof outputs.social === "string" ? outputs.social : "");
    const emailText = edited.email || (typeof outputs.email === "string" ? outputs.email : "");
    const allText = `MLS Description:\n${mlsText}\n\nSocial Post:\n${socialText}\n\nEmail:\n${emailText}`;
    onCopy(allText, "all");
  };

  const onDownload = (text: string, tabLabel: string, tabKey?: string) => {
    if (!text) return;
    const filename = buildExportFilename(query, tabLabel);
    downloadTextFile(filename, text);
    sonnerToast.success("Downloaded!", { description: `Saved as ${filename}.txt` });
    track("download_clicked", { tab: tabKey ?? "unknown", property_id: activePropertyId });
  };

  const onDownloadAll = () => {
    if (!outputs) return;
    const edited = activeEditedCopiesRef.current;
    const mlsText = edited.mls || (typeof outputs.mls === "string" ? outputs.mls : "");
    const socialText = edited.social || (typeof outputs.social === "string" ? outputs.social : "");
    const emailText = edited.email || (typeof outputs.email === "string" ? outputs.email : "");
    const allText = `MLS Description:\n${mlsText}\n\nSocial Post:\n${socialText}\n\nEmail:\n${emailText}`;
    onDownload(allText, "all", "all");
  };

  const handleEmailCopy = async () => {
    if (!outputs) return;
    const edited = activeEditedCopiesRef.current;
    const mlsText = edited.mls || (typeof outputs.mls === "string" ? outputs.mls : "");
    const socialText = edited.social || (typeof outputs.social === "string" ? outputs.social : "");
    const emailText = edited.email || (typeof outputs.email === "string" ? outputs.email : "");
    const addressLabel = activeProperty?.address || query || "Property Listing";

    const fullText = `Listing Copy for ${addressLabel}\n\nMLS Description:\n${mlsText}\n\nSocial Post:\n${socialText}\n\nEmail:\n${emailText}`;

    try {
      await navigator.clipboard?.writeText?.(fullText);
    } catch {
      /* ignore clipboard failures */
    }

    const stripLoneSurrogates = (input: string): string => {
      let out = "";
      for (let i = 0; i < input.length; i++) {
        const code = input.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = input.charCodeAt(i + 1);
          if (next >= 0xdc00 && next <= 0xdfff) {
            out += input[i] + input[i + 1];
            i++;
          }
        } else if (code < 0xdc00 || code > 0xdfff) {
          out += input[i];
        }
      }
      return out;
    };

    const maxBodyCodePoints = 1800;
    const cleanFullText = stripLoneSurrogates(fullText);
    const codePoints = Array.from(cleanFullText);
    const bodyText =
      codePoints.length > maxBodyCodePoints
        ? `${codePoints.slice(0, maxBodyCodePoints).join("")}\n\n[Truncated for email link — full copy copied to clipboard]`
        : cleanFullText;

    const subject = stripLoneSurrogates(`Listing Copy: ${addressLabel}`);
    try {
      const mailtoUrl = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyText)}`;
      window.location.href = mailtoUrl;
      sonnerToast.success("Email draft opened", {
        description: "Full listing copy also copied to your clipboard.",
      });
    } catch {
      sonnerToast.success("Listing copy copied to clipboard!", {
        description: "Paste it directly into your email client.",
      });
    }
  };

  const handleOpenSavedRun = (run: AnonymousRunRecord) => {
    stopPolling();
    setPropertyId(null);
    setViewedRun(run);
    setShowMismatchWarning(false);
    setQuery(run.address);
    if (run.propertyType) {
      setPropertyType(run.propertyType as PropertyType);
    }
    const runOutputs: Partial<Record<OutputTabKey, ReactNode>> = {
      mls: run.copies.mls,
      social: run.copies.social,
      email: run.copies.email,
    };
    if (run.enrichmentData || run.property) {
      runOutputs.research = (
        <ResearchDossier
          enrichmentData={run.enrichmentData || {}}
          property={run.property}
          isProUser={isProUser}
          brandSignature={brandSignature}
          onUpgradeIntent={() => {
            setPaywallReason("upgrade_intent");
            setShowPaywall(true);
          }}
        />
      );
    }
    setOutputs(runOutputs);
  };
  const handleAuth = async (email: string, password: string, mode: "signin" | "signup") => {
    if (mode === "signin") return signIn(email, password);
    const { error, isNewUser } = await signUp(email, password);
    if (isNewUser) {
      track("signup_completed", { method: "email" });
      // fire-and-forget: add to Loops welcome sequence
      supabase.functions.invoke("send-welcome-email", { body: { email } }).catch(console.error);
    }
    return error;
  };

  const handleManageSubscription = async () => {
    setPortalLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("create-portal-session", {
        body: {},
      });
      if (error) throw error;
      if (data?.url) {
        window.location.href = data.url;
      } else {
        throw new Error("No portal URL returned");
      }
    } catch (err) {
      console.error("Portal error:", err);
      sonnerToast.error("Failed to open subscription management");
      setPortalLoading(false);
    }
  };

  return (
    <div className="min-h-screen font-system text-foreground">
      <main className="flex flex-col items-center p-4 gap-4">
        <RetroWindow
          title="PLG — Property Listing Generator"
          className="w-full max-w-3xl"
          showControls={false}
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="text-win95-11 text-muted-foreground">
                propertylistinggenerator.com
              </div>
              {totalGenerations !== null && totalGenerations >= 100 && (
                <div className="win95-raised px-2 py-0.5 text-win95-11 font-bold text-center">
                  {totalGenerations.toLocaleString()} listings generated
                </div>
              )}
            </div>
            <h1 className="text-win95-16 font-bold">listing copy in 30 seconds</h1>
            <div className="text-win95-12 text-muted-foreground">
              paste an address or zillow link. pick the property type. hit generate. we research the
              property, analyze the neighborhood, and write 3 FHA-compliant listings — MLS, social,
              and email.
            </div>

            <div className="flex gap-2 flex-wrap">
              <div className="flex-1 min-w-[200px] flex flex-col gap-1 relative">
                <RetroInput
                  placeholder="123 main st, austin, tx — or paste zillow url"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    getPredictions(e.target.value);
                    setShowPredictions(true);
                    setFocusedPredictionIdx(-1);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      if (
                        showPredictions &&
                        focusedPredictionIdx >= 0 &&
                        predictions[focusedPredictionIdx]
                      ) {
                        e.preventDefault();
                        setQuery(predictions[focusedPredictionIdx].description);
                        clearPredictions();
                        setShowPredictions(false);
                        refreshSessionToken();
                      } else {
                        handleGenerate();
                      }
                    } else if (e.key === "ArrowDown") {
                      if (showPredictions && predictions.length > 0) {
                        e.preventDefault();
                        setFocusedPredictionIdx((prev) =>
                          Math.min(prev + 1, predictions.length - 1),
                        );
                      }
                    } else if (e.key === "ArrowUp") {
                      if (showPredictions && predictions.length > 0) {
                        e.preventDefault();
                        setFocusedPredictionIdx((prev) => Math.max(prev - 1, 0));
                      }
                    } else if (e.key === "Escape") {
                      setShowPredictions(false);
                    }
                  }}
                  onBlur={() => {
                    // Small delay to allow clicking predictions listbox before hide
                    setTimeout(() => setShowPredictions(false), 200);
                  }}
                  onFocus={() => {
                    if (predictions.length > 0) setShowPredictions(true);
                  }}
                  className="w-full"
                />

                {showPredictions && predictions.length > 0 && (
                  <div className="absolute top-[38px] left-0 right-0 z-50 win95-window">
                    <div className="win95-inset bg-white max-h-56 overflow-y-auto divide-y divide-slate-100 shadow-lg text-win95-11">
                      {predictions.map((p, idx) => {
                        const isFocused = idx === focusedPredictionIdx;
                        return (
                          <div
                            key={p.placeId}
                            onMouseDown={() => {
                              setQuery(p.description);
                              clearPredictions();
                              setShowPredictions(false);
                              refreshSessionToken();
                            }}
                            onMouseEnter={() => setFocusedPredictionIdx(idx)}
                            className={`p-2 cursor-pointer transition-colors leading-relaxed select-none ${
                              isFocused
                                ? "bg-[#000080] text-white font-bold text-win95-11"
                                : "text-black hover:bg-slate-50 text-win95-11"
                            }`}
                          >
                            {p.description}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <span className="text-[10px] text-muted-foreground ml-1">
                  Please be specific (e.g., 123 Main St, Austin TX) for best research results.
                </span>
              </div>
              <RetroButton variant="primary" onClick={handleGenerate} disabled={generateDisabled}>
                {outputs ? `regenerate (${generationCountLabel})` : "generate"}
              </RetroButton>
            </div>

            {isEliteUser && (
              <div className="win95-inset bg-input px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-win95-11">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-[#334155]">
                    Welcome back, {formatDisplayName(user)}
                  </span>
                  <span className="text-muted-foreground">
                    ·{" "}
                    {brandSignature
                      ? `Signature: ${brandSignature}`
                      : brandTone
                        ? "Custom Brand Voice active"
                        : "Personalize your Brand Voice & brokerage signature"}
                  </span>
                </div>
                <Link to="/hub" className="underline font-bold text-[#334155]">
                  {brandSignature || brandTone ? "Edit Brand Voice →" : "Set Brand Voice →"}
                </Link>
              </div>
            )}

            {isEliteUser && (
              <PhotoAttachmentTray key={photoTrayKey} onPhotosChange={setAttachedPhotos} />
            )}

            <PropertyTypeToggle
              value={propertyType}
              onChange={setPropertyType}
              proTierUsed={proTierGenerationsUsed >= FREE_PRO_TIER_LIMIT}
              isProUser={isProUser}
            />

            {anonymousTurnstileRequired && (
              <div className="flex flex-col items-center gap-2 w-full overflow-hidden">
                <TurnstileWidget
                  key={turnstileWidgetKey}
                  siteKey={TURNSTILE_SITE_KEY!}
                  appearance="interaction-only"
                  size="normal"
                  onVerify={(token) => {
                    setTurnstileToken(token);
                    setTurnstileError(false);
                    setTurnstilePendingNotice(false);
                  }}
                  onExpire={() => setTurnstileToken(null)}
                  onError={() => {
                    setTurnstileError(true);
                    setTurnstileToken(null);
                    setTurnstilePendingNotice(false);
                  }}
                />
                {turnstileError ? (
                  <div className="win95-inset bg-[#ffffe1] text-black px-3 py-2 text-win95-11 flex flex-wrap items-center justify-between gap-2 w-full">
                    <span>
                      Security check couldn&apos;t load — please disable adblockers or refresh to
                      try again.
                    </span>
                    <RetroButton onClick={resetTurnstileWidget}>Retry security check</RetroButton>
                  </div>
                ) : (
                  turnstilePendingNotice &&
                  !turnstileToken && (
                    <div className="text-win95-11 text-muted-foreground">
                      Completing security check...
                    </div>
                  )
                )}
              </div>
            )}

            <div className="flex gap-3 text-win95-11 justify-center text-muted-foreground flex-wrap items-center">
              <span>fha trained</span>
              <span>real property research</span>
              <span>
                {isProUser
                  ? "unlimited generations"
                  : `${generationsLeft} of ${FREE_LIMIT} free left this month · 7-day Pro trial available`}
              </span>
              {!isProUser && selectedProTier && (
                <span>{proTierGenerationsLeft} Pro-tier sample left</span>
              )}
            </div>
          </div>
        </RetroWindow>

        {photoEnhancement.status !== "idle" && (
          <div className="w-full max-w-3xl">
            <div className="win95-raised bg-card px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
              <span className="text-win95-11">
                {photoEnhancement.status === "uploading" &&
                  `Uploading ${photoEnhancement.count} photo${
                    photoEnhancement.count === 1 ? "" : "s"
                  }...`}
                {photoEnhancement.status === "analyzing" &&
                  `Enhancing with your photos... (${photoEnhancement.count} analyzing in the background)`}
                {photoEnhancement.status === "complete" &&
                  "Photo enhancement complete — reopen this listing to see the photo-aware copy."}
                {photoEnhancement.status === "error" &&
                  "Photo enhancement didn't run. Your listing copy is unaffected."}
              </span>
              <button
                className="win95-control-btn"
                aria-label="Dismiss"
                onClick={() => setPhotoEnhancement({ status: "idle", count: 0 })}
              >
                x
              </button>
            </div>
          </div>
        )}

        {outputs && (
          <div className="w-full max-w-3xl space-y-2">
            {activePropertyId && (
              <div className="win95-window">
                <div
                  className="win95-titlebar"
                  style={{ background: "linear-gradient(to right, #006400, #228B22)" }}
                >
                  <span className="font-bold text-win95-12 pl-1">✓ Listing ready — share it</span>
                </div>
                <div className="p-3 flex flex-col sm:flex-row items-start sm:items-center gap-2">
                  <span className="win95-inset bg-input px-2 py-1 text-win95-11 flex-1 truncate select-all cursor-text font-mono">
                    {typeof window !== "undefined"
                      ? `${window.location.origin}/listing/${activePropertyId}`
                      : ""}
                  </span>
                  <div className="flex gap-2 shrink-0 flex-wrap">
                    <RetroButton
                      onClick={() => {
                        navigator.clipboard?.writeText?.(
                          `${window.location.origin}/listing/${activePropertyId}`,
                        );
                        sonnerToast.success("Link copied!", { description: "Send this to anyone" });
                      }}
                    >
                      📋 copy link
                    </RetroButton>
                    <RetroButton
                      onClick={() => {
                        const text = encodeURIComponent(
                          `Just generated listing copy in 15 seconds with PLG`,
                        );
                        const url = encodeURIComponent(
                          `${window.location.origin}/listing/${activePropertyId}`,
                        );
                        window.open(
                          `https://twitter.com/intent/tweet?text=${text}&url=${url}`,
                          "_blank",
                          "noopener",
                        );
                      }}
                    >
                      𝕏
                    </RetroButton>
                    <RetroButton
                      onClick={() => {
                        const url = encodeURIComponent(
                          `${window.location.origin}/listing/${activePropertyId}`,
                        );
                        window.open(
                          `https://www.linkedin.com/sharing/share-offsite/?url=${url}`,
                          "_blank",
                          "noopener",
                        );
                      }}
                    >
                      in
                    </RetroButton>
                  </div>
                </div>
              </div>
            )}
            <OutputTabsWindow
              outputs={outputs}
              propertyAddress={activeProperty?.address || query}
              isProUser={isProUser}
              onCopiesChange={(updatedCopies) => {
                activeEditedCopiesRef.current = updatedCopies;
              }}
              headerRight={
                <button
                  type="button"
                  className="win95-control-btn"
                  aria-label="Close results"
                  onClick={() => {
                    setOutputs(null);
                    setViewedRun(null);
                  }}
                >
                  x
                </button>
              }
              renderActions={(activeTab, currentContent) => (
                <div className="flex flex-wrap gap-2 mt-3">
                  {activeTab !== "research" && (
                    <RetroButton onClick={() => onCopy(currentContent, activeTab)}>
                      copy {activeTab}
                    </RetroButton>
                  )}
                  {activeTab !== "research" && (
                    <RetroButton
                      onClick={() =>
                        onDownload(
                          typeof outputs[activeTab] === "string"
                            ? (outputs[activeTab] as string)
                            : "",
                          activeTab,
                          activeTab,
                        )
                      }
                    >
                      download {activeTab}
                    </RetroButton>
                  )}
                  <RetroButton onClick={onCopyAll}>copy all</RetroButton>
                  <RetroButton onClick={onDownloadAll}>download all</RetroButton>
                  {activePropertyId && (
                    <RetroButton
                      onClick={() => {
                        navigator.clipboard?.writeText?.(
                          `${window.location.origin}/listing/${activePropertyId}`,
                        );
                        sonnerToast.success("Link copied!", {
                          description: "Share this listing with anyone",
                        });
                      }}
                    >
                      share link
                    </RetroButton>
                  )}
                  <RetroButton
                    variant="primary"
                    onClick={handleGenerate}
                    disabled={generateDisabled}
                  >
                    regenerate ({generationCountLabel})
                  </RetroButton>
                </div>
              )}
            />

            {!user && (
              <div className="win95-window">
                <div className="win95-titlebar">
                  <span className="font-bold text-win95-12 pl-1">
                    Save Across Devices or Email a Copy
                  </span>
                </div>
                <div className="p-3 bg-card flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <p className="text-win95-11 text-muted-foreground">
                    Saved in this browser. Sign in to sync listings across devices, or email
                    yourself a copy.
                  </p>
                  <div className="flex gap-2 shrink-0 flex-wrap">
                    <RetroButton
                      variant="primary"
                      onClick={() => {
                        if (query.trim()) {
                          savePendingDraft({
                            query,
                            propertyType,
                            autoStart: false,
                          });
                        }
                        setAuthModalMode("signin");
                        setAuthModalSubtitle(
                          "Sign in or create an account to save listings across devices.",
                        );
                        setShowAuthModal(true);
                      }}
                    >
                      Sign in to Save
                    </RetroButton>
                    <RetroButton onClick={() => void handleEmailCopy()}>Email Copy</RetroButton>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <GenerationProgressModal
          isOpen={showProgress}
          status={status}
          enrichmentStep={enrichmentStep}
          error={pollingError}
          onCancel={handleCancelProgress}
          onRetry={handleRetry}
          onView={() => setShowProgress(false)}
          hasOutputs={!!outputs}
        />

        {showPaywall && (
          <Win95PaywallModal
            reason={paywallReason}
            isSignedIn={!!user}
            activePromoCode={activePromoCode}
            onClose={() => setShowPaywall(false)}
            onSignIn={(interval) => {
              if (interval) {
                savePendingCheckout({ plan: "pro", interval });
              }
              if (query.trim()) {
                savePendingDraft({ query, propertyType, autoStart: false });
              }
              setShowPaywall(false);
              setAuthModalMode("signin");
              setAuthModalSubtitle(
                interval
                  ? "Sign in or create an account to continue straight to your 7-day Pro trial checkout."
                  : undefined,
              );
              setShowAuthModal(true);
            }}
          />
        )}

        {showAuthModal && (
          <AuthModal
            initialMode={authModalMode}
            subtitle={authModalSubtitle}
            onClose={() => setShowAuthModal(false)}
            onAuth={handleAuth}
          />
        )}

        {showMismatchWarning && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
            <RetroWindow
              title="PLG System Message"
              showControls={true}
              onClose={() => setShowMismatchWarning(false)}
              className="w-full max-w-sm"
            >
              <div className="p-4 bg-[var(--win95-gray)] text-black space-y-4">
                <div className="flex items-start gap-3">
                  <span className="text-xl">⚠️</span>
                  <div className="space-y-1">
                    <h3 className="font-bold text-win95-12">Property Type Mismatch</h3>
                    <p className="text-win95-11 text-slate-800 leading-relaxed">
                      Our research indicates this property is categorized as{" "}
                      <strong className="underline">{property?.property_type}</strong>, but you
                      selected <strong>{propertyType.toUpperCase()}</strong>.
                    </p>
                    <p className="text-win95-10 text-slate-600 leading-relaxed">
                      If this is a new home development built on raw land, this warning can be
                      ignored.
                    </p>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <RetroButton onClick={() => setShowMismatchWarning(false)}>Keep Copy</RetroButton>
                  <RetroButton variant="primary" onClick={() => setShowMismatchWarning(false)}>
                    Acknowledge
                  </RetroButton>
                </div>
              </div>
            </RetroWindow>
          </div>
        )}

        {/* Authenticated users see their listing history; anonymous see browser runs & landing content */}
        {user && !authLoading ? (
          <ListingHistory key={historyKey} userId={user.id} isProUser={isProUser} />
        ) : (
          <>
            {!authLoading && anonymousRuns.length > 0 && (
              <div className="w-full max-w-3xl">
                <RetroWindow title="Recent Runs (This Browser)" showControls={false}>
                  <div className="space-y-1">
                    <div className="flex gap-2 px-2 py-1 text-win95-11 font-bold text-muted-foreground border-b border-[var(--win95-gray-dark)]">
                      <span className="flex-1">Address</span>
                      <span className="w-16 text-center">Type</span>
                      <span className="w-24 text-right">Date</span>
                    </div>
                    {anonymousRuns.map((run) => {
                      const isSelected = activePropertyId === run.propertyId;
                      let dateLabel = "";
                      try {
                        dateLabel = new Date(run.createdAt).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        });
                      } catch {
                        dateLabel = "";
                      }
                      return (
                        <button
                          key={run.propertyId}
                          type="button"
                          onClick={() => handleOpenSavedRun(run)}
                          className={`w-full flex gap-2 px-2 py-1.5 text-left cursor-pointer text-win95-12 ${
                            isSelected
                              ? "bg-[color:var(--win95-blue)] text-white"
                              : "hover:bg-[color:var(--win95-blue)] hover:text-white"
                          }`}
                        >
                          <span className="flex-1 truncate">{run.address}</span>
                          <span className="w-16 text-center font-bold uppercase">
                            {run.propertyType || "SFR"}
                          </span>
                          <span className="w-24 text-right">{dateLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </RetroWindow>
              </div>
            )}
            <HowItWorks />
          </>
        )}
      </main>

      <footer className="w-full border-t-2 border-black bg-card px-4 py-3 mt-4">
        <div className="max-w-3xl mx-auto flex flex-col items-center gap-2 text-win95-11 text-muted-foreground">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-2 w-full">
            <span>
              <strong className="text-foreground">PLG</strong> — PropertyListingGenerator.com
            </span>
            <span>FHA-compliant listing copy for real estate agents</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link to="/explore" className="underline hover:text-foreground">
              explore
            </Link>
            <span>|</span>
            <Link to="/blog" className="underline hover:text-foreground">
              blog
            </Link>
            <span>|</span>
            <Link to="/terms" className="underline hover:text-foreground">
              terms
            </Link>
            <span>|</span>
            <Link to="/privacy" className="underline hover:text-foreground">
              privacy
            </Link>
            <span>|</span>
            <a
              href="/sitemap.xml"
              className="underline hover:text-foreground"
              target="_blank"
              rel="noopener noreferrer"
            >
              sitemap
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

function PropertyTypeToggle({
  value,
  onChange,
  proTierUsed,
  isProUser,
}: {
  value: PropertyType;
  onChange: (v: PropertyType) => void;
  proTierUsed: boolean;
  isProUser: boolean;
}) {
  const options: { key: PropertyType; label: string; fullName: string }[] = [
    { key: "sfr", label: "SFR", fullName: "Single Family Residential" },
    { key: "fsbo", label: "FSBO", fullName: "For Sale By Owner" },
    { key: "row", label: "ROW", fullName: "Townhouse, Condo, or Rowhouse" },
    { key: "mf", label: "MF", fullName: "Multi-Family" },
    { key: "str", label: "STR", fullName: "Short-Term Rental" },
    { key: "mtr", label: "MTR", fullName: "Medium-Term Rental" },
    { key: "ltr", label: "LTR", fullName: "Long-Term Rental" },
    { key: "estate", label: "ESTATE SALE", fullName: "Estate Sale" },
    { key: "lux", label: "LUX", fullName: "Luxury Property / Estate" },
    { key: "commercial", label: "COMM", fullName: "Commercial Property" },
    { key: "lease", label: "LEASE", fullName: "Lease / Rental" },
  ];

  return (
    <div className="flex flex-wrap gap-1">
      {options.map((opt) => {
        const isActive = value === opt.key;
        const isProTier = isProTierPropertyType(opt.key);
        return (
          <button
            key={opt.key}
            onClick={() => onChange(opt.key)}
            title={
              isProTier
                ? isProUser
                  ? "Pro tier (included)"
                  : proTierUsed
                    ? "0 Pro-tier samples left this month — start 7-day Pro trial to unlock"
                    : "Pro tier: 1 free sample/mo, unlimited on Pro"
                : "Free tryout (5/mo, no account required)"
            }
            className={`px-2 py-1 text-win95-11 font-bold cursor-pointer relative group ${
              isActive ? "win95-pressed bg-input" : "win95-raised bg-card"
            }`}
          >
            {opt.label}
            {isProTier && !isProUser && (
              <span
                className={`absolute -top-2.5 -right-1 text-[10px] font-bold leading-none ${
                  proTierUsed
                    ? "text-muted-foreground"
                    : "text-[#FFD700] [text-shadow:1px_1px_0_rgba(0,0,0,0.8)]"
                }`}
              >
                {proTierUsed ? "🔒" : "★"}
              </span>
            )}

            {/* Win95 style hover tooltip */}
            <div className="absolute bottom-full mb-1 left-1/2 -translate-x-1/2 hidden group-hover:block z-50 bg-[#ffffe1] text-black border border-black p-1 text-[10px] whitespace-nowrap shadow-sm font-normal pointer-events-none">
              <span className="font-bold">{opt.fullName}</span>
              <span className="text-[9px] text-slate-500 block">
                {isProTier ? "Pro Tier (1 free/mo)" : "Free Tryout (5/mo)"}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function Win95PaywallModal({
  reason,
  onClose,
  onSignIn,
  isSignedIn,
  activePromoCode,
}: {
  reason: PaywallReason;
  onClose: () => void;
  onSignIn: (interval?: "month" | "year") => void;
  isSignedIn: boolean;
  activePromoCode?: string | null;
}) {
  const [loading, setLoading] = useState<"month" | "year" | null>(null);

  const handleCheckout = async (interval: "month" | "year") => {
    if (!isSignedIn) {
      onSignIn(interval);
      return;
    }
    track("checkout_started", { interval });
    setLoading(interval);
    try {
      const { data, error } = await supabase.functions.invoke("create-checkout", {
        body: { plan: "pro", interval },
      });
      if (error) throw error;
      if (data?.url) {
        window.location.href = data.url;
      } else {
        throw new Error("No checkout URL returned");
      }
    } catch (err) {
      console.error("Checkout error:", err);
      sonnerToast.error("Failed to start checkout");
      setLoading(null);
    }
  };

  const proTierLimit = reason === "pro_tier_limit";
  const upgradeIntent = reason === "upgrade_intent";

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
      <div className="win95-window w-full max-w-md">
        <div className="win95-titlebar">
          <span className="font-bold text-win95-12">
            {upgradeIntent
              ? "Start Your 7-Day Free Pro Trial"
              : proTierLimit
                ? "Pro-Tier Sample Used"
                : "Monthly Free Generations Used"}
          </span>
          <button
            type="button"
            className="win95-control-btn"
            aria-label="Close dialog"
            onClick={onClose}
          >
            x
          </button>
        </div>
        <div className="p-4 bg-card">
          {upgradeIntent ? (
            <>
              <p className="text-win95-12 mb-2">
                Ready to unlock unlimited listing copy, Research+ dossiers, and unbranded FHA
                certificates?
              </p>
              <p className="text-win95-11 text-muted-foreground mb-3">
                Start your 7-day free Pro trial (card required; $49/mo or $39/mo billed annually
                afterward). Cancel anytime before day 7.
              </p>
            </>
          ) : proTierLimit ? (
            <>
              <p className="text-win95-12 mb-2">
                You&apos;ve used your included Pro-tier property sample this month.
              </p>
              <p className="text-win95-11 text-muted-foreground mb-3">
                Free tryouts include 1 Pro-tier property sample per month. Start a 7-day free Pro
                trial (card required) for unlimited MF, STR, MTR, LTR, Estate, Luxury, Commercial,
                and Lease generations.
              </p>
            </>
          ) : (
            <>
              <p className="text-win95-12 mb-2">
                You&apos;ve used all {FREE_LIMIT} free monthly generations.
              </p>
              <p className="text-win95-11 text-muted-foreground mb-3">
                Start a 7-day free Pro trial (card required; $49/mo or $39/mo billed annually
                afterward) for unlimited generations.
              </p>
            </>
          )}

          <div className="win95-inset bg-input p-2 mb-4">
            <p className="text-win95-12 font-bold mb-2">Pro (7-day free trial) includes:</p>
            <ul className="text-win95-11 space-y-1">
              <li>* Unlimited generations across all 11 property types</li>
              <li>* Research+ property &amp; neighborhood intelligence</li>
              <li>* Unbranded &amp; custom-brokerage FHA compliance PDFs</li>
              <li>* Cloud listing history &amp; portfolio</li>
              <li>* Connect PLG to Claude via MCP</li>
            </ul>
          </div>

          {activePromoCode && (
            <div className="win95-raised px-3 py-2 mb-3 text-center">
              <p className="text-win95-11 font-bold">
                🎟 Promo code active: <span className="font-mono">{activePromoCode}</span>
              </p>
              <p className="text-win95-11 text-muted-foreground">
                Enter this code at checkout for your discount.
              </p>
            </div>
          )}

          {!isSignedIn && (
            <p className="text-win95-11 text-muted-foreground text-center mb-3">
              Sign in or create an account first, then enter your card to start the 7-day trial.
            </p>
          )}

          <div className="space-y-2 mb-4">
            <div className="flex gap-2 justify-center">
              <RetroButton
                variant="primary"
                onClick={() => handleCheckout("month")}
                disabled={loading !== null}
              >
                {loading === "month"
                  ? "Loading..."
                  : isSignedIn
                    ? "Start 7-Day Free Trial ($49/mo after)"
                    : "Sign In & Start 7-Day Trial ($49/mo)"}
              </RetroButton>
            </div>
            <div className="flex gap-2 justify-center">
              <RetroButton onClick={() => handleCheckout("year")} disabled={loading !== null}>
                {loading === "year"
                  ? "Loading..."
                  : isSignedIn
                    ? "Start 7-Day Free Trial ($39/mo billed annually)"
                    : "Sign In & Start 7-Day Trial ($39/mo annual)"}
              </RetroButton>
            </div>
          </div>

          <div className="border-t border-[var(--win95-gray-dark)] pt-3 flex justify-between items-center">
            {!isSignedIn ? (
              <button
                className="text-win95-11 underline cursor-pointer bg-transparent border-none text-muted-foreground"
                onClick={() => onSignIn()}
              >
                Sign in / create account
              </button>
            ) : (
              <span className="text-win95-11 text-muted-foreground">
                Cancel anytime before day 7
              </span>
            )}
            <RetroButton onClick={onClose}>Cancel</RetroButton>
          </div>
        </div>
      </div>
    </div>
  );
}

function HowItWorks() {
  const steps = [
    {
      n: "1.",
      title: "Paste address or listing URL",
      body: "Works with Zillow, Redfin, Realtor.com, MLS links — or just type any address.",
    },
    {
      n: "2.",
      title: "Pick property type",
      body: "SFR, FSBO, and ROW include 5 free monthly runs. One Pro-tier sample is included each month; Pro unlocks unlimited MF, STR, MTR, LTR, Estate, Luxury, Commercial, and Lease.",
    },
    {
      n: "3.",
      title: "Generate in ~30 seconds",
      body: "PLG researches the property, pulls neighborhood data, and writes FHA-compliant copy — automatically.",
    },
    {
      n: "4.",
      title: "Try 5 free/mo, then 7-day Pro trial",
      body: "No account or card required — try 5 monthly generations + 1 Pro-tier sample right here. Sign in anytime to sync across devices, or start a 7-day free Pro trial.",
    },
  ];
  return (
    <div className="w-full max-w-3xl">
      <RetroWindow title="how it works" showControls={false}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {steps.map((s) => (
            <div key={s.n} className="win95-inset bg-input p-3">
              <div className="text-win95-14 font-bold mb-1">
                {s.n} {s.title}
              </div>
              <p className="text-win95-12 text-muted-foreground">{s.body}</p>
            </div>
          ))}
        </div>
      </RetroWindow>
    </div>
  );
}

function WhyPLG() {
  const reasons = [
    {
      title: "Real research, not hallucination",
      body: "PLG uses Automated property research to pull actual property data and neighborhood context before writing. ChatGPT invents details. PLG verifies them.",
    },
    {
      title: "FHA Fair Housing — built in",
      body: "Every output is screened for discriminatory language and restricted terms. Use it confidently without a compliance review.",
    },
    {
      title: "Three formats, one generation",
      body: "MLS description, Instagram/Facebook post, and buyer email — all in one click. No copy-pasting between tools.",
    },
    {
      title: "30 seconds vs. 45 minutes",
      body: "Agents average 45 minutes writing listing copy from scratch. PLG cuts that to under 30 seconds. Across 50 listings, that's 37 hours back.",
    },
  ];
  return (
    <div className="w-full max-w-3xl">
      <RetroWindow title="why PLG vs. writing it yourself" showControls={false}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {reasons.map((r) => (
            <div key={r.title} className="win95-inset bg-input p-3">
              <p className="text-win95-12 font-bold mb-1">{r.title}</p>
              <p className="text-win95-11 text-muted-foreground">{r.body}</p>
            </div>
          ))}
        </div>
      </RetroWindow>
    </div>
  );
}
