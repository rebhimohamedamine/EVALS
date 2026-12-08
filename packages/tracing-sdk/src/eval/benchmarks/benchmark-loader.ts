import type { BirdDifficulty, BirdSplit } from "./bird/types";
import type { BirdTask } from "./bird/bird-task";
import type { WikiSqlSplit } from "./wikisql/types";
import { resolveEvalApiKey } from "../eval-client";

export type BenchmarkName =
  | "bird-mini"
  | "bird-dev"
  | "bird-train"
  | "bird"
  | "wikisql"
  | "spider"
  | "spider2-lite"
  | "beaver";
export type SpiderSplit = "all" | "train" | "dev" | "test";
export type Spider2LiteSplit = "all";
export type BeaverDataset = "dw" | "dw_real" | "neutron" | "nova";
export type BeaverSetting = 0 | 1 | 2;

export type LoadBirdBenchmarkOptions = {
  baseUrl?: string;
  projectId?: string;
  split?: BirdSplit;
  config?: string;
  task?: BirdTask;
  tasks?: BirdTask[];
  difficulty?: BirdDifficulty | BirdDifficulty[];
  limit?: number;
  datasetName?: string;
  datasourceRoot?: string;
  sqliteRoot?: string;
  appendBenchmarkFile?: boolean;
  forceReimport?: boolean;
  showProgress?: boolean;
  phase?: "download" | "import" | "full";
};

export type LoadWikiSqlBenchmarkOptions = {
  baseUrl?: string;
  projectId?: string;
  split?: WikiSqlSplit;
  tableId?: string;
  tableIds?: string[];
  limit?: number;
  datasetName?: string;
  dataDir?: string;
  downloadUrl?: string;
  appendBenchmarkFile?: boolean;
  showProgress?: boolean;
};

export type LoadSpiderBenchmarkOptions = {
  baseUrl?: string;
  projectId?: string;
  split?: SpiderSplit;
  databaseId?: string;
  databaseIds?: string[];
  limit?: number;
  datasetName?: string;
  dataDir?: string;
  downloadUrl?: string;
  appendBenchmarkFile?: boolean;
  showProgress?: boolean;
};

export type LoadSpider2LiteBenchmarkOptions = {
  baseUrl?: string;
  projectId?: string;
  split?: Spider2LiteSplit;
  databaseId?: string;
  databaseIds?: string[];
  limit?: number;
  datasetName?: string;
  dataDir?: string;
  dataUrl?: string;
  goldSqlBaseUrl?: string;
  appendBenchmarkFile?: boolean;
  showProgress?: boolean;
};

export type LoadBeaverBenchmarkOptions = {
  baseUrl?: string;
  projectId?: string;
  dataset?: BeaverDataset;
  datasets?: BeaverDataset[];
  setting?: BeaverSetting;
  settings?: BeaverSetting[];
  sampleSize?: number;
  limit?: number;
  datasetName?: string;
  dataDir?: string;
  cacheDir?: string;
  pythonBin?: string;
  download?: boolean;
  /** Also download the underlying MySQL database dumps (default: true). */
  includeDatabases?: boolean;
  /** Redo database extraction/organization even if already cached. */
  forceDatabases?: boolean;
  appendBenchmarkFile?: boolean;
  showProgress?: boolean;
};

export type LoadedBenchmarkDataset = {
  benchmark?: {
    id: string;
    title?: string;
    family?: "nl-to-sql";
    dataset?: string;
    split?: string;
  };
  dataset?: {
    id?: string;
    name?: string;
    projectId?: string;
  };
  versionId?: string;
  imported?: number;
  benchmarkFile?: string;
  benchmarkFiles?: string[];
  sourceMetadata?: Record<string, unknown>;
  assets?: Record<string, unknown>;
  progress?: BenchmarkProgressEvent[];
  examples?: unknown[];
};

export type BenchmarkProgressEvent = {
  benchmark: string;
  label: string;
  current: number;
  total: number;
  percent: number;
  timestamp: string;
};

export type LoadedBenchmark = LoadedBenchmarkDataset;

export type LoadBenchmarkOptions =
  | LoadBirdBenchmarkOptions
  | LoadWikiSqlBenchmarkOptions
  | LoadSpiderBenchmarkOptions
  | LoadSpider2LiteBenchmarkOptions
  | LoadBeaverBenchmarkOptions;

function evalBaseUrl(baseUrl?: string): string {
  return (
    baseUrl ??
    process.env["EVAL_BASE_URL"] ??
    "http://localhost:4097"
  ).replace(/\/$/, "");
}

/** Whole-request deadline for benchmark import POSTs (zip + DuckDB + Postgres). */
const BENCHMARK_IMPORT_TIMEOUT_MS = 24 * 60 * 60 * 1_000;

type BenchmarkFetchInit = RequestInit & {
  /** Bun: disable socket idle timeout while the server works without sending bytes. */
  timeout?: number | false;
};

type PostJsonOptions = {
  showProgress?: boolean;
  benchmark?: string;
};

async function consumeBenchmarkImportStream<T>(
  response: Response,
  showProgress: boolean,
): Promise<T> {
  const reader = response.body?.getReader();
  if (!reader) {
    return (await response.json()) as T;
  }

  const decoder = new TextDecoder();
  let buffer = "";
  let result: T | undefined;

  const handleLine = (line: string) => {
    if (!line.trim()) return;
    const message = JSON.parse(line) as {
      type: string;
      event?: { benchmark: string; label: string; percent: number };
      ok?: boolean;
      data?: T;
      error?: string;
    };
    if (message.type === "progress" && showProgress && message.event) {
      renderProgressBar(message.event);
    }
    if (message.type === "result") {
      if (!message.ok) {
        throw new Error(message.error ?? "Benchmark import failed");
      }
      result = message.data as T;
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex >= 0) {
      handleLine(buffer.slice(0, newlineIndex));
      buffer = buffer.slice(newlineIndex + 1);
      newlineIndex = buffer.indexOf("\n");
    }
  }

  if (buffer.trim()) {
    handleLine(buffer.trim());
  }

  if (result === undefined) {
    throw new Error("Benchmark import stream ended without a result");
  }
  return result;
}

async function postJson<T>(
  url: string,
  body: unknown,
  options?: PostJsonOptions,
): Promise<T> {
  if (options?.showProgress) {
    renderProgressBar({
      benchmark: options.benchmark ?? "benchmark",
      percent: 5,
      label: "sent import request to eval backend",
    });
  }

  const init: BenchmarkFetchInit = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${resolveEvalApiKey()}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(BENCHMARK_IMPORT_TIMEOUT_MS),
    timeout: false,
  };
  // `timeout` is a Bun-specific fetch extension not modeled by the DOM
  // `RequestInit` type this package compiles against.
  const response = await fetch(url, init as RequestInit);

  if (!response.ok) {
    throw new Error(
      `Failed to load benchmark (${response.status}): ${await response.text()}`,
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("ndjson")) {
    return consumeBenchmarkImportStream<T>(response, options?.showProgress ?? false);
  }

  return (await response.json()) as T;
}

function renderProgressBar(event: {
  benchmark: string;
  label: string;
  percent: number;
}) {
  const width = 24;
  const ratio = Math.min(1, Math.max(0, event.percent / 100));
  const filled = Math.round(width * ratio);
  const bar = `${"#".repeat(filled)}${"-".repeat(width - filled)}`;
  const percent = String(Math.round(event.percent)).padStart(3, " ");
  console.log(
    `[benchmark:${event.benchmark}] [${bar}] ${percent}% ${event.label}`,
  );
}

async function withBenchmarkProgress<T>(
  benchmark: string,
  enabled: boolean,
  task: () => Promise<T>,
): Promise<T> {
  if (!enabled) return task();

  renderProgressBar({
    benchmark,
    percent: 5,
    label: "sent import request to eval backend",
  });
  const frames = ["|", "/", "-", "\\"];
  let index = 0;
  const timer = setInterval(() => {
    const frame = frames[index % frames.length];
    index += 1;
    process.stdout.write(
      `\r[benchmark:${benchmark}] ${frame} backend import running...`,
    );
  }, 250);

  try {
    const result = await task();
    clearInterval(timer);
    process.stdout.write("\r");
    return result;
  } catch (error) {
    clearInterval(timer);
    process.stdout.write("\r");
    throw error;
  }
}

function printBackendProgress(
  result: LoadedBenchmarkDataset,
  enabled: boolean,
) {
  if (!enabled) return;
  const events = result.progress ?? [];
  if (events.length === 0) {
    renderProgressBar({
      benchmark: result.benchmark?.id ?? "benchmark",
      percent: 100,
      label: `imported ${result.imported ?? 0} examples`,
    });
    return;
  }

  for (const event of events) {
    renderProgressBar(event);
  }
}

export async function loadBirdMiniBenchmark(
  options: LoadBirdBenchmarkOptions = {},
): Promise<LoadedBenchmarkDataset> {
  return loadBirdBenchmarkVariant("bird-mini", options);
}

export async function loadBirdDevBenchmark(
  options: LoadBirdBenchmarkOptions = {},
): Promise<LoadedBenchmarkDataset> {
  return loadBirdBenchmarkVariant("bird-dev", options);
}

export async function loadBirdTrainBenchmark(
  options: LoadBirdBenchmarkOptions = {},
): Promise<LoadedBenchmarkDataset> {
  return loadBirdBenchmarkVariant("bird-train", options);
}

async function loadBirdBenchmarkVariant(
  variant: "bird-mini" | "bird-dev" | "bird-train",
  options: LoadBirdBenchmarkOptions = {},
): Promise<LoadedBenchmarkDataset> {
  const defaults =
    variant === "bird-mini"
      ? { split: "mini_dev_sqlite", datasetName: "benchmark-bird-mini-mini_dev_sqlite-all" }
      : variant === "bird-dev"
        ? { split: "dev_20251106", datasetName: "benchmark-bird-dev-dev_20251106-all" }
        : { split: "train", datasetName: "benchmark-bird-train-train-all" };

  const { baseUrl, showProgress, ...body } = options;
  const enabled = showProgress ?? true;
  const result = await postJson<LoadedBenchmarkDataset>(
    `${evalBaseUrl(baseUrl)}/datasource/benchmark/${variant}`,
    {
      projectId:
        body.projectId ?? process.env["EVAL_PROJECT_ID"] ?? "qwery-core",
      split: body.split ?? defaults.split,
      datasetName: body.datasetName ?? defaults.datasetName,
      appendBenchmarkFile: body.appendBenchmarkFile ?? true,
      forceReimport: body.forceReimport ?? false,
      ...(body.phase ? { phase: body.phase } : {}),
      ...(body.config ? { config: body.config } : {}),
      ...(body.task ? { task: body.task } : {}),
      ...(body.tasks ? { tasks: body.tasks } : {}),
      ...(body.difficulty ? { difficulty: body.difficulty } : {}),
      ...(body.limit ? { limit: body.limit } : {}),
      ...(body.datasourceRoot ? { datasourceRoot: body.datasourceRoot } : {}),
      ...(body.sqliteRoot ? { sqliteRoot: body.sqliteRoot } : {}),
    },
    { showProgress: enabled, benchmark: variant },
  );
  return result;
}

export async function loadBirdBenchmark(
  options: LoadBirdBenchmarkOptions = {},
): Promise<LoadedBenchmarkDataset> {
  return loadBirdMiniBenchmark(options);
}

export async function loadWikiSqlBenchmark(
  options: LoadWikiSqlBenchmarkOptions = {},
): Promise<LoadedBenchmarkDataset> {
  const { baseUrl, ...body } = options;
  const showProgress = body.showProgress ?? true;
  const result = await withBenchmarkProgress("wikisql", showProgress, () =>
    postJson<LoadedBenchmarkDataset>(
      `${evalBaseUrl(baseUrl)}/datasource/benchmark/wikisql`,
      {
        projectId:
          body.projectId ?? process.env["EVAL_PROJECT_ID"] ?? "qwery-core",
        split: body.split ?? "dev",
        datasetName: body.datasetName ?? "benchmark-wikisql-dev-all",
        appendBenchmarkFile: body.appendBenchmarkFile ?? true,
        ...(body.tableId ? { tableId: body.tableId } : {}),
        ...(body.tableIds ? { tableIds: body.tableIds } : {}),
        ...(body.limit ? { limit: body.limit } : {}),
        ...(body.dataDir ? { dataDir: body.dataDir } : {}),
        ...(body.downloadUrl ? { downloadUrl: body.downloadUrl } : {}),
      },
    ),
  );
  printBackendProgress(result, showProgress);
  return result;
}

export async function loadSpiderBenchmark(
  options: LoadSpiderBenchmarkOptions = {},
): Promise<LoadedBenchmarkDataset> {
  const { baseUrl, ...body } = options;
  const showProgress = body.showProgress ?? true;
  const result = await withBenchmarkProgress("spider", showProgress, () =>
    postJson<LoadedBenchmarkDataset>(
      `${evalBaseUrl(baseUrl)}/datasource/benchmark/spider`,
      {
        projectId:
          body.projectId ?? process.env["EVAL_PROJECT_ID"] ?? "qwery-core",
        split: body.split ?? "all",
        datasetName: body.datasetName ?? "benchmark-spider-all-all",
        appendBenchmarkFile: body.appendBenchmarkFile ?? true,
        ...(body.databaseId ? { databaseId: body.databaseId } : {}),
        ...(body.databaseIds ? { databaseIds: body.databaseIds } : {}),
        ...(body.limit ? { limit: body.limit } : {}),
        ...(body.dataDir ? { dataDir: body.dataDir } : {}),
        ...(body.downloadUrl ? { downloadUrl: body.downloadUrl } : {}),
      },
    ),
  );
  printBackendProgress(result, showProgress);
  return result;
}

async function loadSpider2LiteBenchmark(
  options: LoadSpider2LiteBenchmarkOptions = {},
): Promise<LoadedBenchmarkDataset> {
  const { baseUrl, ...body } = options;
  const showProgress = body.showProgress ?? true;
  const result = await withBenchmarkProgress("spider2-lite", showProgress, () =>
    postJson<LoadedBenchmarkDataset>(
      `${evalBaseUrl(baseUrl)}/datasource/benchmark/spider2-lite`,
      {
        projectId:
          body.projectId ?? process.env["EVAL_PROJECT_ID"] ?? "qwery-core",
        split: body.split ?? "all",
        datasetName: body.datasetName ?? "benchmark-spider2-lite-all-all",
        appendBenchmarkFile: body.appendBenchmarkFile ?? true,
        ...(body.databaseId ? { databaseId: body.databaseId } : {}),
        ...(body.databaseIds ? { databaseIds: body.databaseIds } : {}),
        ...(body.limit ? { limit: body.limit } : {}),
        ...(body.dataDir ? { dataDir: body.dataDir } : {}),
        ...(body.dataUrl ? { dataUrl: body.dataUrl } : {}),
        ...(body.goldSqlBaseUrl ? { goldSqlBaseUrl: body.goldSqlBaseUrl } : {}),
      },
    ),
  );
  printBackendProgress(result, showProgress);
  return result;
}

export async function loadBeaverBenchmark(
  options: LoadBeaverBenchmarkOptions = {},
): Promise<LoadedBenchmarkDataset> {
  const { baseUrl, ...body } = options;
  const showProgress = body.showProgress ?? true;
  const result = await withBenchmarkProgress("beaver", showProgress, () =>
    postJson<LoadedBenchmarkDataset>(
      `${evalBaseUrl(baseUrl)}/datasource/benchmark/beaver`,
      {
        projectId:
          body.projectId ?? process.env["EVAL_PROJECT_ID"] ?? "qwery-core",
        dataset: body.dataset ?? "dw",
        setting: body.setting ?? 0,
        download: body.download ?? true,
        appendBenchmarkFile: body.appendBenchmarkFile ?? true,
        ...(body.datasets ? { datasets: body.datasets } : {}),
        ...(body.settings ? { settings: body.settings } : {}),
        ...(body.sampleSize ? { sampleSize: body.sampleSize } : {}),
        ...(body.limit ? { limit: body.limit } : {}),
        ...(body.datasetName ? { datasetName: body.datasetName } : {}),
        ...(body.dataDir ? { dataDir: body.dataDir } : {}),
        ...(body.cacheDir ? { cacheDir: body.cacheDir } : {}),
        ...(body.pythonBin ? { pythonBin: body.pythonBin } : {}),
        ...(body.includeDatabases !== undefined
          ? { includeDatabases: body.includeDatabases }
          : {}),
        ...(body.forceDatabases ? { forceDatabases: body.forceDatabases } : {}),
      },
    ),
  );
  printBackendProgress(result, showProgress);
  return result;
}

export async function loadBenchmark(
  name: BenchmarkName,
  options: LoadBenchmarkOptions = {},
): Promise<LoadedBenchmark> {
  if (name === "bird-mini" || name === "bird") {
    return loadBirdMiniBenchmark(options as LoadBirdBenchmarkOptions);
  }

  if (name === "bird-dev") {
    return loadBirdDevBenchmark(options as LoadBirdBenchmarkOptions);
  }

  if (name === "bird-train") {
    return loadBirdTrainBenchmark(options as LoadBirdBenchmarkOptions);
  }

  if (name === "wikisql") {
    return loadWikiSqlBenchmark(options as LoadWikiSqlBenchmarkOptions);
  }

  if (name === "spider") {
    return loadSpiderBenchmark(options as LoadSpiderBenchmarkOptions);
  }

  if (name === "spider2-lite") {
    return loadSpider2LiteBenchmark(options as LoadSpider2LiteBenchmarkOptions);
  }

  if (name === "beaver") {
    return loadBeaverBenchmark(options as LoadBeaverBenchmarkOptions);
  }

  throw new Error(`Unsupported benchmark: ${name}`);
}
