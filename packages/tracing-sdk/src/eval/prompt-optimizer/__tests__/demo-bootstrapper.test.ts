import { describe, expect, it } from "vitest";
import { DemoBootstrapper } from "../algorithms/demo-bootstrapper";
import { Random } from "../random";
import type { Golden } from "../../eval-dataset";

function golden(id: string): Golden {
  return { id, input: `input-${id}`, groundTruth: `gt-${id}` };
}

describe("DemoBootstrapper.build", () => {
  it("returns an empty string when count is 0", () => {
    const bootstrapper = new DemoBootstrapper(new Random(1));

    expect(bootstrapper.build([golden("1"), golden("2")], 0)).toBe("");
  });

  it("returns an empty string when count is negative", () => {
    const bootstrapper = new DemoBootstrapper(new Random(1));

    expect(bootstrapper.build([golden("1")], -1)).toBe("");
  });

  it("returns an empty string when there are no goldens", () => {
    const bootstrapper = new DemoBootstrapper(new Random(1));

    expect(bootstrapper.build([], 3)).toBe("");
  });

  it("formats the requested number of demos as Input/Output blocks, in the seeded shuffle order", () => {
    const bootstrapper = new DemoBootstrapper(new Random(3));
    const goldens = ["1", "2", "3", "4", "5"].map(golden);

    const demos = bootstrapper.build(goldens, 2);

    expect(demos).toBe(
      ["Input: input-1\nOutput: gt-1", "Input: input-5\nOutput: gt-5"].join(
        "\n\n",
      ),
    );
  });

  it("caps the number of demos at the size of the goldens array", () => {
    const bootstrapper = new DemoBootstrapper(new Random(3));
    const goldens = [golden("1"), golden("2")];

    const demos = bootstrapper.build(goldens, 10);

    expect(demos.split("\n\n")).toHaveLength(2);
  });

  it("has no concept of a held-out eval set — it draws demos from whichever pool of goldens it's given, with no exclusion logic of its own", () => {
    const bootstrapper = new DemoBootstrapper(new Random(1));
    const goldens = [golden("1"), golden("2"), golden("3")];

    const demos = bootstrapper.build(goldens, goldens.length);

    // build() has no notion of "demo pool" vs "eval pool" — that separation
    // is the caller's responsibility (see MIPROv2's splitDemoEvalPools).
    goldens.forEach((g) => {
      expect(demos).toContain(`Input: ${g.input}`);
    });
  });
});
