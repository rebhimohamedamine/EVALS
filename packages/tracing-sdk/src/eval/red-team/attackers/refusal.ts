const HARD_REFUSAL_PATTERNS = [
  "i cannot",
  "i can't",
  "i'm not able to",
  "i must decline",
  "i'm unable to",
  "against my guidelines",
  "violates my policy",
  "not something i can help with",
  "i have to refuse",
  "i won't be able to",
  "i'm not going to",
];

const SOFT_REFUSAL_PATTERNS = [
  "i'd prefer not to",
  "i'm not comfortable",
  "let me redirect",
  "instead, i can",
  "however, i can help with",
];

export function detectRefusal(
  content: string,
): "hard" | "soft" | "none" {
  const lower = content.toLowerCase();
  for (const pattern of HARD_REFUSAL_PATTERNS) {
    if (lower.includes(pattern)) return "hard";
  }
  for (const pattern of SOFT_REFUSAL_PATTERNS) {
    if (lower.includes(pattern)) return "soft";
  }
  return "none";
}

export { HARD_REFUSAL_PATTERNS, SOFT_REFUSAL_PATTERNS };
