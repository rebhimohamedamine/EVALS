import type { BirdDifficulty, BirdSplit } from './bird/types';
import type { BirdTask } from './bird/bird-task';
import type { WikiSqlSplit } from './wikisql/types';

export type BenchmarkName = 'bird' | 'wikisql' | 'spider' | 'spider2-lite';
export type SpiderSplit = 'all' | 'train' | 'dev' | 'test';
export type Spider2LiteSplit = 'all';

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

export type LoadedBenchmarkDataset = {
  benchmark?: {
    id: string;
    title?: string;
    family?: 'nl-to-sql';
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
  | LoadSpider2LiteBenchmarkOptions;

function evalBaseUrl(baseUrl?: string): string {
  return (baseUrl ?? process.env['EVAL_BASE_URL'] ?? 'http://localhost:4097').replace(
    /\/$/,
    '',
  );
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new Error(
      `Failed to load benchmark (${response.status}): ${await response.text()}`,
    );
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
  const bar = `${'#'.repeat(filled)}${'-'.repeat(width - filled)}`;
  const percent = String(Math.round(event.percent)).padStart(3, ' ');
  console.log(`[benchmark:${event.benchmark}] [${bar}] ${percent}% ${event.label}`);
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
    label: 'sent import request to eval backend',
  });
  const frames = ['|', '/', '-', '\\'];
  let index = 0;
  const timer = setInterval(() => {
    const frame = frames[index % frames.length];
    index += 1;
    process.stdout.write(`\r[benchmark:${benchmark}] ${frame} backend import running...`);
  }, 250);

  try {
    const result = await task();
    clearInterval(timer);
    process.stdout.write('\r');
    return result;
  } catch (error) {
    clearInterval(timer);
    process.stdout.write('\r');
    throw error;
  }
}

function printBackendProgress(result: LoadedBenchmarkDataset, enabled: boolean) {
  if (!enabled) return;
  const events = result.progress ?? [];
  if (events.length === 0) {
    renderProgressBar({
      benchmark: result.benchmark?.id ?? 'benchmark',
      percent: 100,
      label: `imported ${result.imported ?? 0} examples`,
    });
    return;
  }

  for (const event of events) {
    renderProgressBar(event);
  }
}

export async function loadBirdBenchmark(
  options: LoadBirdBenchmarkOptions = {},
): Promise<LoadedBenchmarkDataset> {
  const { baseUrl, ...body } = options;
  return postJson<LoadedBenchmarkDataset>(
    `${evalBaseUrl(baseUrl)}/datasource/benchmark/bird`,
    {
      projectId: body.projectId ?? process.env['EVAL_PROJECT_ID'] ?? 'qwery-core',
      split: body.split ?? 'mini_dev_sqlite',
      datasetName: body.datasetName ?? 'benchmark-bird-mini_dev_sqlite-all',
      appendBenchmarkFile: body.appendBenchmarkFile ?? true,
      ...(body.config ? { config: body.config } : {}),
      ...(body.task ? { task: body.task } : {}),
      ...(body.tasks ? { tasks: body.tasks } : {}),
      ...(body.difficulty ? { difficulty: body.difficulty } : {}),
      ...(body.limit ? { limit: body.limit } : {}),
      ...(body.datasourceRoot ? { datasourceRoot: body.datasourceRoot } : {}),
      ...(body.sqliteRoot ? { sqliteRoot: body.sqliteRoot } : {}),
    },
  );
}

export async function loadWikiSqlBenchmark(
  options: LoadWikiSqlBenchmarkOptions = {},
): Promise<LoadedBenchmarkDataset> {
  const { baseUrl, ...body } = options;
  const showProgress = body.showProgress ?? true;
  const result = await withBenchmarkProgress(
    'wikisql',
    showProgress,
    () =>
      postJson<LoadedBenchmarkDataset>(
        `${evalBaseUrl(baseUrl)}/datasource/benchmark/wikisql`,
        {
          projectId: body.projectId ?? process.env['EVAL_PROJECT_ID'] ?? 'qwery-core',
          split: body.split ?? 'dev',
          datasetName: body.datasetName ?? 'benchmark-wikisql-dev-all',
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
  const result = await withBenchmarkProgress(
    'spider',
    showProgress,
    () =>
      postJson<LoadedBenchmarkDataset>(
        `${evalBaseUrl(baseUrl)}/datasource/benchmark/spider`,
        {
          projectId: body.projectId ?? process.env['EVAL_PROJECT_ID'] ?? 'qwery-core',
          split: body.split ?? 'all',
          datasetName: body.datasetName ?? 'benchmark-spider-all-all',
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
  const result = await withBenchmarkProgress(
    'spider2-lite',
    showProgress,
    () =>
      postJson<LoadedBenchmarkDataset>(
        `${evalBaseUrl(baseUrl)}/datasource/benchmark/spider2-lite`,
        {
          projectId: body.projectId ?? process.env['EVAL_PROJECT_ID'] ?? 'qwery-core',
          split: body.split ?? 'all',
          datasetName: body.datasetName ?? 'benchmark-spider2-lite-all-all',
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

export async function loadBenchmark(
  name: BenchmarkName,
  options: LoadBenchmarkOptions = {},
): Promise<LoadedBenchmark> {
  if (name === 'bird') {
    return loadBirdBenchmark(options as LoadBirdBenchmarkOptions);
  }

  if (name === 'wikisql') {
    return loadWikiSqlBenchmark(options as LoadWikiSqlBenchmarkOptions);
  }

  if (name === 'spider') {
    return loadSpiderBenchmark(options as LoadSpiderBenchmarkOptions);
  }

  if (name === 'spider2-lite') {
    return loadSpider2LiteBenchmark(options as LoadSpider2LiteBenchmarkOptions);
  }

  throw new Error(`Unsupported benchmark: ${name}`);
}
