import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";

export type PropertyStatus = "pending" | "processing" | "complete" | "error";
export type EnrichmentStep =
  | "started"
  | "researching_property"
  | "researching_schools"
  | "analyzing_neighborhood"
  | "generating_copy"
  | "done"
  | null;

export interface FhaCategoryCheck {
  passed: boolean;
  reasoning: string;
}

export interface FhaCategories {
  protected_classes?: FhaCategoryCheck;
  steering_coded_language?: FhaCategoryCheck;
  demographics_character?: FhaCategoryCheck;
}

export interface FhaRubricCategoryEntry {
  id: string;
  title: string;
  authority: string;
  rules_checked: number;
  source_flags: string[];
  copy_flags: string[];
  status: "no_flags" | "mitigated" | "flagged";
  evidence: string;
}

export interface FhaRubricReport {
  rubric_version: string;
  rules_checked_count: number;
  source_audit: {
    status: "audited" | "not_listed";
    raw_char_count: number;
    violations: string[];
  };
  generated_copy_audit: {
    formats_checked: string[];
    total_words_scanned: number;
    flags_detected: number;
    flagged_items: Array<{
      ruleId: string;
      category: string;
      authority: string;
      label: string;
      matchedPhrase: string;
      copyType?: string;
    }>;
  };
  categories: FhaRubricCategoryEntry[];
}

export interface ListingHistoryEvent {
  date?: string | null;
  event: string;
  price?: number | null;
  source?: string | null;
}

export interface SourceCitation {
  name?: string;
  url: string;
}

export interface PropertyWithCopies {
  id: string;
  address: string;
  property_type: string | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  price: number | null;
  year_built?: number | null;
  mls_number?: string | null;
  source_url?: string | null;
  listing_status?: string | null;
  listing_history?: ListingHistoryEvent[] | null;
  source_citations?: SourceCitation[] | null;
  status: PropertyStatus;
  enrichment_step: EnrichmentStep;
  fha_violations: string[] | null;
  fha_compliant_listing_parts: string | null;
  existing_listing_raw: string | null;
  listing_agent: string | null;
  listing_office: string | null;
  fha_compliance_score: number | null;
  fha_categories: FhaCategories | null;
  fha_rubric_report?: FhaRubricReport | null;
  created_at: string;
}

export interface CopyGeneration {
  id: string;
  copy_type: string;
  content: string;
  created_at: string;
}

export interface SchoolEntry {
  name?: string;
  type?: string;
  grades?: string;
  distance?: string;
  rating?: number | string;
  [key: string]: unknown;
}

// Transit/amenity entries used to be plain strings; the enrichment schema now
// asks for structured objects, but properties enriched before that change (or
// served from the 7-day neighborhood cache) may still have the old shape.
export interface PlaceEntry {
  name?: string;
  type?: string;
  distance?: string;
  [key: string]: unknown;
}
export type PlaceEntryOrLegacyString = PlaceEntry | string;

export interface KeySource {
  name?: string;
  url?: string;
  facts_provided?: string;
  [key: string]: unknown;
}

export interface EnrichmentData {
  schools?: SchoolEntry[] | null;
  transit_options?: PlaceEntryOrLegacyString[] | null;
  nearby_amenities?: PlaceEntryOrLegacyString[] | null;
  walkability_score?: number | null;
  market_overview?: string | null;
  median_home_value?: number | null;
  key_sources?: KeySource[] | null;
  perplexity_raw_response?: unknown;
}

interface UsePropertyPollingResult {
  status: PropertyStatus;
  enrichmentStep: EnrichmentStep;
  property: PropertyWithCopies | null;
  copies: CopyGeneration[];
  enrichmentData: EnrichmentData | null;
  isPolling: boolean;
  error: string | null;
  stopPolling: () => void;
}

const FALLBACK_POLL_INTERVAL = 3000;
const MAX_FALLBACK_ATTEMPTS = 60;

export function usePropertyPolling(
  propertyId: string | null,
  guestToken?: string,
): UsePropertyPollingResult {
  const [status, setStatus] = useState<PropertyStatus>("pending");
  const [enrichmentStep, setEnrichmentStep] = useState<EnrichmentStep>(null);
  const [property, setProperty] = useState<PropertyWithCopies | null>(null);
  const [copies, setCopies] = useState<CopyGeneration[]>([]);
  const [enrichmentData, setEnrichmentData] = useState<EnrichmentData | null>(null);
  const [isPolling, setIsPolling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fallbackRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stoppedRef = useRef(false);
  const attemptRef = useRef(0);

  const stopPolling = useCallback(() => {
    stoppedRef.current = true;
    if (fallbackRef.current) {
      clearInterval(fallbackRef.current);
      fallbackRef.current = null;
    }
    setIsPolling(false);
  }, []);

  const fetchCopies = useCallback(async (propId: string) => {
    const [copiesRes, enrichmentsRes] = await Promise.all([
      supabase
        .from("copy_generations")
        .select("id, copy_type, content, created_at")
        .eq("property_id", propId)
        .order("created_at", { ascending: false }),
      supabase
        .from("enrichments")
        .select(
          "schools, transit_options, nearby_amenities, walkability_score, market_overview, median_home_value, key_sources",
        )
        .eq("property_id", propId)
        .maybeSingle(),
    ]);

    if (copiesRes.error) {
      console.error("Error fetching copies:", copiesRes.error);
    } else {
      setCopies((copiesRes.data ?? []) as CopyGeneration[]);
    }

    if (enrichmentsRes.error) {
      console.error("Error fetching enrichments:", enrichmentsRes.error);
    } else if (enrichmentsRes.data) {
      setEnrichmentData(enrichmentsRes.data as unknown as EnrichmentData);
    }
  }, []);

  const handlePropertyUpdate = useCallback(
    (row: Record<string, unknown>) => {
      if (stoppedRef.current) return;
      const propStatus = (row.status || "pending") as PropertyStatus;
      const propStep = row.enrichment_step as EnrichmentStep;
      setProperty({ ...row, status: propStatus, enrichment_step: propStep } as PropertyWithCopies);
      setStatus(propStatus);
      setEnrichmentStep(propStep);

      if (propStatus === "complete") {
        if (!guestToken) fetchCopies(row.id as string);
        stopPolling();
      } else if (propStatus === "error") {
        setError(propStep || "Generation failed");
        stopPolling();
      }
    },
    [fetchCopies, stopPolling, guestToken],
  );

  const fetchOnce = useCallback(
    async (propId: string) => {
      if (stoppedRef.current) return;
      try {
        if (guestToken) {
          const result = await supabase.rpc("guest_result", { listing: propId, token: guestToken });
          const data = result.data as unknown as {
            property: Record<string, unknown>;
            copies: CopyGeneration[] | null;
          } | null;
          if (stoppedRef.current) return;
          if (!data || result.error) {
            setError("Guest result unavailable or expired");
            stopPolling();
            return;
          }
          setCopies(data.copies ?? []);
          handlePropertyUpdate(data.property);
        } else {
          const { data, error: fetchErr } = await supabase
            .from("properties")
            .select(
              "id, address, property_type, status, enrichment_step, extraction_status, failed_step, beds, baths, sqft, price, year_built, mls_number, source_url, listing_status, listing_history, source_citations, fha_violations, fha_compliant_listing_parts, existing_listing_raw, listing_agent, listing_office, fha_compliance_score, fha_categories, fha_rubric_report, created_at",
            )
            .eq("id", propId)
            .maybeSingle();
          if (fetchErr || !data) {
            if (!data) setError("Property not found");
            return;
          }
          handlePropertyUpdate(data as unknown as Record<string, unknown>);
        }
      } catch (err) {
        console.error("Fallback poll error:", err);
      }
      attemptRef.current += 1;
      if (attemptRef.current >= MAX_FALLBACK_ATTEMPTS) {
        setError("Generation timed out. Please try again.");
        stopPolling();
      }
    },
    [handlePropertyUpdate, stopPolling, guestToken],
  );

  useEffect(() => {
    setEnrichmentData(null);
    if (!propertyId) {
      setStatus("pending");
      setEnrichmentStep(null);
      setProperty(null);
      setCopies([]);
      setError(null);
      setIsPolling(false);
      return;
    }

    stoppedRef.current = false;
    attemptRef.current = 0;
    setStatus("processing");
    setEnrichmentStep("started");
    setError(null);
    setCopies([]);
    setIsPolling(true);

    // Primary: Supabase Realtime subscription (push-based, no DB polling)
    const channel = guestToken
      ? null
      : supabase
          .channel(`property-${propertyId}`)
          .on(
            "postgres_changes",
            {
              event: "UPDATE",
              schema: "public",
              table: "properties",
              filter: `id=eq.${propertyId}`,
            },
            (payload: Record<string, unknown>) => {
              if (payload.new) {
                handlePropertyUpdate(payload.new as Record<string, unknown>);
              }
            },
          )
          .subscribe();

    fetchOnce(propertyId);
    fallbackRef.current = setInterval(() => fetchOnce(propertyId), FALLBACK_POLL_INTERVAL);

    return () => {
      if (channel) supabase.removeChannel(channel);
      stoppedRef.current = true;
      if (fallbackRef.current) {
        clearInterval(fallbackRef.current);
        fallbackRef.current = null;
      }
    };
  }, [propertyId, guestToken, handlePropertyUpdate, fetchOnce]);

  return {
    status,
    enrichmentStep,
    property,
    copies,
    enrichmentData,
    isPolling,
    error,
    stopPolling,
  };
}
