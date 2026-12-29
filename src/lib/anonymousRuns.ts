import type { EnrichmentData, PropertyWithCopies } from "@/hooks/usePropertyPolling";

export const FREE_LIMIT = 5;
export const FREE_PRO_TIER_LIMIT = 1;
export const FREE_PROPERTY_TYPES = ["sfr", "fsbo", "row"] as const;

export const ANON_COOKIE_NAME = "plg_anon_id";
export const ANON_RUNS_STORAGE_KEY = "plg_anonymous_runs_v1";
export const LEGACY_USED_STORAGE_KEY = "plg_generations_used";
export const LEGACY_PRO_TIER_USED_STORAGE_KEY = "plg_pro_tier_generations_used";
export const PENDING_DRAFT_STORAGE_KEY = "plg_pending_draft";
export const PENDING_CHECKOUT_STORAGE_KEY = "plg_pending_checkout";
export const LEGACY_PENDING_TRIAL_STORAGE_KEY = "plg_pending_pro_trial";

export const MAX_ANONYMOUS_RUNS = 10;
export const PENDING_STATE_TTL_MS = 30 * 60 * 1000;
const ANON_COOKIE_MAX_AGE_SECONDS = 365 * 86400;
const MAX_STORED_STRING_BYTES = 16 * 1024;

export interface AnonymousRunCopies {
  mls: string;
  social: string;
  email: string;
}

export interface AnonymousRunRecord {
  propertyId: string;
  address: string;
  propertyType: string;
  createdAt: string;
  property: PropertyWithCopies | null;
  copies: AnonymousRunCopies;
  enrichmentData: EnrichmentData | null;
}

export interface PendingDraft {
  query: string;
  propertyType: string;
  autoStart: boolean;
  expiresAt: number;
}

export interface PendingCheckout {
  plan: "pro" | "elite";
  interval: "month" | "year";
  expiresAt: number;
}

export function isProTierPropertyType(type: string): boolean {
  const normalized = type.toLowerCase().trim();
  return !(FREE_PROPERTY_TYPES as readonly string[]).includes(normalized);
}

export function getUtcMonthWindow(now: Date = new Date()): {
  monthBucket: string;
  monthStartIso: string;
} {
  const monthBucket = now.toISOString().slice(0, 7);
  return {
    monthBucket,
    monthStartIso: `${monthBucket}-01T00:00:00.000Z`,
  };
}

function generateAnonymousId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return `anon-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const prefix = `${name}=`;
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      const value = trimmed.slice(prefix.length).trim();
      return decodeURIComponent(value);
    }
  }
  return null;
}

export function getOrCreateAnonymousId(): string {
  const existing = readCookie(ANON_COOKIE_NAME);
  if (existing && existing.length >= 16 && existing.length <= 128) {
    return existing;
  }
  const nextId = generateAnonymousId();
  if (typeof document !== "undefined") {
    const isHttps = typeof window !== "undefined" && window.location?.protocol === "https:";
    const secureFlag = isHttps ? "; Secure" : "";
    document.cookie = `${ANON_COOKIE_NAME}=${encodeURIComponent(nextId)}; path=/; max-age=${ANON_COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${secureFlag}`;
  }
  return nextId;
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const domErr = err as { name?: string; code?: number };
  return (
    domErr.name === "QuotaExceededError" ||
    domErr.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    domErr.code === 22 ||
    domErr.code === 1014
  );
}

function safeSetLocalStorage(key: string, value: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function sanitizeEnrichmentForStorage(
  enrichmentData: EnrichmentData | null | undefined,
): EnrichmentData | null {
  if (!enrichmentData || typeof enrichmentData !== "object") return null;

  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(enrichmentData)) {
    if (key === "perplexity_raw_response") continue;
    if (key.endsWith("_raw_response") || key.startsWith("raw_")) continue;

    if (typeof value === "string" && value.length > MAX_STORED_STRING_BYTES) {
      cleaned[key] = value.slice(0, MAX_STORED_STRING_BYTES);
      continue;
    }

    if (value && typeof value === "object") {
      try {
        const serialized = JSON.stringify(value);
        if (serialized.length > MAX_STORED_STRING_BYTES * 2) {
          if (Array.isArray(value)) {
            cleaned[key] = value.slice(0, 15);
          }
          continue;
        }
      } catch {
        continue;
      }
    }

    cleaned[key] = value;
  }

  return cleaned as EnrichmentData;
}

function sanitizePropertyForStorage(
  property: PropertyWithCopies | null | undefined,
): PropertyWithCopies | null {
  if (!property || typeof property !== "object") return null;
  const copy = { ...property };
  if (
    typeof copy.existing_listing_raw === "string" &&
    copy.existing_listing_raw.length > MAX_STORED_STRING_BYTES
  ) {
    copy.existing_listing_raw = copy.existing_listing_raw.slice(0, MAX_STORED_STRING_BYTES);
  }
  return copy;
}

export function loadAnonymousRuns(): AnonymousRunRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(ANON_RUNS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is AnonymousRunRecord =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof item.propertyId === "string" &&
        item.propertyId.length > 0 &&
        typeof item.createdAt === "string" &&
        item.createdAt.length > 0,
    );
  } catch {
    return [];
  }
}

export function getAnonymousMonthlyUsage(
  runs: AnonymousRunRecord[] = loadAnonymousRuns(),
  now: Date = new Date(),
): { used: number; proTierUsed: number } {
  const { monthStartIso } = getUtcMonthWindow(now);
  const monthlyRuns = runs.filter((run) => run.createdAt >= monthStartIso);
  const used = monthlyRuns.length;
  const proTierUsed = monthlyRuns.filter((run) =>
    isProTierPropertyType(run.propertyType || run.property?.property_type || "sfr"),
  ).length;
  return { used, proTierUsed };
}

export function syncAnonymousQuotaMirrors(used: number, proTierUsed: number): void {
  safeSetLocalStorage(LEGACY_USED_STORAGE_KEY, String(used));
  safeSetLocalStorage(LEGACY_PRO_TIER_USED_STORAGE_KEY, String(proTierUsed));
}

export function saveAnonymousRun(run: AnonymousRunRecord): AnonymousRunRecord[] {
  const sanitizedRun: AnonymousRunRecord = {
    propertyId: run.propertyId,
    address: run.address,
    propertyType: run.propertyType || "sfr",
    createdAt: run.createdAt || new Date().toISOString(),
    property: sanitizePropertyForStorage(run.property),
    copies: {
      mls: typeof run.copies?.mls === "string" ? run.copies.mls : "",
      social: typeof run.copies?.social === "string" ? run.copies.social : "",
      email: typeof run.copies?.email === "string" ? run.copies.email : "",
    },
    enrichmentData: sanitizeEnrichmentForStorage(run.enrichmentData),
  };

  const existing = loadAnonymousRuns().filter((r) => r.propertyId !== sanitizedRun.propertyId);
  let nextRuns = [sanitizedRun, ...existing].slice(0, MAX_ANONYMOUS_RUNS);

  if (typeof window !== "undefined") {
    let saved = false;
    while (nextRuns.length > 0) {
      try {
        window.localStorage.setItem(ANON_RUNS_STORAGE_KEY, JSON.stringify(nextRuns));
        saved = true;
        break;
      } catch (err) {
        if (isQuotaExceededError(err) && nextRuns.length > 1) {
          // Evict oldest run and retry.
          nextRuns = nextRuns.slice(0, nextRuns.length - 1);
          continue;
        }
        if (isQuotaExceededError(err) && nextRuns.length === 1) {
          // Try trimming enrichmentData on the single newest run before giving up.
          if (nextRuns[0].enrichmentData !== null) {
            nextRuns = [{ ...nextRuns[0], enrichmentData: null }];
            continue;
          }
        }
        break;
      }
    }
    if (!saved && nextRuns.length === 0) {
      try {
        window.localStorage.setItem(ANON_RUNS_STORAGE_KEY, "[]");
      } catch {
        /* fail silently if storage unavailable */
      }
    }
  }

  const { used, proTierUsed } = getAnonymousMonthlyUsage(nextRuns);
  syncAnonymousQuotaMirrors(used, proTierUsed);

  return nextRuns;
}

export function savePendingDraft(draft: {
  query: string;
  propertyType: string;
  autoStart: boolean;
}): void {
  if (typeof window === "undefined") return;
  const payload: PendingDraft = {
    query: draft.query,
    propertyType: draft.propertyType,
    autoStart: draft.autoStart,
    expiresAt: Date.now() + PENDING_STATE_TTL_MS,
  };
  safeSetLocalStorage(PENDING_DRAFT_STORAGE_KEY, JSON.stringify(payload));
}

export function consumePendingDraft(): PendingDraft | null {
  if (typeof window === "undefined") return null;

  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(PENDING_DRAFT_STORAGE_KEY);
    if (raw) window.localStorage.removeItem(PENDING_DRAFT_STORAGE_KEY);
  } catch {
    raw = null;
  }

  if (!raw) {
    try {
      const legacy = window.sessionStorage.getItem(PENDING_DRAFT_STORAGE_KEY);
      if (legacy) {
        window.sessionStorage.removeItem(PENDING_DRAFT_STORAGE_KEY);
        raw = legacy;
      }
    } catch {
      raw = null;
    }
  }

  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<PendingDraft>;
    if (typeof parsed.expiresAt === "number" && Date.now() > parsed.expiresAt) {
      return null;
    }
    if (typeof parsed.query !== "string" || !parsed.query.trim()) {
      return null;
    }
    return {
      query: parsed.query,
      propertyType: typeof parsed.propertyType === "string" ? parsed.propertyType : "sfr",
      autoStart: Boolean(parsed.autoStart),
      expiresAt:
        typeof parsed.expiresAt === "number" ? parsed.expiresAt : Date.now() + PENDING_STATE_TTL_MS,
    };
  } catch {
    return null;
  }
}

export function savePendingCheckout(checkout: {
  plan: "pro" | "elite";
  interval: "month" | "year";
}): void {
  if (typeof window === "undefined") return;
  const payload: PendingCheckout = {
    plan: checkout.plan,
    interval: checkout.interval,
    expiresAt: Date.now() + PENDING_STATE_TTL_MS,
  };
  safeSetLocalStorage(PENDING_CHECKOUT_STORAGE_KEY, JSON.stringify(payload));
}

export function consumePendingCheckout(): PendingCheckout | null {
  if (typeof window === "undefined") return null;

  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(PENDING_CHECKOUT_STORAGE_KEY);
    if (raw) window.localStorage.removeItem(PENDING_CHECKOUT_STORAGE_KEY);
  } catch {
    raw = null;
  }

  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<PendingCheckout>;
      if (typeof parsed.expiresAt === "number" && Date.now() > parsed.expiresAt) {
        return null;
      }
      return {
        plan: parsed.plan === "elite" ? "elite" : "pro",
        interval: parsed.interval === "year" ? "year" : "month",
        expiresAt:
          typeof parsed.expiresAt === "number"
            ? parsed.expiresAt
            : Date.now() + PENDING_STATE_TTL_MS,
      };
    } catch {
      return null;
    }
  }

  // Fallback check for legacy sessionStorage key
  try {
    const legacyTrial = window.sessionStorage.getItem(LEGACY_PENDING_TRIAL_STORAGE_KEY);
    if (legacyTrial) {
      window.sessionStorage.removeItem(LEGACY_PENDING_TRIAL_STORAGE_KEY);
      return {
        plan: "pro",
        interval: "month",
        expiresAt: Date.now() + PENDING_STATE_TTL_MS,
      };
    }
  } catch {
    /* ignore */
  }

  return null;
}
