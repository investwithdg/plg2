import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import RetroGenerator from "./RetroGenerator";

const mockUseAuth = vi.fn();
const mockUsePlanTier = vi.fn();
const mockInvoke = vi.fn();
let mockTotalCount = 0;
let mockProTierCount = 0;

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, ...rest }: { children: React.ReactNode; to: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock("@/hooks/usePlanTier", () => ({
  usePlanTier: (user: unknown) => mockUsePlanTier(user),
}));

vi.mock("@/hooks/usePropertyPolling", () => ({
  usePropertyPolling: () => ({
    status: null,
    enrichmentStep: null,
    property: null,
    copies: [],
    enrichmentData: null,
    error: null,
    stopPolling: vi.fn(),
  }),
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

describe("RetroGenerator Freemium (signed-in 5/mo + 1 Pro-tier) & 7-day Pro trial", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    mockTotalCount = 0;
    mockProTierCount = 0;
  });

  it("prompts free account sign-up (no card) instead of calling receive-property when a visitor clicks generate", async () => {
    mockUseAuth.mockReturnValue({ user: null, signIn: vi.fn(), signUp: vi.fn(), loading: false });
    mockUsePlanTier.mockReturnValue({
      plan: "free",
      loading: false,
      isLoading: false,
      isProUser: false,
      isEliteUser: false,
    });

    render(<RetroGenerator />);

    expect(screen.getByText(/5 free\/mo with free account \(no card\)/i)).toBeInTheDocument();
    const input = screen.getByPlaceholderText(/123 main st/i);
    fireEvent.change(input, { target: { value: "123 Main St, Austin, TX" } });
    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    expect(
      await screen.findByText(/Create a free account \(no card required\)/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign Up" })).toBeInTheDocument();
    expect(mockInvoke).not.toHaveBeenCalledWith("receive-property", expect.anything());
  });

  it("allows signed-in free users within 5/mo quota to generate SFR listings", async () => {
    mockTotalCount = 2;
    mockProTierCount = 0;
    mockUseAuth.mockReturnValue({
      user: { id: "free-user-1", email: "free@example.com" },
      signIn: vi.fn(),
      signUp: vi.fn(),
      loading: false,
    });
    mockUsePlanTier.mockReturnValue({
      plan: "free",
      loading: false,
      isLoading: false,
      isProUser: false,
      isEliteUser: false,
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

  it("opens 7-day Pro trial modal when signed-in free user reaches 5/5 monthly cap and triggers checkout", async () => {
    mockTotalCount = 5;
    mockProTierCount = 0;
    mockUseAuth.mockReturnValue({
      user: { id: "free-user-2", email: "capped@example.com" },
      signIn: vi.fn(),
      signUp: vi.fn(),
      loading: false,
    });
    mockUsePlanTier.mockReturnValue({
      plan: "free",
      loading: false,
      isLoading: false,
      isProUser: false,
      isEliteUser: false,
    });
    mockInvoke.mockResolvedValue({
      data: { url: "https://checkout.stripe.com/test" },
      error: null,
    });

    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      writable: true,
      value: { ...originalLocation, href: "http://localhost/" },
    });

    render(<RetroGenerator />);

    await screen.findByText(/0 of 5 free left this month/i);

    const input = screen.getByPlaceholderText(/123 main st/i);
    fireEvent.change(input, { target: { value: "456 Oak Ave, Dallas, TX" } });
    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    expect(await screen.findByText("Monthly Free Generations Used")).toBeInTheDocument();
    expect(mockInvoke).not.toHaveBeenCalledWith("receive-property", expect.anything());

    const startTrialBtn = screen.getByRole("button", {
      name: /Start 7-Day Free Trial \(\$49\/mo after\)/i,
    });
    fireEvent.click(startTrialBtn);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("create-checkout", {
        body: { interval: "month" },
      });
    });

    Object.defineProperty(window, "location", {
      writable: true,
      value: originalLocation,
    });
  });

  it("opens Pro-tier sample limit modal when free user already used 1 Pro-tier sample", async () => {
    mockTotalCount = 1;
    mockProTierCount = 1;
    mockUseAuth.mockReturnValue({
      user: { id: "free-user-3", email: "sample@example.com" },
      signIn: vi.fn(),
      signUp: vi.fn(),
      loading: false,
    });
    mockUsePlanTier.mockReturnValue({
      plan: "free",
      loading: false,
      isLoading: false,
      isProUser: false,
      isEliteUser: false,
    });

    render(<RetroGenerator />);

    await screen.findByText(/4 of 5 free left this month/i);

    fireEvent.click(screen.getByRole("button", { name: /^LUX\b/i }));
    const input = screen.getByPlaceholderText(/123 main st/i);
    fireEvent.change(input, { target: { value: "999 Estate Way, Austin, TX" } });
    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    expect(await screen.findByText("Pro-Tier Sample Used")).toBeInTheDocument();
    expect(mockInvoke).not.toHaveBeenCalledWith("receive-property", expect.anything());
  });

  it("invokes receive-property directly for active/trialing Pro users", async () => {
    mockUseAuth.mockReturnValue({
      user: { id: "pro-user-1", email: "pro@example.com" },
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
    mockInvoke.mockResolvedValue({ data: { success: true, propertyId: "prop-1" }, error: null });

    render(<RetroGenerator />);

    const input = screen.getByPlaceholderText(/123 main st/i);
    fireEvent.change(input, { target: { value: "789 Pine Rd, Austin, TX" } });
    fireEvent.click(screen.getByRole("button", { name: "generate" }));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("receive-property", {
        body: {
          address: "789 Pine Rd, Austin, TX",
          propertyType: "sfr",
          source: "generator",
        },
      });
    });
  });
});
