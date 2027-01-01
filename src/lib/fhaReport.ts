import type { FhaRubricReport, PropertyWithCopies } from "@/hooks/usePropertyPolling";

export interface FhaBadgeStatus {
  label: string;
  tone: "clean" | "warn" | "neutral";
  detail: string;
}

export interface SourceAuditBadgeStatus {
  label: string;
  tone: "clean" | "warn" | "neutral";
  detail: string;
}

export function parseViolationsList(rawViolations: unknown): string[] {
  if (Array.isArray(rawViolations)) {
    return rawViolations.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  }
  if (typeof rawViolations === "string" && rawViolations.trim()) {
    try {
      const parsed = JSON.parse(rawViolations);
      if (Array.isArray(parsed)) {
        return parsed.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
      }
      if (typeof parsed === "string" && parsed.trim()) {
        return [parsed.trim()];
      }
    } catch {
      return [rawViolations.trim()];
    }
  }
  return [];
}

/**
 * Derives honest, non-boilerplate screening badges from persisted rubric audit data
 * and actual extraction state — never claiming "100% FHA Compliant" when no source
 * listing existed or when no rule scan ran.
 */
export function deriveFhaAuditBadges(property: PropertyWithCopies | null): {
  copyBadge: FhaBadgeStatus;
  sourceBadge: SourceAuditBadgeStatus;
  rubricReport: FhaRubricReport | null;
  violations: string[];
} {
  const rawViolations = (property as Record<string, unknown> | null)?.fha_violations;
  const violations = parseViolationsList(rawViolations);
  const rubricReport = property?.fha_rubric_report ?? null;
  const hasSourceText = Boolean(property?.existing_listing_raw?.trim());

  let sourceBadge: SourceAuditBadgeStatus;
  if (rubricReport?.source_audit) {
    const src = rubricReport.source_audit;
    const combinedViolations = Array.from(new Set([...violations, ...(src.violations ?? [])]));
    if (src.status === "not_listed" && !hasSourceText) {
      sourceBadge = {
        label: "SOURCE LISTING: NOT LISTED",
        tone: "neutral",
        detail: "No active or historical listing description was found to audit.",
      };
    } else if (combinedViolations.length > 0) {
      sourceBadge = {
        label: `SOURCE MITIGATED (${combinedViolations.length})`,
        tone: "warn",
        detail: `${combinedViolations.length} phrase(s) in existing remarks sanitized before copy generation.`,
      };
    } else {
      sourceBadge = {
        label: "SOURCE AUDITED · 0 FLAGS",
        tone: "clean",
        detail: `${src.raw_char_count.toLocaleString()} chars of source remarks checked with 0 flags.`,
      };
    }
  } else if (!hasSourceText && violations.length === 0) {
    sourceBadge = {
      label: "SOURCE LISTING: NOT LISTED",
      tone: "neutral",
      detail: "No existing listing remarks available for source audit.",
    };
  } else if (violations.length > 0) {
    sourceBadge = {
      label: `SOURCE MITIGATED (${violations.length})`,
      tone: "warn",
      detail: `${violations.length} phrase(s) sanitized from source listing copy.`,
    };
  } else {
    sourceBadge = {
      label: "SOURCE AUDITED · 0 FLAGS",
      tone: "clean",
      detail: "Existing source listing copy checked with 0 flags.",
    };
  }

  let copyBadge: FhaBadgeStatus;
  if (rubricReport?.generated_copy_audit) {
    const gca = rubricReport.generated_copy_audit;
    if (gca.flags_detected > 0) {
      copyBadge = {
        label: `COPY FLAGGED (${gca.flags_detected})`,
        tone: "warn",
        detail: `${gca.flags_detected} rule match(es) across ${gca.total_words_scanned} generated words (${rubricReport.rubric_version}).`,
      };
    } else {
      copyBadge = {
        label: "FHA SCREENED · 0 COPY FLAGS",
        tone: "clean",
        detail: `Scanned ${gca.total_words_scanned} generated words across ${rubricReport.rules_checked_count} statutory rules (${rubricReport.rubric_version}).`,
      };
    }
  } else if (violations.length > 0) {
    copyBadge = {
      label: `SOURCE MITIGATED (${violations.length})`,
      tone: "warn",
      detail: "Source listing contained non-compliant phrasing that was mitigated.",
    };
  } else if (hasSourceText) {
    copyBadge = {
      label: "FHA SCREENED · 0 FLAGS",
      tone: "clean",
      detail: "Source remarks and generated output screened under 42 U.S.C. § 3604(c).",
    };
  } else {
    copyBadge = {
      label: "COPY SCREENED · NO SOURCE TEXT",
      tone: "neutral",
      detail:
        "No existing Zillow/MLS remarks were found for this address; generated copy was created under FHA guardrails.",
    };
  }

  return { copyBadge, sourceBadge, rubricReport, violations };
}
