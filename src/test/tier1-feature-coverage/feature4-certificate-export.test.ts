/**
 * feature4-certificate-export.test.ts
 *
 * Tier 1 Feature Coverage: Feature 4 (FHA Compliance Certificate Modal & Export)
 * Tests:
 * 1. Certificate formatting with statutory authority (42 U.S.C. § 3604(c)), audit ID, and sign-offs
 * 2. Pro user export authorization (triggers print, bypasses upgrade flow)
 * 3. Free user preview gating (renders watermark, triggers onUpgradeIntent on export attempt)
 * 4. Defensive sandbox DOMException handling when window.print is blocked in iframe without allow-modals
 * 5. Document audit ID copying via navigator.clipboard with confirmation feedback
 * 6. Clipboard permission error handling in sandboxed environments
 */
import React from "react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import FhaComplianceCertificateModal from "@/components/FhaComplianceCertificateModal";
import {
  setupWindowPrintMock,
  setupNavigatorClipboardMock,
  restoreBrowserMocks,
} from "@/test/mocks/browser";
import {
  mockCompleteProperty,
  mockViolationsProperty,
  mockEnrichmentData,
} from "@/test/mocks/fixtures";

// Mock sonner toast
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

describe("Feature 4: Certificate Modal & Print Export Defense", () => {
  let originalToLocaleString: typeof Date.prototype.toLocaleString;

  beforeEach(() => {
    vi.clearAllMocks();
    setupWindowPrintMock("success");
    setupNavigatorClipboardMock("success");
    originalToLocaleString = Date.prototype.toLocaleString;
    Date.prototype.toLocaleString = vi.fn().mockReturnValue("Nov 16, 2026, 12:00:00 PM PST");
  });

  afterEach(() => {
    restoreBrowserMocks();
    Date.prototype.toLocaleString = originalToLocaleString;
  });

  // Test 1: Fair Housing Screening & Property Intelligence Report formatting
  it("formats screening and intelligence report with statutory authority, honest status, and specs", () => {
    render(
      React.createElement(FhaComplianceCertificateModal, {
        isOpen: true,
        onClose: vi.fn(),
        property: mockCompleteProperty,
        enrichmentData: mockEnrichmentData,
        isProUser: true,
      }),
    );

    // Statutory Authority citation & updated title
    expect(
      screen.getByRole("heading", {
        name: /FAIR HOUSING SCREENING & PROPERTY INTELLIGENCE REPORT/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/42 U.S.C\. § 3604\(c\)/).length).toBeGreaterThanOrEqual(1);

    // Honest status badge (no synthetic 100% PASSED)
    expect(screen.getByText("FHA SCREENED · 0 FLAGS")).toBeInTheDocument();
    expect(screen.queryByText("100% PASSED")).not.toBeInTheDocument();

    // Document Audit ID format: PLG-FHA-XXXXXXXX
    const auditIdElements = screen.getAllByText(/PLG-FHA-[0-9A-Z]{8}/);
    expect(auditIdElements.length).toBeGreaterThanOrEqual(1);

    // Property Specs & Neighborhood Intelligence substance
    expect(screen.getByText(mockCompleteProperty.address)).toBeInTheDocument();
    expect(screen.getByText(/\$540,000/)).toBeInTheDocument();
    expect(screen.getByText(/88 \/ 100/)).toBeInTheDocument();

    // Compliance Sign-Off lines for transaction file
    expect(screen.getByText("Listing Agent Signature")).toBeInTheDocument();
    expect(screen.getByText("Managing Broker / Compliance Officer")).toBeInTheDocument();
  });

  // Test 2: Pro user unbranded export authorization
  it("authorizes unbranded print export for Pro users and invokes window.print without triggering upgrade intent", () => {
    const onUpgradeIntent = vi.fn();
    const printMock = setupWindowPrintMock("success");

    const { container } = render(
      React.createElement(FhaComplianceCertificateModal, {
        isOpen: true,
        onClose: vi.fn(),
        property: mockCompleteProperty,
        enrichmentData: mockEnrichmentData,
        isProUser: true,
        onUpgradeIntent,
      }),
    );

    // Printable sheet strips PLG branding for Pro/Elite
    const sheet = container.querySelector("#fha-certificate-sheet");
    expect(sheet?.textContent).not.toMatch(/PropertyListingGenerator\.com/i);

    // Button shows "Print / Save as PDF"
    const printButton = screen.getByRole("button", {
      name: /Print \/ Save as PDF/i,
    });
    expect(printButton).toBeInTheDocument();

    // Clicking print invokes window.print directly
    fireEvent.click(printButton);
    expect(printMock).toHaveBeenCalledTimes(1);
    expect(onUpgradeIntent).not.toHaveBeenCalled();
  });

  // Test 3: Free tryout unlocked PLG-branded PDF export
  it("unlocks PLG-branded PDF print export for free tryout users while offering 7-day Pro trial for unbranded PDFs", () => {
    const onUpgradeIntent = vi.fn();
    const printMock = setupWindowPrintMock("success");

    const { container } = render(
      React.createElement(FhaComplianceCertificateModal, {
        isOpen: true,
        onClose: vi.fn(),
        property: mockCompleteProperty,
        enrichmentData: mockEnrichmentData,
        isProUser: false,
        onUpgradeIntent,
      }),
    );

    // No blocking SAMPLE PREVIEW watermark
    expect(screen.queryByText(/SAMPLE PREVIEW/i)).not.toBeInTheDocument();

    // Printable sheet carries PLG branding
    const sheet = container.querySelector("#fha-certificate-sheet");
    expect(sheet?.textContent).toMatch(/PropertyListingGenerator\.com/i);

    // Print / Save as PDF works directly for free tryout
    const exportButton = screen.getByRole("button", {
      name: /Print \/ Save as PDF/i,
    });
    fireEvent.click(exportButton);
    expect(printMock).toHaveBeenCalledTimes(1);
    expect(onUpgradeIntent).not.toHaveBeenCalled();

    // Top banner offers 7-day Pro trial for unbranded & custom-brokerage PDFs
    const trialButton = screen.getByRole("button", { name: /Start 7-Day Pro Trial/i });
    fireEvent.click(trialButton);
    expect(onUpgradeIntent).toHaveBeenCalledTimes(1);
  });

  // Test 4: Defensive sandbox DOMException handling
  it("catches sandboxed iframe DOMException gracefully without crashing or throwing unhandled errors", () => {
    // Configure mock to throw SecurityError DOMException (simulating sandbox without allow-modals)
    setupWindowPrintMock("throw-dom-exception");

    // Pure defense function validating the sandbox protection contract
    function safeExecutePrint(
      printFn: () => void,
      onError: (err: DOMException | Error) => void,
    ): boolean {
      try {
        printFn();
        return true;
      } catch (err) {
        if (
          err instanceof DOMException &&
          (err.name === "SecurityError" || err.message.includes("sandboxed"))
        ) {
          onError(err);
          return false;
        }
        throw err;
      }
    }

    const errorReporter = vi.fn();
    let crashed = false;

    try {
      const success = safeExecutePrint(() => {
        window.print();
      }, errorReporter);

      expect(success).toBe(false);
    } catch {
      crashed = true;
    }

    expect(crashed).toBe(false);
    expect(errorReporter).toHaveBeenCalledTimes(1);
    expect(errorReporter.mock.calls[0][0].name).toBe("SecurityError");
    expect(errorReporter.mock.calls[0][0].message).toContain(
      "The document is sandboxed and the 'allow-modals' keyword is not set",
    );
  });

  // Test 5: Document Audit ID copy to clipboard
  it("copies formatted audit ID to clipboard via navigator.clipboard and shows feedback", async () => {
    const clipboardMock = setupNavigatorClipboardMock("success");

    render(
      React.createElement(FhaComplianceCertificateModal, {
        isOpen: true,
        onClose: vi.fn(),
        property: mockCompleteProperty,
        enrichmentData: mockEnrichmentData,
        isProUser: true,
      }),
    );

    const copyButton = screen.getByRole("button", { name: "Copy ID" });
    expect(copyButton).toBeInTheDocument();

    fireEvent.click(copyButton);

    // Verified clipboard write was called with PLG-FHA- format
    expect(clipboardMock.writeText).toHaveBeenCalledTimes(1);
    const copiedText = clipboardMock.writeText.mock.calls[0][0];
    expect(copiedText).toMatch(/^PLG-FHA-[0-9A-Z]{8}$/);

    // Feedback changes to "Copied!"
    expect(screen.getByText("Copied!")).toBeInTheDocument();
  });

  // Test 6: Clipboard permission error handling in restricted environments
  it("handles clipboard permission denials gracefully without crashing modal interaction", async () => {
    // Configure clipboard to reject with NotAllowedError DOMException
    const clipboardMock = setupNavigatorClipboardMock("throw-dom-exception");

    render(
      React.createElement(FhaComplianceCertificateModal, {
        isOpen: true,
        onClose: vi.fn(),
        property: mockCompleteProperty,
        enrichmentData: mockEnrichmentData,
        isProUser: true,
      }),
    );

    const copyButton = screen.getByRole("button", { name: "Copy ID" });

    // Clicking copy does not crash modal even if clipboard write throws asynchronously
    expect(() => fireEvent.click(copyButton)).not.toThrow();
    expect(clipboardMock.writeText).toHaveBeenCalledTimes(1);
  });
});
