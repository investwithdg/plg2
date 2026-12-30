import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mockSignInWithOAuth = vi.fn();
const mockSignInWithOtp = vi.fn();
const mockGetSession = vi.fn();
const mockInvoke = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      signInWithOAuth: (...args: unknown[]) => mockSignInWithOAuth(...args),
      signInWithOtp: (...args: unknown[]) => mockSignInWithOtp(...args),
      getSession: (...args: unknown[]) => mockGetSession(...args),
    },
    functions: {
      invoke: (...args: unknown[]) => mockInvoke(...args),
    },
  },
}));

vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "");
vi.resetModules();
const { default: AuthModal } = await import("./AuthModal");

describe("AuthModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSignInWithOAuth.mockResolvedValue({ error: null });
    mockSignInWithOtp.mockResolvedValue({ error: null });
    mockGetSession.mockResolvedValue({ data: { session: null } });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("renders Google OAuth button immediately clickable with no silent consent checkbox trap", async () => {
    render(<AuthModal onClose={vi.fn()} onAuth={vi.fn().mockResolvedValue(null)} />);

    const googleBtn = screen.getByRole("button", { name: /Continue with Google/i });
    expect(googleBtn).toBeEnabled();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

    fireEvent.click(googleBtn);

    await waitFor(() => {
      expect(mockSignInWithOAuth).toHaveBeenCalledWith({
        provider: "google",
        options: { redirectTo: window.location.origin + window.location.pathname },
      });
    });
  });

  it("renders clickable /terms and /privacy links with listing data and AI model disclosure", () => {
    render(<AuthModal onClose={vi.fn()} onAuth={vi.fn().mockResolvedValue(null)} />);

    const termsLink = screen.getByRole("link", { name: /Terms of Service/i });
    const privacyLink = screen.getByRole("link", { name: /Privacy Policy/i });

    expect(termsLink).toHaveAttribute("href", "/terms");
    expect(termsLink).toHaveAttribute("target", "_blank");
    expect(privacyLink).toHaveAttribute("href", "/privacy");
    expect(privacyLink).toHaveAttribute("target", "_blank");
    expect(
      screen.getByText(/use of submitted listing data to deliver and improve our AI models/i),
    ).toBeInTheDocument();
  });

  it("supports passwordless Magic Link tab and calls signInWithOtp", async () => {
    render(<AuthModal onClose={vi.fn()} onAuth={vi.fn().mockResolvedValue(null)} />);

    fireEvent.click(screen.getByRole("tab", { name: "Magic Link" }));

    expect(screen.queryByLabelText(/Password:/i)).not.toBeInTheDocument();
    const sendBtn = screen.getByRole("button", { name: "Send Magic Link" });
    expect(sendBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Email:/i), {
      target: { value: "  agent@brokerage.com  " },
    });
    expect(sendBtn).toBeEnabled();

    fireEvent.click(sendBtn);

    await waitFor(() => {
      expect(mockSignInWithOtp).toHaveBeenCalledWith({
        email: "agent@brokerage.com",
        options: { emailRedirectTo: window.location.origin + window.location.pathname },
      });
    });

    expect(
      await screen.findByText(/Check your inbox — click the 1-click sign-in link to continue\./i),
    ).toBeInTheDocument();
  });

  it("surfaces error when Magic Link fails", async () => {
    mockSignInWithOtp.mockResolvedValue({ error: { message: "Rate limit exceeded" } });
    render(<AuthModal onClose={vi.fn()} onAuth={vi.fn().mockResolvedValue(null)} />);

    fireEvent.click(screen.getByRole("tab", { name: "Magic Link" }));
    fireEvent.change(screen.getByLabelText(/Email:/i), {
      target: { value: "agent@brokerage.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send Magic Link" }));

    expect(await screen.findByText("Rate limit exceeded")).toBeInTheDocument();
  });

  it("shows email-confirmation message on signup when session is null instead of closing silently", async () => {
    const onClose = vi.fn();
    const onAuth = vi.fn().mockResolvedValue(null);
    mockGetSession.mockResolvedValue({ data: { session: null } });

    render(<AuthModal onClose={onClose} onAuth={onAuth} initialMode="signup" />);

    fireEvent.change(screen.getByLabelText(/Email:/i), {
      target: { value: "newagent@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/Password:/i), {
      target: { value: "secret123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign Up" }));

    await waitFor(() => {
      expect(onAuth).toHaveBeenCalledWith("newagent@example.com", "secret123", "signup");
    });

    expect(
      await screen.findByText(/Check your email to confirm your account before signing in\./i),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes modal immediately on signup when an active session is returned", async () => {
    const onClose = vi.fn();
    const onAuth = vi.fn().mockResolvedValue(null);
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "tok", user: { id: "u1" } } },
    });

    render(<AuthModal onClose={onClose} onAuth={onAuth} initialMode="signup" />);

    fireEvent.change(screen.getByLabelText(/Email:/i), {
      target: { value: "instant@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/Password:/i), {
      target: { value: "secret123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign Up" }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("resets and remounts Turnstile on Sign Up when verify-turnstile fails so user is not trapped", async () => {
    vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "1x00000000000000000000AA");
    vi.resetModules();

    let renderCount = 0;
    const removeMock = vi.fn();
    window.turnstile = {
      render: vi.fn((_el, opts) => {
        renderCount += 1;
        const token = renderCount === 1 ? "tok-fail" : "tok-pass";
        setTimeout(() => opts.callback?.(token), 0);
        return `auth-widget-${renderCount}`;
      }),
      reset: vi.fn(),
      remove: removeMock,
    };

    mockInvoke
      .mockResolvedValueOnce({ data: { success: false }, error: null })
      .mockResolvedValueOnce({ data: { success: true }, error: null });

    const { default: TurnstileAuthModal } = await import("./AuthModal");
    const onClose = vi.fn();
    const onAuth = vi.fn().mockResolvedValue(null);
    mockGetSession.mockResolvedValue({ data: { session: null } });

    render(<TurnstileAuthModal onClose={onClose} onAuth={onAuth} initialMode="signup" />);

    fireEvent.change(screen.getByLabelText(/Email:/i), {
      target: { value: "agent@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/Password:/i), {
      target: { value: "secret123" },
    });

    const signUpBtn = screen.getByRole("button", { name: "Sign Up" });
    await waitFor(() => expect(signUpBtn).toBeEnabled());

    // 1st attempt fails verify-turnstile -> widget remounts and issues tok-pass
    fireEvent.click(signUpBtn);

    expect(await screen.findByText("Security check failed. Please try again.")).toBeInTheDocument();
    expect(mockInvoke).toHaveBeenCalledWith("verify-turnstile", {
      body: { token: "tok-fail" },
    });
    expect(onAuth).not.toHaveBeenCalled();

    await waitFor(() => expect(renderCount).toBe(2));
    expect(removeMock).toHaveBeenCalledWith("auth-widget-1");
    await waitFor(() => expect(signUpBtn).toBeEnabled());

    // 2nd attempt succeeds with fresh token
    fireEvent.click(signUpBtn);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("verify-turnstile", {
        body: { token: "tok-pass" },
      });
    });
    await waitFor(() => {
      expect(onAuth).toHaveBeenCalledWith("agent@example.com", "secret123", "signup");
    });

    delete window.turnstile;
  });
});
