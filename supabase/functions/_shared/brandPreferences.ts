// Never pass the original directive or signature to the model. Only emit known
// style names and individual words, in a deterministic order.
const styles = [
  "warm",
  "confident",
  "professional",
  "friendly",
  "formal",
  "informal",
  "conversational",
  "concise",
  "direct",
  "polished",
  "understated",
  "elegant",
  "playful",
  "approachable",
  "factual",
  "inviting",
  "casual",
  "neutral",
  "enthusiastic",
  "refined",
  "short sentences",
];

export function brandPreferencesForCopy(tone: unknown, words: unknown) {
  const text = typeof tone === "string" ? tone.slice(0, 500).toLowerCase() : "";
  const avoid = Array.isArray(words)
    ? words
        .slice(0, 30)
        .filter(
          (word): word is string =>
            typeof word === "string" && /^[\p{L}]{1,32}(?:-[\p{L}]{1,16})?$/u.test(word),
        )
        .map((word) => word.toLowerCase())
    : [];
  return {
    tone: styles.filter((style) => new RegExp("\\b" + style + "\\b").test(text)),
    avoid: [...new Set(avoid)].sort(),
  };
}
