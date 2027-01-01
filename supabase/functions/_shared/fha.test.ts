import { assertEquals } from "./testAssert.ts";
import {
  STATIC_FHA_RULEPACK,
  scanTextAgainstFhaRubric,
  buildFhaRubricReport,
} from "./fha.ts";

Deno.test("scanTextAgainstFhaRubric catches steering, protected classes, and master bedroom", () => {
  const dirty =
    "Charming home within walking distance to churches, perfect for families, with a spacious master bedroom and safe neighborhood.";
  const res = scanTextAgainstFhaRubric(dirty, "mls");

  assertEquals(res.rulesChecked, STATIC_FHA_RULEPACK.length);
  const ids = res.matches.map((m) => m.ruleId);
  assertEquals(ids.includes("st_worship_proximity"), true);
  assertEquals(ids.includes("fp_perfect_for_families"), true);
  assertEquals(ids.includes("fp_master_terminology"), true);
  assertEquals(ids.includes("st_safe_neighborhood"), true);
});

Deno.test("scanTextAgainstFhaRubric returns zero flags for compliant physical copy", () => {
  const clean =
    "Four-bedroom brick residence featuring white-oak flooring, quartz kitchen island, primary suite on the main level, fenced backyard, and two-car garage near Monon Trail.";
  const res = scanTextAgainstFhaRubric(clean, "mls");

  assertEquals(res.matches.length, 0);
  assertEquals(res.wordsScanned > 15, true);
});

Deno.test("buildFhaRubricReport explicitly marks unlisted addresses as not_listed without faking source audit", () => {
  const report = buildFhaRubricReport({
    existingListingRaw: null,
    sourceViolations: null,
    generatedCopies: [
      { copyType: "mls", content: "Updated primary bedroom and quartz kitchen countertops." },
      { copyType: "social", content: "Bright open-concept living room in Westfield." },
      { copyType: "email", content: "Reply to schedule a private showing this week." },
    ],
  });

  assertEquals(report.source_audit.status, "not_listed");
  assertEquals(report.source_audit.raw_char_count, 0);
  assertEquals(report.generated_copy_audit.formats_checked.length, 3);
  assertEquals(report.generated_copy_audit.flags_detected, 0);
  assertEquals(report.categories.length, 4);
  assertEquals(report.categories.every((c) => c.status === "no_flags"), true);
});

Deno.test("buildFhaRubricReport records source sanitization separately from generated copy flags", () => {
  const report = buildFhaRubricReport({
    existingListingRaw: "Great for singles near churches with a master bedroom.",
    sourceViolations: ["Great for singles", "near churches"],
    generatedCopies: [
      { copyType: "mls", content: "Open-plan residence featuring a main-level primary bedroom." },
    ],
  });

  assertEquals(report.source_audit.status, "audited");
  assertEquals(report.generated_copy_audit.flags_detected, 0);
  assertEquals(report.source_audit.violations.includes("master bedroom"), true);

  const steeringCat = report.categories.find((c) => c.id === "steering_coded_language");
  assertEquals(steeringCat?.status, "mitigated");
});
