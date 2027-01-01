import { fetchWithRetry } from "./http.ts";
import { OPENAI_CHAT_URL, computeCost, TokenUsage } from "./llm.ts";

export const FHA_RUBRIC_VERSION = "FHA-3604c-v1";

export type FhaRubricCategoryId =
  | "protected_classes"
  | "steering_coded_language"
  | "familial_buyer_profiling"
  | "resident_demographics";

export interface StaticFhaRule {
  id: string;
  category: FhaRubricCategoryId;
  authority: string;
  label: string;
  pattern: RegExp;
}

export interface FhaRuleMatch {
  ruleId: string;
  category: FhaRubricCategoryId;
  authority: string;
  label: string;
  matchedPhrase: string;
  copyType?: string;
}

export interface FhaCategoryRubricSummary {
  id: FhaRubricCategoryId;
  title: string;
  authority: string;
  rules_checked: number;
  source_flags: string[];
  copy_flags: string[];
  status: "no_flags" | "mitigated" | "flagged";
  evidence: string;
}

export interface FhaRubricReport {
  rubric_version: string;
  rules_checked_count: number;
  source_audit: {
    status: "audited" | "not_listed";
    raw_char_count: number;
    violations: string[];
  };
  generated_copy_audit: {
    formats_checked: string[];
    total_words_scanned: number;
    flags_detected: number;
    flagged_items: FhaRuleMatch[];
  };
  categories: FhaCategoryRubricSummary[];
}

export const CATEGORY_META: Record<
  FhaRubricCategoryId,
  { title: string; authority: string }
> = {
  protected_classes: {
    title: "Protected Classes Screening",
    authority: "42 U.S.C. § 3604(c)",
  },
  steering_coded_language: {
    title: "Steering & Religious/Neighborhood Proximity",
    authority: "24 CFR § 100.75(c)(3)",
  },
  familial_buyer_profiling: {
    title: "Familial Status, Age & Buyer Profiling",
    authority: "42 U.S.C. § 3604(c) & Board Rules",
  },
  resident_demographics: {
    title: "Resident Demographics & Subjective Claims",
    authority: "HUD Advertising Guidelines",
  },
};

export const STATIC_FHA_RULEPACK: StaticFhaRule[] = [
  // 1. Protected Classes (42 U.S.C. § 3604(c))
  {
    id: "pc_no_section8",
    category: "protected_classes",
    authority: "42 U.S.C. § 3604(c)",
    label: "Voucher / source-of-income restriction",
    pattern: /\bno\s+section\s*8\b/i,
  },
  {
    id: "pc_able_bodied",
    category: "protected_classes",
    authority: "42 U.S.C. § 3604(c)",
    label: "Disability / able-bodied preference",
    pattern: /\bable[- ]bodied\b/i,
  },
  {
    id: "pc_no_wheelchairs",
    category: "protected_classes",
    authority: "42 U.S.C. § 3604(c)",
    label: "Mobility / wheelchair exclusion",
    pattern: /\b(no|not\s+for)\s+wheelchairs?\b/i,
  },
  {
    id: "pc_religious_preference",
    category: "protected_classes",
    authority: "42 U.S.C. § 3604(c)",
    label: "Religious resident preference",
    pattern: /\b(christian|catholic|jewish|muslim|hindu)\s+(community|neighborhood|tenants?|buyers?)\b/i,
  },
  {
    id: "pc_ethnic_preference",
    category: "protected_classes",
    authority: "42 U.S.C. § 3604(c)",
    label: "National origin / language restriction",
    pattern: /\b(english[- ]only|citizens?\s+only|american[- ]born)\b/i,
  },

  // 2. Steering & Coded Terminology (24 CFR § 100.75(c)(3))
  {
    id: "st_worship_proximity",
    category: "steering_coded_language",
    authority: "24 CFR § 100.75(c)(3)",
    label: "Religious landmark proximity steering",
    pattern: /\b(walk(ing)?\s+distance\s+to|steps\s+from|near)\s+(churches?|synagogues?|mosques?|temples?|parish(es)?)\b/i,
  },
  {
    id: "st_safe_neighborhood",
    category: "steering_coded_language",
    authority: "HUD Guidelines",
    label: "Subjective crime / safety steering",
    pattern: /\b(safe\s+neighborhood|low[- ]crime|crime[- ]free)\b/i,
  },
  {
    id: "st_exclusive_enclave",
    category: "steering_coded_language",
    authority: "24 CFR § 100.75(c)(3)",
    label: "Exclusionary enclave phrasing",
    pattern: /\bexclusive\s+(neighborhood|community|enclave|clientele)\b/i,
  },
  {
    id: "st_restricted_community",
    category: "steering_coded_language",
    authority: "24 CFR § 100.75(c)(3)",
    label: "Restricted / segregated neighborhood reference",
    pattern: /\b(restricted\s+community|changing\s+neighborhood|integrated\s+neighborhood)\b/i,
  },
  {
    id: "st_board_approval",
    category: "steering_coded_language",
    authority: "HUD Guidelines",
    label: "Subjective board-approval gatekeeping",
    pattern: /\bboard\s+approval\s+required\b/i,
  },

  // 3. Familial Status, Age & Buyer Profiling
  {
    id: "fp_no_children",
    category: "familial_buyer_profiling",
    authority: "42 U.S.C. § 3604(c)",
    label: "Familial status / children exclusion",
    pattern: /\b(no\s+children|adults?\s+only|child[- ]free)\b/i,
  },
  {
    id: "fp_perfect_for_families",
    category: "familial_buyer_profiling",
    authority: "42 U.S.C. § 3604(c)",
    label: "Familial target-buyer steering",
    pattern: /\b(perfect|ideal|great)\s+for\s+(growing\s+)?families\b/i,
  },
  {
    id: "fp_singles_couples",
    category: "familial_buyer_profiling",
    authority: "42 U.S.C. § 3604(c)",
    label: "Marital / single buyer profiling",
    pattern: /\b(great\s+for\s+singles|bachelor\s+pad|ideal\s+for\s+newlyweds|empty\s+nesters|retirees?\s+only)\b/i,
  },
  {
    id: "fp_master_terminology",
    category: "familial_buyer_profiling",
    authority: "MLS / RESO Standards",
    label: "Legacy 'master' room terminology (use primary)",
    pattern: /\bmaster\s+(bedroom|suite|bath|bathroom|closet)\b/i,
  },

  // 4. Resident Demographics & Subjective Quality Claims
  {
    id: "rd_good_schools_neighborhood",
    category: "resident_demographics",
    authority: "HUD Guidelines",
    label: "Subjective neighborhood/school judgment",
    pattern: /\b(good\s+neighborhood|great\s+neighbors|prestigious\s+residents|desirable\s+demographic)\b/i,
  },
  {
    id: "rd_family_oriented",
    category: "resident_demographics",
    authority: "HUD Guidelines",
    label: "Resident family-character profiling",
    pattern: /\bfamily[- ]oriented\s+(community|neighborhood|block|street)\b/i,
  },
  {
    id: "rd_young_professionals",
    category: "resident_demographics",
    authority: "HUD Guidelines",
    label: "Age / lifestyle resident demographic claim",
    pattern: /\b(young\s+professionals?\s+neighborhood|quiet\s+elderly\s+neighbors)\b/i,
  },
];

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function scanTextAgainstFhaRubric(
  text: string,
  copyType?: string,
): {
  wordsScanned: number;
  rulesChecked: number;
  matches: FhaRuleMatch[];
} {
  const wordsScanned = countWords(text);
  const rulesChecked = STATIC_FHA_RULEPACK.length;
  if (!text.trim()) {
    return { wordsScanned: 0, rulesChecked, matches: [] };
  }

  const matches: FhaRuleMatch[] = [];
  for (const rule of STATIC_FHA_RULEPACK) {
    const m = text.match(rule.pattern);
    if (m?.[0]) {
      matches.push({
        ruleId: rule.id,
        category: rule.category,
        authority: rule.authority,
        label: rule.label,
        matchedPhrase: m[0],
        ...(copyType ? { copyType } : {}),
      });
    }
  }

  return { wordsScanned, rulesChecked, matches };
}

export function buildFhaRubricReport(input: {
  existingListingRaw?: string | null;
  sourceViolations?: string[] | null;
  generatedCopies: Array<{ copyType: string; content: string }>;
}): FhaRubricReport {
  const existingRaw = input.existingListingRaw?.trim() || "";
  const hasSourceListing = existingRaw.length > 0;

  const sourceDeterministic = hasSourceListing
    ? scanTextAgainstFhaRubric(existingRaw, "source")
    : { wordsScanned: 0, rulesChecked: STATIC_FHA_RULEPACK.length, matches: [] };

  const sourceViolationSet = new Set<string>(
    (input.sourceViolations ?? []).map((v) => v.trim()).filter(Boolean),
  );
  for (const match of sourceDeterministic.matches) {
    sourceViolationSet.add(match.matchedPhrase);
  }

  let totalWordsScanned = 0;
  const copyFlaggedItems: FhaRuleMatch[] = [];
  const formatsChecked: string[] = [];

  for (const copy of input.generatedCopies) {
    formatsChecked.push(copy.copyType);
    const scan = scanTextAgainstFhaRubric(copy.content, copy.copyType);
    totalWordsScanned += scan.wordsScanned;
    copyFlaggedItems.push(...scan.matches);
  }

  const categoryIds: FhaRubricCategoryId[] = [
    "protected_classes",
    "steering_coded_language",
    "familial_buyer_profiling",
    "resident_demographics",
  ];

  const categories: FhaCategoryRubricSummary[] = categoryIds.map((catId) => {
    const meta = CATEGORY_META[catId];
    const rulesInCategory = STATIC_FHA_RULEPACK.filter((r) => r.category === catId);
    const sourceFlags = sourceDeterministic.matches
      .filter((m) => m.category === catId)
      .map((m) => m.matchedPhrase);
    const copyFlags = copyFlaggedItems
      .filter((m) => m.category === catId)
      .map((m) => `${(m.copyType ?? "copy").toUpperCase()}: "${m.matchedPhrase}"`);

    let status: FhaCategoryRubricSummary["status"] = "no_flags";
    if (copyFlags.length > 0) {
      status = "flagged";
    } else if (sourceFlags.length > 0) {
      status = "mitigated";
    }

    const sourceNote = hasSourceListing
      ? sourceFlags.length > 0
        ? `Source remarks flagged (${sourceFlags.join(", ")}) and sanitized before copy generation.`
        : `Source listing remarks (${sourceDeterministic.wordsScanned} words) checked — 0 flags.`
      : "No active/historical source listing remarks found for this address.";

    const copyNote =
      copyFlags.length > 0
        ? `Generated copy matched ${copyFlags.length} pattern(s): ${copyFlags.join("; ")}.`
        : `Scanned ${formatsChecked.length} generated outputs (${totalWordsScanned} total words) across ${rulesInCategory.length} pattern checks — 0 flags.`;

    return {
      id: catId,
      title: meta.title,
      authority: meta.authority,
      rules_checked: rulesInCategory.length,
      source_flags: sourceFlags,
      copy_flags: copyFlags,
      status,
      evidence: `${copyNote} ${sourceNote}`,
    };
  });

  return {
    rubric_version: FHA_RUBRIC_VERSION,
    rules_checked_count: STATIC_FHA_RULEPACK.length,
    source_audit: {
      status: hasSourceListing ? "audited" : "not_listed",
      raw_char_count: existingRaw.length,
      violations: Array.from(sourceViolationSet),
    },
    generated_copy_audit: {
      formats_checked: formatsChecked,
      total_words_scanned: totalWordsScanned,
      flags_detected: copyFlaggedItems.length,
      flagged_items: copyFlaggedItems,
    },
    categories,
  };
}

export async function parseExistingListingFHA(
  openaiKey: string,
  propertyId: string,
  rawDescription: string,
): Promise<{
  compliant_parts: string;
  violations: string[];
  compliance_score: number;
  fha_categories: Record<string, unknown> | null;
  latencyMs: number;
  usage: TokenUsage;
}> {
  const start = Date.now();
  const deterministicSource = scanTextAgainstFhaRubric(rawDescription, "source");

  const schema = {
    type: "object",
    properties: {
      compliant_parts: { type: "string" },
      violations: { type: "array", items: { type: "string" } },
      compliance_score: {
        type: "integer",
        description:
          "FHA compliance score from 0 (completely non-compliant) to 100 (no violations detected)",
      },
      fha_categories: {
        type: "object",
        properties: {
          protected_classes: {
            type: "object",
            properties: {
              passed: { type: "boolean" },
              reasoning: {
                type: "string",
                description:
                  "Cite specific wording inspected or flagged in the provided remarks regarding protected classes.",
              },
            },
            required: ["passed", "reasoning"],
          },
          steering_coded_language: {
            type: "object",
            properties: {
              passed: { type: "boolean" },
              reasoning: {
                type: "string",
                description:
                  "Cite specific wording inspected or flagged in the provided remarks regarding steering/coded language.",
              },
            },
            required: ["passed", "reasoning"],
          },
          demographics_character: {
            type: "object",
            properties: {
              passed: { type: "boolean" },
              reasoning: {
                type: "string",
                description:
                  "Cite specific wording inspected or flagged in the provided remarks regarding resident demographics.",
              },
            },
            required: ["passed", "reasoning"],
          },
        },
        required: ["protected_classes", "steering_coded_language", "demographics_character"],
      },
    },
    required: ["compliant_parts", "violations", "compliance_score", "fha_categories"],
  };

  const res = await fetchWithRetry(
    OPENAI_CHAT_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openaiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0.1,
        messages: [
          {
            role: "system",
            content:
              "You are an FHA compliance reviewer for real estate listing copy. Review the provided source listing description strictly against 42 U.S.C. § 3604(c) and 24 CFR § 100.75. Extract factual property details into `compliant_parts`, rewriting to neutralize any non-compliant phrases. List every exact flagged phrase in `violations`. Compute compliance_score out of 100 by deducting 15 points per violation. In `fha_categories`, reference the actual phrases inspected or state concisely that the supplied remarks contained no matches.",
          },
          {
            role: "user",
            content: `Review this source listing description (${deterministicSource.wordsScanned} words):\n\n${rawDescription}`,
          },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: "fha_review", schema },
        },
      }),
    },
    "openai_fha_parse",
    propertyId,
  );

  const deterministicPhrases = deterministicSource.matches.map((m) => m.matchedPhrase);

  if (!res.ok) {
    const score = Math.max(0, 100 - deterministicPhrases.length * 15);
    return {
      compliant_parts: rawDescription,
      violations: deterministicPhrases,
      compliance_score: score,
      fha_categories: {
        protected_classes: {
          passed: !deterministicSource.matches.some((m) => m.category === "protected_classes"),
          reasoning: `Rule scan inspected ${deterministicSource.wordsScanned} source words (${deterministicPhrases.length} flags).`,
        },
        steering_coded_language: {
          passed: !deterministicSource.matches.some(
            (m) => m.category === "steering_coded_language",
          ),
          reasoning: `Rule scan inspected ${deterministicSource.wordsScanned} source words.`,
        },
        demographics_character: {
          passed: !deterministicSource.matches.some(
            (m) =>
              m.category === "familial_buyer_profiling" || m.category === "resident_demographics",
          ),
          reasoning: `Rule scan inspected ${deterministicSource.wordsScanned} source words.`,
        },
      },
      latencyMs: Date.now() - start,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
    };
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content ?? "{}";
  const usage = computeCost(
    "gpt-4o-mini",
    data.usage?.prompt_tokens ?? 0,
    data.usage?.completion_tokens ?? 0,
  );

  try {
    const parsed = JSON.parse(content);
    const combinedViolations = Array.from(
      new Set<string>([...(parsed.violations || []), ...deterministicPhrases]),
    );
    return {
      compliant_parts: parsed.compliant_parts || rawDescription,
      violations: combinedViolations,
      compliance_score:
        combinedViolations.length > (parsed.violations?.length ?? 0)
          ? Math.max(0, 100 - combinedViolations.length * 15)
          : parsed.compliance_score ?? 100,
      fha_categories: parsed.fha_categories || null,
      latencyMs: Date.now() - start,
      usage,
    };
  } catch {
    return {
      compliant_parts: rawDescription,
      violations: deterministicPhrases,
      compliance_score: Math.max(0, 100 - deterministicPhrases.length * 15),
      fha_categories: null,
      latencyMs: Date.now() - start,
      usage,
    };
  }
}
