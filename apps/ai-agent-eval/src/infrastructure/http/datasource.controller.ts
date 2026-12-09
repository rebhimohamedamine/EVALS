import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type postgres from "postgres";
import type { CreateDatasetUseCase } from "../../application/use-cases/create-dataset.use-case";
import type { GetDatasetUseCase } from "../../application/use-cases/get-dataset.use-case";
import type {
  DatasetSummary,
  ListDatasetsUseCase,
} from "../../application/use-cases/list-datasets.use-case";
import type { UploadExamplesUseCase } from "../../application/use-cases/upload-examples.use-case";
import type {
  Dataset,
  DatasetExample,
  DatasetId,
} from "../../domain/evaluation";
import {
  BIRD_BENCHMARK_VARIANT_IDS,
  BIRD_BENCHMARK_VARIANTS,
  getBirdBenchmarkVariant,
  type BirdBenchmarkVariant,
} from "../benchmarks/bird-benchmark.config";
import {
  normalizeBirdDatabaseLayout,
  birdDescriptionRelativePath,
  birdSqliteRelativePath,
  hasNormalizedBirdDatabasesSync,
} from "../benchmarks/bird-database-normalize";
import {
  resolveBirdDataDir,
  type BirdArchiveDatabaseDir,
} from "../benchmarks/bird-datasource-layout";
import { ensureBirdDuckDbDatabases } from "../benchmarks/bird-duckdb";
import { streamDownloadToFile } from "../benchmarks/benchmark-download";
import { duckdbSiblingPathFromSqlite } from "../duckdb/sqlite-to-duckdb";
import { getBenchmarkDataDir } from "../persistence/benchmark-data-dir";
import {
  createBenchmarkImportStreamResponse,
  type BenchmarkProgressEvent,
} from "./benchmark-import-stream";

const HF_ROWS_URL = "https://datasets-server.huggingface.co/rows";
const HF_SPLITS_URL = "https://datasets-server.huggingface.co/splits";
const WIKISQL_DATASET = "salesforce/WikiSQL";
const WIKISQL_DOWNLOAD_URL =
  "https://github.com/salesforce/WikiSQL/raw/master/data.tar.bz2";
const DEFAULT_WIKISQL_SPLIT = "dev";
const SPIDER_DATASET = "xlangai/spider";
const SPIDER_DOWNLOAD_URL =
  "https://huggingface.co/datasets/xlangai/spider/resolve/33bb2d632e7e53f1f8150777ee7bfeda5c0853ab/data/spider.zip";
const DEFAULT_SPIDER_SPLIT = "all";
const SPIDER2_LITE_DATASET = "xlang-ai/Spider2/spider2-lite";
const SPIDER2_LITE_JSONL_URL =
  "https://raw.githubusercontent.com/xlang-ai/Spider2/main/spider2-lite/spider2-lite.jsonl";
const SPIDER2_LITE_GOLD_SQL_BASE_URL =
  "https://raw.githubusercontent.com/xlang-ai/Spider2/main/spider2-lite/evaluation_suite/gold/sql";
const DEFAULT_SPIDER2_LITE_SPLIT = "all";
const RELBENCH_DATASET = "relbench";
const DEFAULT_RELBENCH_DATASET = "rel-f1";
const DEFAULT_RELBENCH_TASK = "driver-position";
const DEFAULT_RELBENCH_SPLIT = "test";
const PAGE_SIZE = 100;
const BIRD_UPLOAD_BATCH_SIZE = 250;

const birdTasks = [
  "california_schools",
  "card_games",
  "codebase_community",
  "debit_card_specializing",
  "european_football_2",
  "financial",
  "formula_1",
  "student_club",
  "superhero",
  "thrombosis_prediction",
  "toxicology",
] as const;

const birdDifficulties = ["simple", "moderate", "challenging"] as const;
const wikiSqlSplits = ["train", "dev", "test"] as const;
const wikiSqlAggregators = ["", "MAX", "MIN", "COUNT", "SUM", "AVG"] as const;
const wikiSqlOperators = ["=", ">", "<", "OP"] as const;
const spiderSplits = ["all", "train", "dev", "test"] as const;
const spider2LiteSplits = ["all"] as const;
const relbenchDatasets = [
  "rel-amazon",
  "rel-avito",
  "rel-event",
  "rel-f1",
  "rel-hm",
  "rel-stack",
  "rel-trial",
  "rel-salt",
  "rel-ratebeer",
  "rel-arxiv",
  "rel-mimic",
] as const;
const relbenchSplits = ["train", "val", "test", "all"] as const;

const BEAVER_DATASET = "beaverbench/beaver-query";
const DEFAULT_BEAVER_DATASET = "dw";
const DEFAULT_BEAVER_SETTING = 0;
const beaverDatasets = ["dw", "dw_real", "neutron", "nova"] as const;
const beaverSettings = [0, 1, 2] as const;

type BirdDifficulty = (typeof birdDifficulties)[number];
type WikiSqlSplit = (typeof wikiSqlSplits)[number];
type SpiderSplit = (typeof spiderSplits)[number];
type Spider2LiteSplit = (typeof spider2LiteSplits)[number];
type RelBenchDataset = (typeof relbenchDatasets)[number];
type RelBenchSplit = (typeof relbenchSplits)[number];
type BeaverDataset = (typeof beaverDatasets)[number];
type BeaverSetting = (typeof beaverSettings)[number];

type BenchmarkFilterDefinition = {
  id: string;
  label: string;
  type: "select" | "multiselect" | "text";
  requestKey: string;
  options?: readonly string[];
  defaultValue?: string;
  placeholder?: string;
};

type DatasourceUseCases = {
  createDataset: CreateDatasetUseCase;
  listDatasets: ListDatasetsUseCase;
  uploadExamples: UploadExamplesUseCase;
  getDataset: GetDatasetUseCase;
};

type DatasetServerRow = {
  row?: Record<string, unknown> & {
    db_id?: unknown;
    question?: unknown;
    SQL?: unknown;
    evidence?: unknown;
    difficulty?: unknown;
    question_id?: unknown;
  };
};

type BenchmarkImportRow = {
  input: string;
  output: unknown | null;
  groundTruth: string;
  metadata: Record<string, unknown>;
};

type BenchmarkJsonArtifact = {
  name: string;
  loadedAt: string;
  datasetName: string;
  datasetId: string;
  versionId: string;
  sourceMetadata: Record<string, unknown>;
  examples: BenchmarkImportRow[];
};

type NlToSqlBenchmarkResponseParams = {
  benchmarkId: string;
  benchmarkTitle: string;
  benchmarkDataset: string;
  benchmarkFamily?: string;
  split: string;
  dataset: Dataset;
  versionId: string;
  imported: number;
  benchmarkFiles: string[];
  sourceMetadata: Record<string, unknown>;
  examples: unknown[];
  progress?: BenchmarkProgressEvent[];
  assets: {
    dataDir?: string | null;
    datasourceRoot?: string | null;
    archivePath?: string | null;
    downloaded?: boolean;
    databasesRoot?: string | null;
    databasesAvailable?: number;
  };
};

function nlToSqlBenchmarkResponse(params: NlToSqlBenchmarkResponseParams) {
  return {
    benchmark: {
      id: params.benchmarkId,
      title: params.benchmarkTitle,
      family: params.benchmarkFamily ?? "nl-to-sql",
      dataset: params.benchmarkDataset,
      split: params.split,
    },
    dataset: params.dataset,
    versionId: params.versionId,
    imported: params.imported,
    benchmarkFile: params.benchmarkFiles[0],
    benchmarkFiles: params.benchmarkFiles,
    sourceMetadata: params.sourceMetadata,
    assets: params.assets,
    progress: params.progress ?? [],
    examples: params.examples,
  };
}

const importBirdSchema = z.object({
  projectId: z.string().min(1).optional(),
  datasetName: z.string().min(1).optional(),
  split: z.string().min(1).optional(),
  config: z.string().min(1).optional(),
  task: z.string().min(1).optional(),
  tasks: z.array(z.string().min(1)).optional(),
  difficulty: z
    .union([z.enum(birdDifficulties), z.array(z.enum(birdDifficulties))])
    .optional(),
  limit: z.number().int().positive().optional(),
  datasourceRoot: z.string().min(1).optional(),
  sqliteRoot: z.string().min(1).optional(),
  appendBenchmarkFile: z.boolean().optional(),
  // Re-upload examples and rewrite task files even if this dataset/version
  // was already imported. Off by default: re-importing the same split
  // otherwise reuses existing rows, since every example upload used to be a
  // blind, unbounded append.
  forceReimport: z.boolean().optional().default(false),
  phase: z.enum(["download", "import", "full"]).optional().default("full"),
});

type ImportBirdCommand = z.infer<typeof importBirdSchema>;

const importWikiSqlSchema = z.object({
  projectId: z.string().min(1).optional(),
  datasetName: z.string().min(1).optional(),
  split: z.enum(wikiSqlSplits).optional().default(DEFAULT_WIKISQL_SPLIT),
  tableId: z.string().min(1).optional(),
  tableIds: z.array(z.string().min(1)).optional(),
  limit: z.number().int().positive().optional(),
  dataDir: z.string().min(1).optional(),
  downloadUrl: z.string().url().optional(),
  appendBenchmarkFile: z.boolean().optional(),
  // Re-upload examples and rewrite task files even if this dataset/version
  // was already imported. Off by default: re-importing the same split
  // otherwise reuses existing rows, since every example upload used to be a
  // blind, unbounded append.
  forceReimport: z.boolean().optional().default(false),
});

type ImportWikiSqlCommand = z.infer<typeof importWikiSqlSchema>;

const importSpiderSchema = z.object({
  projectId: z.string().min(1).optional(),
  datasetName: z.string().min(1).optional(),
  split: z.enum(spiderSplits).optional().default(DEFAULT_SPIDER_SPLIT),
  databaseId: z.string().min(1).optional(),
  databaseIds: z.array(z.string().min(1)).optional(),
  limit: z.number().int().positive().optional(),
  dataDir: z.string().min(1).optional(),
  downloadUrl: z.string().url().optional(),
  appendBenchmarkFile: z.boolean().optional(),
  // Re-upload examples and rewrite task files even if this dataset/version
  // was already imported. Off by default: re-importing the same split
  // otherwise reuses existing rows, since every example upload used to be a
  // blind, unbounded append.
  forceReimport: z.boolean().optional().default(false),
});

type ImportSpiderCommand = z.infer<typeof importSpiderSchema>;

const importSpider2LiteSchema = z.object({
  projectId: z.string().min(1).optional(),
  datasetName: z.string().min(1).optional(),
  split: z
    .enum(spider2LiteSplits)
    .optional()
    .default(DEFAULT_SPIDER2_LITE_SPLIT),
  databaseId: z.string().min(1).optional(),
  databaseIds: z.array(z.string().min(1)).optional(),
  limit: z.number().int().positive().optional(),
  dataDir: z.string().min(1).optional(),
  dataUrl: z.string().url().optional(),
  goldSqlBaseUrl: z.string().url().optional(),
  appendBenchmarkFile: z.boolean().optional(),
  // Re-upload examples and rewrite task files even if this dataset/version
  // was already imported. Off by default: re-importing the same split
  // otherwise reuses existing rows, since every example upload used to be a
  // blind, unbounded append.
  forceReimport: z.boolean().optional().default(false),
});

type ImportSpider2LiteCommand = z.infer<typeof importSpider2LiteSchema>;

const importRelBenchSchema = z.object({
  projectId: z.string().min(1).optional(),
  datasetName: z.string().min(1).optional(),
  dataset: z
    .enum(relbenchDatasets)
    .optional()
    .default(DEFAULT_RELBENCH_DATASET),
  split: z.enum(relbenchSplits).optional().default(DEFAULT_RELBENCH_SPLIT),
  task: z.string().min(1).optional(),
  tasks: z.array(z.string().min(1)).optional(),
  limit: z.number().int().positive().optional(),
  dataDir: z.string().min(1).optional(),
  cacheDir: z.string().min(1).optional(),
  pythonBin: z.string().min(1).optional(),
  download: z.boolean().optional().default(true),
  appendBenchmarkFile: z.boolean().optional(),
  // Re-upload examples and rewrite task files even if this dataset/version
  // was already imported. Off by default: re-importing the same split
  // otherwise reuses existing rows, since every example upload used to be a
  // blind, unbounded append.
  forceReimport: z.boolean().optional().default(false),
});

type ImportRelBenchCommand = z.infer<typeof importRelBenchSchema>;

const importBeaverSchema = z.object({
  projectId: z.string().min(1).optional(),
  datasetName: z.string().min(1).optional(),
  dataset: z.enum(beaverDatasets).optional().default(DEFAULT_BEAVER_DATASET),
  datasets: z.array(z.enum(beaverDatasets)).optional(),
  setting: z
    .union([z.literal(0), z.literal(1), z.literal(2)])
    .optional()
    .default(DEFAULT_BEAVER_SETTING),
  settings: z
    .array(z.union([z.literal(0), z.literal(1), z.literal(2)]))
    .optional(),
  sampleSize: z.number().int().positive().optional(),
  limit: z.number().int().positive().optional(),
  dataDir: z.string().min(1).optional(),
  cacheDir: z.string().min(1).optional(),
  pythonBin: z.string().min(1).optional(),
  download: z.boolean().optional().default(true),
  // The underlying database content (anonymized MySQL dumps) lives in a
  // separate ~262MB gated archive alongside the question/schema metadata.
  // Downloaded by default so SQL can actually be executed and graded, not
  // just read; opt out for quick metadata-only imports.
  includeDatabases: z.boolean().optional().default(true),
  forceDatabases: z.boolean().optional().default(false),
  appendBenchmarkFile: z.boolean().optional(),
  // Re-upload examples and rewrite task files even if this dataset/version
  // was already imported. Off by default: re-importing the same
  // datasets+setting combo is otherwise a no-op that reuses existing rows,
  // since every example upload used to be a blind, unbounded append.
  forceReimport: z.boolean().optional().default(false),
});

type ImportBeaverCommand = z.infer<typeof importBeaverSchema>;

type BeaverRawExample = {
  question?: unknown;
  sql?: unknown;
  query?: unknown;
  db_id?: unknown;
  db_source?: unknown;
  dataset?: unknown;
  question_id?: unknown;
  tables?: unknown;
  join_keys?: unknown;
  column_mapping?: unknown;
  domain_knowledge?: unknown;
  subquery_decomposition?: unknown;
};

type BeaverExportFile = {
  dev?: unknown;
  devTables?: unknown;
  devSampled?: unknown;
  databaseIds?: string[];
  missingDatabaseIds?: string[];
};

type BeaverExportDataset = {
  name: string;
  rowCount?: number;
  tableCount?: number;
  files?: BeaverExportFile;
};

type BeaverDatabaseManifestEntry = {
  format?: string;
  files: string[];
  tables?: string[];
  sizeBytes?: number;
};

type BeaverDatabases = {
  dir: string;
  manifest: string;
  count: number;
  databases: Record<string, BeaverDatabaseManifestEntry>;
};

type BeaverExport = {
  datasets: BeaverExportDataset[];
  outputDir: string;
  cacheDir?: string | null;
  databases?: BeaverDatabases;
};

type WikiSqlRawExample = {
  phase?: unknown;
  question?: unknown;
  table_id?: unknown;
  sql?: {
    sel?: unknown;
    agg?: unknown;
    conds?: unknown;
  };
};

type WikiSqlRawTable = {
  id?: unknown;
  header?: unknown;
  types?: unknown;
  name?: unknown;
  page_title?: unknown;
  section_title?: unknown;
  caption?: unknown;
  rows?: unknown;
};

type SpiderRawExample = {
  db_id?: unknown;
  question?: unknown;
  query?: unknown;
  question_toks?: unknown;
  query_toks?: unknown;
};

type SpiderRawTable = {
  db_id?: unknown;
  table_names_original?: unknown;
  table_names?: unknown;
  column_names_original?: unknown;
  column_names?: unknown;
  column_types?: unknown;
  primary_keys?: unknown;
  foreign_keys?: unknown;
};

type Spider2LiteRawExample = {
  instance_id?: unknown;
  db_id?: unknown;
  db?: unknown;
  db_or_proj?: unknown;
  question?: unknown;
  instruction?: unknown;
  sql?: unknown;
  query?: unknown;
  external_knowledge?: unknown;
  temporal?: unknown;
};

type RelBenchExportTask = {
  name: string;
  type?: unknown;
  entityTable?: unknown;
  targetColumn?: unknown;
  timeColumn?: unknown;
  evalMetric?: unknown;
  splits?: Array<{
    name?: unknown;
    path?: unknown;
    rowCount?: unknown;
    columns?: unknown;
  }>;
  examples?: Array<{
    caseId?: unknown;
    input?: unknown;
    groundTruth?: unknown;
    split?: unknown;
    rowIndex?: unknown;
    row?: unknown;
  }>;
};

type RelBenchExport = {
  dataset: string;
  outputDir: string;
  cacheDir?: string | null;
  availableTasks?: string[];
  datasource?: {
    root?: unknown;
    tablesDir?: unknown;
    tables?: Array<{
      name?: unknown;
      path?: unknown;
      rowCount?: unknown;
      columns?: unknown;
    }>;
  };
  tasks: RelBenchExportTask[];
};

class BenchmarkProgress {
  private current = 0;
  private lastRenderedKey = "";
  readonly events: BenchmarkProgressEvent[] = [];

  constructor(
    private readonly benchmark: string,
    private readonly totalSteps: number,
    private readonly onEvent?: (event: BenchmarkProgressEvent) => void,
  ) {}

  step(label: string) {
    this.current += 1;
    this.render(label, this.current, this.totalSteps);
  }

  tick(label: string, current: number, total: number) {
    this.render(label, current, total);
  }

  done(label: string) {
    this.render(label, this.totalSteps, this.totalSteps);
  }

  private render(label: string, current: number, total: number) {
    const ratio = total > 0 ? Math.min(1, Math.max(0, current / total)) : 0;
    const percent = Math.round(ratio * 100);
    const key = label.startsWith("downloading ")
      ? `${label}:${Math.floor(percent / 5) * 5}`
      : `${label}:${percent}`;
    if (key === this.lastRenderedKey) return;
    this.lastRenderedKey = key;
    this.events.push({
      benchmark: this.benchmark,
      label,
      current,
      total,
      percent,
      timestamp: new Date().toISOString(),
    });
    this.onEvent?.(this.events[this.events.length - 1]!);
  }
}

function shouldRetry(status: number | undefined): boolean {
  return status === 408 || status === 429 || (status != null && status >= 500);
}

async function fetchJson<T>(
  url: string,
  label: string,
  attempt = 0,
): Promise<T> {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      if (attempt < 2 && shouldRetry(response.status)) {
        await new Promise((resolve) =>
          setTimeout(resolve, 500 * (attempt + 1)),
        );
        return fetchJson<T>(url, label, attempt + 1);
      }
      throw new Error(`${label} returned ${response.status}`);
    }
    return (await response.json()) as T;
  } catch (error) {
    if (attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
      return fetchJson<T>(url, label, attempt + 1);
    }
    throw error;
  }
}

async function resolveBirdConfig(
  hfDataset: string,
  split: string,
  configured?: string,
): Promise<string> {
  if (configured) return configured;

  const payload = await fetchJson<{
    splits?: Array<{ split?: string; config?: string }>;
  }>(
    `${HF_SPLITS_URL}?dataset=${encodeURIComponent(hfDataset)}`,
    "HuggingFace splits API",
  );
  const splits = Array.isArray(payload.splits) ? payload.splits : [];
  const exact = splits.find(
    (entry) => entry.split === split && typeof entry.config === "string",
  );
  if (exact?.config) return exact.config;
  const configMatch = splits.find(
    (entry) => entry.config === split && typeof entry.config === "string",
  );
  return configMatch?.config ?? split;
}

function normalizeDifficulties(
  difficulty: ImportBirdCommand["difficulty"],
): Set<BirdDifficulty> | null {
  if (!difficulty) return null;
  const values = Array.isArray(difficulty) ? difficulty : [difficulty];
  return values.length > 0 ? new Set(values) : null;
}

function normalizeTasks(command: ImportBirdCommand): Set<string> | null {
  const values = command.tasks ?? (command.task ? [command.task] : []);
  return values.length > 0 ? new Set(values) : null;
}

function birdImportVersionKey(params: {
  variantId: string;
  split: string;
  body: ImportBirdCommand;
}): { versionId: string; tasks: string[]; difficulties: string[] } {
  const taskFilter = normalizeTasks(params.body);
  const difficultyFilter = normalizeDifficulties(params.body.difficulty);
  const tasks = taskFilter ? Array.from(taskFilter) : ["all"];
  const difficulties = difficultyFilter
    ? Array.from(difficultyFilter)
    : ["all"];
  return {
    versionId: `benchmark:${params.variantId}:${params.split}:${tasks.join(",")}:${difficulties.join(",")}`,
    tasks,
    difficulties,
  };
}

function resolveDatasourceRoot(
  command: ImportBirdCommand,
  variant: BirdBenchmarkVariant,
): string | null {
  return (
    command.sqliteRoot ??
    command.datasourceRoot ??
    process.env["BIRD_SQLITE_ROOT"] ??
    process.env["BIRD_DATASET_ROOT"] ??
    process.env["BIRD_DB_ROOT"] ??
    variant.dataDir
  );
}

function sqlitePathForDb(dbId: string, datasourceRoot: string | null) {
  const relativeSqlitePath = birdSqliteRelativePath(dbId);
  const relativeDescriptionPath = birdDescriptionRelativePath(dbId);

  if (!datasourceRoot) {
    return {
      datasourceRoot: null,
      sqlitePath: null,
      sqliteExists: false,
      databaseDescriptionPath: null,
      databaseDescriptionExists: false,
      relativeSqlitePath,
      relativeDescriptionPath,
    };
  }

  const sqlitePath = resolve(datasourceRoot, relativeSqlitePath);
  const databaseDescriptionPath = resolve(
    datasourceRoot,
    relativeDescriptionPath,
  );
  return {
    datasourceRoot,
    sqlitePath,
    sqliteExists: existsSync(sqlitePath),
    databaseDescriptionPath,
    databaseDescriptionExists: existsSync(databaseDescriptionPath),
    relativeSqlitePath,
    relativeDescriptionPath,
  };
}

function findFilesByName(
  searchRoot: string,
  fileName: string,
  maxDepth = 4,
): string[] {
  if (!existsSync(searchRoot) || maxDepth < 0) return [];

  const matches: string[] = [];
  let entries;
  try {
    entries = readdirSync(searchRoot, { withFileTypes: true });
  } catch {
    return matches;
  }

  for (const entry of entries) {
    const entryPath = resolve(searchRoot, entry.name);
    if (entry.isFile() && entry.name === fileName) {
      matches.push(entryPath);
      continue;
    }
    if (entry.isDirectory()) {
      matches.push(...findFilesByName(entryPath, fileName, maxDepth - 1));
    }
  }

  return matches;
}

async function ensureBirdNestedDatabaseArchives(
  packageRoot: string,
  archiveDatabaseDir: BirdArchiveDatabaseDir,
): Promise<void> {
  const zipName = `${archiveDatabaseDir}.zip`;
  for (const zipPath of findFilesByName(packageRoot, zipName)) {
    const destination = dirname(zipPath);
    const extractedDir = resolve(destination, archiveDatabaseDir);
    if (existsSync(extractedDir)) {
      try {
        if (statSync(extractedDir).isDirectory()) {
          continue;
        }
      } catch {
        // fall through and try extracting again
      }
    }
    await extractZip(zipPath, destination);
  }
}

function hasBirdDatasource(dataDir: string, tasks: Iterable<string>): boolean {
  return hasNormalizedBirdDatabasesSync(dataDir, tasks);
}

async function downloadFile(
  url: string,
  path: string,
  options: {
    label?: string;
    progress?: BenchmarkProgress;
  } = {},
): Promise<void> {
  await streamDownloadToFile(url, path, {
    label: options.label,
    onProgress: options.progress
      ? (label, current, total) => options.progress?.tick(label, current, total)
      : undefined,
  });
}

async function extractZip(zipPath: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true });
  const command = process.platform === "win32" ? "powershell.exe" : "unzip";
  const args =
    process.platform === "win32"
      ? [
          "-NoProfile",
          "-Command",
          "& { param($zip, $destination) Expand-Archive -LiteralPath $zip -DestinationPath $destination -Force }",
          zipPath,
          destination,
        ]
      : ["-o", zipPath, "-d", destination];

  await new Promise<void>((resolvePromise, reject) => {
    let output = "";
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => {
      output += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      output += String(chunk);
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolvePromise();
        return;
      }
      reject(
        new Error(
          `Failed to extract BIRD datasource zip with exit code ${code}. ${output.trim()}`,
        ),
      );
    });
  });
}

async function extractTarBz2(
  archivePath: string,
  destination: string,
): Promise<void> {
  await mkdir(destination, { recursive: true });

  await new Promise<void>((resolvePromise, reject) => {
    let output = "";
    const child = spawn("tar", ["-xjf", archivePath, "-C", destination], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk) => {
      output += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      output += String(chunk);
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolvePromise();
        return;
      }
      reject(
        new Error(
          `Failed to extract WikiSQL data.tar.bz2 with exit code ${code}. ${output.trim()}`,
        ),
      );
    });
  });
}

async function cleanupBirdExtractArtifacts(dataDir: string): Promise<void> {
  for (const name of ["minidev", "__MACOSX"]) {
    await rm(resolve(dataDir, name), { recursive: true, force: true });
  }
}

async function ensureBirdDatasource(params: {
  variant: BirdBenchmarkVariant;
  datasourceRoot: string | null;
  tasks: Iterable<string>;
  progress?: BenchmarkProgress;
}): Promise<{ datasourceRoot: string | null; downloaded: boolean }> {
  const dataDir = resolveBirdDataDir(
    params.variant,
    params.datasourceRoot,
    params.tasks,
  );

  if (hasBirdDatasource(dataDir, params.tasks)) {
    params.progress?.step("found existing BIRD database files");
    return { datasourceRoot: dataDir, downloaded: false };
  }

  params.progress?.step("checking nested database archives");
  await ensureBirdNestedDatabaseArchives(
    dataDir,
    params.variant.archiveDatabaseDir,
  );
  await normalizeBirdDatabaseLayout({
    dataDir,
    archiveDatabaseDir: params.variant.archiveDatabaseDir,
  });
  await cleanupBirdExtractArtifacts(dataDir);

  if (hasBirdDatasource(dataDir, params.tasks)) {
    params.progress?.step("found existing BIRD database files");
    return { datasourceRoot: dataDir, downloaded: false };
  }

  const downloadUrl = params.variant.downloadUrl;
  if (!downloadUrl) {
    return { datasourceRoot: dataDir, downloaded: false };
  }

  const zipPath = resolve(dataDir, `${params.variant.id}-${Date.now()}.zip`);
  params.progress?.step(
    `downloading ${params.variant.title} datasource archive`,
  );
  await downloadFile(downloadUrl, zipPath, {
    label: `${params.variant.title} datasource`,
    progress: params.progress,
  });
  params.progress?.step("extracting BIRD datasource archive");
  await extractZip(zipPath, dataDir);
  await rm(zipPath, { force: true });
  await ensureBirdNestedDatabaseArchives(
    dataDir,
    params.variant.archiveDatabaseDir,
  );
  params.progress?.step("normalizing BIRD database layout");
  await normalizeBirdDatabaseLayout({
    dataDir,
    archiveDatabaseDir: params.variant.archiveDatabaseDir,
  });
  await cleanupBirdExtractArtifacts(dataDir);

  if (!hasBirdDatasource(dataDir, params.tasks)) {
    throw new Error(
      `${params.variant.title} SQLite files were downloaded, but not found under ${dataDir}/database. ` +
        `Expected per-database folders inside the extracted archive.`,
    );
  }

  params.progress?.step("BIRD datasource archive ready");
  return { datasourceRoot: dataDir, downloaded: true };
}

function isBirdDifficulty(value: unknown): value is BirdDifficulty {
  return value === "simple" || value === "moderate" || value === "challenging";
}

function parseBirdRow(params: {
  raw: DatasetServerRow;
  variant: BirdBenchmarkVariant;
  split: string;
  config: string;
  datasourceRoot: string | null;
  rowIndex: number;
}): BenchmarkImportRow | null {
  const row = params.raw.row;
  if (!row) return null;
  if (typeof row.db_id !== "string") return null;
  if (typeof row.question !== "string") return null;
  if (typeof row.SQL !== "string") return null;

  const questionId =
    typeof row.question_id === "number" || typeof row.question_id === "string"
      ? String(row.question_id)
      : `${params.rowIndex}`;
  const difficulty = isBirdDifficulty(row.difficulty) ? row.difficulty : null;

  const datasource = sqlitePathForDb(row.db_id, params.datasourceRoot);
  const duckdbPath = datasource.sqlitePath
    ? duckdbSiblingPathFromSqlite(datasource.sqlitePath)
    : null;

  return {
    input: row.question,
    output: null,
    groundTruth: row.SQL,
    metadata: {
      caseId: `${row.db_id}__${questionId}`,
      benchmarkId: params.variant.id,
      benchmarkName: params.variant.id,
      benchmarkTitle: params.variant.title,
      benchmarkDataset: params.variant.hfDataset,
      benchmarkSplit: params.split,
      benchmarkConfig: params.config,
      benchmarkTask: row.db_id,
      datasourceKind: "benchmark",
      datasourceBenchmark: params.variant.id,
      datasourcePath: datasource.sqlitePath,
      datasourceRoot: datasource.datasourceRoot,
      sqlitePath: datasource.sqlitePath,
      ...(duckdbPath ? { duckdbPath } : {}),
      duckdbExists: Boolean(duckdbPath && existsSync(duckdbPath)),
      sqliteExists: datasource.sqliteExists,
      databaseDescriptionPath: datasource.databaseDescriptionPath,
      databaseDescriptionExists: datasource.databaseDescriptionExists,
      relativeSqlitePath: datasource.relativeSqlitePath,
      relativeDescriptionPath: datasource.relativeDescriptionPath,
      birdDbId: row.db_id,
      birdQuestionId: questionId,
      birdQuestion: row.question,
      birdEvidence: typeof row.evidence === "string" ? row.evidence : "",
      ...(difficulty
        ? { birdDifficulty: difficulty, complexity: difficulty }
        : {}),
      birdGroundTruthSql: row.SQL,
      rawBenchmarkRow: row,
    },
  };
}

async function loadBirdRows(
  command: ImportBirdCommand,
  variant: BirdBenchmarkVariant,
  progress?: BenchmarkProgress,
  options: { skipDownload?: boolean } = {},
): Promise<{
  rows: BenchmarkImportRow[];
  split: string;
  config: string;
  tasks: string[];
  difficulties: string[];
  datasourceRoot: string | null;
  datasourceDownloaded: boolean;
}> {
  const split = command.split ?? variant.defaultSplit;
  progress?.step("resolving HuggingFace dataset config");
  const config = await resolveBirdConfig(
    variant.hfDataset,
    split,
    command.config,
  );
  const taskFilter = normalizeTasks(command);
  const difficultyFilter = normalizeDifficulties(command.difficulty);
  const datasourceCheckTasks =
    taskFilter != null
      ? Array.from(taskFilter)
      : variant.id === "bird-mini"
        ? [...birdTasks]
        : [];

  let datasourceRoot: string | null;
  let datasourceDownloaded = false;
  if (options.skipDownload) {
    const dataDir = resolveBirdDataDir(
      variant,
      resolveDatasourceRoot(command, variant),
      datasourceCheckTasks,
    );
    if (!hasBirdDatasource(dataDir, datasourceCheckTasks)) {
      throw new Error(
        `${variant.title} databases are not on disk under ${dataDir}/database. ` +
          `Run the download phase first.`,
      );
    }
    progress?.step("using existing on-disk BIRD databases");
    datasourceRoot = dataDir;
  } else {
    const datasource = await ensureBirdDatasource({
      variant,
      datasourceRoot: resolveDatasourceRoot(command, variant),
      tasks: datasourceCheckTasks,
      progress,
    });
    datasourceRoot = datasource.datasourceRoot;
    datasourceDownloaded = datasource.downloaded;
  }

  const rows: BenchmarkImportRow[] = [];
  let offset = 0;
  let totalRows: number | null = null;

  progress?.step("loading BIRD questions from HuggingFace");
  while (true) {
    if (command.limit != null && rows.length >= command.limit) break;
    if (totalRows != null && offset >= totalRows) break;

    const hasFilters = Boolean(taskFilter || difficultyFilter);
    const length =
      command.limit != null && !hasFilters
        ? Math.min(PAGE_SIZE, command.limit - rows.length)
        : PAGE_SIZE;
    const url =
      `${HF_ROWS_URL}?dataset=${encodeURIComponent(variant.hfDataset)}` +
      `&config=${encodeURIComponent(config)}` +
      `&split=${encodeURIComponent(split)}` +
      `&offset=${offset}` +
      `&length=${length}`;

    const page = await fetchJson<{
      rows?: Array<DatasetServerRow & { row_idx?: number }>;
      num_rows_total?: number;
    }>(url, "HuggingFace rows API");
    const pageRows = Array.isArray(page.rows) ? page.rows : [];
    totalRows =
      typeof page.num_rows_total === "number" ? page.num_rows_total : totalRows;
    if (pageRows.length === 0) break;

    const rowTotal = totalRows ?? offset + pageRows.length;
    progress?.tick(
      "loading BIRD questions from HuggingFace",
      offset + pageRows.length,
      rowTotal,
    );

    for (const raw of pageRows) {
      const rowIndex =
        typeof raw.row_idx === "number" ? raw.row_idx : offset + rows.length;
      const row = parseBirdRow({
        raw,
        variant,
        split,
        config,
        datasourceRoot,
        rowIndex,
      });
      if (!row) continue;
      if (taskFilter && !taskFilter.has(row.metadata.birdDbId as string)) {
        continue;
      }
      if (
        difficultyFilter &&
        !difficultyFilter.has(row.metadata.birdDifficulty as BirdDifficulty)
      ) {
        continue;
      }
      rows.push(row);
      if (command.limit != null && rows.length >= command.limit) break;
    }

    offset += pageRows.length;
  }

  if (rows.length === 0) {
    throw new Error(
      `No ${variant.title} rows matched the requested import filters.`,
    );
  }

  if (datasourceRoot) {
    const databaseIds = [
      ...new Set(
        rows
          .map((row) => row.metadata.birdDbId)
          .filter(
            (databaseId): databaseId is string =>
              typeof databaseId === "string",
          ),
      ),
    ];
    progress?.step("ensuring BIRD SQLite databases have DuckDB copies");
    await ensureBirdDuckDbDatabases({
      datasourceRoot,
      databaseIds,
      onProgress: (current, total, databaseId, action) => {
        progress?.tick(
          action === "skip"
            ? `DuckDB already exists for ${databaseId}`
            : `converting ${databaseId} to DuckDB`,
          current,
          total,
        );
      },
    });
    progress?.step("DuckDB conversion complete");

    for (const row of rows) {
      const databaseId = row.metadata.birdDbId;
      if (typeof databaseId !== "string") continue;
      const sqlite = sqlitePathForDb(databaseId, datasourceRoot);
      if (!sqlite.sqlitePath) continue;
      const duckdbPath = duckdbSiblingPathFromSqlite(sqlite.sqlitePath);
      row.metadata.duckdbPath = duckdbPath;
      row.metadata.duckdbExists = existsSync(duckdbPath);
    }
  }

  return {
    rows,
    split,
    config,
    tasks: taskFilter ? Array.from(taskFilter) : ["all"],
    difficulties: difficultyFilter ? Array.from(difficultyFilter) : ["all"],
    datasourceRoot,
    datasourceDownloaded,
  };
}

function defaultWikiSqlRoot(): string {
  return resolve(getBenchmarkDataDir(), "wikisql");
}

function resolveWikiSqlDataDir(command: ImportWikiSqlCommand): string {
  const configured =
    command.dataDir ??
    process.env["WIKISQL_DATA_DIR"] ??
    process.env["WIKISQL_ROOT"] ??
    defaultWikiSqlRoot();
  const direct = resolve(configured);
  const nested = resolve(direct, "data");

  if (existsSync(resolve(direct, `${command.split}.jsonl`))) return direct;
  if (existsSync(resolve(nested, `${command.split}.jsonl`))) return nested;
  return direct;
}

function hasWikiSqlData(dataDir: string, split: WikiSqlSplit): boolean {
  return (
    existsSync(resolve(dataDir, `${split}.jsonl`)) &&
    existsSync(resolve(dataDir, `${split}.tables.jsonl`))
  );
}

async function ensureWikiSqlData(params: {
  command: ImportWikiSqlCommand;
  progress: BenchmarkProgress;
}): Promise<{
  dataDir: string;
  downloaded: boolean;
  archivePath: string | null;
}> {
  const dataDir = resolveWikiSqlDataDir(params.command);
  if (hasWikiSqlData(dataDir, params.command.split)) {
    params.progress.step(`found WikiSQL ${params.command.split} files`);
    return { dataDir, downloaded: false, archivePath: null };
  }

  const root = params.command.dataDir
    ? resolve(params.command.dataDir)
    : defaultWikiSqlRoot();
  const archivePath = resolve(root, "data.tar.bz2");
  params.progress.step("downloading WikiSQL archive");
  await downloadFile(
    params.command.downloadUrl ?? WIKISQL_DOWNLOAD_URL,
    archivePath,
    {
      label: "WikiSQL datasource",
      progress: params.progress,
    },
  );

  params.progress.step("extracting WikiSQL archive");
  await extractTarBz2(archivePath, root);

  const extractedDataDir = resolveWikiSqlDataDir({
    ...params.command,
    dataDir: root,
  });
  if (!hasWikiSqlData(extractedDataDir, params.command.split)) {
    throw new Error(
      `WikiSQL archive was extracted, but ${params.command.split}.jsonl and ${params.command.split}.tables.jsonl were not found under ${root}.`,
    );
  }

  return { dataDir: extractedDataDir, downloaded: true, archivePath };
}

async function readJsonl<T>(path: string): Promise<T[]> {
  const raw = await readFile(path, "utf8");
  return raw
    .split(/\r?\n/g)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);
}

function quoteSqlIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function sqlValue(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number")
    return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "boolean") return value ? "1" : "0";
  return `'${String(value).replace(/'/g, "''")}'`;
}

function wikiSqlTableFromRaw(raw: WikiSqlRawTable): {
  id: string;
  header: string[];
  types?: string[];
  name?: string;
  pageTitle?: string;
  sectionTitle?: string;
  caption?: string;
} | null {
  if (typeof raw.id !== "string") return null;
  if (
    !Array.isArray(raw.header) ||
    !raw.header.every((value) => typeof value === "string")
  ) {
    return null;
  }

  return {
    id: raw.id,
    header: raw.header,
    ...(Array.isArray(raw.types) &&
    raw.types.every((value) => typeof value === "string")
      ? { types: raw.types }
      : {}),
    ...(typeof raw.name === "string" ? { name: raw.name } : {}),
    ...(typeof raw.page_title === "string"
      ? { pageTitle: raw.page_title }
      : {}),
    ...(typeof raw.section_title === "string"
      ? { sectionTitle: raw.section_title }
      : {}),
    ...(typeof raw.caption === "string" ? { caption: raw.caption } : {}),
  };
}

function wikiSqlConditions(raw: unknown): Array<{
  columnIndex: number;
  operator: string;
  value: unknown;
}> {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((condition) => {
    if (!Array.isArray(condition) || condition.length < 3) return [];
    const [columnIndex, operatorIndex, value] = condition;
    if (typeof columnIndex !== "number") return [];
    return [
      {
        columnIndex,
        operator:
          wikiSqlOperators[
            typeof operatorIndex === "number" ? operatorIndex : 3
          ] ?? "OP",
        value,
      },
    ];
  });
}

function buildWikiSqlGoldenSql(params: {
  tableId: string;
  header: string[];
  selectColumnIndex: number;
  aggregatorIndex: number;
  conditions: Array<{ columnIndex: number; operator: string; value: unknown }>;
}) {
  const selectColumn =
    params.header[params.selectColumnIndex] ?? `col${params.selectColumnIndex}`;
  const aggregator = wikiSqlAggregators[params.aggregatorIndex] ?? "";
  const selectExpression = aggregator
    ? `${aggregator}(${quoteSqlIdentifier(selectColumn)})`
    : quoteSqlIdentifier(selectColumn);
  const where = params.conditions
    .map((condition) => {
      const column =
        params.header[condition.columnIndex] ?? `col${condition.columnIndex}`;
      return `${quoteSqlIdentifier(column)} ${condition.operator} ${sqlValue(condition.value)}`;
    })
    .join(" AND ");

  return `SELECT ${selectExpression} FROM ${quoteSqlIdentifier(params.tableId)}${
    where ? ` WHERE ${where}` : ""
  }`;
}

function parseWikiSqlRow(params: {
  raw: WikiSqlRawExample;
  index: number;
  split: WikiSqlSplit;
  table: ReturnType<typeof wikiSqlTableFromRaw> | undefined;
  dataDir: string;
}): BenchmarkImportRow | null {
  if (typeof params.raw.question !== "string") return null;
  if (typeof params.raw.table_id !== "string") return null;
  if (!params.raw.sql || typeof params.raw.sql.sel !== "number") return null;

  const aggregatorIndex =
    typeof params.raw.sql.agg === "number" ? params.raw.sql.agg : 0;
  const conditions = wikiSqlConditions(params.raw.sql.conds);
  const header = params.table?.header ?? [];
  const goldenSql = buildWikiSqlGoldenSql({
    tableId: params.raw.table_id,
    header,
    selectColumnIndex: params.raw.sql.sel,
    aggregatorIndex,
    conditions,
  });
  const sqlitePath = resolve(params.dataDir, `${params.split}.db`);
  const duckdbPath = duckdbSiblingPathFromSqlite(sqlitePath);

  return {
    input: params.raw.question,
    output: null,
    groundTruth: goldenSql,
    metadata: {
      caseId: `wikisql:${params.split}:${params.raw.table_id}:${params.index}`,
      benchmarkId: "wikisql",
      benchmarkName: "wikisql",
      benchmarkTitle: "WikiSQL",
      benchmarkDataset: WIKISQL_DATASET,
      benchmarkSplit: params.split,
      benchmarkTask: params.raw.table_id,
      datasourceKind: "benchmark",
      datasourceBenchmark: "wikisql",
      datasourcePath: sqlitePath,
      datasourceRoot: params.dataDir,
      sqlitePath,
      duckdbPath,
      sqliteExists: existsSync(sqlitePath),
      wikiSqlTableId: params.raw.table_id,
      wikiSqlQuestion: params.raw.question,
      wikiSqlGoldenSql: goldenSql,
      wikiSqlSelectColumnIndex: params.raw.sql.sel,
      wikiSqlSelectColumn:
        header[params.raw.sql.sel] ?? `col${params.raw.sql.sel}`,
      wikiSqlAggregator: wikiSqlAggregators[aggregatorIndex] || "NONE",
      wikiSqlConditions: conditions,
      wikiSqlTableHeader: header,
      wikiSqlTableTypes: params.table?.types,
      wikiSqlTableName: params.table?.name,
      wikiSqlPageTitle: params.table?.pageTitle,
      rawBenchmarkRow: params.raw,
    },
  };
}

async function loadWikiSqlRows(params: {
  command: ImportWikiSqlCommand;
  progress: BenchmarkProgress;
}): Promise<{
  rows: BenchmarkImportRow[];
  split: WikiSqlSplit;
  dataDir: string;
  tasks: string[];
  datasourceDownloaded: boolean;
  archivePath: string | null;
}> {
  const { dataDir, downloaded, archivePath } = await ensureWikiSqlData(params);
  const split = params.command.split;
  const tableFilterValues =
    params.command.tableIds ??
    (params.command.tableId ? [params.command.tableId] : []);
  const tableFilter =
    tableFilterValues.length > 0 ? new Set(tableFilterValues) : null;

  params.progress.step("loading WikiSQL tables");
  const tables = new Map(
    (
      await readJsonl<WikiSqlRawTable>(
        resolve(dataDir, `${split}.tables.jsonl`),
      )
    ).flatMap((raw) => {
      const table = wikiSqlTableFromRaw(raw);
      return table ? [[table.id, table] as const] : [];
    }),
  );

  params.progress.step("loading WikiSQL questions and goldens");
  const rawRows = await readJsonl<WikiSqlRawExample>(
    resolve(dataDir, `${split}.jsonl`),
  );
  const rows: BenchmarkImportRow[] = [];

  for (const [index, raw] of rawRows.entries()) {
    if (typeof raw.table_id !== "string") continue;
    if (tableFilter && !tableFilter.has(raw.table_id)) continue;
    const row = parseWikiSqlRow({
      raw,
      index,
      split,
      table: tables.get(raw.table_id),
      dataDir,
    });
    if (!row) continue;
    rows.push(row);
    if (rows.length % 1000 === 0) {
      params.progress.tick(
        `parsed ${rows.length} WikiSQL rows`,
        index + 1,
        rawRows.length,
      );
    }
    if (params.command.limit != null && rows.length >= params.command.limit)
      break;
  }

  if (rows.length === 0) {
    throw new Error(
      `No WikiSQL rows matched the requested filters for split "${split}".`,
    );
  }

  params.progress.step(`prepared ${rows.length} WikiSQL rows`);

  return {
    rows,
    split,
    dataDir,
    tasks: tableFilter ? Array.from(tableFilter) : ["all"],
    datasourceDownloaded: downloaded,
    archivePath,
  };
}

function defaultSpiderRoot(): string {
  return resolve(getBenchmarkDataDir(), "spider");
}

function spiderSplitFile(split: SpiderSplit): string {
  if (split === "train") return "train_spider.json";
  if (split === "dev") return "dev.json";
  return "train_others.json";
}

function spiderSplitFiles(
  split: SpiderSplit,
): Array<{ split: string; file: string }> {
  if (split === "all") {
    return [
      { split: "dev", file: "dev.json" },
      { split: "train", file: "train_spider.json" },
      { split: "train_others", file: "train_others.json" },
    ];
  }
  return [{ split, file: spiderSplitFile(split) }];
}

function resolveSpiderDataDir(command: ImportSpiderCommand): string {
  const configured =
    command.dataDir ??
    process.env["SPIDER_DATA_DIR"] ??
    process.env["SPIDER_ROOT"] ??
    defaultSpiderRoot();
  const direct = resolve(configured);
  const nestedSpider = resolve(direct, "spider");
  const nestedData = resolve(direct, "data");

  if (existsSync(resolve(direct, "tables.json"))) return direct;
  if (existsSync(resolve(nestedSpider, "tables.json"))) return nestedSpider;
  if (existsSync(resolve(nestedData, "tables.json"))) return nestedData;
  return direct;
}

function hasSpiderData(dataDir: string, split: SpiderSplit): boolean {
  if (split === "all") {
    return (
      spiderSplitFiles(split).every((entry) =>
        existsSync(resolve(dataDir, entry.file)),
      ) &&
      existsSync(resolve(dataDir, "tables.json")) &&
      existsSync(resolve(dataDir, "database"))
    );
  }
  return (
    existsSync(resolve(dataDir, spiderSplitFile(split))) &&
    existsSync(resolve(dataDir, "tables.json")) &&
    existsSync(resolve(dataDir, "database"))
  );
}

async function ensureSpiderData(params: {
  command: ImportSpiderCommand;
  progress: BenchmarkProgress;
}): Promise<{
  dataDir: string;
  downloaded: boolean;
  archivePath: string | null;
}> {
  const dataDir = resolveSpiderDataDir(params.command);
  if (hasSpiderData(dataDir, params.command.split)) {
    params.progress.step(`found Spider ${params.command.split} files`);
    return { dataDir, downloaded: false, archivePath: null };
  }

  const root = params.command.dataDir
    ? resolve(params.command.dataDir)
    : defaultSpiderRoot();
  const archivePath = resolve(root, "spider.zip");
  params.progress.step("downloading Spider archive");
  await downloadFile(
    params.command.downloadUrl ?? SPIDER_DOWNLOAD_URL,
    archivePath,
    {
      label: "Spider datasource",
      progress: params.progress,
    },
  );

  params.progress.step("extracting Spider archive");
  await extractZip(archivePath, root);

  const extractedDataDir = resolveSpiderDataDir({
    ...params.command,
    dataDir: root,
  });
  if (!hasSpiderData(extractedDataDir, params.command.split)) {
    throw new Error(
      `Spider archive was extracted, but ${spiderSplitFile(params.command.split)}, tables.json, and database/ were not found under ${root}.`,
    );
  }

  return { dataDir: extractedDataDir, downloaded: true, archivePath };
}

async function readJsonFile<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function spiderTableFromRaw(raw: SpiderRawTable): {
  dbId: string;
  tableNamesOriginal: string[];
  tableNames: string[];
  columnNamesOriginal: Array<[number, string]>;
  columnNames: Array<[number, string]>;
  columnTypes: string[];
  primaryKeys: unknown;
  foreignKeys: unknown;
} | null {
  if (typeof raw.db_id !== "string") return null;
  if (!isStringArray(raw.table_names_original)) return null;

  return {
    dbId: raw.db_id,
    tableNamesOriginal: raw.table_names_original,
    tableNames: isStringArray(raw.table_names)
      ? raw.table_names
      : raw.table_names_original,
    columnNamesOriginal: Array.isArray(raw.column_names_original)
      ? (raw.column_names_original as Array<[number, string]>)
      : [],
    columnNames: Array.isArray(raw.column_names)
      ? (raw.column_names as Array<[number, string]>)
      : [],
    columnTypes: isStringArray(raw.column_types) ? raw.column_types : [],
    primaryKeys: raw.primary_keys,
    foreignKeys: raw.foreign_keys,
  };
}

function spiderSchemaSummary(
  table: ReturnType<typeof spiderTableFromRaw> | undefined,
): string | undefined {
  if (!table) return undefined;
  const tableNames = table.tableNamesOriginal.join(", ");
  const columns = table.columnNamesOriginal
    .filter(([tableIndex]) => tableIndex >= 0)
    .slice(0, 80)
    .map(([tableIndex, column]) => {
      const tableName =
        table.tableNamesOriginal[tableIndex] ?? `table_${tableIndex}`;
      return `${tableName}.${column}`;
    })
    .join(", ");
  return `Tables: ${tableNames}\nColumns: ${columns}`;
}

function parseSpiderRow(params: {
  raw: SpiderRawExample;
  index: number;
  split: SpiderSplit;
  sourceSplit?: string;
  table: ReturnType<typeof spiderTableFromRaw> | undefined;
  dataDir: string;
}): BenchmarkImportRow | null {
  if (typeof params.raw.db_id !== "string") return null;
  if (typeof params.raw.question !== "string") return null;
  if (typeof params.raw.query !== "string") return null;

  const sqlitePath = resolve(
    params.dataDir,
    "database",
    params.raw.db_id,
    `${params.raw.db_id}.sqlite`,
  );
  const duckdbPath = duckdbSiblingPathFromSqlite(sqlitePath);
  const context = spiderSchemaSummary(params.table);

  return {
    input: params.raw.question,
    output: null,
    groundTruth: params.raw.query,
    metadata: {
      caseId: `spider:${params.split}:${params.raw.db_id}:${params.index}`,
      benchmarkId: "spider",
      benchmarkName: "spider",
      benchmarkTitle: "Spider",
      benchmarkDataset: SPIDER_DATASET,
      benchmarkSplit: params.split,
      benchmarkTask: params.raw.db_id,
      datasourceKind: "benchmark",
      datasourceBenchmark: "spider",
      datasourcePath: sqlitePath,
      datasourceRoot: params.dataDir,
      sqlitePath,
      duckdbPath,
      sqliteExists: existsSync(sqlitePath),
      spiderDbId: params.raw.db_id,
      spiderSourceSplit: params.sourceSplit ?? params.split,
      spiderQuestion: params.raw.question,
      spiderGoldenSql: params.raw.query,
      spiderQuestionTokens: params.raw.question_toks,
      spiderQueryTokens: params.raw.query_toks,
      spiderTables: params.table?.tableNamesOriginal,
      spiderColumns: params.table?.columnNamesOriginal,
      spiderColumnTypes: params.table?.columnTypes,
      spiderPrimaryKeys: params.table?.primaryKeys,
      spiderForeignKeys: params.table?.foreignKeys,
      ...(context ? { schemaContext: context } : {}),
      rawBenchmarkRow: params.raw,
    },
  };
}

async function loadSpiderRows(params: {
  command: ImportSpiderCommand;
  progress: BenchmarkProgress;
}): Promise<{
  rows: BenchmarkImportRow[];
  split: SpiderSplit;
  dataDir: string;
  tasks: string[];
  datasourceDownloaded: boolean;
  archivePath: string | null;
}> {
  const { dataDir, downloaded, archivePath } = await ensureSpiderData(params);
  const split = params.command.split;
  const databaseFilterValues =
    params.command.databaseIds ??
    (params.command.databaseId ? [params.command.databaseId] : []);
  const databaseFilter =
    databaseFilterValues.length > 0 ? new Set(databaseFilterValues) : null;

  params.progress.step("loading Spider schemas");
  const tables = new Map(
    (
      await readJsonFile<SpiderRawTable[]>(resolve(dataDir, "tables.json"))
    ).flatMap((raw) => {
      const table = spiderTableFromRaw(raw);
      return table ? [[table.dbId, table] as const] : [];
    }),
  );

  params.progress.step("loading Spider questions and goldens");
  const rows: BenchmarkImportRow[] = [];
  const splitFiles = spiderSplitFiles(split);
  const totalRawRows = (
    await Promise.all(
      splitFiles.map(async (entry) =>
        readJsonFile<SpiderRawExample[]>(resolve(dataDir, entry.file)),
      ),
    )
  ).reduce((sum, rawRows) => sum + rawRows.length, 0);
  let visitedRows = 0;

  for (const entry of splitFiles) {
    const rawRows = await readJsonFile<SpiderRawExample[]>(
      resolve(dataDir, entry.file),
    );
    for (const [index, raw] of rawRows.entries()) {
      visitedRows += 1;
      if (typeof raw.db_id !== "string") continue;
      if (databaseFilter && !databaseFilter.has(raw.db_id)) continue;
      const row = parseSpiderRow({
        raw,
        index,
        split,
        sourceSplit: entry.split,
        table: tables.get(raw.db_id),
        dataDir,
      });
      if (!row) continue;
      rows.push(row);
      if (rows.length % 500 === 0) {
        params.progress.tick(
          `parsed ${rows.length} Spider rows`,
          visitedRows,
          totalRawRows,
        );
      }
      if (params.command.limit != null && rows.length >= params.command.limit)
        break;
    }
    if (params.command.limit != null && rows.length >= params.command.limit)
      break;
  }

  if (rows.length === 0) {
    throw new Error(
      `No Spider rows matched the requested filters for split "${split}".`,
    );
  }

  params.progress.step(`prepared ${rows.length} Spider rows`);

  return {
    rows,
    split,
    dataDir,
    tasks: databaseFilter ? Array.from(databaseFilter) : ["all"],
    datasourceDownloaded: downloaded,
    archivePath,
  };
}

function defaultSpider2LiteRoot(): string {
  return resolve(getBenchmarkDataDir(), "spider2-lite");
}

function resolveSpider2LiteDataDir(command: ImportSpider2LiteCommand): string {
  const configured =
    command.dataDir ??
    process.env["SPIDER2_LITE_DATA_DIR"] ??
    process.env["SPIDER2_DATA_DIR"] ??
    defaultSpider2LiteRoot();
  return resolve(configured);
}

async function ensureSpider2LiteData(params: {
  command: ImportSpider2LiteCommand;
  progress: BenchmarkProgress;
}): Promise<{ dataDir: string; downloaded: boolean; dataPath: string }> {
  const dataDir = resolveSpider2LiteDataDir(params.command);
  const dataPath = resolve(dataDir, "spider2-lite.jsonl");
  if (existsSync(dataPath)) {
    params.progress.step("found Spider 2.0 Lite JSONL");
    return { dataDir, downloaded: false, dataPath };
  }

  params.progress.step("downloading Spider 2.0 Lite JSONL");
  await downloadFile(
    params.command.dataUrl ?? SPIDER2_LITE_JSONL_URL,
    dataPath,
    {
      label: "Spider 2.0 Lite datasource",
      progress: params.progress,
    },
  );

  return { dataDir, downloaded: true, dataPath };
}

function stringFromFirst(
  raw: Record<string, unknown>,
  keys: string[],
): string | undefined {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === "string" && value.trim().length > 0)
      return value.trim();
  }
  return undefined;
}

async function fetchTextIfOk(url: string): Promise<string | null> {
  const response = await fetch(url);
  if (!response.ok) return null;
  return (await response.text()).trim();
}

async function spider2LiteGoldSql(params: {
  dataDir: string;
  instanceId: string;
  command: ImportSpider2LiteCommand;
}): Promise<string | null> {
  const goldDir = resolve(params.dataDir, "gold_sql");
  const localPath = resolve(goldDir, `${params.instanceId}.sql`);
  if (existsSync(localPath)) {
    const local = (await readFile(localPath, "utf8")).trim();
    return local.length > 0 ? local : null;
  }

  const baseUrl =
    params.command.goldSqlBaseUrl ?? SPIDER2_LITE_GOLD_SQL_BASE_URL;
  const url = `${baseUrl.replace(/\/$/, "")}/${encodeURIComponent(params.instanceId)}.sql`;
  const sql = await fetchTextIfOk(url);
  if (!sql) return null;

  await mkdir(goldDir, { recursive: true });
  await writeFile(localPath, sql, "utf8");
  return sql;
}

function parseSpider2LiteRow(params: {
  raw: Spider2LiteRawExample;
  index: number;
  split: Spider2LiteSplit;
  goldSql: string;
}): BenchmarkImportRow | null {
  const rawRecord = params.raw as Record<string, unknown>;
  const instanceId =
    stringFromFirst(rawRecord, ["instance_id", "instanceId", "id"]) ??
    `row-${params.index}`;
  const databaseId =
    stringFromFirst(rawRecord, [
      "db",
      "db_id",
      "dbId",
      "database_id",
      "db_or_proj",
    ]) ?? "unknown";
  const question = stringFromFirst(rawRecord, [
    "question",
    "instruction",
    "query",
  ]);
  if (!question) return null;

  return {
    input: question,
    output: null,
    groundTruth: params.goldSql,
    metadata: {
      caseId: `spider2-lite:${params.split}:${databaseId}:${instanceId}`,
      benchmarkId: "spider2-lite",
      benchmarkName: "spider2-lite",
      benchmarkTitle: "Spider 2.0 Lite",
      benchmarkDataset: SPIDER2_LITE_DATASET,
      benchmarkSplit: params.split,
      benchmarkTask: databaseId,
      datasourceKind: "benchmark-cloud",
      datasourceBenchmark: "spider2-lite",
      spider2LiteInstanceId: instanceId,
      spider2LiteDb: databaseId,
      spider2LiteQuestion: question,
      spider2LiteGoldenSql: params.goldSql,
      spider2LiteExternalKnowledge: params.raw.external_knowledge,
      spider2LiteTemporal: params.raw.temporal,
      rawBenchmarkRow: params.raw,
    },
  };
}

async function loadSpider2LiteRows(params: {
  command: ImportSpider2LiteCommand;
  progress: BenchmarkProgress;
}): Promise<{
  rows: BenchmarkImportRow[];
  split: Spider2LiteSplit;
  dataDir: string;
  tasks: string[];
  datasourceDownloaded: boolean;
  dataPath: string;
  skippedMissingGolden: number;
}> {
  const { dataDir, downloaded, dataPath } = await ensureSpider2LiteData(params);
  const split = params.command.split;
  const databaseFilterValues =
    params.command.databaseIds ??
    (params.command.databaseId ? [params.command.databaseId] : []);
  const databaseFilter =
    databaseFilterValues.length > 0 ? new Set(databaseFilterValues) : null;

  params.progress.step("loading Spider 2.0 Lite questions");
  const rawRows = await readJsonl<Spider2LiteRawExample>(dataPath);
  const rows: BenchmarkImportRow[] = [];
  let skippedMissingGolden = 0;

  for (const [index, raw] of rawRows.entries()) {
    const rawRecord = raw as Record<string, unknown>;
    const instanceId =
      stringFromFirst(rawRecord, ["instance_id", "instanceId", "id"]) ??
      `row-${index}`;
    const databaseId =
      stringFromFirst(rawRecord, [
        "db",
        "db_id",
        "dbId",
        "database_id",
        "db_or_proj",
      ]) ?? "unknown";
    if (databaseFilter && !databaseFilter.has(databaseId)) continue;

    const embeddedSql = stringFromFirst(rawRecord, [
      "sql",
      "gold_sql",
      "query",
    ]);
    const goldSql =
      embeddedSql ??
      (await spider2LiteGoldSql({
        dataDir,
        instanceId,
        command: params.command,
      }));
    if (!goldSql) {
      skippedMissingGolden += 1;
      continue;
    }

    const row = parseSpider2LiteRow({ raw, index, split, goldSql });
    if (!row) continue;
    rows.push(row);
    if (rows.length % 100 === 0) {
      params.progress.tick(
        `parsed ${rows.length} Spider 2.0 Lite rows`,
        index + 1,
        rawRows.length,
      );
    }
    if (params.command.limit != null && rows.length >= params.command.limit)
      break;
  }

  if (rows.length === 0) {
    throw new Error(
      `No Spider 2.0 Lite rows matched the requested filters for split "${split}".`,
    );
  }

  params.progress.step(`prepared ${rows.length} Spider 2.0 Lite rows`);

  return {
    rows,
    split,
    dataDir,
    tasks: databaseFilter ? Array.from(databaseFilter) : ["all"],
    datasourceDownloaded: downloaded,
    dataPath,
    skippedMissingGolden,
  };
}

function defaultRelBenchRoot(): string {
  return resolve(getBenchmarkDataDir(), "relbench");
}

function resolveRelBenchDataDir(command: ImportRelBenchCommand): string {
  return resolve(
    command.dataDir ??
      process.env["RELBENCH_QWERY_DATA_DIR"] ??
      defaultRelBenchRoot(),
  );
}

function relBenchExporterPath(): string {
  const candidates = [
    resolve(
      process.cwd(),
      "apps",
      "ai-agent-eval",
      "src",
      "scripts",
      "export-relbench.py",
    ),
    resolve(process.cwd(), "src", "scripts", "export-relbench.py"),
  ];
  return candidates.find((path) => existsSync(path)) ?? candidates[0];
}

async function runRelBenchExporter(
  command: ImportRelBenchCommand,
): Promise<RelBenchExport> {
  const dataset = command.dataset ?? DEFAULT_RELBENCH_DATASET;
  const tasks =
    command.tasks ?? (command.task ? [command.task] : [DEFAULT_RELBENCH_TASK]);
  const split = command.split ?? DEFAULT_RELBENCH_SPLIT;
  const outputDir = resolve(
    resolveRelBenchDataDir(command),
    "datasets",
    dataset,
  );
  const python =
    command.pythonBin ??
    process.env["PYTHON"] ??
    process.env["PYTHON_BIN"] ??
    (process.platform === "win32" ? "python" : "python3");
  const args = [
    relBenchExporterPath(),
    "--dataset",
    dataset,
    "--tasks",
    tasks.join(","),
    "--split",
    split,
    "--output-dir",
    outputDir,
  ];
  if (command.cacheDir) {
    args.push("--cache-dir", resolve(command.cacheDir));
  }
  if (command.download ?? true) {
    args.push("--download");
  }
  if (command.limit != null) {
    args.push("--limit", String(command.limit));
  }

  const { stdout, stderr } = await new Promise<{
    stdout: string;
    stderr: string;
  }>((resolvePromise, reject) => {
    let stdout = "";
    let stderr = "";
    const child = spawn(python, args, { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolvePromise({ stdout, stderr });
        return;
      }
      let message =
        stderr.trim() ||
        stdout.trim() ||
        `RelBench exporter exited with code ${code}.`;
      try {
        const parsed = JSON.parse(message) as {
          error?: string;
          detail?: string;
        };
        message = [parsed.error, parsed.detail].filter(Boolean).join(" ");
      } catch {
        // keep raw stderr
      }
      reject(new Error(message));
    });
  });

  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error(
      `RelBench exporter produced no output.${stderr ? ` ${stderr}` : ""}`,
    );
  }
  const jsonLine = trimmed
    .split(/\r?\n/g)
    .reverse()
    .find((line) => line.trim().startsWith("{"));
  if (!jsonLine) {
    throw new Error(
      `RelBench exporter did not return JSON.${stderr ? ` ${stderr}` : ""}`,
    );
  }
  return JSON.parse(jsonLine) as RelBenchExport;
}

function normalizeRelBenchTasks(command: ImportRelBenchCommand): string[] {
  if (command.tasks) return command.tasks;
  return command.task ? [command.task] : [DEFAULT_RELBENCH_TASK];
}

async function loadRelBenchRows(params: {
  command: ImportRelBenchCommand;
  progress: BenchmarkProgress;
}): Promise<{
  rows: BenchmarkImportRow[];
  dataset: RelBenchDataset;
  split: RelBenchSplit;
  tasks: string[];
  dataDir: string;
  datasourceRoot: string | null;
  datasourceDownloaded: boolean;
  export: RelBenchExport;
}> {
  const dataset = params.command.dataset ?? DEFAULT_RELBENCH_DATASET;
  const split = params.command.split ?? DEFAULT_RELBENCH_SPLIT;
  const requestedTasks = normalizeRelBenchTasks(params.command);
  params.progress.step("exporting RelBench database and task tables");
  const exported = await runRelBenchExporter(params.command);

  const datasourceRoot =
    typeof exported.datasource?.root === "string"
      ? exported.datasource.root
      : exported.outputDir;
  const rows: BenchmarkImportRow[] = [];
  for (const task of exported.tasks ?? []) {
    const taskName = task.name;
    const splitSummary = Array.isArray(task.splits) ? task.splits : [];
    for (const example of task.examples ?? []) {
      const splitName =
        typeof example.split === "string" ? example.split : split;
      const rowIndex =
        typeof example.rowIndex === "number" ? example.rowIndex : rows.length;
      rows.push({
        input:
          typeof example.input === "string"
            ? example.input
            : `Predict RelBench target for ${dataset}/${taskName}.`,
        output: null,
        groundTruth:
          typeof example.groundTruth === "string"
            ? example.groundTruth
            : JSON.stringify(example.groundTruth ?? null),
        metadata: {
          caseId:
            typeof example.caseId === "string"
              ? example.caseId
              : `relbench:${dataset}:${taskName}:${splitName}:${rowIndex}`,
          benchmarkId: "relbench",
          benchmarkName: "relbench",
          benchmarkTitle: "RelBench",
          benchmarkDataset: RELBENCH_DATASET,
          benchmarkSplit: splitName,
          benchmarkTask: taskName,
          datasourceKind: "benchmark",
          datasourceBenchmark: "relbench",
          datasourcePath: datasourceRoot,
          datasourceRoot,
          relbenchDataset: dataset,
          relbenchTask: taskName,
          relbenchTaskType: task.type,
          relbenchEntityTable: task.entityTable,
          relbenchTargetColumn: task.targetColumn,
          relbenchTimeColumn: task.timeColumn,
          relbenchEvalMetric: task.evalMetric,
          relbenchSplit: splitName,
          relbenchRowIndex: rowIndex,
          relbenchTaskSplits: splitSummary,
          relbenchDatasourceTables: exported.datasource?.tables ?? [],
          rawBenchmarkRow: example.row ?? example,
        },
      });
      if (params.command.limit != null && rows.length >= params.command.limit)
        break;
    }
    if (params.command.limit != null && rows.length >= params.command.limit)
      break;
  }

  if (rows.length === 0) {
    throw new Error("No RelBench rows matched the requested import filters.");
  }

  params.progress.step(`prepared ${rows.length} RelBench rows`);

  const exportedTasks = (exported.tasks ?? [])
    .map((task) => task.name)
    .filter((task) => typeof task === "string" && task.length > 0);

  return {
    rows,
    dataset,
    split,
    tasks: requestedTasks.length > 0 ? requestedTasks : exportedTasks,
    dataDir: exported.outputDir,
    datasourceRoot,
    datasourceDownloaded: params.command.download ?? true,
    export: exported,
  };
}

function defaultBeaverRoot(): string {
  return resolve(getBenchmarkDataDir(), "beaver");
}

function resolveBeaverDataDir(command: ImportBeaverCommand): string {
  return resolve(
    command.dataDir ??
      process.env["BEAVER_DATA_DIR"] ??
      process.env["BEAVER_ROOT"] ??
      defaultBeaverRoot(),
  );
}

function beaverDownloaderPath(): string {
  const candidates = [
    resolve(
      process.cwd(),
      "apps",
      "ai-agent-eval",
      "src",
      "scripts",
      "download-beaver.py",
    ),
    resolve(process.cwd(), "src", "scripts", "download-beaver.py"),
  ];
  return candidates.find((path) => existsSync(path)) ?? candidates[0];
}

function normalizeBeaverDatasets(
  command: ImportBeaverCommand,
): BeaverDataset[] {
  if (command.datasets && command.datasets.length > 0) return command.datasets;
  return [command.dataset ?? DEFAULT_BEAVER_DATASET];
}

function normalizeBeaverSettings(
  command: ImportBeaverCommand,
): BeaverSetting[] {
  if (command.settings && command.settings.length > 0) return command.settings;
  return [command.setting ?? DEFAULT_BEAVER_SETTING];
}

async function runBeaverDownloader(
  command: ImportBeaverCommand,
): Promise<BeaverExport> {
  const datasets = normalizeBeaverDatasets(command);
  const outputDir = resolveBeaverDataDir(command);
  const python =
    command.pythonBin ??
    process.env["PYTHON"] ??
    process.env["PYTHON_BIN"] ??
    (process.platform === "win32" ? "python" : "python3");
  const args = [
    beaverDownloaderPath(),
    "--dataset",
    datasets.join(","),
    "--output-dir",
    outputDir,
  ];
  if (command.cacheDir) {
    args.push("--cache-dir", resolve(command.cacheDir));
  }
  if (command.sampleSize != null) {
    args.push("--sample", String(command.sampleSize));
  }
  if (!command.includeDatabases) {
    args.push("--skip-databases");
  }
  if (command.forceDatabases) {
    args.push("--force-databases");
  }

  const { stdout, stderr } = await new Promise<{
    stdout: string;
    stderr: string;
  }>((resolvePromise, reject) => {
    let stdout = "";
    let stderr = "";
    const child = spawn(python, args, { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolvePromise({ stdout, stderr });
        return;
      }
      let message =
        stderr.trim() ||
        stdout.trim() ||
        `Beaver downloader exited with code ${code}.`;
      try {
        const parsed = JSON.parse(message) as {
          error?: string;
          detail?: string;
        };
        message = [parsed.error, parsed.detail].filter(Boolean).join(" ");
      } catch {
        // keep raw stderr
      }
      reject(new Error(message));
    });
  });

  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error(
      `Beaver downloader produced no output.${stderr ? ` ${stderr}` : ""}`,
    );
  }
  const jsonLine = trimmed
    .split(/\r?\n/g)
    .reverse()
    .find((line) => line.trim().startsWith("{"));
  if (!jsonLine) {
    throw new Error(
      `Beaver downloader did not return JSON.${stderr ? ` ${stderr}` : ""}`,
    );
  }
  return JSON.parse(jsonLine) as BeaverExport;
}

function beaverDatabasesDir(outputDir: string): string {
  return resolve(outputDir, "datasources");
}

function readBeaverDatabaseManifest(outputDir: string): BeaverDatabases | null {
  const dir = beaverDatabasesDir(outputDir);
  const manifestPath = resolve(dir, "manifest.json");
  if (!existsSync(manifestPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      databases?: Record<string, BeaverDatabaseManifestEntry>;
    };
    const databases = parsed.databases ?? {};
    return {
      dir,
      manifest: manifestPath,
      count: Object.keys(databases).length,
      databases,
    };
  } catch {
    return null;
  }
}

function cachedBeaverExport(command: ImportBeaverCommand): BeaverExport | null {
  const outputDir = resolveBeaverDataDir(command);
  const datasets = normalizeBeaverDatasets(command);
  const cachedDatasets: BeaverExport["datasets"] = [];

  const databases = command.includeDatabases
    ? readBeaverDatabaseManifest(outputDir)
    : undefined;
  if (command.includeDatabases && !databases) return null;

  for (const dataset of datasets) {
    const dsDir = resolve(outputDir, dataset);
    const dev = resolve(dsDir, "dev.json");
    const devTables = resolve(dsDir, "dev_tables.json");
    if (!existsSync(dev)) return null;

    const files: BeaverExportDataset["files"] = {
      dev,
      devTables,
    };
    cachedDatasets.push({
      name: dataset,
      rowCount: 0,
      tableCount: 0,
      files,
    });
  }

  return {
    datasets: cachedDatasets,
    outputDir,
    cacheDir: command.cacheDir,
    ...(databases ? { databases } : {}),
  };
}

function arrayFromFirst<T = unknown>(
  row: Record<string, unknown>,
  keys: string[],
): T[] {
  for (const key of keys) {
    const value = row[key];
    if (Array.isArray(value)) return value as T[];
  }
  return [];
}

function beaverSettingContext(
  setting: BeaverSetting,
  row: BeaverRawExample,
): string | null {
  if (setting === 0) return null;
  const rawRecord = row as Record<string, unknown>;
  const parts: string[] = [];
  const tables = arrayFromFirst<unknown>(rawRecord, ["tables", "tables_used"]);
  if (tables.length > 0) parts.push(`Tables: ${JSON.stringify(tables)}`);
  if (setting >= 1) {
    const columnMapping = rawRecord.column_mapping;
    const joinKeys = rawRecord.join_keys;
    if (columnMapping)
      parts.push(`Column mapping: ${JSON.stringify(columnMapping)}`);
    if (joinKeys) parts.push(`Join keys: ${JSON.stringify(joinKeys)}`);
  }
  if (setting >= 2) {
    const domainKnowledge = rawRecord.domain_knowledge;
    const decomposition = rawRecord.subquery_decomposition;
    if (domainKnowledge)
      parts.push(`Domain knowledge: ${JSON.stringify(domainKnowledge)}`);
    if (decomposition)
      parts.push(`Subquery decomposition: ${JSON.stringify(decomposition)}`);
  }
  return parts.length > 0 ? parts.join("\n") : null;
}

function parseBeaverRow(
  row: BeaverRawExample,
  {
    dataset,
    setting,
    databases,
  }: {
    dataset: BeaverDataset;
    setting: BeaverSetting;
    databases: BeaverDatabases | null;
  },
): BenchmarkImportRow | null {
  const rawRecord = row as Record<string, unknown>;
  const question = stringFromFirst(rawRecord, ["question"]);
  const sql = stringFromFirst(rawRecord, ["sql", "query", "gold_sql"]);
  if (!question || !sql) return null;
  const dbId =
    stringFromFirst(rawRecord, ["db_id", "db_source", "dataset"]) || dataset;
  const questionId =
    stringFromFirst(rawRecord, ["question_id", "id"]) ||
    `${dbId}__${question.slice(0, 40)}`;
  const databaseEntry = databases?.databases[dbId];
  const databaseDumpFiles =
    databaseEntry?.files.map((file) => resolve(databases!.dir, file)) ?? null;
  return {
    input: question,
    output: null,
    groundTruth: sql,
    metadata: {
      caseId: `${dbId}__${questionId}`,
      benchmarkId: "beaver",
      benchmarkName: "beaver",
      benchmarkTitle: "BEAVER",
      benchmarkDataset: BEAVER_DATASET,
      benchmarkSplit: dataset,
      benchmarkTask: `setting${setting}`,
      benchmarkSetting: setting,
      datasourceKind: "benchmark",
      datasourceBenchmark: "beaver",
      // Raw content only (a MySQL dump); unlike bird/wikisql/spider there is
      // no execution-ready sqlitePath/duckdbPath here yet.
      datasourceRoot: databases ? resolve(databases.dir, dbId) : null,
      beaverDataset: dataset,
      beaverDbId: dbId,
      beaverSetting: setting,
      beaverTablesUsed: (row as Record<string, unknown>).tables ?? [],
      beaverJoinKeys: (row as Record<string, unknown>).join_keys ?? [],
      beaverColumnMappings:
        (row as Record<string, unknown>).column_mapping ?? [],
      beaverDomainKnowledge:
        (row as Record<string, unknown>).domain_knowledge ?? null,
      beaverSubqueryDecomposition:
        (row as Record<string, unknown>).subquery_decomposition ?? null,
      beaverDatabaseAvailable: Boolean(databaseEntry),
      beaverDatabaseFormat: databaseEntry?.format ?? null,
      beaverDatabaseDumpFiles: databaseDumpFiles,
      beaverDatabaseTables: databaseEntry?.tables ?? null,
      rawBenchmarkRow: row,
    },
  };
}

async function loadBeaverRows(params: {
  command: ImportBeaverCommand;
  progress: BenchmarkProgress;
}): Promise<{
  rows: BenchmarkImportRow[];
  datasets: BeaverDataset[];
  settings: BeaverSetting[];
  dataDir: string;
  datasourceDownloaded: boolean;
  databasesDir: string | null;
  databasesAvailable: number;
  export: BeaverExport;
}> {
  const requestedDatasets = normalizeBeaverDatasets(params.command);
  const requestedSettings = normalizeBeaverSettings(params.command);

  const cached = cachedBeaverExport(params.command);
  params.progress.step(
    cached
      ? "loading cached BEAVER dataset files"
      : "downloading BEAVER dataset (and database dumps) from Hugging Face",
  );
  if (!cached && params.command.download === false) {
    throw new Error(
      `Cached BEAVER files were not found in ${resolveBeaverDataDir(params.command)}. ` +
        "Run once with download enabled or set BEAVER_DATA_DIR to an existing cache.",
    );
  }
  const exported = cached ?? (await runBeaverDownloader(params.command));
  const databases = params.command.includeDatabases
    ? (exported.databases ?? null)
    : null;

  const rows: BenchmarkImportRow[] = [];
  const usedFileTo = resolveBeaverDataDir(params.command);
  for (const exportedDataset of exported.datasets ?? []) {
    const datasetName = exportedDataset.name as BeaverDataset;
    if (!requestedDatasets.includes(datasetName)) continue;
    const devPath =
      typeof exportedDataset.files?.dev === "string"
        ? exportedDataset.files.dev
        : resolve(usedFileTo, datasetName, "dev.json");
    if (!existsSync(devPath)) continue;
    const raw = JSON.parse(
      await readFile(devPath, "utf8"),
    ) as BeaverRawExample[];
    const exampleList = Array.isArray(raw) ? raw : [];
    for (const example of exampleList) {
      for (const setting of requestedSettings) {
        const parsed = parseBeaverRow(example, {
          dataset: datasetName,
          setting,
          databases,
        });
        if (parsed) {
          if (
            params.command.setting != null ||
            params.command.settings != null
          ) {
            parsed.metadata["context"] = beaverSettingContext(setting, example);
          }
          rows.push(parsed);
        }
      }
      if (params.command.limit != null && rows.length >= params.command.limit)
        break;
    }
    if (params.command.limit != null && rows.length >= params.command.limit)
      break;
  }

  if (rows.length === 0) {
    throw new Error("No BEAVER rows matched the requested import filters.");
  }

  params.progress.step(`prepared ${rows.length} BEAVER rows`);

  return {
    rows,
    datasets: requestedDatasets,
    settings: requestedSettings,
    dataDir: exported.outputDir,
    datasourceDownloaded: params.command.download ?? true,
    databasesDir: databases?.dir ?? null,
    databasesAvailable: databases?.count ?? 0,
    export: exported,
  };
}

async function findOrCreateBenchmarkDataset(params: {
  useCases: DatasourceUseCases;
  projectId?: string;
  datasetName: string;
  sourceMetadata: Record<string, unknown>;
}): Promise<DatasetSummary> {
  // includeExampleCounts lets callers (e.g. the BEAVER import route) check
  // dataset.exampleCount to decide whether this benchmark was already
  // imported, instead of blindly re-uploading every time.
  const datasets = await params.useCases.listDatasets.execute(
    params.projectId,
    {
      includeExampleCounts: true,
    },
  );
  const existing = datasets.find(
    (dataset) => dataset.name === params.datasetName,
  );
  if (existing) return existing;

  const created = await params.useCases.createDataset.execute({
    projectId: params.projectId,
    name: params.datasetName,
    description: `Benchmark dataset imported from ${params.sourceMetadata["benchmarkId"]}`,
    sourceType: "benchmark",
    sourceMetadata: params.sourceMetadata,
  });
  return { ...created, exampleCount: 0 };
}

function rowKey(row: BenchmarkImportRow): string {
  const caseId = row.metadata["caseId"];
  return typeof caseId === "string"
    ? caseId
    : `${row.input}\u0000${row.groundTruth}`;
}

function storedExampleRowKey(example: {
  input: string;
  versionId?: string | null;
  metadata?: Record<string, unknown>;
}): string {
  const caseId = example.metadata?.["caseId"];
  if (typeof caseId === "string" && caseId.length > 0) {
    return caseId;
  }
  return `${example.versionId ?? "legacy"}\u0000${example.input}`;
}

function dedupeStoredExamples<T extends DatasetExample>(examples: T[]): T[] {
  const byKey = new Map<string, T>();
  for (const example of examples) {
    const key = storedExampleRowKey(example);
    const existing = byKey.get(key);
    if (
      !existing ||
      example.createdAt.getTime() < existing.createdAt.getTime()
    ) {
      byKey.set(key, example);
    }
  }
  return Array.from(byKey.values());
}

async function readBenchmarkJson(
  path: string,
): Promise<BenchmarkJsonArtifact | null> {
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(
      await readFile(path, "utf8"),
    ) as BenchmarkJsonArtifact & {
      rows?: BenchmarkImportRow[];
    };
    return {
      ...raw,
      examples: raw.examples ?? raw.rows ?? [],
    };
  } catch {
    return null;
  }
}

function mergeBenchmarkArtifacts(
  previous: BenchmarkJsonArtifact | null,
  next: BenchmarkJsonArtifact,
): BenchmarkJsonArtifact {
  if (!previous || previous.name !== next.name) return next;
  const rowsByKey = new Map(previous.examples.map((row) => [rowKey(row), row]));
  for (const row of next.examples) {
    rowsByKey.set(rowKey(row), row);
  }
  const benchmarkTasks = new Set<string>([
    ...((previous.sourceMetadata["benchmarkTasks"] as string[] | undefined) ??
      []),
    ...((next.sourceMetadata["benchmarkTasks"] as string[] | undefined) ?? []),
  ]);
  return {
    ...next,
    sourceMetadata: {
      ...previous.sourceMetadata,
      ...next.sourceMetadata,
      benchmarkTasks: Array.from(benchmarkTasks),
      rowCount: rowsByKey.size,
    },
    examples: Array.from(rowsByKey.values()),
  };
}

function rowsByTask(
  rows: BenchmarkImportRow[],
): Map<string, BenchmarkImportRow[]> {
  const grouped = new Map<string, BenchmarkImportRow[]>();
  for (const row of rows) {
    const task =
      typeof row.metadata["benchmarkTask"] === "string"
        ? row.metadata["benchmarkTask"]
        : "unknown";
    grouped.set(task, [...(grouped.get(task) ?? []), row]);
  }
  return grouped;
}

async function writeBenchmarkTaskFiles(
  artifact: BenchmarkJsonArtifact,
  options: { append?: boolean } = {},
): Promise<string[]> {
  const benchmarkRoot = getBenchmarkDataDir();
  const paths: string[] = [];

  for (const [task, examples] of rowsByTask(artifact.examples)) {
    const path = resolve(
      benchmarkRoot,
      artifact.name,
      "tasks",
      task,
      `${task}.json`,
    );
    await mkdir(dirname(path), { recursive: true });
    const previous = options.append ? await readBenchmarkJson(path) : null;
    const value = options.append
      ? mergeBenchmarkArtifacts(previous, {
          ...artifact,
          sourceMetadata: {
            ...artifact.sourceMetadata,
            benchmarkTasks: [task],
            rowCount: examples.length,
          },
          examples,
        })
      : {
          ...artifact,
          sourceMetadata: {
            ...artifact.sourceMetadata,
            benchmarkTasks: [task],
            rowCount: examples.length,
          },
          examples,
        };
    await writeFile(path, JSON.stringify(value, null, 2), "utf8");
    paths.push(path);
  }

  return paths;
}

function benchmarkFilters(id: string): BenchmarkFilterDefinition[] {
  const variant = getBirdBenchmarkVariant(id);
  if (variant) {
    return [
      {
        id: "split",
        label: "Split",
        type: "select",
        requestKey: "split",
        options: [...variant.splits],
        defaultValue: variant.defaultSplit,
      },
      ...(variant.id === "bird-mini"
        ? [
            {
              id: "task",
              label: "Database",
              type: "select" as const,
              requestKey: "tasks",
              options: [...birdTasks],
              placeholder: "All databases",
            },
          ]
        : [
            {
              id: "task",
              label: "Database ID",
              type: "text" as const,
              requestKey: "tasks",
              placeholder: "Optional comma-separated database IDs",
            },
          ]),
      ...(variant.id !== "bird-train"
        ? [
            {
              id: "difficulty",
              label: "Difficulty",
              type: "select" as const,
              requestKey: "difficulty",
              options: [...birdDifficulties],
              placeholder: "All difficulties",
            },
          ]
        : []),
      {
        id: "limit",
        label: "Limit",
        type: "text",
        requestKey: "limit",
        placeholder: "Optional row limit",
      },
    ];
  }

  if (id === "bird") {
    return benchmarkFilters("bird-mini");
  }

  if (id === "wikisql") {
    return [
      {
        id: "split",
        label: "Split",
        type: "select",
        requestKey: "split",
        options: wikiSqlSplits,
        defaultValue: DEFAULT_WIKISQL_SPLIT,
      },
      {
        id: "tableIds",
        label: "Table IDs",
        type: "text",
        requestKey: "tableIds",
        placeholder: "Optional comma-separated table IDs",
      },
    ];
  }

  if (id === "spider") {
    return [
      {
        id: "split",
        label: "Split",
        type: "select",
        requestKey: "split",
        options: spiderSplits,
        defaultValue: DEFAULT_SPIDER_SPLIT,
      },
      {
        id: "databaseIds",
        label: "Database IDs",
        type: "text",
        requestKey: "databaseIds",
        placeholder: "Optional comma-separated database IDs",
      },
    ];
  }

  if (id === "spider2-lite") {
    return [
      {
        id: "split",
        label: "Split",
        type: "select",
        requestKey: "split",
        options: spider2LiteSplits,
        defaultValue: DEFAULT_SPIDER2_LITE_SPLIT,
      },
      {
        id: "databaseIds",
        label: "Database IDs",
        type: "text",
        requestKey: "databaseIds",
        placeholder: "Optional comma-separated database IDs",
      },
    ];
  }

  if (id === "relbench") {
    return [
      {
        id: "dataset",
        label: "Dataset",
        type: "select",
        requestKey: "dataset",
        options: relbenchDatasets,
        defaultValue: DEFAULT_RELBENCH_DATASET,
      },
      {
        id: "split",
        label: "Split",
        type: "select",
        requestKey: "split",
        options: relbenchSplits,
        defaultValue: DEFAULT_RELBENCH_SPLIT,
      },
      {
        id: "tasks",
        label: "Tasks",
        type: "text",
        requestKey: "tasks",
        placeholder: `Comma-separated tasks, e.g. ${DEFAULT_RELBENCH_TASK}`,
      },
      {
        id: "limit",
        label: "Limit",
        type: "text",
        requestKey: "limit",
        placeholder: "Optional row limit",
      },
    ];
  }

  if (id === "beaver") {
    return [
      {
        id: "dataset",
        label: "Dataset",
        type: "select",
        requestKey: "dataset",
        options: beaverDatasets,
        defaultValue: DEFAULT_BEAVER_DATASET,
      },
      {
        id: "setting",
        label: "Setting",
        type: "select",
        requestKey: "setting",
        options: beaverSettings.map((s) => String(s)),
        defaultValue: String(DEFAULT_BEAVER_SETTING),
      },
      {
        id: "sampleSize",
        label: "Sample size",
        type: "text",
        requestKey: "sampleSize",
        placeholder: "Optional per-dataset sample size",
      },
      {
        id: "limit",
        label: "Limit",
        type: "text",
        requestKey: "limit",
        placeholder: "Optional row limit",
      },
    ];
  }

  return [];
}

function birdBenchmarkDefinition(variant: BirdBenchmarkVariant) {
  return {
    id: variant.id,
    name: variant.title,
    dataset: variant.hfDataset,
    defaultSplit: variant.defaultSplit,
    splits: [...variant.splits],
    exampleCount: variant.exampleCount,
    tasks: variant.id === "bird-mini" ? [...birdTasks] : [],
    difficulty: variant.id === "bird-train" ? [] : [...birdDifficulties],
    filters: benchmarkFilters(variant.id),
  };
}

async function uploadBirdExamplesInBatches(params: {
  useCases: DatasourceUseCases;
  datasetId: DatasetId;
  versionId: string;
  datasetName: string;
  rows: BenchmarkImportRow[];
  progress?: BenchmarkProgress;
}): Promise<Awaited<ReturnType<UploadExamplesUseCase["execute"]>>> {
  const uploaded: Awaited<ReturnType<UploadExamplesUseCase["execute"]>> = [];
  const totalBatches = Math.ceil(params.rows.length / BIRD_UPLOAD_BATCH_SIZE);

  for (
    let index = 0;
    index < params.rows.length;
    index += BIRD_UPLOAD_BATCH_SIZE
  ) {
    const batch = params.rows.slice(index, index + BIRD_UPLOAD_BATCH_SIZE);
    const batchNumber = Math.floor(index / BIRD_UPLOAD_BATCH_SIZE) + 1;
    params.progress?.tick(
      "uploading BIRD examples to Postgres",
      batchNumber,
      totalBatches,
    );

    const batchUploaded = await params.useCases.uploadExamples.execute({
      datasetId: params.datasetId,
      examples: batch.map((row) => ({
        versionId: params.versionId,
        input: row.input,
        output: null,
        goldenOutput: row.groundTruth,
        metadata: {
          ...row.metadata,
          datasetName: params.datasetName,
          datasetSourceType: "benchmark",
          datasetVersionId: params.versionId,
        },
      })),
    });
    uploaded.push(...batchUploaded);
  }

  return uploaded;
}

// A benchmark import used to be a bare "read existing examples, decide
// whether to reuse or re-upload" check with no synchronization — two import
// requests for the same dataset+version (a double-click, a client retry, a
// re-triggered import hours later) could each read "not fully imported yet"
// before either had finished writing, and both would proceed to write a
// full copy on top of the other. That's how a BIRD-dev dataset ended up with
// 3,069 rows for a 1,534-example split. `pg_advisory_lock` serializes any
// two callers racing on the same (dataset name, version) pair — held on a
// single reserved connection for the whole check-then-write sequence, so a
// second caller blocks until the first has either reused or fully written
// its examples, rather than racing past the same stale read.
async function withBenchmarkImportLock<T>(
  sql: postgres.Sql,
  lockKey: string,
  fn: () => Promise<T>,
): Promise<T> {
  const reserved = await sql.reserve();
  try {
    await reserved`SELECT pg_advisory_lock(hashtext(${lockKey}))`;
    return await fn();
  } finally {
    await reserved`SELECT pg_advisory_unlock(hashtext(${lockKey}))`.catch(
      () => {
        // The connection is about to be released either way; a failed
        // unlock here just means Postgres drops the session-held lock
        // itself once the connection closes.
      },
    );
    reserved.release();
  }
}

async function importBirdBenchmarkVariant(
  sql: postgres.Sql,
  useCases: DatasourceUseCases,
  variant: BirdBenchmarkVariant,
  body: ImportBirdCommand,
  options?: { onProgressEvent?: (event: BenchmarkProgressEvent) => void },
) {
  const progress = new BenchmarkProgress(
    variant.id,
    10,
    options?.onProgressEvent,
  );
  const phase = body.phase ?? "full";
  const split = body.split ?? variant.defaultSplit;
  const datasetName =
    body.datasetName ??
    `benchmark-${variant.id}-${split}-${phase === "download" ? "download" : "all"}`;

  if (phase === "download") {
    const taskFilter = normalizeTasks(body);
    const datasourceCheckTasks =
      taskFilter != null
        ? Array.from(taskFilter)
        : variant.id === "bird-mini"
          ? [...birdTasks]
          : [];
    const datasource = await ensureBirdDatasource({
      variant,
      datasourceRoot: resolveDatasourceRoot(body, variant),
      tasks: datasourceCheckTasks,
      progress,
    });

    if (datasource.datasourceRoot) {
      progress.step("ensuring BIRD SQLite databases have DuckDB copies");
      await ensureBirdDuckDbDatabases({
        datasourceRoot: datasource.datasourceRoot,
        databaseIds: datasourceCheckTasks,
        onProgress: (current, total, databaseId, action) => {
          progress.tick(
            action === "skip"
              ? `DuckDB already exists for ${databaseId}`
              : `converting ${databaseId} to DuckDB`,
            current,
            total,
          );
        },
      });
    }

    const sourceMetadata = {
      benchmarkId: variant.id,
      benchmarkName: variant.id,
      benchmarkTitle: variant.title,
      benchmarkDataset: variant.hfDataset,
      benchmarkSplit: split,
      benchmarkPhase: "download",
      datasourceRoot: datasource.datasourceRoot,
      datasourceDownloaded: datasource.downloaded,
      rowCount: 0,
    };
    const dataset = await findOrCreateBenchmarkDataset({
      useCases,
      projectId: body.projectId,
      datasetName,
      sourceMetadata,
    });

    progress.done("BIRD datasource download complete");
    return nlToSqlBenchmarkResponse({
      benchmarkId: variant.id,
      benchmarkTitle: variant.title,
      benchmarkDataset: variant.hfDataset,
      split,
      dataset,
      versionId: `benchmark:${variant.id}:${split}:download`,
      imported: 0,
      benchmarkFiles: [],
      sourceMetadata,
      examples: [],
      progress: progress.events,
      assets: {
        datasourceRoot: datasource.datasourceRoot,
        downloaded: datasource.downloaded,
      },
    });
  }

  const { versionId, tasks, difficulties } = birdImportVersionKey({
    variantId: variant.id,
    split,
    body,
  });
  const resolvedDatasetName =
    body.datasetName ?? `benchmark-${variant.id}-${split}-${tasks.join("-")}`;
  const expectedCount = body.limit ?? variant.exampleCount;

  // Everything from here down is "check whether this version is already
  // imported, and if not, import it" — see withBenchmarkImportLock for why
  // that whole sequence has to be serialized per (dataset, version).
  return withBenchmarkImportLock(
    sql,
    `bird-import:${body.projectId}:${resolvedDatasetName}:${versionId}`,
    importBirdBenchmarkVariantLocked,
  );

  async function importBirdBenchmarkVariantLocked() {
    if (!body.forceReimport) {
      const datasets = await useCases.listDatasets.execute(body.projectId, {
        includeExampleCounts: true,
      });
      const existingDataset = datasets.find(
        (dataset) => dataset.name === resolvedDatasetName,
      );
      if (existingDataset) {
        const { examples: cachedExamples } = await useCases.getDataset.execute(
          existingDataset.id as DatasetId,
        );
        const cachedForVersion = cachedExamples.filter(
          (example) => example.versionId === versionId,
        );
        const dedupedCached = dedupeStoredExamples(cachedForVersion);
        const reusableExamples = body.limit
          ? dedupedCached.slice(0, body.limit)
          : dedupedCached;
        if (reusableExamples.length === expectedCount) {
          progress.step("reusing previously imported BIRD examples");
          progress.done(
            `imported ${reusableExamples.length} ${variant.title} examples`,
          );
          const cachedMetadata = {
            ...(existingDataset.sourceMetadata ?? {}),
            benchmarkId: variant.id,
            benchmarkName: variant.id,
            benchmarkTitle: variant.title,
            benchmarkDataset: variant.hfDataset,
            benchmarkSplit: split,
            benchmarkTasks: tasks,
            benchmarkDifficulty: difficulties,
            rowCount: reusableExamples.length,
            benchmarkPhase: phase,
          };
          const datasourceRoot =
            typeof cachedMetadata["datasourceRoot"] === "string"
              ? cachedMetadata["datasourceRoot"]
              : variant.dataDir;
          return nlToSqlBenchmarkResponse({
            benchmarkId: variant.id,
            benchmarkTitle: variant.title,
            benchmarkDataset: variant.hfDataset,
            split,
            dataset: existingDataset,
            versionId,
            imported: reusableExamples.length,
            benchmarkFiles: [],
            sourceMetadata: cachedMetadata,
            examples: reusableExamples,
            progress: progress.events,
            assets: {
              datasourceRoot,
              downloaded: false,
            },
          });
        }
      }
    }

    const loaded = await loadBirdRows(body, variant, progress, {
      skipDownload: phase === "import",
    });
    const sourceMetadata = {
      benchmarkId: variant.id,
      benchmarkName: variant.id,
      benchmarkTitle: variant.title,
      benchmarkDataset: variant.hfDataset,
      benchmarkSplit: loaded.split,
      benchmarkConfig: loaded.config,
      benchmarkTasks: loaded.tasks,
      benchmarkDifficulty: loaded.difficulties,
      datasourceRoot: loaded.datasourceRoot,
      datasourceDownloaded: loaded.datasourceDownloaded,
      rowCount: loaded.rows.length,
      benchmarkPhase: phase,
    };
    const dataset = await findOrCreateBenchmarkDataset({
      useCases,
      projectId: body.projectId,
      datasetName: resolvedDatasetName,
      sourceMetadata,
    });

    const { examples: existingExamples } = await useCases.getDataset.execute(
      dataset.id as DatasetId,
    );
    const existingForVersion = existingExamples.filter(
      (example) => example.versionId === versionId,
    );
    const dedupedExisting = dedupeStoredExamples(existingForVersion);
    const alreadyImported =
      !body.forceReimport &&
      dedupedExisting.length === loaded.rows.length &&
      dedupedExisting.length > 0;

    let examples: Awaited<ReturnType<typeof useCases.uploadExamples.execute>>;
    let benchmarkFiles: string[];
    if (alreadyImported) {
      progress.step("reusing previously imported BIRD examples");
      examples = body.limit
        ? dedupedExisting.slice(0, body.limit)
        : dedupedExisting;
      benchmarkFiles = [];
    } else {
      progress.step("uploading BIRD examples to Postgres");
      examples = await uploadBirdExamplesInBatches({
        useCases,
        datasetId: dataset.id as DatasetId,
        versionId,
        datasetName: resolvedDatasetName,
        rows: loaded.rows,
        progress,
      });
      progress.step("writing BIRD benchmark task files");
      benchmarkFiles = await writeBenchmarkTaskFiles(
        {
          name: variant.id,
          loadedAt: new Date().toISOString(),
          datasetName: resolvedDatasetName,
          datasetId: dataset.id,
          versionId,
          sourceMetadata,
          examples: loaded.rows,
        },
        { append: body.appendBenchmarkFile },
      );
    }

    progress.done(`imported ${examples.length} ${variant.title} examples`);

    return nlToSqlBenchmarkResponse({
      benchmarkId: variant.id,
      benchmarkTitle: variant.title,
      benchmarkDataset: variant.hfDataset,
      split: loaded.split,
      dataset,
      versionId,
      imported: examples.length,
      benchmarkFiles,
      sourceMetadata,
      examples,
      progress: progress.events,
      assets: {
        datasourceRoot: loaded.datasourceRoot,
        downloaded: loaded.datasourceDownloaded,
      },
    });
  }
}

export function createDatasourceRoutes(
  useCases: DatasourceUseCases,
  sql: postgres.Sql,
) {
  const app = new Hono();

  app.get("/benchmark", (c) =>
    c.json({
      benchmarks: [
        ...BIRD_BENCHMARK_VARIANT_IDS.map((id) =>
          birdBenchmarkDefinition(BIRD_BENCHMARK_VARIANTS[id]),
        ),
        {
          id: "wikisql",
          name: "WikiSQL",
          dataset: WIKISQL_DATASET,
          defaultSplit: DEFAULT_WIKISQL_SPLIT,
          splits: wikiSqlSplits,
          tasks: [],
          difficulty: [],
          filters: benchmarkFilters("wikisql"),
        },
        {
          id: "spider",
          name: "Spider",
          dataset: SPIDER_DATASET,
          defaultSplit: DEFAULT_SPIDER_SPLIT,
          splits: spiderSplits,
          tasks: [],
          difficulty: [],
          filters: benchmarkFilters("spider"),
        },
        {
          id: "spider2-lite",
          name: "Spider 2.0 Lite",
          dataset: SPIDER2_LITE_DATASET,
          defaultSplit: DEFAULT_SPIDER2_LITE_SPLIT,
          splits: spider2LiteSplits,
          tasks: [],
          difficulty: [],
          filters: benchmarkFilters("spider2-lite"),
        },
        {
          id: "relbench",
          name: "RelBench",
          dataset: RELBENCH_DATASET,
          defaultSplit: DEFAULT_RELBENCH_SPLIT,
          splits: relbenchSplits,
          tasks: [],
          difficulty: [],
          filters: benchmarkFilters("relbench"),
        },
        {
          id: "beaver",
          name: "BEAVER",
          dataset: BEAVER_DATASET,
          defaultSplit: DEFAULT_BEAVER_DATASET,
          datasets: beaverDatasets,
          settings: beaverSettings,
          tasks: [],
          difficulty: [],
          filters: benchmarkFilters("beaver"),
        },
      ],
    }),
  );

  for (const variantId of BIRD_BENCHMARK_VARIANT_IDS) {
    const variant = BIRD_BENCHMARK_VARIANTS[variantId];
    app.get(`/benchmark/${variantId}`, (c) =>
      c.json({
        benchmark: {
          ...birdBenchmarkDefinition(variant),
          importPath: `/datasource/benchmark/${variantId}`,
          method: "POST",
        },
      }),
    );

    app.post(
      `/benchmark/${variantId}`,
      zValidator("json", importBirdSchema),
      async (c) => {
        const body = c.req.valid("json");
        return createBenchmarkImportStreamResponse((onProgress) =>
          importBirdBenchmarkVariant(sql, useCases, variant, body, {
            onProgressEvent: onProgress,
          }),
        );
      },
    );
  }

  app.get("/benchmark/bird", (c) =>
    c.json({
      benchmark: {
        ...birdBenchmarkDefinition(BIRD_BENCHMARK_VARIANTS["bird-mini"]),
        importPath: "/datasource/benchmark/bird",
        method: "POST",
        deprecated: true,
        aliasOf: "bird-mini",
      },
    }),
  );

  app.post(
    "/benchmark/bird",
    zValidator("json", importBirdSchema),
    async (c) => {
      const body = c.req.valid("json");
      return createBenchmarkImportStreamResponse((onProgress) =>
        importBirdBenchmarkVariant(
          sql,
          useCases,
          BIRD_BENCHMARK_VARIANTS["bird-mini"],
          body,
          { onProgressEvent: onProgress },
        ),
      );
    },
  );

  app.get("/benchmark/wikisql", (c) =>
    c.json({
      benchmark: {
        id: "wikisql",
        name: "WikiSQL",
        dataset: WIKISQL_DATASET,
        defaultSplit: DEFAULT_WIKISQL_SPLIT,
        splits: wikiSqlSplits,
        tasks: [],
        difficulty: [],
        filters: benchmarkFilters("wikisql"),
        importPath: "/datasource/benchmark/wikisql",
        method: "POST",
        assetRequirements: {
          archive: "data.tar.bz2",
          files: ["{split}.jsonl", "{split}.tables.jsonl", "{split}.db"],
        },
      },
    }),
  );

  app.get("/benchmark/spider", (c) =>
    c.json({
      benchmark: {
        id: "spider",
        name: "Spider",
        dataset: SPIDER_DATASET,
        defaultSplit: DEFAULT_SPIDER_SPLIT,
        splits: spiderSplits,
        tasks: [],
        difficulty: [],
        filters: benchmarkFilters("spider"),
        importPath: "/datasource/benchmark/spider",
        method: "POST",
        assetRequirements: {
          archive: "spider.zip",
          files: [
            "tables.json",
            "train_spider.json",
            "dev.json",
            "database/{db_id}/{db_id}.sqlite",
          ],
        },
      },
    }),
  );

  app.get("/benchmark/spider2-lite", (c) =>
    c.json({
      benchmark: {
        id: "spider2-lite",
        name: "Spider 2.0 Lite",
        dataset: SPIDER2_LITE_DATASET,
        defaultSplit: DEFAULT_SPIDER2_LITE_SPLIT,
        splits: spider2LiteSplits,
        tasks: [],
        difficulty: [],
        filters: benchmarkFilters("spider2-lite"),
        importPath: "/datasource/benchmark/spider2-lite",
        method: "POST",
        assetRequirements: {
          files: ["spider2-lite.jsonl", "gold_sql/{instance_id}.sql"],
        },
      },
    }),
  );

  app.get("/benchmark/relbench", (c) =>
    c.json({
      benchmark: {
        id: "relbench",
        name: "RelBench",
        dataset: RELBENCH_DATASET,
        defaultDataset: DEFAULT_RELBENCH_DATASET,
        defaultTask: DEFAULT_RELBENCH_TASK,
        defaultSplit: DEFAULT_RELBENCH_SPLIT,
        splits: relbenchSplits,
        datasets: relbenchDatasets,
        tasks: [],
        difficulty: [],
        filters: benchmarkFilters("relbench"),
        importPath: "/datasource/benchmark/relbench",
        method: "POST",
        assetRequirements: {
          files: [
            "datasets/{relbench_dataset}/tables/*.csv",
            "datasets/{relbench_dataset}/tasks/{task}/{split}.jsonl",
          ],
          cache: "RelBench cache, controlled by RELBENCH_CACHE_DIR or cacheDir",
        },
      },
    }),
  );

  app.get("/benchmark/beaver", (c) =>
    c.json({
      benchmark: {
        id: "beaver",
        name: "BEAVER",
        dataset: BEAVER_DATASET,
        defaultDataset: DEFAULT_BEAVER_DATASET,
        defaultSetting: DEFAULT_BEAVER_SETTING,
        defaultSplit: DEFAULT_BEAVER_DATASET,
        datasets: beaverDatasets,
        settings: beaverSettings,
        tasks: [],
        difficulty: [],
        filters: benchmarkFilters("beaver"),
        importPath: "/datasource/benchmark/beaver",
        method: "POST",
        assetRequirements: {
          files: [
            "{dataset}/dev.json",
            "{dataset}/dev_tables.json",
            "datasources/<db_id>/*.sql",
            "datasources/manifest.json",
          ],
          gated:
            "BEAVER is a gated Hugging Face dataset; run `huggingface-cli login` before importing.",
          databases:
            "Underlying MySQL dumps are downloaded from beaverbench/beaver-table (beaver_db.zip) " +
            "by default; pass includeDatabases: false to skip (metadata-only) or forceDatabases: true " +
            "to redo the extraction.",
        },
      },
    }),
  );

  app.post(
    "/benchmark/wikisql",
    zValidator("json", importWikiSqlSchema),
    async (c) => {
      const body = c.req.valid("json");
      const progress = new BenchmarkProgress("wikisql", 8);
      try {
        const loaded = await loadWikiSqlRows({ command: body, progress });
        const datasetName =
          body.datasetName ??
          `benchmark-wikisql-${loaded.split}-${loaded.tasks.join("-")}`;
        const sourceMetadata = {
          benchmarkId: "wikisql",
          benchmarkName: "wikisql",
          benchmarkTitle: "WikiSQL",
          benchmarkDataset: WIKISQL_DATASET,
          benchmarkSplit: loaded.split,
          benchmarkTasks: loaded.tasks,
          datasourceRoot: loaded.dataDir,
          datasourceDownloaded: loaded.datasourceDownloaded,
          archivePath: loaded.archivePath,
          rowCount: loaded.rows.length,
        };

        progress.step("creating or reusing WikiSQL dataset");
        const dataset = await findOrCreateBenchmarkDataset({
          useCases,
          projectId: body.projectId,
          datasetName,
          sourceMetadata,
        });
        const versionId = `benchmark:wikisql:${loaded.split}:${loaded.tasks.join(",")}`;

        // Re-importing the same split used to blindly append another full copy
        // of every example on top of whatever was already there (no dedup),
        // silently growing the dataset (and the task JSON file below) without
        // bound on every repeated run. If this dataset already has examples
        // and the caller didn't ask for a fresh re-upload, just reuse them.
        const alreadyImported = !body.forceReimport && dataset.exampleCount > 0;

        let examples: Awaited<
          ReturnType<typeof useCases.uploadExamples.execute>
        >;
        let benchmarkFiles: string[];
        if (alreadyImported) {
          progress.step("reusing previously imported WikiSQL examples");
          const { examples: existingExamples } =
            await useCases.getDataset.execute(dataset.id as DatasetId);
          examples = existingExamples.filter(
            (example) => example.versionId === versionId,
          );
          benchmarkFiles = [];
        } else {
          progress.step("uploading WikiSQL examples");
          examples = await useCases.uploadExamples.execute({
            datasetId: dataset.id as DatasetId,
            skipExistingLookup: true,
            examples: loaded.rows.map((row) => ({
              versionId,
              input: row.input,
              output: null,
              goldenOutput: row.groundTruth,
              metadata: {
                ...row.metadata,
                datasetName,
                datasetSourceType: "benchmark",
                datasetVersionId: versionId,
              },
            })),
          });

          progress.step("writing WikiSQL benchmark task files");
          benchmarkFiles = await writeBenchmarkTaskFiles(
            {
              name: "wikisql",
              loadedAt: new Date().toISOString(),
              datasetName,
              datasetId: dataset.id,
              versionId,
              sourceMetadata,
              examples: loaded.rows,
            },
            { append: body.appendBenchmarkFile },
          );
        }

        progress.done(`imported ${examples.length} WikiSQL examples`);

        return c.json(
          nlToSqlBenchmarkResponse({
            benchmarkId: "wikisql",
            benchmarkTitle: "WikiSQL",
            benchmarkDataset: WIKISQL_DATASET,
            split: loaded.split,
            dataset,
            versionId,
            imported: examples.length,
            benchmarkFiles,
            sourceMetadata,
            examples,
            progress: progress.events,
            assets: {
              dataDir: loaded.dataDir,
              archivePath: loaded.archivePath,
              downloaded: loaded.datasourceDownloaded,
            },
          }),
          201,
        );
      } catch (error) {
        return c.json(
          { error: error instanceof Error ? error.message : "Internal error" },
          500,
        );
      }
    },
  );

  app.post(
    "/benchmark/spider",
    zValidator("json", importSpiderSchema),
    async (c) => {
      const body = c.req.valid("json");
      const progress = new BenchmarkProgress("spider", 8);
      try {
        const loaded = await loadSpiderRows({ command: body, progress });
        const datasetName =
          body.datasetName ??
          `benchmark-spider-${loaded.split}-${loaded.tasks.join("-")}`;
        const sourceMetadata = {
          benchmarkId: "spider",
          benchmarkName: "spider",
          benchmarkTitle: "Spider",
          benchmarkDataset: SPIDER_DATASET,
          benchmarkSplit: loaded.split,
          benchmarkTasks: loaded.tasks,
          datasourceRoot: loaded.dataDir,
          datasourceDownloaded: loaded.datasourceDownloaded,
          archivePath: loaded.archivePath,
          rowCount: loaded.rows.length,
        };

        progress.step("creating or reusing Spider dataset");
        const dataset = await findOrCreateBenchmarkDataset({
          useCases,
          projectId: body.projectId,
          datasetName,
          sourceMetadata,
        });
        const versionId = `benchmark:spider:${loaded.split}:${loaded.tasks.join(",")}`;

        // Re-importing the same split used to blindly append another full copy
        // of every example on top of whatever was already there (no dedup),
        // silently growing the dataset (and the task JSON file below) without
        // bound on every repeated run. If this dataset already has examples
        // and the caller didn't ask for a fresh re-upload, just reuse them.
        const alreadyImported = !body.forceReimport && dataset.exampleCount > 0;

        let examples: Awaited<
          ReturnType<typeof useCases.uploadExamples.execute>
        >;
        let benchmarkFiles: string[];
        if (alreadyImported) {
          progress.step("reusing previously imported Spider examples");
          const { examples: existingExamples } =
            await useCases.getDataset.execute(dataset.id as DatasetId);
          examples = existingExamples.filter(
            (example) => example.versionId === versionId,
          );
          benchmarkFiles = [];
        } else {
          progress.step("uploading Spider examples");
          examples = await useCases.uploadExamples.execute({
            datasetId: dataset.id as DatasetId,
            skipExistingLookup: true,
            examples: loaded.rows.map((row) => ({
              versionId,
              input: row.input,
              output: null,
              goldenOutput: row.groundTruth,
              metadata: {
                ...row.metadata,
                datasetName,
                datasetSourceType: "benchmark",
                datasetVersionId: versionId,
              },
            })),
          });

          progress.step("writing Spider benchmark task files");
          benchmarkFiles = await writeBenchmarkTaskFiles(
            {
              name: "spider",
              loadedAt: new Date().toISOString(),
              datasetName,
              datasetId: dataset.id,
              versionId,
              sourceMetadata,
              examples: loaded.rows,
            },
            { append: body.appendBenchmarkFile },
          );
        }

        progress.done(`imported ${examples.length} Spider examples`);

        return c.json(
          nlToSqlBenchmarkResponse({
            benchmarkId: "spider",
            benchmarkTitle: "Spider",
            benchmarkDataset: SPIDER_DATASET,
            split: loaded.split,
            dataset,
            versionId,
            imported: examples.length,
            benchmarkFiles,
            sourceMetadata,
            examples,
            progress: progress.events,
            assets: {
              dataDir: loaded.dataDir,
              archivePath: loaded.archivePath,
              downloaded: loaded.datasourceDownloaded,
            },
          }),
          201,
        );
      } catch (error) {
        return c.json(
          { error: error instanceof Error ? error.message : "Internal error" },
          500,
        );
      }
    },
  );

  app.post(
    "/benchmark/spider2-lite",
    zValidator("json", importSpider2LiteSchema),
    async (c) => {
      const body = c.req.valid("json");
      const progress = new BenchmarkProgress("spider2-lite", 8);
      try {
        const loaded = await loadSpider2LiteRows({ command: body, progress });
        const datasetName =
          body.datasetName ??
          `benchmark-spider2-lite-${loaded.split}-${loaded.tasks.join("-")}`;
        const sourceMetadata = {
          benchmarkId: "spider2-lite",
          benchmarkName: "spider2-lite",
          benchmarkTitle: "Spider 2.0 Lite",
          benchmarkDataset: SPIDER2_LITE_DATASET,
          benchmarkSplit: loaded.split,
          benchmarkTasks: loaded.tasks,
          datasourceRoot: loaded.dataDir,
          datasourceDownloaded: loaded.datasourceDownloaded,
          dataPath: loaded.dataPath,
          rowCount: loaded.rows.length,
          skippedMissingGoldenGlobal: loaded.skippedMissingGolden,
        };

        progress.step("creating or reusing Spider 2.0 Lite dataset");
        const dataset = await findOrCreateBenchmarkDataset({
          useCases,
          projectId: body.projectId,
          datasetName,
          sourceMetadata,
        });
        const versionId = `benchmark:spider2-lite:${loaded.split}:${loaded.tasks.join(",")}`;

        // Re-importing the same split used to blindly append another full copy
        // of every example on top of whatever was already there (no dedup),
        // silently growing the dataset (and the task JSON file below) without
        // bound on every repeated run. If this dataset already has examples
        // and the caller didn't ask for a fresh re-upload, just reuse them.
        const alreadyImported = !body.forceReimport && dataset.exampleCount > 0;

        let examples: Awaited<
          ReturnType<typeof useCases.uploadExamples.execute>
        >;
        let benchmarkFiles: string[];
        if (alreadyImported) {
          progress.step("reusing previously imported Spider 2.0 Lite examples");
          const { examples: existingExamples } =
            await useCases.getDataset.execute(dataset.id as DatasetId);
          examples = existingExamples.filter(
            (example) => example.versionId === versionId,
          );
          benchmarkFiles = [];
        } else {
          progress.step("uploading Spider 2.0 Lite examples");
          examples = await useCases.uploadExamples.execute({
            datasetId: dataset.id as DatasetId,
            skipExistingLookup: true,
            examples: loaded.rows.map((row) => ({
              versionId,
              input: row.input,
              output: null,
              goldenOutput: row.groundTruth,
              metadata: {
                ...row.metadata,
                datasetName,
                datasetSourceType: "benchmark",
                datasetVersionId: versionId,
              },
            })),
          });

          progress.step("writing Spider 2.0 Lite benchmark task files");
          benchmarkFiles = await writeBenchmarkTaskFiles(
            {
              name: "spider2-lite",
              loadedAt: new Date().toISOString(),
              datasetName,
              datasetId: dataset.id,
              versionId,
              sourceMetadata,
              examples: loaded.rows,
            },
            { append: body.appendBenchmarkFile },
          );
        }

        progress.done(`imported ${examples.length} Spider 2.0 Lite examples`);

        return c.json(
          nlToSqlBenchmarkResponse({
            benchmarkId: "spider2-lite",
            benchmarkTitle: "Spider 2.0 Lite",
            benchmarkDataset: SPIDER2_LITE_DATASET,
            split: loaded.split,
            dataset,
            versionId,
            imported: examples.length,
            benchmarkFiles,
            sourceMetadata,
            examples,
            progress: progress.events,
            assets: {
              dataDir: loaded.dataDir,
              archivePath: loaded.dataPath,
              downloaded: loaded.datasourceDownloaded,
            },
          }),
          201,
        );
      } catch (error) {
        return c.json(
          { error: error instanceof Error ? error.message : "Internal error" },
          500,
        );
      }
    },
  );

  app.post(
    "/benchmark/relbench",
    zValidator("json", importRelBenchSchema),
    async (c) => {
      const body = c.req.valid("json");
      const progress = new BenchmarkProgress("relbench", 7);
      try {
        const loaded = await loadRelBenchRows({ command: body, progress });
        const datasetName =
          body.datasetName ??
          `benchmark-relbench-${loaded.dataset}-${loaded.split}-${loaded.tasks.join("-")}`;
        const datasourceTables = loaded.export.datasource?.tables ?? [];
        const sourceMetadata = {
          benchmarkId: "relbench",
          benchmarkName: "relbench",
          benchmarkTitle: "RelBench",
          benchmarkDataset: RELBENCH_DATASET,
          benchmarkSplit: loaded.split,
          benchmarkTasks: loaded.tasks,
          relbenchDataset: loaded.dataset,
          datasourceRoot: loaded.datasourceRoot,
          datasourceDownloaded: loaded.datasourceDownloaded,
          dataDir: loaded.dataDir,
          cacheDir: loaded.export.cacheDir,
          rowCount: loaded.rows.length,
          relbenchAvailableTasks: loaded.export.availableTasks ?? [],
          relbenchDatasourceTables: datasourceTables,
        };

        progress.step("creating or reusing RelBench dataset");
        const dataset = await findOrCreateBenchmarkDataset({
          useCases,
          projectId: body.projectId,
          datasetName,
          sourceMetadata,
        });
        const versionId = `benchmark:relbench:${loaded.dataset}:${loaded.split}:${loaded.tasks.join(",")}`;

        // Re-importing the same split used to blindly append another full copy
        // of every example on top of whatever was already there (no dedup),
        // silently growing the dataset (and the task JSON file below) without
        // bound on every repeated run. If this dataset already has examples
        // and the caller didn't ask for a fresh re-upload, just reuse them.
        const alreadyImported = !body.forceReimport && dataset.exampleCount > 0;

        let examples: Awaited<
          ReturnType<typeof useCases.uploadExamples.execute>
        >;
        let benchmarkFiles: string[];
        if (alreadyImported) {
          progress.step("reusing previously imported RelBench examples");
          const { examples: existingExamples } =
            await useCases.getDataset.execute(dataset.id as DatasetId);
          examples = existingExamples.filter(
            (example) => example.versionId === versionId,
          );
          benchmarkFiles = [];
        } else {
          progress.step("uploading RelBench examples");
          examples = await useCases.uploadExamples.execute({
            datasetId: dataset.id as DatasetId,
            skipExistingLookup: true,
            examples: loaded.rows.map((row) => ({
              versionId,
              input: row.input,
              output: null,
              goldenOutput: row.groundTruth,
              metadata: {
                ...row.metadata,
                datasetName,
                datasetSourceType: "benchmark",
                datasetVersionId: versionId,
              },
            })),
          });

          progress.step("writing RelBench benchmark task files");
          benchmarkFiles = await writeBenchmarkTaskFiles(
            {
              name: "relbench",
              loadedAt: new Date().toISOString(),
              datasetName,
              datasetId: dataset.id,
              versionId,
              sourceMetadata,
              examples: loaded.rows,
            },
            { append: body.appendBenchmarkFile },
          );
        }

        progress.done(`imported ${examples.length} RelBench examples`);

        return c.json(
          nlToSqlBenchmarkResponse({
            benchmarkId: "relbench",
            benchmarkTitle: "RelBench",
            benchmarkDataset: RELBENCH_DATASET,
            benchmarkFamily: "relational-ml",
            split: loaded.split,
            dataset,
            versionId,
            imported: examples.length,
            benchmarkFiles,
            sourceMetadata,
            examples,
            progress: progress.events,
            assets: {
              dataDir: loaded.dataDir,
              datasourceRoot: loaded.datasourceRoot,
              downloaded: loaded.datasourceDownloaded,
            },
          }),
          201,
        );
      } catch (error) {
        return c.json(
          { error: error instanceof Error ? error.message : "Internal error" },
          500,
        );
      }
    },
  );

  app.post(
    "/benchmark/beaver",
    zValidator("json", importBeaverSchema),
    async (c) => {
      const body = c.req.valid("json");
      const progress = new BenchmarkProgress("beaver", 6);
      try {
        const loaded = await loadBeaverRows({ command: body, progress });
        const datasetName =
          body.datasetName ??
          `benchmark-beaver-${loaded.datasets.join("-")}-${loaded.settings.map((s) => `setting${s}`).join("-")}`;
        const sourceMetadata = {
          benchmarkId: "beaver",
          benchmarkName: "beaver",
          benchmarkTitle: "BEAVER",
          benchmarkDataset: BEAVER_DATASET,
          benchmarkSplit: loaded.datasets.join(","),
          benchmarkDatasets: loaded.datasets,
          benchmarkSettings: loaded.settings,
          datasourceRoot: loaded.dataDir,
          datasourceDownloaded: loaded.datasourceDownloaded,
          dataDir: loaded.dataDir,
          databasesRoot: loaded.databasesDir,
          databasesAvailable: loaded.databasesAvailable,
          rowCount: loaded.rows.length,
        };

        progress.step("creating or reusing BEAVER dataset");
        const dataset = await findOrCreateBenchmarkDataset({
          useCases,
          projectId: body.projectId,
          datasetName,
          sourceMetadata,
        });
        const versionId = `benchmark:beaver:${loaded.datasets.join(",")}:setting${loaded.settings.join(",")}`;

        // Re-importing the same datasets+setting combo used to blindly append
        // another full copy of every example on top of whatever was already
        // there (no dedup), silently growing the dataset (and the task JSON
        // file below) without bound on every repeated run. If this dataset
        // already has examples and the caller didn't ask for a fresh
        // re-upload, just reuse what's there.
        const alreadyImported = !body.forceReimport && dataset.exampleCount > 0;

        let examples: Awaited<
          ReturnType<typeof useCases.uploadExamples.execute>
        >;
        let benchmarkFiles: string[];

        if (alreadyImported) {
          progress.step("reusing previously imported BEAVER examples");
          const { examples: existingExamples } =
            await useCases.getDataset.execute(dataset.id as DatasetId);
          examples = existingExamples.filter(
            (example) => example.versionId === versionId,
          );
          benchmarkFiles = [];
          progress.done(
            `reused ${examples.length} previously imported BEAVER examples ` +
              "(pass forceReimport to re-upload)",
          );
        } else {
          progress.step("uploading BEAVER examples");
          examples = await useCases.uploadExamples.execute({
            datasetId: dataset.id as DatasetId,
            skipExistingLookup: true,
            examples: loaded.rows.map((row) => ({
              versionId,
              input: row.input,
              output: null,
              goldenOutput: row.groundTruth,
              metadata: {
                ...row.metadata,
                datasetName,
                datasetSourceType: "benchmark",
                datasetVersionId: versionId,
              },
            })),
          });

          progress.step("writing BEAVER benchmark task files");
          benchmarkFiles = await writeBenchmarkTaskFiles(
            {
              name: "beaver",
              loadedAt: new Date().toISOString(),
              datasetName,
              datasetId: dataset.id,
              versionId,
              sourceMetadata,
              examples: loaded.rows,
            },
            { append: body.appendBenchmarkFile },
          );

          progress.done(`imported ${examples.length} BEAVER examples`);
        }

        return c.json(
          nlToSqlBenchmarkResponse({
            benchmarkId: "beaver",
            benchmarkTitle: "BEAVER",
            benchmarkDataset: BEAVER_DATASET,
            split: loaded.datasets.join(","),
            dataset,
            versionId,
            imported: examples.length,
            benchmarkFiles,
            sourceMetadata,
            examples,
            progress: progress.events,
            assets: {
              dataDir: loaded.dataDir,
              datasourceRoot: loaded.dataDir,
              downloaded: loaded.datasourceDownloaded,
              databasesRoot: loaded.databasesDir,
              databasesAvailable: loaded.databasesAvailable,
            },
          }),
          201,
        );
      } catch (error) {
        return c.json(
          { error: error instanceof Error ? error.message : "Internal error" },
          500,
        );
      }
    },
  );

  return app;
}
