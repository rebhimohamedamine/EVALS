import { spawn, type ChildProcess } from "node:child_process";
import { cp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type {
  RegisteredExperimentRepository,
  RepositoryExperimentRun,
  RepositoryExperimentRunVariant,
} from "../../domain/repository-experiments";
import type {
  CompareVersionsUseCase,
  VersionComparisonResult,
} from "./compare-versions.use-case";
import { getRepositoryExperiment } from "../../infrastructure/repositories/experiment-discovery";
import { saveRepositoryExperimentRun } from "../../infrastructure/persistence/repository-experiment-run.store";

type ExecuteRepositoryExperimentRunInput = {
  repository: RegisteredExperimentRepository;
  run: RepositoryExperimentRun;
  compareVersions: CompareVersionsUseCase;
};

type SpawnResult = {
  exitCode: number | null;
  logs: string[];
};

type ServerStartResult = {
  logs: string[];
  child: ChildProcess | null;
};

const DEFAULT_TIMEOUT_MS = 45 * 60 * 1000;
const DEFAULT_INSTALL_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_LOG_LINES = 400;

export class ExecuteRepositoryExperimentRunUseCase {
  async execute(input: ExecuteRepositoryExperimentRunInput): Promise<void> {
    const { repository, compareVersions } = input;
    let run = input.run;

    try {
      const detail = await getRepositoryExperiment(repository, run.experimentId);
      if (!detail) {
        throw new Error(`Experiment not found: ${run.experimentId}`);
      }

      run = {
        ...run,
        status: "running",
        startedAt: new Date().toISOString(),
        errorMessage: null,
      };
      await saveRepositoryExperimentRun(run);

      for (const variant of run.variants) {
        const executed = await this.executeVariant({
          repository,
          run,
          variant,
          datasetName: detail.experiment.datasetName,
          model: run.model,
          caseConcurrency: numericEnv("EXPERIMENT_CASE_CONCURRENCY"),
          timeoutMs: numericEnv("EXPERIMENT_TIMEOUT_MS") ?? DEFAULT_TIMEOUT_MS,
        });
        run = replaceVariant(run, executed);
        await saveRepositoryExperimentRun(run);
        if (executed.status === "failed") {
          throw new Error(
            `${executed.label} variant failed: ${executed.errorMessage}`,
          );
        }
      }

      const [baseline, candidate] = run.variants;
      if (!baseline || !candidate) {
        throw new Error("Git compare experiment requires two variants");
      }

      const comparison = await compareVersions.execute({
        datasetName: run.datasetName,
        versionA: baseline.agentVersion,
        versionB: candidate.agentVersion,
      });

      run = attachComparisonRunIds(run, comparison);
      run = {
        ...run,
        status: "completed",
        comparison,
        completedAt: new Date().toISOString(),
      };
      await saveRepositoryExperimentRun(run);
    } catch (err) {
      run = {
        ...run,
        status: "failed",
        completedAt: new Date().toISOString(),
        errorMessage: err instanceof Error ? err.message : String(err),
      };
      await saveRepositoryExperimentRun(run);
    } finally {
      if (!run.keepWorktrees) {
        await cleanupWorktrees(repository.path, run).catch(() => undefined);
      }
    }
  }

  private async executeVariant(input: {
    repository: RegisteredExperimentRepository;
    run: RepositoryExperimentRun;
    variant: RepositoryExperimentRunVariant;
    datasetName: string;
    model: string | null;
    caseConcurrency?: number;
    timeoutMs: number;
  }): Promise<RepositoryExperimentRunVariant> {
    const startedAt = new Date().toISOString();
    let variant: RepositoryExperimentRunVariant = {
      ...input.variant,
      status: "running",
      startedAt,
      errorMessage: null,
      logs: [],
    };

    const worktreePath = await prepareWorktree({
      repositoryPath: input.repository.path,
      runId: input.run.id,
      variantId: variant.variantId,
      gitSha: variant.gitSha,
    });
    const packageCwd = resolve(worktreePath, "packages", "agent-factory-sdk");
    const serverUrl = serverUrlFor(input.run.id, variant.gitSha);
    const runnerPath = await writeQweryCoreDatasetRunner(packageCwd);
    const command = `bun ${runnerPath}`;

    variant = {
      ...variant,
      worktreePath,
      serverUrl,
      command,
    };
    input.run.variants = input.run.variants.map((item) =>
      item.variantId === variant.variantId ? variant : item,
    );
    await saveRepositoryExperimentRun(input.run);

    const prepareResult = await prepareVariantDependencies({
      worktreePath,
      timeoutMs:
        numericEnv("EXPERIMENT_BUN_INSTALL_TIMEOUT_MS") ??
        DEFAULT_INSTALL_TIMEOUT_MS,
    });
    if (prepareResult.exitCode !== 0) {
      return {
        ...variant,
        status: "failed",
        exitCode: prepareResult.exitCode,
        completedAt: new Date().toISOString(),
        errorMessage: `bun install exited with code ${prepareResult.exitCode}`,
        logs: prepareResult.logs.slice(-MAX_LOG_LINES),
      };
    }

    let server: ServerStartResult;
    try {
      server = await startServerAndWait({
      serverUrl,
      serverRoot: worktreePath,
      timeoutMs: 90000,
      env: {
        ...process.env,
        PORT: portOf(serverUrl),
        ...(input.model
          ? {
              DEFAULT_MODEL: input.model,
              AGENT_PROVIDER: providerOf(input.model),
              VITE_AGENT_PROVIDER: providerOf(input.model),
              OLLAMA_MODEL: modelNameOf(input.model),
              VITE_OLLAMA_MODEL: modelNameOf(input.model),
            }
          : {}),
      },
      });
    } catch (err) {
      return {
        ...variant,
        status: "failed",
        exitCode: null,
        completedAt: new Date().toISOString(),
        errorMessage: err instanceof Error ? err.message : String(err),
        logs: [
          ...prepareResult.logs,
          err instanceof Error ? err.message : String(err),
        ].slice(-MAX_LOG_LINES),
      };
    }

    let result: SpawnResult;
    try {
      result = await spawnWithLogs({
        executable: "bun",
        args: [runnerPath],
        cwd: packageCwd,
        timeoutMs: input.timeoutMs,
        env: {
          ...process.env,
          EVAL_BASE_URL: process.env["EVAL_BASE_URL"] ?? "http://localhost:4097",
          EVAL_START_QWERY_SERVER: "1",
          EXPERIMENT_DATASET_NAME: input.datasetName,
          AGENT_VERSION: variant.agentVersion,
          VARIANT_ID: variant.variantId,
          QWERY_SERVER_URL: serverUrl,
          GIT_SHA: variant.gitSha,
          ...(input.model ? { EVAL_MODEL: input.model } : {}),
          ...(input.caseConcurrency
            ? { EVAL_CASE_CONCURRENCY: String(input.caseConcurrency) }
            : {}),
        },
      });
    } finally {
      stopServer(server.child);
    }

    if (result.exitCode !== 0) {
      return {
        ...variant,
        status: "failed",
        exitCode: result.exitCode,
        completedAt: new Date().toISOString(),
        errorMessage: `Suite exited with code ${result.exitCode}`,
        logs: [...prepareResult.logs, ...server.logs, ...result.logs].slice(-MAX_LOG_LINES),
      };
    }

    return {
      ...variant,
      status: "completed",
      exitCode: result.exitCode,
      completedAt: new Date().toISOString(),
      logs: [...prepareResult.logs, ...server.logs, ...result.logs].slice(-MAX_LOG_LINES),
    };
  }
}

function replaceVariant(
  run: RepositoryExperimentRun,
  variant: RepositoryExperimentRunVariant,
): RepositoryExperimentRun {
  return {
    ...run,
    variants: run.variants.map((item) =>
      item.variantId === variant.variantId ? variant : item,
    ),
  };
}

function attachComparisonRunIds(
  run: RepositoryExperimentRun,
  comparison: VersionComparisonResult,
): RepositoryExperimentRun {
  const [baseline, candidate] = run.variants;
  if (!baseline || !candidate) return run;
  return {
    ...run,
    variants: run.variants.map((variant) => {
      if (variant.variantId === baseline.variantId) {
        return { ...variant, evalRunId: comparison.versionA.runId };
      }
      if (variant.variantId === candidate.variantId) {
        return { ...variant, evalRunId: comparison.versionB.runId };
      }
      return variant;
    }),
  };
}

async function prepareWorktree(input: {
  repositoryPath: string;
  runId: string;
  variantId: string;
  gitSha: string;
}): Promise<string> {
  const worktreePath = resolve(
    input.repositoryPath,
    ".eval-worktrees",
    input.runId,
    input.variantId,
  );
  await mkdir(dirname(worktreePath), { recursive: true });
  await runGit(
    ["worktree", "add", "--force", "--detach", worktreePath, input.gitSha],
    input.repositoryPath,
  );
  await overlayHarness(input.repositoryPath, worktreePath);
  await patchChartHelperTimeout(worktreePath, chartHelperTimeoutMs());
  return worktreePath;
}

async function overlayHarness(
  repositoryPath: string,
  worktreePath: string,
): Promise<void> {
  const sourcePackage = resolve(repositoryPath, "packages", "agent-factory-sdk");
  const targetPackage = resolve(worktreePath, "packages", "agent-factory-sdk");

  await copyIfExists(
    resolve(sourcePackage, "evals-regression"),
    resolve(targetPackage, "evals-regression"),
  );
  await copyIfExists(
    resolve(repositoryPath, "packages", "tracing-sdk"),
    resolve(worktreePath, "packages", "tracing-sdk"),
  );
  await copyIfExists(
    resolve(sourcePackage, "package.json"),
    resolve(targetPackage, "package.json"),
  );

  for (const envFile of [".env", ".env.local", ".env.development"]) {
    await copyIfExists(
      resolve(sourcePackage, envFile),
      resolve(targetPackage, envFile),
    );
  }

}

async function prepareVariantDependencies(input: {
  worktreePath: string;
  timeoutMs: number;
}): Promise<SpawnResult> {
  if (process.env["EXPERIMENT_SKIP_BUN_INSTALL"] === "1") {
    return {
      exitCode: 0,
      logs: ["Skipping bun install because EXPERIMENT_SKIP_BUN_INSTALL=1"],
    };
  }

  const cacheDir = resolve(input.worktreePath, ".eval-cache", "bun");
  await mkdir(cacheDir, { recursive: true });

  const args =
    process.env["EXPERIMENT_BUN_INSTALL_ARGS"]
      ?.split(/\s+/)
      .map((arg) => arg.trim())
      .filter(Boolean) ?? [
        "install",
        `--cache-dir=${cacheDir}`,
        "--backend=copyfile",
      ];
  const result = await spawnWithLogs({
    executable: "bun",
    args,
    cwd: input.worktreePath,
    env: {
      ...process.env,
      BUN_INSTALL_CACHE_DIR:
        process.env["BUN_INSTALL_CACHE_DIR"] ?? cacheDir,
    },
    timeoutMs: input.timeoutMs,
  });
  return {
    ...result,
    logs: [`Preparing variant dependencies: bun ${args.join(" ")}`, ...result.logs],
  };
}

async function copyIfExists(source: string, target: string): Promise<void> {
  if (!existsSync(source)) return;
  await rm(target, { recursive: true, force: true });
  await cp(source, target, {
    recursive: true,
    force: true,
    filter: (src) => !src.includes(`${"node_modules"}`),
  });
}

async function linkIfMissing(source: string, target: string): Promise<void> {
  if (!existsSync(source) || existsSync(target)) return;
  await mkdir(dirname(target), { recursive: true });
  await symlink(source, target, "junction");
}

async function linkExtensionNodeModules(
  repositoryPath: string,
  worktreePath: string,
): Promise<void> {
  const sourceExtensionsPath = resolve(repositoryPath, "packages", "extensions");
  const targetExtensionsPath = resolve(worktreePath, "packages", "extensions");
  if (!existsSync(sourceExtensionsPath) || !existsSync(targetExtensionsPath)) {
    return;
  }

  const entries = await readdir(sourceExtensionsPath, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    await linkIfMissing(
      resolve(sourceExtensionsPath, entry.name, "node_modules"),
      resolve(targetExtensionsPath, entry.name, "node_modules"),
    );
  }
}

async function materializePackageNodeModules(
  repositoryPath: string,
  packageRelativePath: string,
): Promise<void> {
  const packagePath = resolve(repositoryPath, packageRelativePath);
  const packageJsonPath = resolve(packagePath, "package.json");
  if (!existsSync(packageJsonPath)) return;

  const manifest = JSON.parse(await readFile(packageJsonPath, "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const names = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
  ]);
  if (names.size === 0) return;

  const workspacePackages = await collectWorkspacePackages(repositoryPath);
  const nodeModulesPath = resolve(packagePath, "node_modules");
  await mkdir(nodeModulesPath, { recursive: true });

  for (const name of names) {
    const workspaceTarget = workspacePackages.get(name);
    const target =
      workspaceTarget ??
      resolveNodeModule(repositoryPath, name) ??
      (await resolvePnpmPackage(repositoryPath, name));
    if (!target) continue;
    await linkPackageDependency(nodeModulesPath, name, target);
  }
}

async function collectWorkspacePackages(
  repositoryPath: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const roots = ["apps", "packages", "tooling"];
  for (const root of roots) {
    await collectWorkspacePackagesUnder(resolve(repositoryPath, root), out);
  }
  return out;
}

async function collectWorkspacePackagesUnder(
  directory: string,
  out: Map<string, string>,
): Promise<void> {
  if (!existsSync(directory)) return;
  const packageJsonPath = resolve(directory, "package.json");
  if (existsSync(packageJsonPath)) {
    try {
      const manifest = JSON.parse(await readFile(packageJsonPath, "utf8")) as {
        name?: string;
      };
      if (manifest.name) out.set(manifest.name, directory);
    } catch {
      // Ignore malformed package manifests during best-effort linking.
    }
  }

  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === "node_modules" || entry.name.startsWith(".")) {
      continue;
    }
    await collectWorkspacePackagesUnder(resolve(directory, entry.name), out);
  }
}

function resolveNodeModule(repositoryPath: string, name: string): string | null {
  const path = resolve(repositoryPath, "node_modules", ...name.split("/"));
  return existsSync(path) ? path : null;
}

async function resolvePnpmPackage(
  repositoryPath: string,
  name: string,
): Promise<string | null> {
  const storePath = resolve(repositoryPath, "node_modules", ".pnpm");
  if (!existsSync(storePath)) return null;
  const packageDir = name.startsWith("@")
    ? name.replace("/", "+")
    : name;
  const entries = await readdir(storePath, { withFileTypes: true });
  const match = entries
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(`${packageDir}@`))
    .map((entry) => entry.name)
    .sort()
    .at(-1);
  if (!match) return null;
  const target = resolve(storePath, match, "node_modules", ...name.split("/"));
  return existsSync(target) ? target : null;
}

async function linkPackageDependency(
  nodeModulesPath: string,
  name: string,
  target: string,
): Promise<void> {
  const parts = name.split("/");
  const linkPath = resolve(nodeModulesPath, ...parts);
  if (existsSync(linkPath)) return;
  if (parts.length > 1) {
    await mkdir(resolve(nodeModulesPath, parts[0]!), { recursive: true });
  }
  await symlink(target, linkPath, "junction");
}

function chartHelperTimeoutMs(): number {
  const configured = Number(process.env["EXPERIMENT_CHART_TIMEOUT_MS"]);
  if (Number.isFinite(configured) && configured > 0) {
    return Math.floor(configured);
  }
  return 180000;
}

async function patchChartHelperTimeout(
  worktreePath: string,
  timeoutMs: number,
): Promise<void> {
  const filePath = resolve(
    worktreePath,
    "packages",
    "agent-factory-sdk",
    "src",
    "agents",
    "tools",
    "generate-chart.ts",
  );
  if (!existsSync(filePath)) return;

  const original = await readFile(filePath, "utf8");
  const patched = original
    .replaceAll(
      "Chart type selection timeout after 30 seconds",
      `Chart type selection timeout after ${Math.round(timeoutMs / 1000)} seconds`,
    )
    .replaceAll(
      "Chart config generation timeout after 30 seconds",
      `Chart config generation timeout after ${Math.round(timeoutMs / 1000)} seconds`,
    )
    .replaceAll("30000", String(timeoutMs));

  if (patched !== original) {
    await writeFile(filePath, patched, "utf8");
  }
}

async function cleanupWorktrees(
  repositoryPath: string,
  run: RepositoryExperimentRun,
): Promise<void> {
  for (const variant of run.variants) {
    if (!variant.worktreePath) continue;
    await runGit(["worktree", "remove", "--force", variant.worktreePath], repositoryPath)
      .catch(async () => {
        await rm(variant.worktreePath!, { recursive: true, force: true });
      });
  }
  await runGit(["worktree", "prune"], repositoryPath).catch(() => undefined);
}

function serverUrlFor(runId: string, gitSha: string): string {
  const seed = Number.parseInt(gitSha.slice(0, 8), 16);
  const runSeed = runId
    .replace(/-/g, "")
    .slice(0, 6)
    .split("")
    .reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const offset = ((Number.isNaN(seed) ? 0 : seed) + runSeed) % 10000;
  return `http://localhost:${45000 + offset}`;
}

function portOf(serverUrl: string): string {
  const url = new URL(serverUrl);
  return url.port || "4096";
}

function providerOf(model: string): string {
  const index = model.indexOf("/");
  return index > 0 ? model.slice(0, index) : model;
}

function modelNameOf(model: string): string {
  const index = model.indexOf("/");
  return index > 0 ? model.slice(index + 1) : model;
}

function numericEnv(name: string): number | undefined {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

async function writeQweryCoreDatasetRunner(packageCwd: string): Promise<string> {
  const runnerPath = resolve(packageCwd, ".eval-generated", "qwery-core-dataset-runner.ts");
  await mkdir(dirname(runnerPath), { recursive: true });
  await writeFile(runnerPath, QWERY_CORE_DATASET_RUNNER_SOURCE, "utf8");
  return runnerPath;
}

const QWERY_CORE_DATASET_RUNNER_SOURCE = String.raw`
import {
  EvalClient,
  evalSuite,
  type BuiltInMetricsConfig,
} from '@qwery/tracing-sdk/eval';
import { runQwery } from '../evals-regression/qwery-automation.ts';

const baseUrl = process.env.EVAL_BASE_URL ?? 'http://localhost:4097';
const datasetName = process.env.EXPERIMENT_DATASET_NAME;
const model = process.env.EVAL_MODEL ?? 'ollama-cloud/minimax-m2.5';
const agentVersion = process.env.AGENT_VERSION ?? model;

if (!datasetName) {
  throw new Error('EXPERIMENT_DATASET_NAME is required.');
}

const client = new EvalClient(baseUrl);
const datasets = await client.listDatasets();
const dataset = datasets.find((candidate) => candidate.name === datasetName);
if (!dataset) {
  throw new Error('Dataset not found: ' + datasetName);
}

const { examples } = await client.getDataset(dataset.id);
const sourceMetadata = dataset.sourceMetadata ?? {};
const sourceDatasource =
  sourceMetadata.datasource && typeof sourceMetadata.datasource === 'object'
    ? sourceMetadata.datasource
    : {};

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function datasourceFor(metadata: Record<string, unknown>) {
  const rowDatasource =
    metadata.datasource && typeof metadata.datasource === 'object'
      ? metadata.datasource as Record<string, unknown>
      : {};
  const sheetLink =
    stringValue(process.env.EVAL_SHEET_URL) ??
    stringValue(metadata.sheetLink) ??
    stringValue(metadata.googleSheetLink) ??
    stringValue(rowDatasource.sheetLink) ??
    stringValue(sourceMetadata.sheetLink) ??
    stringValue(sourceMetadata.googleSheetLink) ??
    stringValue((sourceDatasource as Record<string, unknown>).sheetLink);
  const id =
    stringValue(process.env.EVAL_DATASOURCE_ID) ??
    stringValue(metadata.datasourceId) ??
    stringValue(rowDatasource.id) ??
    stringValue((sourceDatasource as Record<string, unknown>).id);
  const explicitName =
    stringValue(process.env.EVAL_DATASOURCE_NAME) ??
    stringValue(metadata.datasourceName) ??
    stringValue(rowDatasource.name) ??
    stringValue((sourceDatasource as Record<string, unknown>).name);

  if (!sheetLink && !id && !explicitName) {
    throw new Error(
      'Dataset "' + datasetName + '" is missing datasource metadata. Add sourceMetadata.datasource.sheetLink, sourceMetadata.sheetLink, or row metadata datasource fields.',
    );
  }

  return { id, name: explicitName ?? 'gsheet-csv', sheetLink };
}

const metrics: BuiltInMetricsConfig = {
  overall: ['string_similarity', 'task_completion'],
};

await evalSuite(datasetName + ' Git Compare', {
  baseUrl,
  datasetName,
  agentVersion,
  metrics,
  caseConcurrency: Number(process.env.EVAL_CASE_CONCURRENCY || '1'),
  cases: examples.map((example) => {
    const metadata = example.metadata ?? {};
    const caseId =
      typeof metadata.caseId === 'string' && metadata.caseId.trim()
        ? metadata.caseId
        : example.id;
    return {
      id: caseId,
      input: example.input,
      groundTruth: example.groundTruth ?? example.goldenOutput ?? '',
      metadata,
      agent: async (input: string) => {
        const result = await runQwery({
          serverUrl: process.env.QWERY_SERVER_URL,
          startServer: process.env.EVAL_START_QWERY_SERVER !== '0',
          model,
          question: input,
          timeoutMs: Number(process.env.QWERY_RUN_TIMEOUT_MS || '180000'),
          datasource: datasourceFor(metadata),
        });

        const inputTokens =
          result.usage?.inputTokens ?? result.tokens?.input ?? 0;
        const outputTokens =
          result.usage?.outputTokens ?? result.tokens?.output ?? 0;

        return JSON.stringify({
          answer: result.answer,
          usage: {
            inputTokens,
            outputTokens,
            totalTokens: result.usage?.totalTokens ?? inputTokens + outputTokens,
            costInCredits: result.usage?.cost ?? 0,
            model: result.usage?.model ?? model,
          },
          toolCalls: result.toolCalls.map((toolCall) => ({
            name: toolCall.name,
            arguments: toolCall.input,
            status: toolCall.status,
            errorText: toolCall.errorText,
          })),
        });
      },
    };
  }),
});
`;

async function spawnWithLogs(input: {
  executable: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
}): Promise<SpawnResult> {
  return await new Promise((resolvePromise, reject) => {
    const logs: string[] = [];
    const child = spawn(input.executable, input.args, {
      cwd: input.cwd,
      env: input.env,
      shell: process.platform === "win32",
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill();
      logs.push(`Timed out after ${input.timeoutMs}ms`);
    }, input.timeoutMs);

    const addLog = (chunk: Buffer | string) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        if (!line.trim()) continue;
        logs.push(line);
        if (logs.length > MAX_LOG_LINES) logs.shift();
      }
    };

    child.stdout.on("data", addLog);
    child.stderr.on("data", addLog);
    child.on("error", reject);
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolvePromise({ exitCode, logs });
    });
  });
}

async function startServerAndWait(input: {
  serverUrl: string;
  serverRoot: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
}): Promise<ServerStartResult> {
  if (await isHealthy(input.serverUrl)) {
    return {
      logs: [`Server already healthy at ${input.serverUrl}`],
      child: null,
    };
  }

  const logs: string[] = [`Starting variant server at ${input.serverUrl}`];
  let closed:
    | {
        exitCode: number | null;
        signal: NodeJS.Signals | null;
      }
    | null = null;
  const child = spawn("bun", ["run", "apps/server/src/index.ts"], {
    cwd: input.serverRoot,
    env: input.env,
    shell: false,
    windowsHide: true,
  });

  const addLog = (chunk: Buffer | string) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (!line.trim()) continue;
      logs.push(`[server] ${line}`);
      if (logs.length > MAX_LOG_LINES) logs.shift();
    }
  };
  child.stdout.on("data", addLog);
  child.stderr.on("data", addLog);
  child.on("close", (exitCode, signal) => {
    closed = { exitCode, signal };
    logs.push(`[server] exited code=${exitCode ?? "null"} signal=${signal ?? "null"}`);
  });

  const startedAt = Date.now();
  while (Date.now() - startedAt < input.timeoutMs) {
    if (closed) {
      throw new Error(
        `Variant server exited before becoming healthy at ${input.serverUrl}. Logs:\n${logs.join("\n")}`,
      );
    }
    if (await isHealthy(input.serverUrl)) {
      logs.push(`Server healthy at ${input.serverUrl}`);
      return { logs, child };
    }
    await sleep(1000);
  }

  throw new Error(
    `Variant server did not become healthy at ${input.serverUrl}. Logs:\n${logs.join("\n")}`,
  );
}

function stopServer(child: ChildProcess | null): void {
  if (!child || child.killed) return;
  child.kill();
}

async function isHealthy(serverUrl: string): Promise<boolean> {
  try {
    const response = await fetch(`${serverUrl.replace(/\/$/, "")}/health`, {
      signal: AbortSignal.timeout(1000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function runGit(args: string[], cwd: string): Promise<string> {
  const result = await spawnWithLogs({
    executable: "git",
    args,
    cwd,
    env: process.env,
    timeoutMs: 120000,
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.logs.join("\n")}`);
  }
  return result.logs.join("\n");
}
