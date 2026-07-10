export type BenchmarkDefinition = {
  id: string;
  metricPacks: string[];
  extractors?: string[];
};

const benchmarks: BenchmarkDefinition[] = [
  {
    id: "bird",
    metricPacks: ["sql"],
    extractors: ["sql", "finalAnswer"],
  },
  {
    id: "relbench",
    metricPacks: ["exact-match"],
    extractors: ["finalAnswer"],
  },
  {
    id: "beaver",
    metricPacks: ["sql"],
    extractors: ["sql", "finalAnswer"],
  },
];

export class BenchmarkRegistry {
  private static readonly items = new Map(
    benchmarks.map((benchmark) => [benchmark.id, benchmark]),
  );

  static get(id: string): BenchmarkDefinition | undefined {
    return this.items.get(id);
  }

  static list(): BenchmarkDefinition[] {
    return [...this.items.values()];
  }
}
