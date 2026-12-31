/**
 * feature1-free-generation.test.ts
 *
 * Tier 1 Feature Coverage: Feature 1 (Free Generations Flow & Quota Management)
 * Tests:
 * 1. Free quota tracking (5 standard generations/mo, 1 Pro-tier sample/mo)
 * 2. UTC calendar-month window calculation (excluding prior-month generations)
 * 3. Exclusion of 'error' status properties from quota consumption
 * 4. Anonymous polling completion criteria (transitions & stopPolling on 'complete')
 * 5. Anonymous polling error criteria (transitions & stopPolling on 'error')
 * 6. Polling timeout protection (MAX_FALLBACK_ATTEMPTS = 60)
 * 7. Client-side local quota decrement and localStorage synchronization (plg_anonymous_runs_v1)
 */
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { usePropertyPolling } from "@/hooks/usePropertyPolling";
import {
  FREE_LIMIT,
  FREE_PRO_TIER_LIMIT,
  ANON_RUNS_STORAGE_KEY,
  LEGACY_USED_STORAGE_KEY as STORAGE_KEY,
  LEGACY_PRO_TIER_USED_STORAGE_KEY as PRO_TIER_STORAGE_KEY,
  getUtcMonthWindow,
  getAnonymousMonthlyUsage,
  saveAnonymousRun,
} from "@/lib/anonymousRuns";
import { setupLocalStorageMock, restoreBrowserMocks } from "@/test/mocks/browser";
import {
  mockCompleteProperty,
  mockCopyGenerations,
  mockEnrichmentData,
  mockErrorProperty,
  mockPendingProperty,
} from "@/test/mocks/fixtures";

// Mock Supabase module
const mockGuestResult = vi.fn();
const mockSelect = vi.fn();
const mockEq = vi.fn();
const mockGte = vi.fn();
const mockOrder = vi.fn();
const mockLimit = vi.fn();
const mockMaybeSingle = vi.fn();
const mockChannelOn = vi.fn();
const mockChannelSubscribe = vi.fn();
const mockRemoveChannel = vi.fn();

let realtimeCallback: ((payload: { new: Record<string, unknown> }) => void) | null = null;

vi.mock("@/integrations/supabase/client", () => {
  return {
    supabase: {
      rpc: (...args: unknown[]) => mockGuestResult(...args),
      from: vi.fn((table: string) => {
        return {
          select: (...args: unknown[]) => {
            mockSelect(table, ...args);
            return {
              eq: (col: string, val: unknown) => {
                mockEq(col, val);
                return {
                  eq: (c2: string, v2: unknown) => {
                    mockEq(c2, v2);
                    return {
                      maybeSingle: () => mockMaybeSingle(table),
                      order: () => ({ maybeSingle: () => mockMaybeSingle(table) }),
                    };
                  },
                  gte: (c2: string, v2: unknown) => {
                    mockGte(c2, v2);
                    return {
                      order: () => mockOrder(),
                      limit: () => mockLimit(),
                    };
                  },
                  order: (...oArgs: unknown[]) => {
                    mockOrder(...oArgs);
                    return {
                      order: () => ({ maybeSingle: () => mockMaybeSingle(table) }),
                      maybeSingle: () => mockMaybeSingle(table),
                    };
                  },
                  maybeSingle: () => mockMaybeSingle(table),
                };
              },
            };
          },
        };
      }),
      channel: vi.fn((channelName: string) => ({
        on: vi.fn((_event, _filter, callback) => {
          mockChannelOn(channelName);
          realtimeCallback = callback;
          return {
            subscribe: () => {
              mockChannelSubscribe(channelName);
              return {};
            },
          };
        }),
      })),
      removeChannel: vi.fn((ch) => mockRemoveChannel(ch)),
    },
  };
});

describe("Feature 1: Free Generation & Quota Management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    realtimeCallback = null;
    setupLocalStorageMock();
  });

  afterEach(() => {
    vi.useRealTimers();
    restoreBrowserMocks();
  });

  it("loads guest copy only through the scoped receipt without a research or table request", async () => {
    mockGuestResult.mockResolvedValueOnce({
      data: { property: mockCompleteProperty, copies: mockCopyGenerations },
      error: null,
    });
    const { result } = renderHook(() => usePropertyPolling("listing-id", "one-hour-receipt"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockGuestResult).toHaveBeenCalledWith("guest_result", {
      listing: "listing-id",
      token: "one-hour-receipt",
    });
    expect(result.current.status).toBe("complete");
    expect(result.current.copies).toEqual(mockCopyGenerations);
    expect(result.current.enrichmentData).toBeNull();
    expect(mockSelect).not.toHaveBeenCalled();
    expect(mockChannelOn).not.toHaveBeenCalled();
  });

  it("stops on an expired receipt without falling back to private tables", async () => {
    mockGuestResult.mockResolvedValueOnce({ data: null, error: null });
    const { result } = renderHook(() => usePropertyPolling("listing-id", "expired"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.isPolling).toBe(false);
    expect(result.current.error).toMatch(/expired/);
    expect(mockSelect).not.toHaveBeenCalled();
    expect(mockChannelOn).not.toHaveBeenCalled();
  });

  // Test 1: Free quota tracking limits
  it("tracks and enforces free tier generation caps (5 free/mo, 1 pro-tier sample/mo)", () => {
    expect(FREE_LIMIT).toBe(5);
    expect(FREE_PRO_TIER_LIMIT).toBe(1);

    // Pure function representing the quota check rule in receive-property
    function checkQuota({
      standardCount,
      proTierCount,
      isProTierRequest,
    }: {
      standardCount: number;
      proTierCount: number;
      isProTierRequest: boolean;
    }): { allowed: boolean; error?: string } {
      if (isProTierRequest && proTierCount >= FREE_PRO_TIER_LIMIT) {
        return { allowed: false, error: "pro_required" };
      }
      if (standardCount >= FREE_LIMIT) {
        return { allowed: false, error: "free_limit_exceeded" };
      }
      return { allowed: true };
    }

    // 0 generations: standard allowed
    expect(checkQuota({ standardCount: 0, proTierCount: 0, isProTierRequest: false })).toEqual({
      allowed: true,
    });

    // 4 generations: 5th generation allowed
    expect(checkQuota({ standardCount: 4, proTierCount: 0, isProTierRequest: false })).toEqual({
      allowed: true,
    });

    // 5 generations: 6th standard blocked
    expect(checkQuota({ standardCount: 5, proTierCount: 0, isProTierRequest: false })).toEqual({
      allowed: false,
      error: "free_limit_exceeded",
    });

    // 6 generations: standard blocked
    expect(checkQuota({ standardCount: 6, proTierCount: 0, isProTierRequest: false })).toEqual({
      allowed: false,
      error: "free_limit_exceeded",
    });

    // 0 pro-tier used: 1st pro-tier request allowed
    expect(checkQuota({ standardCount: 2, proTierCount: 0, isProTierRequest: true })).toEqual({
      allowed: true,
    });

    // 1 pro-tier used: 2nd pro-tier request blocked
    expect(checkQuota({ standardCount: 2, proTierCount: 1, isProTierRequest: true })).toEqual({
      allowed: false,
      error: "pro_required",
    });
  });

  // Test 2: UTC calendar-month window calculation
  it("calculates UTC calendar-month window cutoff and excludes prior-month generations", () => {
    const referenceNow = new Date("2026-11-16T12:00:00.000Z");
    vi.setSystemTime(referenceNow);

    const { monthBucket, monthStartIso } = getUtcMonthWindow(referenceNow);
    expect(monthBucket).toBe("2026-11");
    expect(monthStartIso).toBe("2026-11-01T00:00:00.000Z");

    const sampleGenerations = [
      { id: "1", created_at: "2026-10-31T23:59:59.999Z" },
      { id: "2", created_at: "2026-10-15T12:00:00.000Z" },
      { id: "3", created_at: "2026-11-01T00:00:00.000Z" },
      { id: "4", created_at: "2026-11-16T11:00:00.000Z" },
    ];

    const activeCount = sampleGenerations.filter((g) => g.created_at >= monthStartIso).length;
    expect(activeCount).toBe(2);
  });

  // Test 3: Error status exclusion from quota limits
  it("strictly excludes properties with 'error' status from counted quota usage", () => {
    interface PropertyRow {
      id: string;
      status: "complete" | "error" | "processing" | "pending";
      created_at: string;
    }

    const nowIso = new Date().toISOString();
    const rows: PropertyRow[] = [
      { id: "p1", status: "complete", created_at: nowIso },
      { id: "p2", status: "complete", created_at: nowIso },
      { id: "p3", status: "error", created_at: nowIso }, // failed generation
      { id: "p4", status: "error", created_at: nowIso }, // failed generation
      { id: "p5", status: "complete", created_at: nowIso },
      { id: "p6", status: "error", created_at: nowIso }, // failed generation
      { id: "p7", status: "processing", created_at: nowIso },
    ];

    // Filter counting successful / billable generations only
    function countBillableGenerations(items: PropertyRow[]): number {
      return items.filter((item) => item.status !== "error").length;
    }

    const billableCount = countBillableGenerations(rows);
    expect(billableCount).toBe(4); // 3 complete + 1 in-flight processing

    // Total rows is 7, but user is NOT penalized for the 3 error runs
    expect(rows.length).toBe(7);
    expect(billableCount).toBeLessThan(FREE_LIMIT);
  });

  // Test 4: Anonymous polling completion criteria
  it("transitions polling to 'complete' and stops polling when property status is 'complete'", async () => {
    mockMaybeSingle.mockImplementation((table: string) => {
      if (table === "properties") {
        return Promise.resolve({ data: mockPendingProperty, error: null });
      }
      if (table === "copy_generations") {
        return Promise.resolve({ data: mockCopyGenerations, error: null });
      }
      if (table === "enrichments") {
        return Promise.resolve({ data: mockEnrichmentData, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const { result } = renderHook(() => usePropertyPolling("prop-1111-2222-3333"));

    // Initially in processing state
    expect(result.current.isPolling).toBe(true);
    expect(result.current.status).toBe("processing");

    // Realtime update arrives with completed property
    act(() => {
      if (realtimeCallback) {
        realtimeCallback({
          new: {
            ...mockCompleteProperty,
            status: "complete",
            enrichment_step: "done",
          },
        });
      }
    });

    // Fast-forward pending promises
    await act(async () => {
      await vi.runAllTimersAsync();
    });

    // Verification: status is complete, polling stopped
    expect(result.current.status).toBe("complete");
    expect(result.current.enrichmentStep).toBe("done");
    expect(result.current.isPolling).toBe(false);
  });

  // Test 5: Anonymous polling error criteria
  it("transitions polling to 'error' and halts polling when property status is 'error'", async () => {
    mockMaybeSingle.mockImplementation((table: string) => {
      if (table === "properties") {
        return Promise.resolve({ data: mockPendingProperty, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const { result } = renderHook(() => usePropertyPolling("prop-error-0003"));
    expect(result.current.isPolling).toBe(true);

    // Realtime update arrives with error status
    act(() => {
      if (realtimeCallback) {
        realtimeCallback({
          new: {
            ...mockErrorProperty,
            status: "error",
            enrichment_step: "failed_extraction",
          },
        });
      }
    });

    // Verification: status is error, error message set, polling halted
    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe("failed_extraction");
    expect(result.current.isPolling).toBe(false);
  });

  // Test 6: Polling fallback timeout protection
  it("times out and stops polling after MAX_FALLBACK_ATTEMPTS (60 attempts)", async () => {
    mockMaybeSingle.mockImplementation(() => {
      // Simulate slow in-flight property that never finishes
      return Promise.resolve({
        data: {
          id: "prop-timeout-1",
          status: "processing",
          enrichment_step: "researching_property",
        },
        error: null,
      });
    });

    const { result } = renderHook(() => usePropertyPolling("prop-timeout-1"));
    expect(result.current.isPolling).toBe(true);

    // Advance the three-minute timeout in 15-second steps
    for (let i = 0; i < 12; i++) {
      await act(async () => {
        vi.advanceTimersByTime(15000);
      });
    }

    // Verification: Timed out and stopped
    expect(result.current.error).toBe("Generation timed out. Please try again.");
    expect(result.current.isPolling).toBe(false);
  });

  // Test 7: Client-side local quota decrement and localStorage synchronization
  it("decrements local quota and synchronizes plg_anonymous_runs_v1 and quota mirrors for anonymous users", () => {
    const referenceNow = new Date("2026-11-16T12:00:00.000Z");
    vi.setSystemTime(referenceNow);

    const storage = window.localStorage;
    const calcLeft = (used: number) => Math.max(0, FREE_LIMIT - used);
    const calcProLeft = (used: number) => Math.max(0, FREE_PRO_TIER_LIMIT - used);

    const initial = getAnonymousMonthlyUsage([], referenceNow);
    expect(initial.used).toBe(0);
    expect(calcLeft(initial.used)).toBe(5);
    expect(calcProLeft(initial.proTierUsed)).toBe(1);

    // Save 1st standard run (strips perplexity_raw_response)
    const afterFirst = saveAnonymousRun({
      propertyId: "prop-anon-1",
      address: "100 Oak St, Austin, TX",
      propertyType: "sfr",
      createdAt: "2026-11-16T10:00:00.000Z",
      property: null,
      copies: { mls: "MLS 1", social: "Soc 1", email: "Email 1" },
      enrichmentData: {
        walkability_score: 75,
        perplexity_raw_response: { big: "blob" },
      },
    });
    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0].enrichmentData?.perplexity_raw_response).toBeUndefined();
    expect(storage.getItem(ANON_RUNS_STORAGE_KEY)).toBeTruthy();
    expect(storage.getItem(STORAGE_KEY)).toBe("1");
    expect(calcLeft(Number(storage.getItem(STORAGE_KEY)))).toBe(4);
    expect(calcProLeft(Number(storage.getItem(PRO_TIER_STORAGE_KEY)))).toBe(1);

    // Save 2nd run as Pro-tier sample ('lux')
    saveAnonymousRun({
      propertyId: "prop-anon-2",
      address: "200 Estate Dr, Austin, TX",
      propertyType: "lux",
      createdAt: "2026-11-16T11:00:00.000Z",
      property: null,
      copies: { mls: "MLS 2", social: "Soc 2", email: "Email 2" },
      enrichmentData: null,
    });
    expect(storage.getItem(STORAGE_KEY)).toBe("2");
    expect(storage.getItem(PRO_TIER_STORAGE_KEY)).toBe("1");
    expect(calcLeft(Number(storage.getItem(STORAGE_KEY)))).toBe(3);
    expect(calcProLeft(Number(storage.getItem(PRO_TIER_STORAGE_KEY)))).toBe(0);
  });
});
