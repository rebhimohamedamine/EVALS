import { spawn } from "node:child_process";

// Shared shell-spawning primitives, extracted from
// execute-repository-experiment-run.use-case.ts so other use cases (e.g.
// RerunEvaluationCasesUseCase) can replay a stored command without
// duplicating process-spawning/env-templating logic.

export const MAX_LOG_LINES = 400;

export type SpawnResult = {
  exitCode: number | null;
  logs: Array<{ stream: "stdout" | "stderr" | "system"; message: string }>;
};

export type CommandExecution = {
  command: string;
  cwd: string;
  timeoutMs: number;
};

export function expandCommand(
  command: string,
  env: NodeJS.ProcessEnv,
): string {
  return command
    .replace(/\$\{([A-Z0-9_]+)\}/gi, (_match, name: string) => env[name] ?? "")
    .replace(/\$([A-Z0-9_]+)/gi, (_match, name: string) => env[name] ?? "")
    .replace(/%([A-Z0-9_]+)%/gi, (_match, name: string) => env[name] ?? "");
}

export function shellExecutable(): string {
  return process.platform === "win32" ? "cmd" : "sh";
}

export function shellArgs(command: string): string[] {
  return process.platform === "win32"
    ? ["/d", "/s", "/c", command]
    : ["-lc", command];
}

export async function spawnCommand(
  execution: CommandExecution,
  env: NodeJS.ProcessEnv,
): Promise<SpawnResult> {
  return await new Promise((resolvePromise, reject) => {
    const logs: SpawnResult["logs"] = [
      { stream: "system", message: `Running: ${execution.command}` },
    ];
    const child = spawn(shellExecutable(), shellArgs(execution.command), {
      cwd: execution.cwd,
      env,
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill();
      logs.push({
        stream: "system",
        message: `Timed out after ${execution.timeoutMs}ms`,
      });
    }, execution.timeoutMs);

    const addLog =
      (stream: "stdout" | "stderr") => (chunk: Buffer | string) => {
        for (const line of String(chunk).split(/\r?\n/)) {
          if (!line.trim()) continue;
          logs.push({ stream, message: line });
          if (logs.length > MAX_LOG_LINES) logs.shift();
        }
      };

    child.stdout.on("data", addLog("stdout"));
    child.stderr.on("data", addLog("stderr"));
    child.on("error", reject);
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolvePromise({ exitCode, logs });
    });
  });
}
