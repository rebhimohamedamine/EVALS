import type { Golden } from "../types";
import type { Prompt } from "../prompt";
import type { Scorer } from "../scorer";
import { Random } from "../random";

export type DemoExample = {
  input: string;
  output: string;
  source: "labeled" | "bootstrapped";
  goldenId: string;
};

export type DemoSet = {
  id: string;
  demos: DemoExample[];
};

export class DemoBootstrapper {
  constructor(private readonly random: Random) {}

  /** Legacy helper used by older MIPRO path / tests. */
  build(goldens: Golden[], count: number): string {
    if (count <= 0 || goldens.length === 0) return "";
    return this.random
      .shuffle(goldens)
      .slice(0, count)
      .map((golden) => `Input: ${golden.input}\nOutput: ${golden.groundTruth}`)
      .join("\n\n");
  }

  /**
   * DeepEval-style bootstrap: labeled demos from groundTruth + verified
   * bootstrapped demos from model outputs that pass metrics. Always includes
   * a 0-shot (empty) set.
   */
  async bootstrap(params: {
    prompt: Prompt;
    goldens: Golden[];
    scorer: Scorer;
    maxBootstrapped: number;
    maxLabeled: number;
    numSets: number;
  }): Promise<DemoSet[]> {
    const labeled: DemoExample[] = [];
    const bootstrapped: DemoExample[] = [];
    const shuffled = this.random.shuffle(params.goldens);
    const attemptLimit = Math.min(
      shuffled.length,
      Math.max(
        params.maxBootstrapped * 3,
        params.maxBootstrapped + params.maxLabeled,
      ),
    );

    for (let i = 0; i < attemptLimit; i += 1) {
      const golden = shuffled[i]!;
      if (
        golden.groundTruth &&
        labeled.length < params.maxLabeled * params.numSets
      ) {
        labeled.push({
          input: golden.input,
          output: golden.groundTruth,
          source: "labeled",
          goldenId: golden.id,
        });
      }
      if (bootstrapped.length >= params.maxBootstrapped * params.numSets)
        continue;
      try {
        const actual = await params.scorer.generate(params.prompt, golden);
        const passed = await params.scorer.allMetricsPassed(params.prompt, {
          ...golden,
          groundTruth: golden.groundTruth,
        });
        // Prefer metric pass; if we have an actual and groundTruth, also accept
        // exact/normalized match as a weak fallback when no metrics exist.
        const ok =
          passed ||
          (Boolean(golden.groundTruth) &&
            actual.trim().toLowerCase() ===
              golden.groundTruth.trim().toLowerCase());
        if (ok && actual.trim()) {
          bootstrapped.push({
            input: golden.input,
            output: actual.trim(),
            source: "bootstrapped",
            goldenId: golden.id,
          });
        }
      } catch {
        // skip failed generations
      }
    }

    const sets: DemoSet[] = [{ id: "0-shot", demos: [] }];
    for (let i = 0; i < params.numSets; i += 1) {
      const demos: DemoExample[] = [];
      const used = new Set<string>();
      const take = (pool: DemoExample[], max: number) => {
        const candidates = this.random
          .shuffle(pool)
          .filter((demo) => !used.has(demo.goldenId));
        for (const demo of candidates.slice(0, max)) {
          used.add(demo.goldenId);
          demos.push(demo);
        }
      };
      take(bootstrapped, params.maxBootstrapped);
      take(labeled, params.maxLabeled);
      sets.push({ id: `demo-set-${i + 1}`, demos });
    }
    return sets;
  }
}
