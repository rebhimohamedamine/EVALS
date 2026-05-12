import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { CreateDatasetUseCase } from "../../application/use-cases/create-dataset.use-case";
import type { ListDatasetsUseCase } from "../../application/use-cases/list-datasets.use-case";
import type { UploadExamplesUseCase } from "../../application/use-cases/upload-examples.use-case";
import type { Dataset, DatasetId } from "../../domain/evaluation";
import { getDataFilePath } from "../persistence/json-file-store";

const HF_ROWS_URL = "https://datasets-server.huggingface.co/rows";
const HF_SPLITS_URL = "https://datasets-server.huggingface.co/splits";
const BIRD_DATASET = "birdsql/bird_mini_dev";
const BIRD_MINIDEV_DRIVE_FILE_ID = "13VLWIwpw5E3d5DUkMvzw7hvHE67a4XkG";
const BIRD_MINIDEV_DOWNLOAD_URL = `https://drive.google.com/uc?export=download&id=${BIRD_MINIDEV_DRIVE_FILE_ID}&confirm=t`;
const DEFAULT_BIRD_SPLIT = "mini_dev_sqlite";
const PAGE_SIZE = 100;
const DEFAULT_BIRD_DATASOURCE_ROOT = resolve(
  process.cwd(),
  "..",
  "..",
  "..",
  "qwery-core",
  "packages",
  "agent-factory-sdk",
  "evals-regression",
  "data",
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

type BirdTask = (typeof birdTasks)[number];
type BirdDifficulty = (typeof birdDifficulties)[number];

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

type BirdImportRow = {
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
  examples: BirdImportRow[];
};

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

async function downloadFile(url: string, path: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`BIRD datasource download returned ${response.status}`);
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("text/html")) {
    const html = await response.text();
    const confirmed = googleDriveConfirmUrl(html);
    if (confirmed && confirmed !== url) {
      return downloadFile(confirmed, path);
    }
    throw new Error("BIRD datasource download returned an HTML page instead of a zip file.");
  }

  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, Buffer.from(await response.arrayBuffer()));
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
  await downloadFile(BIRD_MINIDEV_DOWNLOAD_URL, zipPath);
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
}): BirdImportRow | null {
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
  rows: BirdImportRow[];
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

  const rows: BirdImportRow[] = [];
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

function rowKey(row: BirdImportRow): string {
  const caseId = row.metadata["caseId"];
  return typeof caseId === "string" ? caseId : `${row.input}\u0000${row.groundTruth}`;
}

async function readBenchmarkJson(path: string): Promise<BenchmarkJsonArtifact | null> {
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(await readFile(path, "utf8")) as BenchmarkJsonArtifact & {
      rows?: BirdImportRow[];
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

function rowsByTask(rows: BirdImportRow[]): Map<string, BirdImportRow[]> {
  const grouped = new Map<string, BirdImportRow[]>();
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
        importPath: "/datasource/benchmark/bird",
        method: "POST",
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
        {
          dataset,
          versionId,
          imported: examples.length,
          benchmarkFile: benchmarkFiles[0],
          benchmarkFiles,
          sourceMetadata,
          examples,
        },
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
