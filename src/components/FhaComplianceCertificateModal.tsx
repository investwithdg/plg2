import { useRef, useState } from "react";
import { RetroButton, RetroInput, RetroWindow } from "@/components/retro";
import type {
  EnrichmentData,
  FhaCategories,
  KeySource,
  PlaceEntryOrLegacyString,
  PropertyWithCopies,
} from "@/hooks/usePropertyPolling";
import { deriveFhaAuditBadges } from "@/lib/fhaReport";
import { toast as sonnerToast } from "sonner";

interface FhaComplianceCertificateModalProps {
  isOpen: boolean;
  onClose: () => void;
  property: PropertyWithCopies | null;
  enrichmentData: EnrichmentData | null;
  isProUser: boolean;
  brandSignature?: string | null;
  onUpgradeIntent?: () => void;
}

function formatCurrency(val: number | null | undefined): string {
  if (val == null || isNaN(Number(val))) return "Not listed";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(Number(val));
}

function placeText(item: PlaceEntryOrLegacyString): string {
  if (typeof item === "string") return item;
  const parts = [item.name || "Unnamed"];
  const meta = [item.type, item.distance].filter(Boolean).join(" · ");
  if (meta) parts.push(`(${meta})`);
  return parts.join(" ");
}

function domainFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export default function FhaComplianceCertificateModal({
  isOpen,
  onClose,
  property,
  enrichmentData,
  isProUser,
  brandSignature,
  onUpgradeIntent,
}: FhaComplianceCertificateModalProps) {
  const printAreaRef = useRef<HTMLDivElement>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [brokerageName, setBrokerageName] = useState(() => brandSignature?.trim() || "");
  const [agentName, setAgentName] = useState(() => property?.listing_agent || "");

  if (!isOpen) return null;

  let auditDate = "Timestamp unavailable";
  try {
    const rawDate = property?.created_at ? new Date(property.created_at) : new Date();
    const d = !isNaN(rawDate.getTime()) ? rawDate : new Date();
    auditDate = d.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      timeZoneName: "short",
    });
  } catch {
    try {
      auditDate = new Date().toLocaleString("en-US");
    } catch {
      auditDate = new Date().toISOString();
    }
  }

  const auditId = property?.id
    ? `PLG-FHA-${property.id.replace(/-/g, "").slice(0, 8).toUpperCase()}`
    : `PLG-FHA-${Math.random().toString(36).substring(2, 10).toUpperCase()}`;

  let fhaCategories: FhaCategories = {};
  try {
    if (property?.fha_categories) {
      fhaCategories =
        typeof property.fha_categories === "string"
          ? JSON.parse(property.fha_categories)
          : (property.fha_categories as FhaCategories);
    }
  } catch {
    fhaCategories = {};
  }

  const { copyBadge, sourceBadge, rubricReport, violations } = deriveFhaAuditBadges(property);
  const hasViolations = violations.length > 0;

  const handlePrint = () => {
    try {
      window.print();
    } catch (err) {
      console.error("Certificate print failed:", err);
      sonnerToast.error("Direct printing blocked by browser sandbox", {
        description:
          "Please open this page directly in a new tab or use your browser's Print command.",
      });
    }
  };

  const handleCopyAuditId = () => {
    try {
      const writeResult = navigator.clipboard?.writeText?.(auditId);
      if (writeResult && typeof (writeResult as Promise<void>).catch === "function") {
        (writeResult as Promise<void>).catch(() => {});
      }
    } catch {
      /* ignore clipboard errors */
    }
    setCopiedId(true);
    sonnerToast.success("Report ID Copied!", {
      description: `${auditId} copied for your transaction file.`,
    });
    setTimeout(() => setCopiedId(false), 2000);
  };

  const address = property?.address || "Property address not specified";
  const propertyType = (property?.property_type || "SFR").toUpperCase();

  const specs =
    [
      property?.beds != null ? `${property.beds} BD` : null,
      property?.baths != null ? `${property.baths} BA` : null,
      property?.sqft != null && !isNaN(Number(property.sqft))
        ? `${Number(property.sqft).toLocaleString()} SQFT`
        : null,
      property?.year_built != null ? `Built ${property.year_built}` : null,
    ]
      .filter(Boolean)
      .join(" • ") || "No structured property specs returned";

  const trimmedBrokerage = brokerageName.trim();
  const trimmedAgent = agentName.trim();
  const extractedRepresentation = [property?.listing_agent, property?.listing_office]
    .filter(Boolean)
    .join(" · ");
  const brokerageDisplay = isProUser
    ? [trimmedBrokerage, trimmedAgent].filter(Boolean).join(" • ") ||
      extractedRepresentation ||
      "Not specified"
    : extractedRepresentation || "Not listed in public record";

  const listingHistory = Array.isArray(property?.listing_history)
    ? property.listing_history.filter((ev) => ev && typeof ev.event === "string")
    : [];

  const schools = Array.isArray(enrichmentData?.schools) ? enrichmentData.schools : [];
  const amenities = Array.isArray(enrichmentData?.nearby_amenities)
    ? enrichmentData.nearby_amenities
    : [];
  const transit = Array.isArray(enrichmentData?.transit_options)
    ? enrichmentData.transit_options
    : [];

  const citations = [
    ...(Array.isArray(property?.source_citations)
      ? property.source_citations.map((c) => ({ name: c.name || domainFromUrl(c.url), url: c.url }))
      : []),
    ...(Array.isArray(enrichmentData?.key_sources)
      ? (enrichmentData.key_sources as KeySource[])
          .filter((s) => typeof s?.url === "string")
          .map((s) => ({ name: s.name || domainFromUrl(s.url!), url: s.url! }))
      : []),
  ];

  const dedupedCitations = citations.filter(
    (c, idx, arr) => arr.findIndex((other) => other.url === c.url) === idx,
  );

  const modalContent = (
    <div className="fha-print-portal fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto print:overflow-visible print:bg-white print:p-0 print:block">
      {/* Isolate ONLY #fha-certificate-sheet in normal document flow during print so multi-page reports never duplicate page 1 */}
      <style>{`
        @media print {
          @page {
            margin: 0.45in;
          }
          html, body {
            height: auto !important;
            overflow: visible !important;
            background: white !important;
          }
          body *:not(:has(#fha-certificate-sheet)):not(#fha-certificate-sheet):not(#fha-certificate-sheet *) {
            display: none !important;
          }
          .fha-print-portal,
          .fha-print-portal .win95-window {
            position: static !important;
            inset: auto !important;
            display: block !important;
            width: 100% !important;
            max-width: none !important;
            margin: 0 !important;
            padding: 0 !important;
            border: none !important;
            box-shadow: none !important;
            background: white !important;
            overflow: visible !important;
          }
          .fha-print-portal .win95-titlebar,
          .fha-print-portal .print\\:hidden {
            display: none !important;
          }
          #fha-certificate-sheet {
            position: static !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 16px !important;
            background: white !important;
            color: black !important;
            border: 1.5px solid black !important;
            box-shadow: none !important;
          }
        }
      `}</style>

      <div className="w-full max-w-3xl my-auto print:max-w-none print:w-full print:m-0">
        <RetroWindow
          title="Fair Housing Screening & Property Intelligence Report"
          className="w-full print:border-none print:shadow-none print:bg-white"
          onClose={onClose}
        >
          {/* Free Tryout Strip pitching 7-day Pro trial for unbranded / custom-branded PDFs */}
          {!isProUser && (
            <div className="win95-raised bg-[#ffffd0] border border-amber-600 p-2.5 mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
              <div className="text-win95-11 text-amber-950">
                <span className="font-bold">FREE PDF EXPORT UNLOCKED:</span> Print or save this
                PLG-branded report now. Start your{" "}
                <span className="font-bold">7-day free Pro trial</span> for unbranded &amp;
                custom-brokerage PDFs.
              </div>
              {onUpgradeIntent && (
                <RetroButton
                  variant="primary"
                  onClick={onUpgradeIntent}
                  className="shrink-0 bg-[#800000] text-white"
                >
                  Start 7-Day Pro Trial
                </RetroButton>
              )}
            </div>
          )}

          {/* Custom Brokerage / Agent Branding Controls for Pro & Elite (hidden on print) */}
          {isProUser && (
            <div className="win95-raised bg-slate-100 border border-slate-400 p-2.5 mb-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 print:hidden">
              <div>
                <label
                  htmlFor="cert-brokerage-input"
                  className="text-[10px] font-bold uppercase text-slate-700 block mb-1"
                >
                  Brokerage / Office Name (PDF Header)
                </label>
                <RetroInput
                  id="cert-brokerage-input"
                  value={brokerageName}
                  onChange={(e) => setBrokerageName(e.target.value)}
                  placeholder="Optional brokerage or office name"
                  className="w-full bg-white text-black"
                />
              </div>
              <div>
                <label
                  htmlFor="cert-agent-input"
                  className="text-[10px] font-bold uppercase text-slate-700 block mb-1"
                >
                  Agent Name (PDF Header)
                </label>
                <RetroInput
                  id="cert-agent-input"
                  value={agentName}
                  onChange={(e) => setAgentName(e.target.value)}
                  placeholder="Optional listing agent name"
                  className="w-full bg-white text-black"
                />
              </div>
            </div>
          )}

          {/* Action buttons (hidden on print) */}
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-2 border-b border-[var(--win95-gray-dark)] print:hidden">
            <div className="flex items-center gap-2 text-win95-11 text-muted-foreground">
              <span>Report Audit ID:</span>
              <span className="font-mono font-bold text-black">{auditId}</span>
              <button
                type="button"
                onClick={handleCopyAuditId}
                className="text-[10px] text-blue-700 underline hover:text-blue-900 cursor-pointer"
              >
                {copiedId ? "Copied!" : "Copy ID"}
              </button>
            </div>
            <div className="flex gap-2">
              <RetroButton
                variant="primary"
                onClick={handlePrint}
                className="bg-[#000080] text-white font-bold flex items-center gap-1.5"
              >
                <span>🖨️</span>
                <span>Print / Save as PDF</span>
              </RetroButton>
              <RetroButton onClick={onClose}>Close</RetroButton>
            </div>
          </div>

          {/* Printable Report Sheet */}
          <div
            id="fha-certificate-sheet"
            ref={printAreaRef}
            className="win95-inset bg-white text-black p-6 sm:p-8 space-y-5 font-system text-win95-12 relative print:p-4 print:border print:border-black print:text-black"
          >
            {/* Header / Seal */}
            <div className="border-b-2 border-black pb-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 print:break-inside-avoid">
              <div>
                {!isProUser ? (
                  <div className="flex items-center gap-2 mb-1">
                    <div className="w-6 h-6 win95-raised flex items-center justify-center font-bold text-sm bg-[var(--win95-blue)] text-white">
                      P
                    </div>
                    <span className="font-bold text-base tracking-wider uppercase font-mono">
                      PropertyListingGenerator.com
                    </span>
                  </div>
                ) : (
                  <div className="mb-1">
                    {trimmedBrokerage ? (
                      <div className="font-bold text-base tracking-wider uppercase text-slate-900">
                        {trimmedBrokerage}
                      </div>
                    ) : property?.listing_office ? (
                      <div className="font-bold text-base tracking-wider uppercase text-slate-900">
                        {property.listing_office}
                      </div>
                    ) : (
                      <div className="font-bold text-xs tracking-widest uppercase text-slate-600">
                        PROPERTY INTELLIGENCE &amp; SCREENING RECORD
                      </div>
                    )}
                    {trimmedAgent && (
                      <div className="text-[11px] font-semibold text-slate-700">
                        Prepared by: {trimmedAgent}
                      </div>
                    )}
                  </div>
                )}
                <h1 className="text-lg font-bold text-slate-900 tracking-tight">
                  FAIR HOUSING SCREENING &amp; PROPERTY INTELLIGENCE REPORT
                </h1>
                <p className="text-[11px] text-slate-600">
                  Rubric Scope: Title VIII Civil Rights Act of 1968 (42 U.S.C. § 3604(c)) &amp; 24
                  CFR Part 100
                  {rubricReport ? ` · ${rubricReport.rubric_version}` : ""}
                </p>
              </div>

              <div className="win95-raised p-2.5 text-center bg-slate-50 border border-black shrink-0 sm:min-w-[180px]">
                <div className="text-[10px] uppercase font-bold text-slate-600">
                  SCREENING STATUS
                </div>
                <div
                  className={`text-win95-12 font-bold mt-0.5 ${
                    copyBadge.tone === "warn"
                      ? "text-amber-800"
                      : copyBadge.tone === "clean"
                        ? "text-emerald-700"
                        : "text-slate-800"
                  }`}
                >
                  {copyBadge.label}
                </div>
                <div className="text-[10px] font-semibold text-slate-700 mt-0.5">
                  {sourceBadge.label}
                </div>
                <div className="text-[9px] text-slate-500 font-mono mt-0.5">{auditId}</div>
              </div>
            </div>

            {/* Property Specification & Listing Metadata */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 border border-slate-300 text-win95-11 print:break-inside-avoid">
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-bold">
                  Property Address
                </span>
                <span className="font-bold text-slate-900">{address}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-bold">
                  Specs &amp; Type
                </span>
                <span className="font-bold text-slate-900">
                  {propertyType} · {specs}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-bold">
                  Price / Market Status
                </span>
                <span className="font-bold text-slate-900">
                  {property?.price != null ? formatCurrency(property.price) : "Price N/A"}
                  {property?.listing_status ? ` · ${property.listing_status}` : ""}
                  {property?.mls_number ? ` · MLS #${property.mls_number}` : ""}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-bold">
                  Audit Timestamp
                </span>
                <span className="font-mono text-slate-800">{auditDate}</span>
              </div>
            </div>

            {/* 1. Public Listing & Price History */}
            <div className="space-y-2 print:break-inside-avoid">
              <h2 className="text-win95-13 font-bold border-b border-black pb-1 uppercase tracking-wide">
                1. Listing Status &amp; Public Price History
              </h2>
              <div className="text-[11px] text-slate-700 flex flex-wrap justify-between gap-2">
                <span>
                  <strong>Representation:</strong> {brokerageDisplay}
                </span>
                {property?.source_url && (
                  <span>
                    <strong>Primary Source URL:</strong>{" "}
                    <a
                      href={property.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-700 underline font-mono"
                    >
                      {property.source_url}
                    </a>
                  </span>
                )}
              </div>
              {listingHistory.length > 0 ? (
                <table className="w-full text-left text-[11px] border border-slate-300 border-collapse">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-300 font-bold text-slate-800">
                      <th className="p-1.5">Date</th>
                      <th className="p-1.5">Event</th>
                      <th className="p-1.5">Price</th>
                      <th className="p-1.5">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {listingHistory.slice(0, 8).map((ev, i) => (
                      <tr key={i}>
                        <td className="p-1.5 font-mono text-slate-700">{ev.date || "N/A"}</td>
                        <td className="p-1.5 font-bold text-slate-900">{ev.event}</td>
                        <td className="p-1.5 text-slate-800">
                          {ev.price != null ? formatCurrency(ev.price) : "—"}
                        </td>
                        <td className="p-1.5 text-slate-600">{ev.source || "Public Record"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="border border-slate-200 bg-slate-50/70 p-2.5 text-[11px] text-slate-600">
                  No active or historical MLS/Zillow/Redfin price history events were returned in
                  public search records for this address.
                </div>
              )}
            </div>

            {/* 2. Statutory Screening Rubric & Audit Evidence */}
            <div className="space-y-2.5">
              <div className="border-b border-black pb-1 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-win95-13 font-bold uppercase tracking-wide">
                  2. Statutory Fair Housing Rubric &amp; Screening Evidence
                </h2>
                {rubricReport && (
                  <span className="text-[10px] font-mono text-slate-700">
                    {rubricReport.rules_checked_count} rules ·{" "}
                    {rubricReport.generated_copy_audit.total_words_scanned} copy words scanned
                  </span>
                )}
              </div>

              {rubricReport ? (
                <div className="space-y-2 text-win95-11">
                  {rubricReport.categories.map((cat, idx) => (
                    <div
                      key={cat.id}
                      className="border border-slate-200 p-2.5 bg-slate-50/50 print:break-inside-avoid"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                        <span className="font-bold text-slate-900">
                          Check {idx + 1}: {cat.title} ({cat.rules_checked} rules)
                        </span>
                        <span
                          className={`font-mono font-bold px-2 py-0.5 border text-[10px] ${
                            cat.status === "flagged"
                              ? "text-red-800 bg-red-50 border-red-300"
                              : cat.status === "mitigated"
                                ? "text-amber-800 bg-amber-50 border-amber-300"
                                : "text-emerald-700 bg-emerald-50 border-emerald-300"
                          }`}
                        >
                          {cat.status === "flagged"
                            ? `[FLAGGED - ${cat.authority}]`
                            : cat.status === "mitigated"
                              ? `[SOURCE SANITIZED - ${cat.authority}]`
                              : `[0 FLAGS - ${cat.authority}]`}
                        </span>
                      </div>
                      <p className="text-slate-600 leading-relaxed text-[11px]">{cat.evidence}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-2 text-win95-11">
                  <div className="border border-slate-200 p-2.5 bg-slate-50/50 print:break-inside-avoid">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-bold text-slate-900">Source Listing Audit Scope</span>
                      <span className="font-mono font-bold text-slate-800 bg-slate-100 px-2 py-0.5 border border-slate-300 text-[10px]">
                        [{sourceBadge.label}]
                      </span>
                    </div>
                    <p className="text-slate-600 leading-relaxed text-[11px]">
                      {sourceBadge.detail}
                    </p>
                  </div>
                  {fhaCategories.protected_classes?.reasoning && (
                    <div className="border border-slate-200 p-2.5 bg-slate-50/50 print:break-inside-avoid">
                      <span className="font-bold text-slate-900 block mb-0.5">
                        Protected Classes (42 U.S.C. § 3604(c))
                      </span>
                      <p className="text-slate-600 text-[11px]">
                        {fhaCategories.protected_classes.reasoning}
                      </p>
                    </div>
                  )}
                  {fhaCategories.steering_coded_language?.reasoning && (
                    <div className="border border-slate-200 p-2.5 bg-slate-50/50 print:break-inside-avoid">
                      <span className="font-bold text-slate-900 block mb-0.5">
                        Steering &amp; Coded Terminology (24 CFR § 100.75)
                      </span>
                      <p className="text-slate-600 text-[11px]">
                        {fhaCategories.steering_coded_language.reasoning}
                      </p>
                    </div>
                  )}
                  {fhaCategories.demographics_character?.reasoning && (
                    <div className="border border-slate-200 p-2.5 bg-slate-50/50 print:break-inside-avoid">
                      <span className="font-bold text-slate-900 block mb-0.5">
                        Neighborhood &amp; Resident Demographics
                      </span>
                      <p className="text-slate-600 text-[11px]">
                        {fhaCategories.demographics_character.reasoning}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Mitigation Log (if violations found) */}
            {hasViolations && (
              <div className="space-y-2 border border-amber-300 bg-amber-50/60 p-3 print:break-inside-avoid">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-950 text-win95-12">
                    Mitigation Log — Flagged Source Phrases Sanitized
                  </span>
                  <span className="text-[10px] font-bold bg-amber-200 text-amber-900 px-1.5 py-0.5">
                    {violations.length} TERMS SANITIZED
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {violations.map((v, i) => (
                    <span
                      key={i}
                      className="bg-white border border-amber-400 text-amber-900 px-2 py-0.5 text-[11px] font-mono"
                    >
                      Flagged: &quot;{v}&quot; → Sanitized in generated copy
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* 3. Verified Property & Neighborhood Intelligence */}
            <div className="space-y-2.5">
              <h2 className="text-win95-13 font-bold border-b border-black pb-1 uppercase tracking-wide">
                3. Verified Property &amp; Neighborhood Intelligence
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-win95-11 print:break-inside-avoid">
                <div className="border border-slate-200 p-2.5 bg-slate-50">
                  <span className="font-bold text-slate-700 block text-[10px] uppercase">
                    Est. Median Home Value
                  </span>
                  <div className="text-base font-bold text-slate-900 mt-0.5">
                    {enrichmentData?.median_home_value != null
                      ? formatCurrency(enrichmentData.median_home_value)
                      : "Not indexed"}
                  </div>
                </div>

                <div className="border border-slate-200 p-2.5 bg-slate-50">
                  <span className="font-bold text-slate-700 block text-[10px] uppercase">
                    Walkability Score
                  </span>
                  <div className="text-base font-bold text-slate-900 mt-0.5">
                    {enrichmentData?.walkability_score != null
                      ? `${enrichmentData.walkability_score} / 100`
                      : "Not indexed"}
                  </div>
                </div>

                <div className="border border-slate-200 p-2.5 bg-slate-50">
                  <span className="font-bold text-slate-700 block text-[10px] uppercase">
                    Schools Indexed
                  </span>
                  <div className="text-base font-bold text-slate-900 mt-0.5">
                    {schools.length > 0 ? `${schools.length} Named Schools` : "None returned"}
                  </div>
                </div>
              </div>

              {enrichmentData?.market_overview && (
                <div className="border border-slate-200 p-2.5 bg-slate-50/50 text-[11px] text-slate-700 leading-relaxed print:break-inside-avoid">
                  <strong className="text-slate-900">Market Overview: </strong>
                  {enrichmentData.market_overview}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] print:break-inside-avoid">
                <div className="border border-slate-200 p-2.5 bg-slate-50/50">
                  <div className="font-bold text-[10px] uppercase text-slate-700 mb-1">
                    Nearby Schools ({schools.length})
                  </div>
                  {schools.length > 0 ? (
                    <ul className="space-y-1 text-slate-800">
                      {schools.slice(0, 5).map((s, i) => (
                        <li key={i}>
                          <strong>{s.name || "Unnamed School"}</strong>
                          {[
                            s.type,
                            s.grades,
                            s.distance,
                            s.rating != null ? `${s.rating}/10` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")
                            ? ` — ${[
                                s.type,
                                s.grades,
                                s.distance,
                                s.rating != null ? `${s.rating}/10` : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}`
                            : ""}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-slate-500">None returned in search records.</span>
                  )}
                </div>

                <div className="border border-slate-200 p-2.5 bg-slate-50/50">
                  <div className="font-bold text-[10px] uppercase text-slate-700 mb-1">
                    Verified Amenities ({amenities.length}) &amp; Transit ({transit.length})
                  </div>
                  {amenities.length > 0 || transit.length > 0 ? (
                    <ul className="space-y-1 text-slate-800">
                      {amenities.slice(0, 5).map((a, i) => (
                        <li key={`a-${i}`}>📍 {placeText(a)}</li>
                      ))}
                      {transit.slice(0, 3).map((t, i) => (
                        <li key={`t-${i}`}>🚆 {placeText(t)}</li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-slate-500">None indexed for this address.</span>
                  )}
                </div>
              </div>

              {dedupedCitations.length > 0 && (
                <div className="border border-slate-200 p-2.5 bg-slate-50/50 text-[10px] text-slate-700 print:break-inside-avoid">
                  <strong className="uppercase text-slate-800 block mb-1">
                    Verification Sources ({dedupedCitations.length})
                  </strong>
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    {dedupedCitations.slice(0, 8).map((c, i) => (
                      <span key={i} className="font-mono text-slate-700">
                        {c.name} ({domainFromUrl(c.url)})
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Sign-Off Lines */}
            <div className="pt-4 border-t-2 border-black space-y-4 print:break-inside-avoid">
              <p className="text-[10px] text-slate-500 leading-relaxed italic">
                DISCLOSURE: Automated Fair Housing screening runs deterministic pattern checks (
                {rubricReport
                  ? `${rubricReport.rules_checked_count} statutory rules`
                  : "42 U.S.C. § 3604(c) guidelines"}
                ) plus LLM guardrails. It is an internal compliance aid and not legal advice; agents
                and managing brokers remain responsible for final MLS remarks review.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 pt-3">
                <div className="border-t border-black pt-1">
                  <div className="flex justify-between text-win95-11">
                    <span className="font-bold">Listing Agent Signature</span>
                    <span className="text-slate-500">Date: _______________</span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    Print Name:{" "}
                    {isProUser && trimmedAgent
                      ? trimmedAgent
                      : "_____________________________________"}
                  </div>
                </div>

                <div className="border-t border-black pt-1">
                  <div className="flex justify-between text-win95-11">
                    <span className="font-bold">Managing Broker / Compliance Officer</span>
                    <span className="text-slate-500">Date: _______________</span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    Brokerage File ID: ______________________________
                  </div>
                </div>
              </div>

              {!isProUser && (
                <div className="pt-2 border-t border-slate-200 text-center text-[10px] text-slate-500 font-mono">
                  Generated free at PropertyListingGenerator.com · Upgrade to Pro for unbranded
                  &amp; custom-brokerage PDFs
                </div>
              )}
            </div>
          </div>
        </RetroWindow>
      </div>
    </div>
  );

  return modalContent;
}
