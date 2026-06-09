import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { CreateDatasetUseCase } from "../../application/use-cases/create-dataset.use-case";
import type { ListDatasetsUseCase } from "../../application/use-cases/list-datasets.use-case";
import type { UploadExamplesUseCase } from "../../application/use-cases/upload-examples.use-case";
import type { Dataset, DatasetId } from "../../domain/evaluation";
import { duckdbSiblingPathFromSqlite } from "../duckdb/sqlite-to-duckdb";
import { getDataFilePath } from "../persistence/json-file-store";

const HF_ROWS_URL = "https://datasets-server.huggingface.co/rows";
const HF_SPLITS_URL = "https://datasets-server.huggingface.co/splits";
const BIRD_DATASET = "birdsql/bird_mini_dev";
const BIRD_MINIDEV_DRIVE_FILE_ID = "13VLWIwpw5E3d5DUkMvzw7hvHE67a4XkG";
const BIRD_MINIDEV_DOWNLOAD_URL = `https://drive.google.com/uc?export=download&id=${BIRD_MINIDEV_DRIVE_FILE_ID}&confirm=t`;
const DEFAULT_BIRD_SPLIT = "mini_dev_sqlite";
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
const PAGE_SIZE = 100;
const DEFAULT_BIRD_DATASOURCE_ROOT = resolve(
  dirname(getDataFilePath("benchmark.json")),
  "bird",
  "datasources",
  "bird-mini-dev",
  "minidev",
  "MINIDEV",
);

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

type BirdTask = (typeof birdTasks)[number];
type BirdDifficulty = (typeof birdDifficulties)[number];
type WikiSqlSplit = (typeof wikiSqlSplits)[number];
type SpiderSplit = (typeof spiderSplits)[number];
type Spider2LiteSplit = (typeof spider2LiteSplits)[number];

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
  };
};

function nlToSqlBenchmarkResponse(params: NlToSqlBenchmarkResponseParams) {
  return {
    benchmark: {
      id: params.benchmarkId,
      title: params.benchmarkTitle,
      family: "nl-to-sql",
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
  split: z.string().min(1).optional().default(DEFAULT_BIRD_SPLIT),
  config: z.string().min(1).optional(),
  task: z.enum(birdTasks).optional(),
  tasks: z.array(z.enum(birdTasks)).optional(),
  difficulty: z
    .union([z.enum(birdDifficulties), z.array(z.enum(birdDifficulties))])
    .optional(),
  limit: z.number().int().positive().optional(),
  datasourceRoot: z.string().min(1).optional(),
  sqliteRoot: z.string().min(1).optional(),
  appendBenchmarkFile: z.boolean().optional(),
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
});

type ImportSpiderCommand = z.infer<typeof importSpiderSchema>;

const importSpider2LiteSchema = z.object({
  projectId: z.string().min(1).optional(),
  datasetName: z.string().min(1).optional(),
  split: z.enum(spider2LiteSplits).optional().default(DEFAULT_SPIDER2_LITE_SPLIT),
  databaseId: z.string().min(1).optional(),
  databaseIds: z.array(z.string().min(1)).optional(),
  limit: z.number().int().positive().optional(),
  dataDir: z.string().min(1).optional(),
  dataUrl: z.string().url().optional(),
  goldSqlBaseUrl: z.string().url().optional(),
  appendBenchmarkFile: z.boolean().optional(),
});

type ImportSpider2LiteCommand = z.infer<typeof importSpider2LiteSchema>;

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

type BenchmarkProgressEvent = {
  benchmark: string;
  label: string;
  current: number;
  total: number;
  percent: number;
  timestamp: string;
};

class BenchmarkProgress {
  private current = 0;
  private lastRenderedKey = "";
  readonly events: BenchmarkProgressEvent[] = [];

  constructor(
    private readonly benchmark: string,
    private readonly totalSteps: number,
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
    const key =
      label.startsWith("downloading ")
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
  }
}

function shouldRetry(status: number | undefined): boolean {
  return status === 408 || status === 429 || (status != null && status >= 500);
}

async function fetchJson<T>(url: string, label: string, attempt = 0): Promise<T> {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      if (attempt < 2 && shouldRetry(response.status)) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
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

async function resolveBirdConfig(split: string, configured?: string): Promise<string> {
  if (configured) return configured;

  const payload = await fetchJson<{
    splits?: Array<{ split?: string; config?: string }>;
  }>(
    `${HF_SPLITS_URL}?dataset=${encodeURIComponent(BIRD_DATASET)}`,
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

function normalizeTasks(command: ImportBirdCommand): Set<BirdTask> | null {
  const values = command.tasks ?? (command.task ? [command.task] : []);
  return values.length > 0 ? new Set(values) : null;
}

function resolveDatasourceRoot(command: ImportBirdCommand): string | null {
  return (
    command.sqliteRoot ??
    command.datasourceRoot ??
    process.env["BIRD_SQLITE_ROOT"] ??
    process.env["BIRD_DATASET_ROOT"] ??
    process.env["BIRD_DB_ROOT"] ??
    DEFAULT_BIRD_DATASOURCE_ROOT
  );
}

function sqlitePathForDb(dbId: string, datasourceRoot: string | null) {
  const relativeSqlitePath = `dev_databases/${dbId}/${dbId}.sqlite`;
  const relativeDescriptionPath = `dev_databases/${dbId}/database_description`;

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
  const databaseDescriptionPath = resolve(datasourceRoot, relativeDescriptionPath);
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

function datasourcePackageRoot(datasourceRoot: string): string {
  return resolve(datasourceRoot, "..", "..");
}

function hasBirdDatasource(datasourceRoot: string, tasks: Iterable<string>): boolean {
  for (const task of tasks) {
    if (!existsSync(sqlitePathForDb(task, datasourceRoot).sqlitePath)) {
      return false;
    }
  }
  return true;
}

function googleDriveConfirmUrl(html: string): string | null {
  const href = html.match(/href="([^"]*\/uc\?export=download[^"]*)"/)?.[1];
  if (href) {
    const decoded = href.replace(/&amp;/g, "&");
    return decoded.startsWith("http") ? decoded : `https://drive.google.com${decoded}`;
  }

  const action = html.match(/<form[^>]*id="download-form"[^>]*action="([^"]+)"/)?.[1];
  if (!action) return null;

  const url = new URL(action.replace(/&amp;/g, "&"));
  for (const match of html.matchAll(
    /<input[^>]*type="hidden"[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g,
  )) {
    url.searchParams.set(match[1], match[2].replace(/&amp;/g, "&"));
  }
  return url.toString();
}

async function downloadFile(
  url: string,
  path: string,
  options: {
    label?: string;
    progress?: BenchmarkProgress;
  } = {},
): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `${options.label ?? "Benchmark datasource"} download returned ${response.status}`,
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("text/html")) {
    const html = await response.text();
    const confirmed = googleDriveConfirmUrl(html);
    if (confirmed && confirmed !== url) {
      return downloadFile(confirmed, path, options);
    }
    throw new Error(
      `${options.label ?? "Benchmark datasource"} download returned an HTML page instead of an archive.`,
    );
  }

  await mkdir(dirname(path), { recursive: true });
  const contentLength = Number(response.headers.get("content-length"));
  if (!response.body || !Number.isFinite(contentLength) || contentLength <= 0) {
    await writeFile(path, Buffer.from(await response.arrayBuffer()));
    options.progress?.tick(`downloaded ${options.label ?? "benchmark datasource"}`, 1, 1);
    return;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    chunks.push(value);
    received += value.byteLength;
    options.progress?.tick(`downloading ${options.label ?? "benchmark datasource"}`, received, contentLength);
  }

  await writeFile(path, Buffer.concat(chunks));
}

async function extractZip(zipPath: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true });
  const command =
    process.platform === "win32"
      ? "powershell.exe"
      : "unzip";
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

async function extractTarBz2(archivePath: string, destination: string): Promise<void> {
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

async function ensureBirdDatasource(params: {
  datasourceRoot: string | null;
  tasks: Iterable<string>;
}): Promise<{ datasourceRoot: string | null; downloaded: boolean }> {
  if (!params.datasourceRoot) {
    return { datasourceRoot: null, downloaded: false };
  }
  if (hasBirdDatasource(params.datasourceRoot, params.tasks)) {
    return { datasourceRoot: params.datasourceRoot, downloaded: false };
  }

  const packageRoot = datasourcePackageRoot(params.datasourceRoot);
  const zipPath = resolve(packageRoot, `minidev_0703-${Date.now()}.zip`);
  await downloadFile(BIRD_MINIDEV_DOWNLOAD_URL, zipPath, {
    label: "BIRD datasource",
  });
  await extractZip(zipPath, packageRoot);
  await rm(zipPath, { force: true });

  if (!hasBirdDatasource(params.datasourceRoot, params.tasks)) {
    throw new Error(
      `BIRD SQLite files were downloaded, but not found under ${params.datasourceRoot}.`,
    );
  }

  return { datasourceRoot: params.datasourceRoot, downloaded: true };
}

function isBirdDifficulty(value: unknown): value is BirdDifficulty {
  return (
    value === "simple" || value === "moderate" || value === "challenging"
  );
}

function parseBirdRow(params: {
  raw: DatasetServerRow;
  split: string;
  config: string;
  datasourceRoot: string | null;
}): BenchmarkImportRow | null {
  const row = params.raw.row;
  if (!row) return null;
  if (typeof row.db_id !== "string") return null;
  if (typeof row.question !== "string") return null;
  if (typeof row.SQL !== "string") return null;
  if (!isBirdDifficulty(row.difficulty)) return null;

  const questionId =
    typeof row.question_id === "number" || typeof row.question_id === "string"
      ? String(row.question_id)
      : null;
  if (!questionId) return null;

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
      benchmarkId: "bird",
      benchmarkName: "bird",
      benchmarkTitle: "BIRD mini dev",
      benchmarkDataset: BIRD_DATASET,
      benchmarkSplit: params.split,
      benchmarkConfig: params.config,
      benchmarkTask: row.db_id,
      datasourceKind: "benchmark",
      datasourceBenchmark: "bird",
      datasourcePath: datasource.sqlitePath,
      datasourceRoot: datasource.datasourceRoot,
      sqlitePath: datasource.sqlitePath,
      ...(duckdbPath && existsSync(duckdbPath) ? { duckdbPath } : {}),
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
      birdDifficulty: row.difficulty,
      complexity: row.difficulty,
      birdGroundTruthSql: row.SQL,
      rawBenchmarkRow: row,
    },
  };
}

async function loadBirdRows(command: ImportBirdCommand): Promise<{
  rows: BenchmarkImportRow[];
  split: string;
  config: string;
  tasks: string[];
  difficulties: string[];
  datasourceRoot: string | null;
  datasourceDownloaded: boolean;
}> {
  const split = command.split ?? DEFAULT_BIRD_SPLIT;
  const config = await resolveBirdConfig(split, command.config);
  const taskFilter = normalizeTasks(command);
  const difficultyFilter = normalizeDifficulties(command.difficulty);
  const requestedTasks = taskFilter ? Array.from(taskFilter) : [...birdTasks];
  const datasource = await ensureBirdDatasource({
    datasourceRoot: resolveDatasourceRoot(command),
    tasks: requestedTasks,
  });
  const datasourceRoot = datasource.datasourceRoot;

  const rows: BenchmarkImportRow[] = [];
  let offset = 0;
  let totalRows: number | null = null;

  while (true) {
    if (command.limit != null && rows.length >= command.limit) break;
    if (totalRows != null && offset >= totalRows) break;

    const hasFilters = Boolean(taskFilter || difficultyFilter);
    const length =
      command.limit != null && !hasFilters
        ? Math.min(PAGE_SIZE, command.limit - rows.length)
        : PAGE_SIZE;
    const url =
      `${HF_ROWS_URL}?dataset=${encodeURIComponent(BIRD_DATASET)}` +
      `&config=${encodeURIComponent(config)}` +
      `&split=${encodeURIComponent(split)}` +
      `&offset=${offset}` +
      `&length=${length}`;

    const page = await fetchJson<{
      rows?: DatasetServerRow[];
      num_rows_total?: number;
    }>(url, "HuggingFace rows API");
    const pageRows = Array.isArray(page.rows) ? page.rows : [];
    totalRows =
      typeof page.num_rows_total === "number" ? page.num_rows_total : totalRows;
    if (pageRows.length === 0) break;

    for (const raw of pageRows) {
      const row = parseBirdRow({ raw, split, config, datasourceRoot });
      if (!row) continue;
      if (taskFilter && !taskFilter.has(row.metadata.birdDbId as BirdTask)) {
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
    throw new Error("No BIRD rows matched the requested import filters.");
  }

  return {
    rows,
    split,
    config,
    tasks: taskFilter ? Array.from(taskFilter) : ["all"],
    difficulties: difficultyFilter ? Array.from(difficultyFilter) : ["all"],
    datasourceRoot,
    datasourceDownloaded: datasource.downloaded,
  };
}

function defaultWikiSqlRoot(): string {
  return resolve(dirname(getDataFilePath("benchmark.json")), "wikisql");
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
}): Promise<{ dataDir: string; downloaded: boolean; archivePath: string | null }> {
  const dataDir = resolveWikiSqlDataDir(params.command);
  if (hasWikiSqlData(dataDir, params.command.split)) {
    params.progress.step(`found WikiSQL ${params.command.split} files`);
    return { dataDir, downloaded: false, archivePath: null };
  }

  const root = params.command.dataDir ? resolve(params.command.dataDir) : defaultWikiSqlRoot();
  const archivePath = resolve(root, "data.tar.bz2");
  params.progress.step("downloading WikiSQL archive");
  await downloadFile(params.command.downloadUrl ?? WIKISQL_DOWNLOAD_URL, archivePath, {
    label: "WikiSQL datasource",
    progress: params.progress,
  });

  params.progress.step("extracting WikiSQL archive");
  await extractTarBz2(archivePath, root);

  const extractedDataDir = resolveWikiSqlDataDir({ ...params.command, dataDir: root });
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
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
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
  if (!Array.isArray(raw.header) || !raw.header.every((value) => typeof value === "string")) {
    return null;
  }

  return {
    id: raw.id,
    header: raw.header,
    ...(Array.isArray(raw.types) && raw.types.every((value) => typeof value === "string")
      ? { types: raw.types }
      : {}),
    ...(typeof raw.name === "string" ? { name: raw.name } : {}),
    ...(typeof raw.page_title === "string" ? { pageTitle: raw.page_title } : {}),
    ...(typeof raw.section_title === "string" ? { sectionTitle: raw.section_title } : {}),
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
          wikiSqlOperators[typeof operatorIndex === "number" ? operatorIndex : 3] ??
          "OP",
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
      const column = params.header[condition.columnIndex] ?? `col${condition.columnIndex}`;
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
      wikiSqlSelectColumn: header[params.raw.sql.sel] ?? `col${params.raw.sql.sel}`,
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
  const tableFilterValues = params.command.tableIds ?? (params.command.tableId ? [params.command.tableId] : []);
  const tableFilter = tableFilterValues.length > 0 ? new Set(tableFilterValues) : null;

  params.progress.step("loading WikiSQL tables");
  const tables = new Map(
    (await readJsonl<WikiSqlRawTable>(resolve(dataDir, `${split}.tables.jsonl`)))
      .flatMap((raw) => {
        const table = wikiSqlTableFromRaw(raw);
        return table ? [[table.id, table] as const] : [];
      }),
  );

  params.progress.step("loading WikiSQL questions and goldens");
  const rawRows = await readJsonl<WikiSqlRawExample>(resolve(dataDir, `${split}.jsonl`));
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
      params.progress.tick(`parsed ${rows.length} WikiSQL rows`, index + 1, rawRows.length);
    }
    if (params.command.limit != null && rows.length >= params.command.limit) break;
  }

  if (rows.length === 0) {
    throw new Error(`No WikiSQL rows matched the requested filters for split "${split}".`);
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
  return resolve(dirname(getDataFilePath("benchmark.json")), "spider");
}

function spiderSplitFile(split: SpiderSplit): string {
  if (split === "train") return "train_spider.json";
  if (split === "dev") return "dev.json";
  return "train_others.json";
}

function spiderSplitFiles(split: SpiderSplit): Array<{ split: string; file: string }> {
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
      spiderSplitFiles(split).every((entry) => existsSync(resolve(dataDir, entry.file))) &&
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
}): Promise<{ dataDir: string; downloaded: boolean; archivePath: string | null }> {
  const dataDir = resolveSpiderDataDir(params.command);
  if (hasSpiderData(dataDir, params.command.split)) {
    params.progress.step(`found Spider ${params.command.split} files`);
    return { dataDir, downloaded: false, archivePath: null };
  }

  const root = params.command.dataDir ? resolve(params.command.dataDir) : defaultSpiderRoot();
  const archivePath = resolve(root, "spider.zip");
  params.progress.step("downloading Spider archive");
  await downloadFile(params.command.downloadUrl ?? SPIDER_DOWNLOAD_URL, archivePath, {
    label: "Spider datasource",
    progress: params.progress,
  });

  params.progress.step("extracting Spider archive");
  await extractZip(archivePath, root);

  const extractedDataDir = resolveSpiderDataDir({ ...params.command, dataDir: root });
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
  return Array.isArray(value) && value.every((item) => typeof item === "string");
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
    tableNames: isStringArray(raw.table_names) ? raw.table_names : raw.table_names_original,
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
      const tableName = table.tableNamesOriginal[tableIndex] ?? `table_${tableIndex}`;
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
    params.command.databaseIds ?? (params.command.databaseId ? [params.command.databaseId] : []);
  const databaseFilter =
    databaseFilterValues.length > 0 ? new Set(databaseFilterValues) : null;

  params.progress.step("loading Spider schemas");
  const tables = new Map(
    (await readJsonFile<SpiderRawTable[]>(resolve(dataDir, "tables.json"))).flatMap((raw) => {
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
    const rawRows = await readJsonFile<SpiderRawExample[]>(resolve(dataDir, entry.file));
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
      if (params.command.limit != null && rows.length >= params.command.limit) break;
    }
    if (params.command.limit != null && rows.length >= params.command.limit) break;
  }

  if (rows.length === 0) {
    throw new Error(`No Spider rows matched the requested filters for split "${split}".`);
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
  return resolve(dirname(getDataFilePath("benchmark.json")), "spider2-lite");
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
  await downloadFile(params.command.dataUrl ?? SPIDER2_LITE_JSONL_URL, dataPath, {
    label: "Spider 2.0 Lite datasource",
    progress: params.progress,
  });

  return { dataDir, downloaded: true, dataPath };
}

function stringFromFirst(raw: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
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

  const baseUrl = params.command.goldSqlBaseUrl ?? SPIDER2_LITE_GOLD_SQL_BASE_URL;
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
    stringFromFirst(rawRecord, ["db", "db_id", "dbId", "database_id", "db_or_proj"]) ??
    "unknown";
  const question = stringFromFirst(rawRecord, ["question", "instruction", "query"]);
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
    params.command.databaseIds ?? (params.command.databaseId ? [params.command.databaseId] : []);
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
      stringFromFirst(rawRecord, ["db", "db_id", "dbId", "database_id", "db_or_proj"]) ??
      "unknown";
    if (databaseFilter && !databaseFilter.has(databaseId)) continue;

    const embeddedSql = stringFromFirst(rawRecord, ["sql", "gold_sql", "query"]);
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
    if (params.command.limit != null && rows.length >= params.command.limit) break;
  }

  if (rows.length === 0) {
    throw new Error(`No Spider 2.0 Lite rows matched the requested filters for split "${split}".`);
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

async function findOrCreateBenchmarkDataset(params: {
  useCases: DatasourceUseCases;
  projectId?: string;
  datasetName: string;
  sourceMetadata: Record<string, unknown>;
}): Promise<Dataset> {
  const datasets = await params.useCases.listDatasets.execute(params.projectId);
  const existing = datasets.find((dataset) => dataset.name === params.datasetName);
  if (existing) return existing;

  return params.useCases.createDataset.execute({
    projectId: params.projectId,
    name: params.datasetName,
    description: `Benchmark dataset imported from ${params.sourceMetadata["benchmarkId"]}`,
    sourceType: "benchmark",
    sourceMetadata: params.sourceMetadata,
  });
}

function rowKey(row: BenchmarkImportRow): string {
  const caseId = row.metadata["caseId"];
  return typeof caseId === "string" ? caseId : `${row.input}\u0000${row.groundTruth}`;
}

async function readBenchmarkJson(path: string): Promise<BenchmarkJsonArtifact | null> {
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(await readFile(path, "utf8")) as BenchmarkJsonArtifact & {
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
    ...((previous.sourceMetadata["benchmarkTasks"] as string[] | undefined) ?? []),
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

function rowsByTask(rows: BenchmarkImportRow[]): Map<string, BenchmarkImportRow[]> {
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
  const benchmarkRoot = dirname(getDataFilePath("benchmark.json"));
  const paths: string[] = [];

  for (const [task, examples] of rowsByTask(artifact.examples)) {
    const path = resolve(benchmarkRoot, artifact.name, "tasks", task, `${task}.json`);
    await mkdir(dirname(path), { recursive: true });
    const previous = options.append ? await readBenchmarkJson(path) : null;
    const value = options.append
      ? mergeBenchmarkArtifacts(previous, { ...artifact, sourceMetadata: { ...artifact.sourceMetadata, benchmarkTasks: [task], rowCount: examples.length }, examples })
      : { ...artifact, sourceMetadata: { ...artifact.sourceMetadata, benchmarkTasks: [task], rowCount: examples.length }, examples };
    await writeFile(path, JSON.stringify(value, null, 2), "utf8");
    paths.push(path);
  }

  return paths;
}

function benchmarkFilters(id: string): BenchmarkFilterDefinition[] {
  if (id === "bird") {
    return [
      {
        id: "split",
        label: "Split",
        type: "select",
        requestKey: "split",
        options: [DEFAULT_BIRD_SPLIT],
        defaultValue: DEFAULT_BIRD_SPLIT,
      },
      {
        id: "task",
        label: "Database",
        type: "select",
        requestKey: "tasks",
        options: birdTasks,
        placeholder: "All databases",
      },
      {
        id: "difficulty",
        label: "Difficulty",
        type: "select",
        requestKey: "difficulty",
        options: birdDifficulties,
        placeholder: "All difficulties",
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

  return [];
}

export function createDatasourceRoutes(useCases: DatasourceUseCases) {
  const app = new Hono();

  app.get("/benchmark", (c) =>
    c.json({
      benchmarks: [
        {
          id: "bird",
          name: "BIRD mini dev",
          dataset: BIRD_DATASET,
          defaultSplit: DEFAULT_BIRD_SPLIT,
          tasks: birdTasks,
          difficulty: birdDifficulties,
          filters: benchmarkFilters("bird"),
        },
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
      ],
    }),
  );

  app.get("/benchmark/bird", (c) =>
    c.json({
      benchmark: {
        id: "bird",
        name: "BIRD mini dev",
        dataset: BIRD_DATASET,
        defaultSplit: DEFAULT_BIRD_SPLIT,
        tasks: birdTasks,
        difficulty: birdDifficulties,
        filters: benchmarkFilters("bird"),
        importPath: "/datasource/benchmark/bird",
        method: "POST",
      },
    }),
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
          files: [
            "{split}.jsonl",
            "{split}.tables.jsonl",
            "{split}.db",
          ],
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
          files: [
            "spider2-lite.jsonl",
            "gold_sql/{instance_id}.sql",
          ],
        },
      },
    }),
  );

  app.post("/benchmark/bird", zValidator("json", importBirdSchema), async (c) => {
    const body = c.req.valid("json");
    try {
      const loaded = await loadBirdRows(body);
      const datasetName =
        body.datasetName ??
        `benchmark-bird-${loaded.split}-${loaded.tasks.join("-")}`;
      const sourceMetadata = {
        benchmarkId: "bird",
        benchmarkName: "bird",
        benchmarkTitle: "BIRD mini dev",
        benchmarkDataset: BIRD_DATASET,
        benchmarkSplit: loaded.split,
        benchmarkConfig: loaded.config,
        benchmarkTasks: loaded.tasks,
        benchmarkDifficulty: loaded.difficulties,
        datasourceRoot: loaded.datasourceRoot,
        datasourceDownloaded: loaded.datasourceDownloaded,
        rowCount: loaded.rows.length,
      };
      const dataset = await findOrCreateBenchmarkDataset({
        useCases,
        projectId: body.projectId,
        datasetName,
        sourceMetadata,
      });
      const versionId = `benchmark:bird:${loaded.split}:${loaded.tasks.join(",")}:${loaded.difficulties.join(",")}`;
      const examples = await useCases.uploadExamples.execute({
        datasetId: dataset.id as DatasetId,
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
      const benchmarkFiles = await writeBenchmarkTaskFiles({
        name: "bird",
        loadedAt: new Date().toISOString(),
        datasetName,
        datasetId: dataset.id,
        versionId,
        sourceMetadata,
        examples: loaded.rows,
      }, { append: body.appendBenchmarkFile });

      return c.json(
        nlToSqlBenchmarkResponse({
          benchmarkId: "bird",
          benchmarkTitle: "BIRD mini dev",
          benchmarkDataset: BIRD_DATASET,
          split: loaded.split,
          dataset,
          versionId,
          imported: examples.length,
          benchmarkFiles,
          sourceMetadata,
          examples,
          assets: {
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
  });

  app.post("/benchmark/wikisql", zValidator("json", importWikiSqlSchema), async (c) => {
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

      progress.step("uploading WikiSQL examples");
      const examples = await useCases.uploadExamples.execute({
        datasetId: dataset.id as DatasetId,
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
      const benchmarkFiles = await writeBenchmarkTaskFiles({
        name: "wikisql",
        loadedAt: new Date().toISOString(),
        datasetName,
        datasetId: dataset.id,
        versionId,
        sourceMetadata,
        examples: loaded.rows,
      }, { append: body.appendBenchmarkFile });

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
  });

  app.post("/benchmark/spider", zValidator("json", importSpiderSchema), async (c) => {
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

      progress.step("uploading Spider examples");
      const examples = await useCases.uploadExamples.execute({
        datasetId: dataset.id as DatasetId,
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
      const benchmarkFiles = await writeBenchmarkTaskFiles({
        name: "spider",
        loadedAt: new Date().toISOString(),
        datasetName,
        datasetId: dataset.id,
        versionId,
        sourceMetadata,
        examples: loaded.rows,
      }, { append: body.appendBenchmarkFile });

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
  });

  app.post("/benchmark/spider2-lite", zValidator("json", importSpider2LiteSchema), async (c) => {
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

      progress.step("uploading Spider 2.0 Lite examples");
      const examples = await useCases.uploadExamples.execute({
        datasetId: dataset.id as DatasetId,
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
      const benchmarkFiles = await writeBenchmarkTaskFiles({
        name: "spider2-lite",
        loadedAt: new Date().toISOString(),
        datasetName,
        datasetId: dataset.id,
        versionId,
        sourceMetadata,
        examples: loaded.rows,
      }, { append: body.appendBenchmarkFile });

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
  });

  return app;
}
