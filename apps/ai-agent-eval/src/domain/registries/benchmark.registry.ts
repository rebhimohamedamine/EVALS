export type BenchmarkDefinition = {
  id: string;
  metricPacks: string[];
  extractors?: string[];
};

const benchmarks: BenchmarkDefinition[] = [
  {
    id: "bird-mini",
    metricPacks: [],
    extractors: ["sql", "finalAnswer"],
  },
  {
    id: "bird-dev",
    metricPacks: [],
    extractors: ["sql", "finalAnswer"],
  },
  {
    id: "bird-train",
    metricPacks: [],
    extractors: ["sql", "finalAnswer"],
  },
  {
    id: "bird",
    metricPacks: [],
    extractors: ["sql", "finalAnswer"],
  },
  {
    id: "wikisql",
    metricPacks: ["sql-execution"],
    extractors: ["sql", "finalAnswer"],
  },
  {
    id: "spider",
    metricPacks: ["sql-execution"],
    extractors: ["sql", "finalAnswer"],
  },
  {
    id: "spider2-lite",
    metricPacks: ["sql-text-match"],
    extractors: ["sql", "finalAnswer"],
  },
  {
    id: "relbench",
    metricPacks: ["exact-match"],
    extractors: ["finalAnswer"],
  },
  {
    id: "beaver",
    metricPacks: ["sql-execution"],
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
