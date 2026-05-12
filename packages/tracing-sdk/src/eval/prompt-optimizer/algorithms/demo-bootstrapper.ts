import type { Golden } from "../types";
import { Random } from "../random";

export class DemoBootstrapper {
  constructor(private readonly random: Random) {}

  build(goldens: Golden[], count: number): string {
    if (count <= 0 || goldens.length === 0) return "";
    return this.random
      .shuffle(goldens)
      .slice(0, count)
      .map(
        (golden) =>
          `Input: ${golden.input}\nOutput: ${golden.groundTruth}`,
      )
      .join("\n\n");
  }
}
