import type { BirdTask } from "./bird-task";

export type BirdVariantId = "bird-mini" | "bird-dev" | "bird-train";

export type BirdMiniSplit = "mini_dev_sqlite" | "mini_dev_mysql" | "mini_dev_pg";
export type BirdDevSplit = "dev_20251106";
export type BirdTrainSplit = "train";
export type BirdSplit = BirdMiniSplit | BirdDevSplit | BirdTrainSplit;
export type BirdDifficulty = "simple" | "moderate" | "challenging";

export type BirdVariantConfig = {
  id: BirdVariantId;
  title: string;
  hfDataset: string;
  defaultSplit: BirdSplit;
  splits: readonly BirdSplit[];
  exampleCount: number;
};

export const BIRD_VARIANTS: Record<BirdVariantId, BirdVariantConfig> = {
  "bird-mini": {
    id: "bird-mini",
    title: "BIRD mini dev",
    hfDataset: "birdsql/bird_mini_dev",
    defaultSplit: "mini_dev_sqlite",
    splits: ["mini_dev_sqlite", "mini_dev_mysql", "mini_dev_pg"],
    exampleCount: 500,
  },
  "bird-dev": {
    id: "bird-dev",
    title: "BIRD dev",
    hfDataset: "birdsql/bird_sql_dev_20251106",
    defaultSplit: "dev_20251106",
    splits: ["dev_20251106"],
    exampleCount: 1534,
  },
  "bird-train": {
    id: "bird-train",
    title: "BIRD train",
    hfDataset: "xu3kev/BIRD-SQL-data-train",
    defaultSplit: "train",
    splits: ["train"],
    exampleCount: 9428,
  },
};

export type BirdExample = {
  id: string;
  dbId: string;
  question: string;
  goldenSql: string;
  evidence: string;
  difficulty?: BirdDifficulty;
};

export type BirdMetricResult = {
  name: string;
  score: number;
  passed: boolean;
  detail?: string;
};

export type BirdCaseResult = {
  id: string;
  dbId: string;
  difficulty?: BirdDifficulty;
  question: string;
  goldenSql: string;
  generatedOutput: string;
  score: number;
  passed: boolean;
  metrics: BirdMetricResult[];
  durationMs: number;
  error?: string;
};

export type BirdBenchmarkOptions = {
  variant?: BirdVariantId;
  tasks?: BirdTask[];
  split?: BirdSplit;
  limit?: number;
  difficulty?: BirdDifficulty[];
  includeEvidence?: boolean;
};

export type BirdEvaluateOptions = {
  agentVersion?: string;
  datasetName?: string;
  baseUrl?: string;
  projectId?: string;
  concurrency?: number;
};

export type BirdBenchmarkMeta = {
  benchmarkId: BirdVariantId;
  split: BirdSplit;
  tasks: string[];
  difficulty: BirdDifficulty[];
  exampleCount: number;
};
