import { resolve } from "node:path";
import { getBenchmarkDataDir } from "../persistence/benchmark-data-dir";

export type BirdBenchmarkVariantId = "bird-mini" | "bird-dev" | "bird-train";

export type BirdArchiveDatabaseDir = "dev_databases" | "train_databases";

export type BirdBenchmarkVariant = {
  id: BirdBenchmarkVariantId;
  title: string;
  hfDataset: string;
  defaultSplit: string;
  splits: readonly string[];
  /** Directory name inside downloaded archives (before normalization). */
  archiveDatabaseDir: BirdArchiveDatabaseDir;
  dataDir: string;
  downloadUrl?: string;
  exampleCount: number;
};

const BIRD_MINI_DRIVE_FILE_ID = "13VLWIwpw5E3d5DUkMvzw7hvHE67a4XkG";

function variantDataDir(id: BirdBenchmarkVariantId): string {
  return resolve(getBenchmarkDataDir(), id);
}

export const BIRD_BENCHMARK_VARIANTS: Record<BirdBenchmarkVariantId, BirdBenchmarkVariant> = {
  "bird-mini": {
    id: "bird-mini",
    title: "BIRD mini dev",
    hfDataset: "birdsql/bird_mini_dev",
    defaultSplit: "mini_dev_sqlite",
    splits: ["mini_dev_sqlite", "mini_dev_mysql", "mini_dev_pg"],
    archiveDatabaseDir: "dev_databases",
    dataDir: variantDataDir("bird-mini"),
    downloadUrl: `https://drive.google.com/uc?export=download&id=${BIRD_MINI_DRIVE_FILE_ID}&confirm=t`,
    exampleCount: 500,
  },
  "bird-dev": {
    id: "bird-dev",
    title: "BIRD dev",
    hfDataset: "birdsql/bird_sql_dev_20251106",
    defaultSplit: "dev_20251106",
    splits: ["dev_20251106"],
    archiveDatabaseDir: "dev_databases",
    dataDir: variantDataDir("bird-dev"),
    downloadUrl: "https://bird-bench.oss-cn-beijing.aliyuncs.com/dev.zip",
    exampleCount: 1534,
  },
  "bird-train": {
    id: "bird-train",
    title: "BIRD train",
    hfDataset: "xu3kev/BIRD-SQL-data-train",
    defaultSplit: "train",
    splits: ["train"],
    archiveDatabaseDir: "train_databases",
    dataDir: variantDataDir("bird-train"),
    downloadUrl: "https://bird-bench.oss-cn-beijing.aliyuncs.com/train.zip",
    exampleCount: 9428,
  },
};

export const BIRD_BENCHMARK_VARIANT_IDS = Object.keys(
  BIRD_BENCHMARK_VARIANTS,
) as BirdBenchmarkVariantId[];

export function getBirdBenchmarkVariant(
  id: string,
): BirdBenchmarkVariant | undefined {
  if (id in BIRD_BENCHMARK_VARIANTS) {
    return BIRD_BENCHMARK_VARIANTS[id as BirdBenchmarkVariantId];
  }
  if (id === "bird") {
    return BIRD_BENCHMARK_VARIANTS["bird-mini"];
  }
  return undefined;
}
