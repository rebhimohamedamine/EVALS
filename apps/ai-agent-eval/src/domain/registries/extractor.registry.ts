import { ChartExtractor } from "../extraction/chart-extractor";
import { FinalAnswerExtractor } from "../extraction/final-answer-extractor";
import { SqlExtractor } from "../extraction/sql-extractor";
import { ToolCallsExtractor } from "../extraction/tool-calls-extractor";
import type { Extractor } from "../eval-architecture";

const extractors: Extractor[] = [
  new ChartExtractor(),
  new SqlExtractor(),
  new FinalAnswerExtractor(),
  new ToolCallsExtractor(),
];

export class ExtractorRegistry {
  private static readonly items = new Map(
    extractors.map((extractor) => [extractor.id, extractor]),
  );

  static get(id: string): Extractor | undefined {
    return this.items.get(id);
  }

  static list(): Extractor[] {
    return [...this.items.values()];
  }
}
