import {
  loadBenchmark,
  type BenchmarkName,
} from "../packages/tracing-sdk/src/eval/benchmarks/benchmark-loader.ts";

const BIRD_VARIANTS = ["bird-mini", "bird-dev", "bird-train"] as const;

const ALL_BENCHMARKS: BenchmarkName[] = [
  ...BIRD_VARIANTS,
  "wikisql",
  "spider",
  "spider2-lite",
  "beaver",
];

function parseLimit(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function parseArgs(): {
  benchmarks: BenchmarkName[];
  limit?: number;
  tasks?: string[];
  forceReimport: boolean;
  showProgress: boolean;
  phase?: "download" | "import" | "full";
} {
  const argv = process.argv.slice(2);
  const benchmarks: BenchmarkName[] = [];
  let limit: number | undefined;
  let tasks: string[] | undefined;
  let forceReimport = false;
  let showProgress = true;
  let phase: "download" | "import" | "full" | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--limit") {
      limit = parseLimit(argv[++index]);
      continue;
    }
    if (token === "--phase") {
      const value = argv[++index];
      if (value === "download" || value === "import" || value === "full") {
        phase = value;
      }
      continue;
    }
    if (token === "--tasks") {
      const raw = argv[++index];
      tasks = raw
        ?.split(",")
        .map((value) => value.trim())
        .filter((value) => value.length > 0);
      continue;
    }
    if (token === "--force-reimport") {
      forceReimport = true;
      continue;
    }
    if (token === "--no-progress") {
      showProgress = false;
      continue;
    }
    if (token === "bird-all") {
      benchmarks.push(...BIRD_VARIANTS);
      continue;
    }
    if ((ALL_BENCHMARKS as readonly string[]).includes(token)) {
      benchmarks.push(token as BenchmarkName);
    }
  }

  if (benchmarks.length === 0) {
    console.error(
      [
        "Usage: bun run scripts/import-benchmark.ts <benchmark> [options]",
        "",
        "Benchmarks:",
        "  bird-mini | bird-dev | bird-train | bird-all",
        "  wikisql | spider | spider2-lite | beaver",
        "",
        "Options:",
        "  --limit N            Import only N rows (smoke test)",
        "  --tasks id1,id2      Filter to database IDs",
        "  --phase download|import|full  BIRD only: split download from row import",
        "  --force-reimport     Re-upload examples even if dataset exists",
        "  --no-progress        Disable progress output",
      ].join("\n"),
    );
    process.exit(1);
  }

  return { benchmarks, limit, tasks, forceReimport, showProgress, phase };
}

async function importOne(
  name: BenchmarkName,
  options: ReturnType<typeof parseArgs>,
): Promise<void> {
  console.log(`[import] ${name}...`);

  const result = await loadBenchmark(
    name,
    name === "bird-mini" || name === "bird-dev" || name === "bird-train"
      ? {
          limit: options.limit,
          showProgress: options.showProgress,
          forceReimport: options.forceReimport,
          ...(options.phase ? { phase: options.phase } : {}),
          ...(options.tasks ? { tasks: options.tasks as never } : {}),
        }
      : {
          limit: options.limit,
          showProgress: options.showProgress,
        },
  );

  console.log(
    `  imported ${result.imported ?? 0} example(s) → "${result.dataset?.name ?? "unknown"}"`,
  );
  console.log(
    `  datasource root: ${String(result.sourceMetadata?.["datasourceRoot"] ?? "unknown")}`,
  );

  const files = result.benchmarkFiles ?? [];
  if (files.length > 0) {
    console.log(`  task files: ${files.length} under data/benchmark/${name}/tasks/`);
  } else if (result.benchmarkFile) {
    console.log(`  task file: ${result.benchmarkFile}`);
  }
}

const options = parseArgs();

for (const benchmark of options.benchmarks) {
  await importOne(benchmark, options);
}
