import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

const mockUseAuth = vi.fn();
const mockUsePlanTier = vi.fn();
const mockInvoke = vi.fn();

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({
    options: opts,
    ...opts,
  }),
  Link: ({ children, to, ...rest }: { children: ReactNode; to: string }) => (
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

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      signInWithOAuth: vi.fn().mockResolvedValue({ error: null }),
      signInWithOtp: vi.fn().mockResolvedValue({ error: null }),
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    },
    functions: {
      invoke: (...args: unknown[]) => mockInvoke(...args),
    },
  },
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

const { Route } = await import("./pricing");
const Pricing = Route.options.component!;

describe("/pricing Route", () => {
  const originalLocation = window.location;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    Object.defineProperty(window, "location", {
      writable: true,
      value: {
        ...originalLocation,
        href: "http://localhost/pricing",
        origin: "http://localhost",
        pathname: "/pricing",
      },
    });
    mockUseAuth.mockReturnValue({
      user: null,
      loading: false,
      signIn: vi.fn().mockResolvedValue(null),
      signUp: vi.fn().mockResolvedValue({ error: null, isNewUser: true, needsConfirmation: false }),
    });
    mockUsePlanTier.mockReturnValue({
      plan: "free",
      loading: false,
      isLoading: false,
      isProUser: false,
      isEliteUser: false,
    });
    mockInvoke.mockResolvedValue({
      data: { url: "https://checkout.stripe.com/pay/cs_test_123" },
      error: null,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      writable: true,
      value: originalLocation,
    });
  });

  it("renders a 2-plan comparison (Pro & Elite) with no $0 Free Plan card and links to / free tryout", () => {
    render(<Pricing />);

    expect(screen.queryByText(/\$0/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Free Plan/i)).not.toBeInTheDocument();

    expect(screen.getByText("Pro Plan")).toBeInTheDocument();
    expect(screen.getByText("Elite Plan")).toBeInTheDocument();

    const tryFreeLink = screen.getByRole("link", { name: /Try Generator Free/i });
    expect(tryFreeLink).toHaveAttribute("href", "/");
    expect(screen.getByText(/No account or plan required to try PLG/i)).toBeInTheDocument();
    expect(screen.getAllByText(/5 monthly generations/i).length).toBeGreaterThanOrEqual(1);
  });

  it("renders expanded Research+ (Pro) and Vision+ (Elite) breakdowns", () => {
    render(<Pricing />);

    expect(screen.getByText("What Research+ (Pro) & Vision+ (Elite) Deliver")).toBeInTheDocument();
    expect(screen.getByText("Research+ (Included in Pro & Elite)")).toBeInTheDocument();
    expect(screen.getByText("Vision+ (Included in Elite)")).toBeInTheDocument();
    expect(screen.getByText(/Live Perplexity Dossier:/i)).toBeInTheDocument();
    expect(screen.getByText(/Automated Photo Analysis:/i)).toBeInTheDocument();
  });

  it("toggles monthly and annual pricing and passes interval to create-checkout", async () => {
    mockUseAuth.mockReturnValue({
      user: { id: "user-1", email: "agent@example.com" },
      loading: false,
      signIn: vi.fn(),
      signUp: vi.fn(),
    });

    render(<Pricing />);

    expect(screen.getByText("$49")).toBeInTheDocument();
    expect(screen.getByText("$99")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Annual \(Save 20%\)/i }));

    expect(screen.getByText("$39")).toBeInTheDocument();
    expect(screen.getByText("$79")).toBeInTheDocument();

    const trialButtons = screen.getAllByRole("button", { name: /Start 7-Day Free Trial/i });
    expect(trialButtons).toHaveLength(2);

    // Click Elite trial CTA
    fireEvent.click(trialButtons[1]);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("create-checkout", {
        body: { interval: "year", plan: "elite" },
      });
    });
    await waitFor(() => {
      expect(window.location.href).toBe("https://checkout.stripe.com/pay/cs_test_123");
    });
  });

  it("disables Pro CTA and labels it 'Included in Elite' when isEliteUser is true", () => {
    mockUseAuth.mockReturnValue({
      user: { id: "elite-1", email: "elite@example.com" },
      loading: false,
      signIn: vi.fn(),
      signUp: vi.fn(),
    });
    mockUsePlanTier.mockReturnValue({
      plan: "elite",
      loading: false,
      isLoading: false,
      isProUser: true,
      isEliteUser: true,
    });

    render(<Pricing />);

    const includedBtn = screen.getByRole("button", { name: "Included in Elite" });
    expect(includedBtn).toBeDisabled();

    const currentPlanBtn = screen.getByRole("button", { name: "Current Plan" });
    expect(currentPlanBtn).toBeDisabled();
  });

  it("opens AuthModal for unauthenticated trial click, persists plg_pending_checkout, and auto-continues into Stripe Checkout after auth", async () => {
    const { rerender } = render(<Pricing />);

    const trialButtons = screen.getAllByRole("button", { name: /Start 7-Day Free Trial/i });
    fireEvent.click(trialButtons[1]); // Elite trial while logged out

    expect(
      await screen.findByText(
        /Sign in or create an account to start your 7-day free Elite trial\./i,
      ),
    ).toBeInTheDocument();

    const storedRaw = window.localStorage.getItem("plg_pending_checkout");
    expect(storedRaw).toBeTruthy();
    const stored = JSON.parse(storedRaw!);
    expect(stored.plan).toBe("elite");
    expect(stored.interval).toBe("month");
    expect(typeof stored.expiresAt).toBe("number");
    expect(mockInvoke).not.toHaveBeenCalled();

    // Simulate auth completing
    mockUseAuth.mockReturnValue({
      user: { id: "new-user-99", email: "new@example.com" },
      loading: false,
      signIn: vi.fn(),
      signUp: vi.fn(),
    });

    rerender(<Pricing />);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("create-checkout", {
        body: { plan: "elite", interval: "month" },
      });
    });
    await waitFor(() => {
      expect(window.location.href).toBe("https://checkout.stripe.com/pay/cs_test_123");
    });
    expect(window.localStorage.getItem("plg_pending_checkout")).toBeNull();
  });
});
