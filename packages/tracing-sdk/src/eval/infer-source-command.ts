export type InferredSourceCommand = {
  command: string;
  workingDirectory: string;
};

function detectRunner(): string {
  const userAgent = process.env["npm_config_user_agent"] ?? "";
  if (userAgent.startsWith("bun")) return "bun";
  if (userAgent.startsWith("pnpm")) return "pnpm";
  if (userAgent.startsWith("yarn")) return "yarn";
  if (userAgent.startsWith("npm")) return "npm";
  return process.execPath.includes("bun") ? "bun" : "node";
}

/**
 * Best-effort reconstruction of the command that's currently running, so
 * evalSuite()/evalSuite.run() can record a replayable EvaluationRunSourceCommand
 * without every caller needing to pass one explicitly. Two cases:
 *
 * - Invoked via a package.json script (`bun run eval:evaluation:bird`) —
 *   npm/pnpm/bun set `npm_lifecycle_event` to the script name, so the exact
 *   command is `<runner> run <scriptName>`.
 * - Invoked directly against a file (`bun run some/script.ts`) — no
 *   lifecycle event is set; fall back to reconstructing from argv.
 *
 * Returns undefined if neither signal is available (e.g. running inside a
 * test harness or a REPL) — callers should treat that as "not rerunnable
 * from the UI" rather than guessing.
 */
export function inferSourceCommand(): InferredSourceCommand | undefined {
  const workingDirectory = process.cwd();
  const runner = detectRunner();

  const lifecycleEvent = process.env["npm_lifecycle_event"];
  if (lifecycleEvent) {
    return { command: `${runner} run ${lifecycleEvent}`, workingDirectory };
  }

  const scriptArgs = process.argv.slice(1);
  if (scriptArgs.length === 0) return undefined;
  return { command: `${runner} run ${scriptArgs.join(" ")}`, workingDirectory };
}
