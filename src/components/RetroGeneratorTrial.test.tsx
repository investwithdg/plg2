import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  ANON_RUNS_STORAGE_KEY,
  PENDING_CHECKOUT_STORAGE_KEY,
  PENDING_DRAFT_STORAGE_KEY,
  getUtcMonthWindow,
  type AnonymousRunRecord,
} from "@/lib/anonymousRuns";
import { mockCompleteProperty, mockEnrichmentData } from "@/test/mocks/fixtures";

const mockUseAuth = vi.fn();
const mockUsePlanTier = vi.fn();
const mockUsePropertyPolling = vi.fn();
const mockInvoke = vi.fn();
const mockToast = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

let mockTotalCount = 0;
let mockProTierCount = 0;

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, ...rest }: { children: ReactNode; to: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("sonner", () => ({
  toast: Object.assign((...args: unknown[]) => mockToast(...args), {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock("@/hooks/usePlanTier", () => ({
  usePlanTier: (user: unknown) => mockUsePlanTier(user),
}));

vi.mock("@/hooks/usePropertyPolling", () => ({
  usePropertyPolling: (propertyId: string | null) => mockUsePropertyPolling(propertyId),
}));

vi.mock("@/hooks/useGoogleAutocomplete", () => ({
  useGoogleAutocomplete: () => ({
    predictions: [],
    getPredictions: vi.fn(),
    clearPredictions: vi.fn(),
    refreshSessionToken: vi.fn(),
  }),
}));

vi.mock("@/lib/posthog", () => ({
  track: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      signInWithOAuth: vi.fn().mockResolvedValue({ error: null }),
      signInWithOtp: vi.fn().mockResolvedValue({ error: null }),
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    },
    from: vi.fn(() => {
      let hasNotFilter = false;
      let isCountQuery = false;
      const chain: Record<string, unknown> = {
        not: vi.fn(() => {
          hasNotFilter = true;
          return chain;
        }),
        eq: vi.fn(() => chain),
        neq: vi.fn(() => chain),
        gte: vi.fn(() => chain),
        order: vi.fn(() => chain),
        limit: vi.fn().mockResolvedValue({ data: [], error: null }),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        then: (resolve: (val: { count: number; error: null }) => void) =>
          resolve({
            count: isCountQuery ? (hasNotFilter ? mockProTierCount : mockTotalCount) : 42,
            error: null,
          }),
      };
      return {
        select: vi.fn((_cols?: string, opts?: { count?: string; head?: boolean }) => {
          isCountQuery = Boolean(opts?.head && opts?.count === "exact");
          return chain;
        }),
      };
    }),
    functions: {
      invoke: (...args: unknown[]) => mockInvoke(...args),
    },
  },
}));

const { default: RetroGenerator } = await import("./RetroGenerator");

function makeAnonRun(overrides: Partial<AnonymousRunRecord> = {}): AnonymousRunRecord {
  return {
    propertyId: overrides.propertyId ?? `prop-${Math.random().toString(36).slice(2, 8)}`,
    address: overrides.address ?? "123 Main St, Austin, TX",
    propertyType: overrides.propertyType ?? "sfr",
    createdAt: overrides.createdAt ?? new Date().toISOString(),
    property: overrides.property ?? mockCompleteProperty,
    copies: overrides.copies ?? {
      mls: "MLS copy",
      social: "Social copy",
      email: "Email copy",
    },
    enrichmentData: overrides.enrichmentData ?? mockEnrichmentData,
  };
}

describe("RetroGenerator Zero-Friction Freemium, Quota, Continuity & Trials", () => {
  const originalLocation = window.location;

  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    window.localStorage.clear();
    document.cookie = "plg_anon_id=; path=/; max-age=0";
    mockTotalCount = 0;
    mockProTierCount = 0;
    Object.defineProperty(window, "location", {
      writable: true,
      value: {
        ...originalLocation,
        hostname: "localhost",
        href: "http://localhost/",
        origin: "http://localhost",
        pathname: "/",
        search: "",
      },
    });
    mockUseAuth.mockReturnValue({
      user: null,
      signIn: vi.fn().mockResolvedValue(null),
      signUp: vi.fn().mockResolvedValue({ error: null, isNewUser: true, needsConfirmation: false }),
      loading: false,
    });
    mockUsePlanTier.mockReturnValue({
      plan: "free",
      loading: false,
      isLoading: false,
      isProUser: false,
      isEliteUser: false,
    });
    mockUsePropertyPolling.mockReturnValue({
      status: null,
      enrichmentStep: null,
      property: null,
      copies: [],
      enrichmentData: null,
      error: null,
      stopPolling: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    delete window.turnstile;
    Object.defineProperty(window, "location", {
      writable: true,
      value: originalLocation,
    });
  });

  it("allows zero-friction anonymous generation on / with anonymousId and no login gate", async () => {
    mockInvoke.mockResolvedValue({
      data: { success: true, propertyId: "prop-anon-1" },
      error: null,
    });

    render(<RetroGenerator />);

    expect(screen.getByText(/5 of 5 free left this month/i)).toBeInTheDocument();

    const input = screen.getByPlaceholderText(/123 main st/i);
    fireEvent.change(input, { target: { value: "123 Main St, Austin, TX" } });
    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("receive-property", {
        body: expect.objectContaining({
          address: "123 Main St, Austin, TX",
          propertyType: "sfr",
          source: "generator",
          anonymousId: expect.any(String),
        }),
      });
    });

    expect(screen.queryByRole("tab", { name: "Magic Link" })).not.toBeInTheDocument();
  });

  it("enforces 5/mo (SFR/FSBO/ROW) + 1/mo Pro-tier sample quota for anonymous visitors via current-month localStorage runs", async () => {
    const now = new Date();
    const { monthStartIso } = getUtcMonthWindow(now);
    const priorMonthDate = new Date(new Date(monthStartIso).getTime() - 3600_000).toISOString();

    // 4 standard runs + 1 pro-tier run in current month + 2 old runs from last month (ignored)
    const runs: AnonymousRunRecord[] = [
      makeAnonRun({ propertyId: "cur-1", propertyType: "sfr" }),
      makeAnonRun({ propertyId: "cur-2", propertyType: "fsbo" }),
      makeAnonRun({ propertyId: "cur-3", propertyType: "row" }),
      makeAnonRun({ propertyId: "cur-4", propertyType: "sfr" }),
      makeAnonRun({ propertyId: "cur-5", propertyType: "lux" }),
      makeAnonRun({ propertyId: "old-1", propertyType: "sfr", createdAt: priorMonthDate }),
      makeAnonRun({ propertyId: "old-2", propertyType: "lux", createdAt: priorMonthDate }),
    ];
    window.localStorage.setItem(ANON_RUNS_STORAGE_KEY, JSON.stringify(runs));

    render(<RetroGenerator />);

    expect(screen.getByText(/0 of 5 free left this month/i)).toBeInTheDocument();

    // Clicking generate at 0 left opens Win95PaywallModal instead of silently disabling
    const input = screen.getByPlaceholderText(/123 main st/i);
    fireEvent.change(input, { target: { value: "500 Oak St, Austin, TX" } });
    const generateBtn = screen.getByRole("button", { name: "generate" });
    expect(generateBtn).toBeEnabled();
    fireEvent.click(generateBtn);

    expect(await screen.findByText("Monthly Free Generations Used")).toBeInTheDocument();
    expect(mockInvoke).not.toHaveBeenCalledWith("receive-property", expect.anything());
  });

  it("opens Pro-tier sample paywall modal when 1/mo Pro-tier sample is used while standard runs remain", async () => {
    const runs: AnonymousRunRecord[] = [
      makeAnonRun({ propertyId: "pro-sample-1", propertyType: "lux" }),
    ];
    window.localStorage.setItem(ANON_RUNS_STORAGE_KEY, JSON.stringify(runs));

    render(<RetroGenerator />);

    expect(screen.getByText(/4 of 5 free left this month/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^STR\b/i }));
    expect(screen.getByText(/0 Pro-tier sample left/i)).toBeInTheDocument();

    const input = screen.getByPlaceholderText(/123 main st/i);
    fireEvent.change(input, { target: { value: "999 Lakefront Dr, Austin, TX" } });
    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    expect(await screen.findByText("Pro-Tier Sample Used")).toBeInTheDocument();
    expect(mockInvoke).not.toHaveBeenCalledWith("receive-property", expect.anything());
  });

  it("syncs client quota counters and opens paywall when receive-property returns free_limit_exceeded or pro_required", async () => {
    mockInvoke.mockResolvedValue({
      data: { error: "free_limit_exceeded" },
      error: null,
    });

    render(<RetroGenerator />);

    const input = screen.getByPlaceholderText(/123 main st/i);
    fireEvent.change(input, { target: { value: "456 Elm St, Austin, TX" } });
    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    expect(await screen.findByText("Monthly Free Generations Used")).toBeInTheDocument();
    expect(screen.getByText(/0 of 5 free left this month/i)).toBeInTheDocument();
    expect(window.localStorage.getItem("plg_generations_used")).toBe("5");
  });

  it("allows signed-in free users within 5/mo quota to generate without anonymousId", async () => {
    mockTotalCount = 2;
    mockProTierCount = 0;
    mockUseAuth.mockReturnValue({
      user: { id: "free-user-1", email: "free@example.com" },
      signIn: vi.fn(),
      signUp: vi.fn(),
      loading: false,
    });
    mockInvoke.mockResolvedValue({
      data: { success: true, propertyId: "prop-free-1" },
      error: null,
    });

    render(<RetroGenerator />);

    expect(await screen.findByText(/3 of 5 free left this month/i)).toBeInTheDocument();

    const input = screen.getByPlaceholderText(/123 main st/i);
    fireEvent.change(input, { target: { value: "456 Oak Ave, Dallas, TX" } });
    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("receive-property", {
        body: {
          address: "456 Oak Ave, Dallas, TX",
          propertyType: "sfr",
          source: "generator",
        },
      });
    });
  });

  it("persists anonymous runs in plg_anonymous_runs_v1 stripping perplexity_raw_response, reopens saved runs, and supports soft nudge (Sign in to Save & Email Copy with edited copy)", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
      writable: true,
    });

    mockInvoke.mockResolvedValue({
      data: { success: true, propertyId: "prop-save-1" },
      error: null,
    });

    const idlePollingResult = {
      status: null,
      enrichmentStep: null,
      property: null,
      copies: [],
      enrichmentData: null,
      error: null,
      stopPolling: vi.fn(),
    };
    const completePollingResult = {
      status: "complete",
      enrichmentStep: "done",
      property: {
        ...mockCompleteProperty,
        id: "prop-save-1",
        address: "742 Evergreen Terrace",
      },
      copies: [
        {
          id: "c1",
          copy_type: "mls",
          content: "Original MLS copy",
          created_at: "2026-11-16T00:00:00Z",
        },
        {
          id: "c2",
          copy_type: "social",
          content: "Original Social copy",
          created_at: "2026-11-16T00:00:00Z",
        },
        {
          id: "c3",
          copy_type: "email",
          content: "Original Email copy",
          created_at: "2026-11-16T00:00:00Z",
        },
      ],
      enrichmentData: {
        ...mockEnrichmentData,
        perplexity_raw_response: { huge: "payload should be stripped" },
      },
      error: null,
      stopPolling: vi.fn(),
    };

    mockUsePropertyPolling.mockImplementation((propId: string | null) =>
      propId === "prop-save-1" ? completePollingResult : idlePollingResult,
    );

    const { unmount } = render(<RetroGenerator />);

    const input = screen.getByPlaceholderText(/123 main st/i);
    fireEvent.change(input, { target: { value: "742 Evergreen Terrace" } });
    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    // Output & soft post-gen nudge render
    expect(await screen.findByText(/Save Across Devices or Email a Copy/i)).toBeInTheDocument();

    // Persisted in localStorage with perplexity_raw_response stripped
    const rawRuns = window.localStorage.getItem(ANON_RUNS_STORAGE_KEY);
    expect(rawRuns).toBeTruthy();
    const savedRuns = JSON.parse(rawRuns!) as AnonymousRunRecord[];
    expect(savedRuns).toHaveLength(1);
    expect(savedRuns[0].propertyId).toBe("prop-save-1");
    expect(savedRuns[0].enrichmentData?.perplexity_raw_response).toBeUndefined();
    expect(savedRuns[0].enrichmentData?.walkability_score).toBe(88);

    // Edit MLS copy in workbench and click Email Copy
    const textarea = screen.getByPlaceholderText(/Enter or edit your MLS listing copy here/i);
    fireEvent.change(textarea, { target: { value: "Edited MLS description for client" } });

    fireEvent.click(screen.getByRole("button", { name: "Email Copy" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining("Edited MLS description for client"),
      );
    });
    expect(window.location.href).toMatch(/^mailto:\?subject=.*&body=/);
    expect(decodeURIComponent(window.location.href)).toContain("Edited MLS description for client");

    // Click Sign in to Save -> stores plg_pending_draft with autoStart: false & opens AuthModal
    fireEvent.click(screen.getByRole("button", { name: "Sign in to Save" }));
    const draft = JSON.parse(window.localStorage.getItem(PENDING_DRAFT_STORAGE_KEY)!);
    expect(draft.autoStart).toBe(false);
    expect(draft.query).toBe("742 Evergreen Terrace");
    expect(screen.getByRole("button", { name: /Continue with Google/i })).toBeInTheDocument();

    // Simulate returning visitor reopening the saved run from Recent Runs (This Browser)
    unmount();
    window.localStorage.removeItem(PENDING_DRAFT_STORAGE_KEY);
    mockUsePropertyPolling.mockReturnValue({
      status: null,
      enrichmentStep: null,
      property: null,
      copies: [],
      enrichmentData: null,
      error: null,
      stopPolling: vi.fn(),
    });

    render(<RetroGenerator />);

    expect(screen.getByText("Recent Runs (This Browser)")).toBeInTheDocument();
    const savedRunBtn = screen.getByRole("button", { name: /742 Evergreen Terrace/i });
    fireEvent.click(savedRunBtn);

    expect(await screen.findByDisplayValue("Original MLS copy")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Research+ ★" })).toBeInTheDocument();
  });

  it("auto-starts pending generation after auth when plg_pending_draft has autoStart: true", async () => {
    window.localStorage.setItem(
      PENDING_DRAFT_STORAGE_KEY,
      JSON.stringify({
        query: "888 Sunset Blvd, Los Angeles, CA",
        propertyType: "row",
        autoStart: true,
        expiresAt: Date.now() + 600_000,
      }),
    );

    mockUseAuth.mockReturnValue({
      user: { id: "signed-in-1", email: "agent@example.com" },
      signIn: vi.fn(),
      signUp: vi.fn(),
      loading: false,
    });
    mockInvoke.mockResolvedValue({
      data: { success: true, propertyId: "prop-autostart-1" },
      error: null,
    });

    render(<RetroGenerator />);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("receive-property", {
        body: {
          address: "888 Sunset Blvd, Los Angeles, CA",
          propertyType: "row",
          source: "generator",
        },
      });
    });
    expect(window.localStorage.getItem(PENDING_DRAFT_STORAGE_KEY)).toBeNull();
  });

  it("saves plg_pending_checkout from Win95PaywallModal when signed out and auto-continues to Stripe Checkout after auth", async () => {
    const runs: AnonymousRunRecord[] = Array.from({ length: 5 }, (_, i) =>
      makeAnonRun({ propertyId: `cap-${i}` }),
    );
    window.localStorage.setItem(ANON_RUNS_STORAGE_KEY, JSON.stringify(runs));
    mockInvoke.mockResolvedValue({
      data: { url: "https://checkout.stripe.com/pay/cs_pro_7day" },
      error: null,
    });

    const { rerender } = render(<RetroGenerator />);

    fireEvent.change(screen.getByPlaceholderText(/123 main st/i), {
      target: { value: "101 Pine St, Seattle, WA" },
    });
    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    expect(await screen.findByText("Monthly Free Generations Used")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /Sign In & Start 7-Day Trial \(\$49\/mo\)/i }),
    );

    const pendingCheckout = JSON.parse(window.localStorage.getItem(PENDING_CHECKOUT_STORAGE_KEY)!);
    expect(pendingCheckout.plan).toBe("pro");
    expect(pendingCheckout.interval).toBe("month");

    // Auth modal opened
    expect(screen.getByRole("button", { name: /Continue with Google/i })).toBeInTheDocument();

    // User finishes auth
    mockUseAuth.mockReturnValue({
      user: { id: "new-pro-user", email: "pro@example.com" },
      signIn: vi.fn(),
      signUp: vi.fn(),
      loading: false,
    });

    rerender(<RetroGenerator />);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("create-checkout", {
        body: { plan: "pro", interval: "month" },
      });
    });
    await waitFor(() => {
      expect(window.location.href).toBe("https://checkout.stripe.com/pay/cs_pro_7day");
    });
  });

  it("shows Turnstile error fallback with retry button on non-dev host and sends turnstileToken once verified", async () => {
    vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "1x00000000000000000000AA");
    vi.resetModules();

    let renderCount = 0;
    const turnstileMock = {
      render: vi.fn((_el, opts) => {
        renderCount += 1;
        if (renderCount === 1) {
          setTimeout(() => opts["error-callback"]?.("network_error"), 0);
        } else {
          setTimeout(() => opts.callback?.("turnstile-token-ok"), 0);
        }
        return `widget-${renderCount}`;
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    window.turnstile = turnstileMock;

    Object.defineProperty(window, "location", {
      writable: true,
      value: {
        ...originalLocation,
        hostname: "propertylistinggenerator.com",
        href: "https://propertylistinggenerator.com/",
        origin: "https://propertylistinggenerator.com",
        pathname: "/",
        search: "",
      },
    });

    mockInvoke.mockResolvedValue({
      data: { success: true, propertyId: "prop-turnstile-1" },
      error: null,
    });

    const { default: FreshRetroGenerator } = await import("./RetroGenerator");

    render(<FreshRetroGenerator />);

    // First mount triggers error-callback -> renders actionable fallback + Retry button
    expect(
      await screen.findByText(/Security check couldn't load — please disable adblockers/i),
    ).toBeInTheDocument();

    const retryBtn = screen.getByRole("button", { name: "Retry security check" });
    await act(async () => {
      fireEvent.click(retryBtn);
    });

    await waitFor(() => {
      expect(screen.queryByText(/Security check couldn't load/i)).not.toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText(/123 main st/i), {
      target: { value: "321 Cedar Ln, Austin, TX" },
    });
    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("receive-property", {
        body: expect.objectContaining({
          address: "321 Cedar Ln, Austin, TX",
          anonymousId: expect.any(String),
          turnstileToken: "turnstile-token-ok",
        }),
      });
    });
  });

  it("hides Vision+ PhotoAttachmentTray for anonymous/free/Pro users and shows it only for Elite users", () => {
    // 1. Anonymous user
    const { rerender } = render(<RetroGenerator />);
    expect(screen.queryByText(/Vision\+ photos/i)).not.toBeInTheDocument();

    // 2. Pro user
    mockUseAuth.mockReturnValue({
      user: { id: "pro-1", email: "pro@example.com" },
      signIn: vi.fn(),
      signUp: vi.fn(),
      loading: false,
    });
    mockUsePlanTier.mockReturnValue({
      plan: "pro",
      loading: false,
      isLoading: false,
      isProUser: true,
      isEliteUser: false,
    });
    rerender(<RetroGenerator />);
    expect(screen.queryByText(/Vision\+ photos/i)).not.toBeInTheDocument();

    // 3. Elite user
    mockUseAuth.mockReturnValue({
      user: { id: "elite-1", email: "elite@example.com" },
      signIn: vi.fn(),
      signUp: vi.fn(),
      loading: false,
    });
    mockUsePlanTier.mockReturnValue({
      plan: "elite",
      loading: false,
      isLoading: false,
      isProUser: true,
      isEliteUser: true,
    });
    rerender(<RetroGenerator />);
    expect(screen.getByText(/Vision\+ photos/i)).toBeInTheDocument();
    expect(screen.getByText(/Welcome back, elite/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Set Brand Voice/i })).toHaveAttribute("href", "/hub");
  });

  it("handles Email Copy without throwing URIError when a UTF-16 emoji surrogate pair straddles index 1799..1800", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
      writable: true,
    });

    const address = "742 Evergreen Terrace";
    const prefix = `Listing Copy for ${address}\n\nMLS Description:\n`;
    const padLen = 1799 - prefix.length;
    const mlsWithBoundaryEmoji = `${"a".repeat(padLen)}🏡${"b".repeat(200)}`;
    expect(mlsWithBoundaryEmoji.charCodeAt(padLen)).toBe(0xd83c);

    const savedRun = makeAnonRun({
      propertyId: "prop-emoji-1",
      address,
      property: { ...mockCompleteProperty, id: "prop-emoji-1", address },
      copies: {
        mls: mlsWithBoundaryEmoji,
        social: "Social copy",
        email: "Email copy",
      },
    });
    window.localStorage.setItem(ANON_RUNS_STORAGE_KEY, JSON.stringify([savedRun]));

    render(<RetroGenerator />);

    fireEvent.click(screen.getByRole("button", { name: /742 Evergreen Terrace/i }));
    const emailCopyBtn = await screen.findByRole("button", { name: "Email Copy" });

    expect(() => fireEvent.click(emailCopyBtn)).not.toThrow();

    await waitFor(() => {
      expect(window.location.href).toMatch(/^mailto:\?subject=/);
    });
    expect(() => decodeURIComponent(window.location.href)).not.toThrow();
    expect(decodeURIComponent(window.location.href)).toContain("[Truncated for email link");
  });

  it("waits for usePlanTier to resolve for an existing Pro user before evaluating plg_pending_checkout and plg_pending_draft", async () => {
    // 1. Existing Pro user signs in with plg_pending_checkout while planLoading is initially true
    window.localStorage.setItem(
      PENDING_CHECKOUT_STORAGE_KEY,
      JSON.stringify({
        plan: "pro",
        interval: "month",
        expiresAt: Date.now() + 600_000,
      }),
    );

    mockUseAuth.mockReturnValue({
      user: { id: "pro-existing-1", email: "pro@example.com" },
      signIn: vi.fn(),
      signUp: vi.fn(),
      loading: false,
    });
    mockUsePlanTier.mockReturnValue({
      plan: "free",
      loading: true,
      isLoading: true,
      isProUser: false,
      isEliteUser: false,
    });

    const { rerender, unmount } = render(<RetroGenerator />);

    // Must not invoke create-checkout while plan is still loading
    expect(mockInvoke).not.toHaveBeenCalledWith("create-checkout", expect.anything());
    expect(window.localStorage.getItem(PENDING_CHECKOUT_STORAGE_KEY)).not.toBeNull();

    // usePlanTier resolves as existing Pro user -> consumes plg_pending_checkout WITHOUT duplicate checkout
    mockUsePlanTier.mockReturnValue({
      plan: "pro",
      loading: false,
      isLoading: false,
      isProUser: true,
      isEliteUser: false,
    });
    rerender(<RetroGenerator />);

    await waitFor(() => {
      expect(window.localStorage.getItem(PENDING_CHECKOUT_STORAGE_KEY)).toBeNull();
    });
    expect(mockInvoke).not.toHaveBeenCalledWith("create-checkout", expect.anything());

    unmount();
    vi.clearAllMocks();

    // 2. Existing Pro user with plg_pending_draft (autoStart: true) on a Pro-tier type waits for planLoading
    //    and then triggers receive-property directly instead of hitting a false free-limit paywall.
    window.localStorage.setItem(
      PENDING_DRAFT_STORAGE_KEY,
      JSON.stringify({
        query: "555 Estate Pkwy, Austin, TX",
        propertyType: "lux",
        autoStart: true,
        expiresAt: Date.now() + 600_000,
      }),
    );
    mockUsePlanTier.mockReturnValue({
      plan: "free",
      loading: true,
      isLoading: true,
      isProUser: false,
      isEliteUser: false,
    });
    mockInvoke.mockResolvedValue({
      data: { success: true, propertyId: "prop-pro-autostart-1" },
      error: null,
    });

    const { rerender: rerenderDraft } = render(<RetroGenerator />);
    expect(mockInvoke).not.toHaveBeenCalledWith("receive-property", expect.anything());

    mockUsePlanTier.mockReturnValue({
      plan: "pro",
      loading: false,
      isLoading: false,
      isProUser: true,
      isEliteUser: false,
    });
    rerenderDraft(<RetroGenerator />);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("receive-property", {
        body: {
          address: "555 Estate Pkwy, Austin, TX",
          propertyType: "lux",
          source: "generator",
        },
      });
    });
    expect(screen.queryByText("Pro-Tier Sample Used")).not.toBeInTheDocument();
  });
});
