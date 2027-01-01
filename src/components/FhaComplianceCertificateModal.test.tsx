import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import FhaComplianceCertificateModal from "@/components/FhaComplianceCertificateModal";
import {
  mockCompleteProperty,
  mockViolationsProperty,
  mockEnrichmentData,
} from "@/test/mocks/fixtures";
import { setupWindowPrintMock, setupNavigatorClipboardMock } from "@/test/mocks/browser";
import { toast as sonnerToast } from "sonner";

// Mock sonner toast
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

describe("FhaComplianceCertificateModal Component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupWindowPrintMock("success");
    setupNavigatorClipboardMock("success");
  });

  describe("Pro & Elite Unbranded / Custom-Branded Print Export", () => {
    it("allows Pro users to trigger window.print directly without hitting onUpgradeIntent and strips PLG branding", () => {
      const printMock = setupWindowPrintMock("success");
      const onUpgradeIntent = vi.fn();

      const { container } = render(
        <FhaComplianceCertificateModal
          isOpen={true}
          onClose={vi.fn()}
          property={mockCompleteProperty}
          enrichmentData={mockEnrichmentData}
          isProUser={true}
          onUpgradeIntent={onUpgradeIntent}
        />,
      );

      // Button states "Print / Save as PDF"
      const printBtn = screen.getByRole("button", {
        name: /Print \/ Save as PDF/i,
      });
      expect(printBtn).toBeInTheDocument();

      // Click print
      fireEvent.click(printBtn);

      // window.print executed, onUpgradeIntent NOT called
      expect(printMock).toHaveBeenCalledTimes(1);
      expect(onUpgradeIntent).not.toHaveBeenCalled();

      // Printable sheet is unbranded (no PropertyListingGenerator.com branding or promo footer)
      const sheet = container.querySelector("#fha-certificate-sheet");
      expect(sheet).not.toBeNull();
      expect(sheet!.textContent).not.toMatch(/PropertyListingGenerator\.com/i);
      expect(screen.queryByText(/FREE PDF EXPORT UNLOCKED/i)).not.toBeInTheDocument();
    });

    it("supports custom brokerage and agent branding inputs on Pro/Elite certificates", () => {
      const { container } = render(
        <FhaComplianceCertificateModal
          isOpen={true}
          onClose={vi.fn()}
          property={mockCompleteProperty}
          enrichmentData={mockEnrichmentData}
          isProUser={true}
        />,
      );

      const brokerageInput = screen.getByLabelText(/Brokerage \/ Office Name/i);
      const agentInput = screen.getByLabelText(/Agent Name/i);

      fireEvent.change(brokerageInput, { target: { value: "Summit Realty Partners" } });
      fireEvent.change(agentInput, { target: { value: "Jordan Reyes" } });

      const sheet = container.querySelector("#fha-certificate-sheet");
      expect(sheet).toHaveTextContent("Summit Realty Partners");
      expect(sheet).toHaveTextContent("Prepared by: Jordan Reyes");
    });
  });

  describe("Free Tryout Unlocked PLG-Branded PDF Export", () => {
    it("unlocks Print / Save as PDF for free tryout (!isProUser) with PLG branding and 7-day Pro trial pitch", () => {
      const printMock = setupWindowPrintMock("success");
      const onUpgradeIntent = vi.fn();

      const { container } = render(
        <FhaComplianceCertificateModal
          isOpen={true}
          onClose={vi.fn()}
          property={mockCompleteProperty}
          enrichmentData={mockEnrichmentData}
          isProUser={false}
          onUpgradeIntent={onUpgradeIntent}
        />,
      );

      // No blocking SAMPLE PREVIEW watermark
      expect(screen.queryByText(/SAMPLE PREVIEW/i)).not.toBeInTheDocument();

      // PLG branding is present on printable sheet
      const sheet = container.querySelector("#fha-certificate-sheet");
      expect(sheet).not.toBeNull();
      expect(sheet!.textContent).toMatch(/PropertyListingGenerator\.com/i);
      expect(
        screen.getByText(/Generated free at PropertyListingGenerator\.com/i),
      ).toBeInTheDocument();

      // Print / Save as PDF is unlocked and invokes window.print directly
      const printBtn = screen.getByRole("button", {
        name: /Print \/ Save as PDF/i,
      });
      fireEvent.click(printBtn);
      expect(printMock).toHaveBeenCalledTimes(1);
      expect(onUpgradeIntent).not.toHaveBeenCalled();

      // Non-printable banner pitches 7-day Pro trial for unbranded / custom-brokerage PDFs
      const trialBtn = screen.getByRole("button", { name: /Start 7-Day Pro Trial/i });
      fireEvent.click(trialBtn);
      expect(onUpgradeIntent).toHaveBeenCalledTimes(1);
    });
  });

  describe("Defensive Sandbox Exception Handling", () => {
    it("catches DOMException from window.print and displays Sonner toast error without throwing", () => {
      // Simulate iframe sandbox print restriction throwing DOMException (SecurityError)
      setupWindowPrintMock("throw-dom-exception");
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      render(
        <FhaComplianceCertificateModal
          isOpen={true}
          onClose={vi.fn()}
          property={mockCompleteProperty}
          enrichmentData={mockEnrichmentData}
          isProUser={true}
        />,
      );

      const printBtn = screen.getByRole("button", {
        name: /Print \/ Save as PDF/i,
      });

      // Clicking must not throw an uncaught exception
      expect(() => {
        fireEvent.click(printBtn);
      }).not.toThrow();

      // Sonner toast error must be triggered with guidance
      expect(sonnerToast.error).toHaveBeenCalledWith(
        "Direct printing blocked by browser sandbox",
        expect.objectContaining({
          description:
            "Please open this page directly in a new tab or use your browser's Print command.",
        }),
      );

      consoleErrorSpy.mockRestore();
    });
  });

  describe("Audit ID Clipboard Copying", () => {
    it("copies Report Audit ID to clipboard and displays confirmation toast", () => {
      const clipboardMock = setupNavigatorClipboardMock("success");

      render(
        <FhaComplianceCertificateModal
          isOpen={true}
          onClose={vi.fn()}
          property={mockViolationsProperty}
          enrichmentData={mockEnrichmentData}
          isProUser={true}
        />,
      );

      const copyBtn = screen.getByRole("button", { name: /Copy ID/i });
      fireEvent.click(copyBtn);

      expect(clipboardMock.writeText).toHaveBeenCalledWith(expect.stringMatching(/^PLG-FHA-/));
      expect(sonnerToast.success).toHaveBeenCalledWith(
        "Report ID Copied!",
        expect.objectContaining({
          description: expect.stringMatching(/copied for your transaction file/),
        }),
      );
    });
  });

  describe("Zero Fluff Placeholders & Static Print Flow", () => {
    it("never renders synthetic 100% passed or boilerplate fallback strings when data is sparse", () => {
      const sparseProp = {
        ...mockCompleteProperty,
        beds: null,
        baths: null,
        sqft: null,
        price: null,
        listing_agent: null,
        listing_office: null,
        existing_listing_raw: null,
        fha_compliance_score: null,
        fha_categories: null,
      };
      const { container } = render(
        <FhaComplianceCertificateModal
          isOpen={true}
          onClose={vi.fn()}
          property={sparseProp}
          enrichmentData={{}}
          isProUser={true}
        />,
      );

      expect(screen.queryByText(/100% PASSED/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Indexed \(Standard\)/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/General District Indexed/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Verified Listing/i)).not.toBeInTheDocument();

      // Uses static print flow (never position: fixed on #fha-certificate-sheet)
      const styleTag = container.querySelector("style")?.textContent ?? "";
      expect(styleTag).toContain("position: static !important");
      expect(styleTag).not.toContain("position: fixed");
    });
  });
});
