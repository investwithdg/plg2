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
import { RetroButton, RetroInput, RetroWindow } from "@/components/retro";
import ResearchDossier from "@/components/ResearchDossier";
import { analyzePropertyPhotos, uploadPropertyPhotos } from "@/lib/propertyPhotos";
import { describeFunctionInvokeError, parsePropertyInput } from "@/lib/parsePropertyInput";
import { track } from "@/lib/posthog";
import { buildExportFilename, downloadTextFile } from "@/lib/export/listing-export";
import { useGoogleAutocomplete } from "@/hooks/useGoogleAutocomplete";

type PropertyType =
  "sfr" | "mf" | "str" | "mtr" | "ltr" | "fsbo" | "estate" | "lux" | "commercial" | "lease" | "row";

type PaywallReason = "free_limit" | "pro_tier_limit" | "upgrade_intent";

/** Vision+ background photo pipeline state (Elite only). */
type PhotoEnhancementStatus = "idle" | "uploading" | "analyzing" | "complete" | "error";

const FREE_LIMIT = 5;
const FREE_PRO_TIER_LIMIT = 1;
const FREE_WINDOW_DAYS = 30;
const FREE_PROPERTY_TYPES: PropertyType[] = ["sfr", "fsbo", "row"];
const PENDING_TRIAL_STORAGE_KEY = "plg_pending_pro_trial";
const PENDING_DRAFT_STORAGE_KEY = "plg_pending_draft";

const isProTierPropertyType = (type: PropertyType) => !FREE_PROPERTY_TYPES.includes(type);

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
  const isGeneratingRef = useRef(false);
  const [showMismatchWarning, setShowMismatchWarning] = useState(false);
  const { plan, isLoading: planLoading } = usePlanTier(user);
  const isProUser = plan === "pro" || plan === "elite";
  // Vision+ is Elite-exclusive. Non-Elite users don't see the tray at all —
  // this stays a clean upsell surface rather than a locked/disabled control.
  const isEliteUser = plan === "elite" && !!user;

  // Sync signed-in free-account monthly generation usage (total + Pro-tier sample) from Supabase.
  useEffect(() => {
    if (!user) {
      setGenerationsUsed(0);
      setProTierGenerationsUsed(0);
      return;
    }
    if (isProUser) return;
    let cancelled = false;

    (async () => {
      const sinceWindow = new Date(Date.now() - FREE_WINDOW_DAYS * 86400_000).toISOString();
      const [totalRes, proTierRes] = await Promise.all([
        supabase
          .from("properties")
          .select("id", { count: "exact", head: true })
          .eq("user_id", user.id)
          .neq("status", "error")
          .gte("created_at", sinceWindow),
        supabase
          .from("properties")
          .select("id", { count: "exact", head: true })
          .not("property_type", "in", `(${FREE_PROPERTY_TYPES.join(",")})`)
          .eq("user_id", user.id)
          .neq("status", "error")
          .gte("created_at", sinceWindow),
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

  // Restore any draft input saved before an OAuth sign-in redirect, and reopen the
  // Pro 7-day trial modal if the user signed in from the upgrade flow.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (authLoading || planLoading) return;
    if (!user) return;

    const draftRaw = window.sessionStorage.getItem(PENDING_DRAFT_STORAGE_KEY);
    if (draftRaw) {
      window.sessionStorage.removeItem(PENDING_DRAFT_STORAGE_KEY);
      try {
        const draft = JSON.parse(draftRaw) as { query?: string; propertyType?: PropertyType };
        if (draft.query) setQuery(draft.query);
        if (draft.propertyType) setPropertyType(draft.propertyType);
      } catch {
        /* ignore malformed draft */
      }
    }

    const pending = window.sessionStorage.getItem(PENDING_TRIAL_STORAGE_KEY);
    if (!pending) return;
    window.sessionStorage.removeItem(PENDING_TRIAL_STORAGE_KEY);
    if (!isProUser) {
      setPaywallReason("free_limit");
      setShowPaywall(true);
    }
  }, [user, authLoading, planLoading, isProUser]);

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

  const {
    status,
    enrichmentStep,
    property,
    copies,
    enrichmentData,
    error: pollingError,
    stopPolling,
  } = usePropertyPolling(propertyId);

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
    propertyType,
    propertyId,
    fireLoopsEvent,
  ]);

  const handleGenerate = async () => {
    if (isGeneratingRef.current) return;
    if (!query.trim()) return;

    // Freemium gate 1: visitors must create/sign in to a free account (no card required)
    // so every trial run captures verified user identity and listing data.
    if (!user) {
      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(
          PENDING_DRAFT_STORAGE_KEY,
          JSON.stringify({ query, propertyType }),
        );
      }
      setAuthModalMode("signup");
      setAuthModalSubtitle(
        `Create a free account (no card required) for ${FREE_LIMIT} free monthly generations + 1 Pro-tier property sample.`,
      );
      setShowAuthModal(true);
      track("auth_prompted_for_free_generation", { property_type: propertyType });
      return;
    }

    // Freemium gate 2: signed-in free users hitting monthly cap or Pro-tier cap get the
    // 7-day free Pro trial modal.
    if (!isProUser && selectedProTier && proTierGenerationsUsed >= FREE_PRO_TIER_LIMIT) {
      setPaywallReason("pro_tier_limit");
      setShowPaywall(true);
      track("paywall_shown", { reason: "pro_tier_limit_local", property_type: propertyType });
      return;
    }

    if (!isProUser && generationsUsed >= FREE_LIMIT) {
      setPaywallReason("free_limit");
      setShowPaywall(true);
      track("paywall_shown", { reason: "free_limit_exceeded_local", property_type: propertyType });
      return;
    }

    setOutputs(null);
    setPropertyId(null);
    setPhotoEnhancement({ status: "idle", count: 0 });
    setShowProgress(true);
    isGeneratingRef.current = true;

    track("generation_started", { property_type: propertyType, is_authenticated: true });

    try {
      const parsed = parsePropertyInput(query);
      if (!parsed.url && !parsed.address) {
        throw new Error("Enter an address or paste a listing URL.");
      }

      const { data, error } = await supabase.functions.invoke("receive-property", {
        body: {
          ...parsed,
          propertyType,
          source: "generator",
          // When outputs already exist, this is a regeneration — bypass dedup
          ...(outputs ? { regenerate: true } : {}),
        },
      });

      if (error) throw error;

      if (data?.error && !data?.propertyId) {
        if (data.error === "auth_required") {
          setShowProgress(false);
          setAuthModalMode("signup");
          setAuthModalSubtitle(
            `Create a free account (no card required) for ${FREE_LIMIT} free monthly generations.`,
          );
          setShowAuthModal(true);
          return;
        }
        if (data.error === "pro_required" || data.error === "free_limit_exceeded") {
          setShowProgress(false);
          setPaywallReason(data.error === "pro_required" ? "pro_tier_limit" : "free_limit");
          setShowPaywall(true);
          track("paywall_shown", { reason: data.error, property_type: propertyType });
          fireLoopsEvent("limit_reached", { reason: data.error, property_type: propertyType });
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
          if (selectedProTier) {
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
        setAuthModalMode("signup");
        setAuthModalSubtitle(
          `Create a free account (no card required) for ${FREE_LIMIT} free monthly generations.`,
        );
        setShowAuthModal(true);
        return;
      }

      if (errorCode === "pro_required" || errorCode === "free_limit_exceeded") {
        setPaywallReason(errorCode === "pro_required" ? "pro_tier_limit" : "free_limit");
        setShowPaywall(true);
        track("paywall_shown", { reason: errorCode, property_type: propertyType });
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
    }
  };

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
    navigator.clipboard.writeText(text);
    sonnerToast.success("Copied!", { description: "Text copied to clipboard" });
    track("copy_clicked", { tab: tabKey ?? "unknown", property_id: propertyId });
  };

  const onCopyAll = () => {
    if (!outputs) return;
    const copies = activeEditedCopiesRef.current;
    const mlsText = copies.mls || (typeof outputs.mls === "string" ? outputs.mls : "");
    const socialText = copies.social || (typeof outputs.social === "string" ? outputs.social : "");
    const emailText = copies.email || (typeof outputs.email === "string" ? outputs.email : "");
    const allText = `MLS Description:\n${mlsText}\n\nSocial Post:\n${socialText}\n\nEmail:\n${emailText}`;
    onCopy(allText, "all");
  };

  const onDownload = (text: string, tabLabel: string, tabKey?: string) => {
    if (!text) return;
    const filename = buildExportFilename(query, tabLabel);
    downloadTextFile(filename, text);
    sonnerToast.success("Downloaded!", { description: `Saved as ${filename}.txt` });
    track("download_clicked", { tab: tabKey ?? "unknown", property_id: propertyId });
  };

  const onDownloadAll = () => {
    if (!outputs) return;
    const copies = activeEditedCopiesRef.current;
    const mlsText = copies.mls || (typeof outputs.mls === "string" ? outputs.mls : "");
    const socialText = copies.social || (typeof outputs.social === "string" ? outputs.social : "");
    const emailText = copies.email || (typeof outputs.email === "string" ? outputs.email : "");
    const allText = `MLS Description:\n${mlsText}\n\nSocial Post:\n${socialText}\n\nEmail:\n${emailText}`;
    onDownload(allText, "all", "all");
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
              {totalGenerations !== null && (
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
              <PhotoAttachmentTray key={photoTrayKey} onPhotosChange={setAttachedPhotos} />
            )}

            <PropertyTypeToggle
              value={propertyType}
              onChange={setPropertyType}
              proTierUsed={proTierGenerationsUsed >= FREE_PRO_TIER_LIMIT}
              isProUser={isProUser}
            />

            <div className="flex gap-3 text-win95-11 justify-center text-muted-foreground flex-wrap items-center">
              <span>fha trained</span>
              <span>real property research</span>
              <span>
                {isProUser
                  ? "unlimited generations"
                  : user
                    ? `${generationsLeft} of ${FREE_LIMIT} free left this month · 7-day Pro trial available`
                    : `${FREE_LIMIT} free/mo with free account (no card) · 7-day Pro trial`}
              </span>
              {user && !isProUser && selectedProTier && (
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
            {propertyId && (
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
                      ? `${window.location.origin}/listing/${propertyId}`
                      : ""}
                  </span>
                  <div className="flex gap-2 shrink-0 flex-wrap">
                    <RetroButton
                      onClick={() => {
                        navigator.clipboard.writeText(
                          `${window.location.origin}/listing/${propertyId}`,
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
                          `${window.location.origin}/listing/${propertyId}`,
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
                          `${window.location.origin}/listing/${propertyId}`,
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
              propertyAddress={property?.address || query}
              isProUser={isProUser}
              onCopiesChange={(updatedCopies) => {
                activeEditedCopiesRef.current = updatedCopies;
              }}
              headerRight={
                <button
                  type="button"
                  className="win95-control-btn"
                  aria-label="Close results"
                  onClick={() => setOutputs(null)}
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
                  {propertyId && (
                    <RetroButton
                      onClick={() => {
                        navigator.clipboard.writeText(
                          `${window.location.origin}/listing/${propertyId}`,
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
                    disabled={generateDisabled || (!isProUser && !!user && generationsLeft <= 0)}
                  >
                    regenerate ({generationCountLabel})
                  </RetroButton>
                </div>
              )}
            />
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
            onSignIn={() => {
              if (typeof window !== "undefined") {
                window.sessionStorage.setItem(PENDING_TRIAL_STORAGE_KEY, "1");
              }
              setShowPaywall(false);
              setAuthModalMode("signin");
              setAuthModalSubtitle(undefined);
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

        {/* Authenticated users see their listing history; anonymous see landing content */}
        {user && !authLoading ? (
          <ListingHistory key={historyKey} userId={user.id} isProUser={isProUser} />
        ) : (
          <>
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
                : "Free tier (5/mo with free account)"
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
                {isProTier ? "Pro Tier (1 free/mo)" : "Free Tier"}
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
  onSignIn: () => void;
  isSignedIn: boolean;
  activePromoCode?: string | null;
}) {
  const [loading, setLoading] = useState<"month" | "year" | null>(null);

  const handleCheckout = async (interval: "month" | "year") => {
    if (!isSignedIn) {
      onSignIn();
      return;
    }
    track("checkout_started", { interval });
    setLoading(interval);
    try {
      const { data, error } = await supabase.functions.invoke("create-checkout", {
        body: { interval },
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
                Ready to unlock unlimited listing copy, Research+ dossiers, and official FHA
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
                Free accounts include 1 Pro-tier property generation per month. Start a 7-day free
                Pro trial (card required) for unlimited MF, STR, MTR, LTR, Estate, Luxury,
                Commercial, and Lease generations.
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
              <li>* Official FHA compliance certificates (PDF)</li>
              <li>* Listing history &amp; portfolio</li>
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
                onClick={onSignIn}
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
      body: "SFR, FSBO, and ROW are free-tier. One Pro-tier sample is included each month; Pro unlocks unlimited MF, STR, MTR, LTR, Estate, Luxury, Commercial, and Lease.",
    },
    {
      n: "3.",
      title: "Generate in ~30 seconds",
      body: "PLG researches the property, pulls neighborhood data, and writes FHA-compliant copy — automatically.",
    },
    {
      n: "4.",
      title: "Try 5 free/mo, then 7-day Pro trial",
      body: "Create a free account (no card) for 5 monthly generations + 1 Pro-tier sample. When you need more, start a 7-day free Pro trial.",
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
