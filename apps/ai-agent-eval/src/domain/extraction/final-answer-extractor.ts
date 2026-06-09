import { BaseExtractor } from "./extractor-base";

type JsonLikeOutput = {
  answer?: unknown;
  output?: unknown;
  text?: unknown;
  finalAnswer?: unknown;
};

function parseJsonLike(output: string): JsonLikeOutput | null {
  const trimmed = output.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    return null;
  }

  try {
    return JSON.parse(trimmed) as JsonLikeOutput;
  } catch {
    return null;
  }
}

export class FinalAnswerExtractor extends BaseExtractor {
  readonly id = "finalAnswer";

  extract(output: string) {
    const parsed = parseJsonLike(output);
    const finalAnswer =
      typeof parsed?.finalAnswer === "string"
        ? parsed.finalAnswer
        : typeof parsed?.answer === "string"
          ? parsed.answer
          : typeof parsed?.output === "string"
            ? parsed.output
            : typeof parsed?.text === "string"
              ? parsed.text
              : output;

    return {
      finalAnswer: finalAnswer.trim() || output.trim(),
    };
  }
}
