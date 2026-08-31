import { describe, expect, it, vi } from "vitest";
import { DemoBootstrapper } from "../algorithms/demo-bootstrapper";
import { Random } from "../random";
import { Prompt } from "../prompt";
import type { Golden } from "../../eval-dataset";
import type { Scorer } from "../scorer";

function golden(id: string): Golden {
  return { id, input: `input-${id}`, groundTruth: `gt-${id}` };
}

describe("DemoBootstrapper.build", () => {
  it("returns an empty string when count is 0", () => {
    const bootstrapper = new DemoBootstrapper(new Random(1));

    expect(bootstrapper.build([golden("1"), golden("2")], 0)).toBe("");
  });

  it("formats the requested number of demos as Input/Output blocks", () => {
    const bootstrapper = new DemoBootstrapper(new Random(3));
    const goldens = ["1", "2", "3", "4", "5"].map(golden);

    const demos = bootstrapper.build(goldens, 2);

    expect(demos).toBe(
      ["Input: input-1\nOutput: gt-1", "Input: input-5\nOutput: gt-5"].join(
        "\n\n",
      ),
    );
  });
});

describe("DemoBootstrapper.bootstrap", () => {
  it("always includes a 0-shot set and labeled demos", async () => {
    const bootstrapper = new DemoBootstrapper(new Random(1));
    const scorer = {
      generate: vi.fn(async (_p: Prompt, g: Golden) => g.groundTruth),
      allMetricsPassed: vi.fn(async () => true),
    } as unknown as Scorer;

    const sets = await bootstrapper.bootstrap({
      prompt: new Prompt({ textTemplate: "base {{input}}" }),
      goldens: [golden("1"), golden("2"), golden("3")],
      scorer,
      maxBootstrapped: 2,
      maxLabeled: 2,
      numSets: 2,
    });

    expect(sets[0]?.id).toBe("0-shot");
    expect(sets[0]?.demos).toEqual([]);
    expect(sets.length).toBe(3);
    expect(
      sets.some((set) => set.demos.some((demo) => demo.source === "labeled")),
    ).toBe(true);
  });
});
