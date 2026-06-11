import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type {
  RepositoryExperimentCommand,
  RepositoryExperimentRuntime,
} from "../../domain/repository-experiments";

export type RuntimeLog = {
  stream: "stdout" | "stderr" | "system";
  message: string;
};

export type RuntimeContext = {
  worktreePath: string;
  serverUrl: string;
  env: NodeJS.ProcessEnv;
  runtime: RepositoryExperimentRuntime;
  onLogs: (logs: RuntimeLog[]) => Promise<void>;
};

export type RunningVariant = {
  child: ChildProcess;
  baseUrl: string;
  logs: RuntimeLog[];
};

export interface VariantRuntimeExecutor {
  prepare(context: RuntimeContext): Promise<void>;
  start(context: RuntimeContext): Promise<RunningVariant>;
  stop(runtime: RunningVariant): Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 45 * 60 * 1000;
const DEFAULT_READY_TIMEOUT_MS = 90 * 1000;
const MAX_LOG_LINES = 400;

export class ProcessRuntimeExecutor implements VariantRuntimeExecutor {
  async prepare(context: RuntimeContext): Promise<void> {
    if (!context.runtime.prepare) return;
    await assertReproducibleInstall(context.worktreePath, context.runtime.prepare);
    const result = await runCommand(
      resolveCommand(context.worktreePath, context.runtime.prepare),
      context.env,
    );
    await context.onLogs(result.logs);
    if (result.exitCode !== 0) {
      throw new Error(`prepare_failed: command exited with code ${result.exitCode}`);
    }
  }

  async start(context: RuntimeContext): Promise<RunningVariant> {
    const execution = resolveCommand(
      context.worktreePath,
      context.runtime.server,
    );
    const logs: RuntimeLog[] = [
      { stream: "system", message: `Starting server: ${execution.command}` },
    ];
    let closed = false;
    const child = spawn(shellExecutable(), shellArgs(execution.command), {
      cwd: execution.cwd,
      env: context.env,
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    collectLogs(child, logs, "[server] ");
    child.on("close", (exitCode, signal) => {
      closed = true;
      pushLog(logs, {
        stream: "system",
        message: `[server] exited code=${exitCode ?? "null"} signal=${signal ?? "null"}`,
      });
    });

    const healthUrl = joinUrl(
      context.serverUrl,
      context.runtime.server.healthUrl,
    );
    const deadline =
      Date.now() +
      (context.runtime.server.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS);
    while (Date.now() < deadline) {
      if (closed) {
        await context.onLogs(logs);
        throw new Error(
          `server_start_failed: exited before becoming healthy at ${healthUrl}`,
        );
      }
      if (await isHealthy(healthUrl)) {
        pushLog(logs, {
          stream: "system",
          message: `Server healthy at ${healthUrl}`,
        });
        await context.onLogs(logs);
        return { child, baseUrl: context.serverUrl, logs };
      }
      await delay(1000);
    }

    await this.stop({ child, baseUrl: context.serverUrl, logs });
    await context.onLogs(logs);
    throw new Error(`health_probe_failed: ${healthUrl}`);
  }

  async stop(runtime: RunningVariant): Promise<void> {
    const child = runtime.child;
    if (child.killed || child.exitCode !== null) return;
    if (process.platform === "win32") {
      await runExecutable("taskkill", ["/pid", String(child.pid), "/t", "/f"])
        .catch(() => child.kill());
      return;
    }
    try {
      process.kill(-child.pid!, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
    await delay(1500);
    if (child.exitCode === null) {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }
  }
}

type CommandExecution = {
  command: string;
  cwd: string;
  timeoutMs: number;
};

export function resolveRuntimeCommand(
  root: string,
  command: RepositoryExperimentCommand,
): CommandExecution {
  return resolveCommand(root, command);
}

export async function executeRuntimeCommand(
  execution: CommandExecution,
  env: NodeJS.ProcessEnv,
): Promise<{ exitCode: number | null; logs: RuntimeLog[] }> {
  return runCommand(execution, env);
}

async function assertReproducibleInstall(
  root: string,
  command: RepositoryExperimentCommand,
): Promise<void> {
  const normalized = command.command.toLowerCase();
  if (!normalized.includes("install")) return;
  const lockfiles = ["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock"];
  if (!lockfiles.some((file) => existsSync(resolve(root, file)))) {
    throw new Error("prepare_failed: dependency install requires a lockfile");
  }
  if (
    normalized.includes("pnpm") &&
    !normalized.includes("--frozen-lockfile")
  ) {
    throw new Error(
      "prepare_failed: pnpm install must use --frozen-lockfile",
    );
  }
  const packageJsonPath = resolve(root, "package.json");
  if (existsSync(packageJsonPath)) {
    const packageJson = JSON.parse(await readFile(packageJsonPath, "utf8")) as {
      packageManager?: string;
    };
    if (
      normalized.includes("pnpm") &&
      !packageJson.packageManager?.startsWith("pnpm@")
    ) {
      throw new Error(
        "prepare_failed: package.json must declare an exact pnpm packageManager",
      );
    }
  }
}

function resolveCommand(
  root: string,
  command: RepositoryExperimentCommand,
): CommandExecution {
  const cwd = resolve(root, command.workingDirectory ?? ".");
  assertInside(root, cwd);
  return {
    cwd,
    command: useDeclaredPackageManager(command.command),
    timeoutMs: command.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };
}

function useDeclaredPackageManager(command: string): string {
  return command.replace(/^pnpm(\s+)/i, "corepack pnpm$1");
}

function assertInside(rootPath: string, candidatePath: string): void {
  const root = resolve(rootPath);
  const candidate = resolve(candidatePath);
  if (
    candidate !== root &&
    !candidate.startsWith(`${root}\\`) &&
    !candidate.startsWith(`${root}/`)
  ) {
    throw new Error(`workingDirectory escapes execution root: ${candidatePath}`);
  }
}

async function runCommand(
  execution: CommandExecution,
  env: NodeJS.ProcessEnv,
): Promise<{ exitCode: number | null; logs: RuntimeLog[] }> {
  return await new Promise((resolvePromise, reject) => {
    const logs: RuntimeLog[] = [
      { stream: "system", message: `Running: ${execution.command}` },
    ];
    const child = spawn(shellExecutable(), shellArgs(execution.command), {
      cwd: execution.cwd,
      env,
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    collectLogs(child, logs);
    const timer = setTimeout(async () => {
      await new ProcessRuntimeExecutor().stop({
        child,
        baseUrl: "",
        logs,
      });
      pushLog(logs, {
        stream: "system",
        message: `Timed out after ${execution.timeoutMs}ms`,
      });
    }, execution.timeoutMs);
    child.on("error", reject);
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolvePromise({ exitCode, logs });
    });
  });
}

function collectLogs(
  child: ChildProcess,
  logs: RuntimeLog[],
  prefix = "",
): void {
  const add = (stream: "stdout" | "stderr") => (chunk: Buffer | string) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (line.trim()) {
        pushLog(logs, { stream, message: `${prefix}${line}` });
      }
    }
  };
  child.stdout?.on("data", add("stdout"));
  child.stderr?.on("data", add("stderr"));
}

function pushLog(logs: RuntimeLog[], log: RuntimeLog): void {
  logs.push(log);
  if (logs.length > MAX_LOG_LINES) logs.shift();
}

function shellExecutable(): string {
  return process.platform === "win32" ? "cmd" : "sh";
}

function shellArgs(command: string): string[] {
  return process.platform === "win32"
    ? ["/d", "/s", "/c", command]
    : ["-lc", command];
}

function joinUrl(baseUrl: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${baseUrl.replace(/\/$/, "")}/${path.replace(/^\//, "")}`;
}

async function isHealthy(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(1500),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function runExecutable(
  executable: string,
  args: string[],
): Promise<void> {
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(executable, args, { windowsHide: true });
    child.on("error", reject);
    child.on("close", () => resolvePromise());
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}
