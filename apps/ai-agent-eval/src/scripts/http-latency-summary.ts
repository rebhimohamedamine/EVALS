/**
 * Phase 4 validation helpers — sample recent `[http]` timing lines from backend stdout
 * and print p50/p95. Pipe logs or paste into this script.
 *
 * Usage:
 *   bun run src/scripts/http-latency-summary.ts < logfile.txt
 *   Get-Content backend.log | bun run src/scripts/http-latency-summary.ts
 */
import { createInterface } from "node:readline";

type Sample = { method: string; path: string; status: number; durationMs: number };

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx]!;
}

const samples: Sample[] = [];
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

for await (const line of rl) {
  const match = line.match(
    /\[http\]\s*\{[\s\S]*?method:\s*'([^']+)'[\s\S]*?path:\s*'([^']+)'[\s\S]*?status:\s*(\d+)[\s\S]*?durationMs:\s*(\d+)/,
  );
  const jsonMatch = line.match(/\[http\]\s*(\{.*\})/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1]!) as Sample;
      if (
        typeof parsed.method === "string" &&
        typeof parsed.path === "string" &&
        typeof parsed.durationMs === "number"
      ) {
        samples.push(parsed);
        continue;
      }
    } catch {
      // fall through to regex
    }
  }
  if (match) {
    samples.push({
      method: match[1]!,
      path: match[2]!,
      status: Number(match[3]),
      durationMs: Number(match[4]),
    });
  }
}

const byPath = new Map<string, number[]>();
for (const sample of samples) {
  const key = `${sample.method} ${sample.path}`;
  const list = byPath.get(key) ?? [];
  list.push(sample.durationMs);
  byPath.set(key, list);
}

if (samples.length === 0) {
  console.log("No [http] timing samples found on stdin.");
  process.exit(1);
}

console.log(`samples=${samples.length}`);
for (const [key, values] of [...byPath.entries()].sort((a, b) => b[1].length - a[1].length)) {
  const sorted = [...values].sort((a, b) => a - b);
  console.log(
    `${key} n=${sorted.length} p50=${percentile(sorted, 50)}ms p95=${percentile(sorted, 95)}ms max=${sorted[sorted.length - 1]}ms`,
  );
}
