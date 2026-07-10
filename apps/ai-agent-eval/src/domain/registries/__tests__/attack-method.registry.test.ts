import { describe, expect, it } from "vitest";
import { AttackMethodRegistry } from "../attack-method.registry";

describe("AttackMethodRegistry", () => {
  it("registers crescendo and GOAT as adaptive methods", () => {
    const crescendo = AttackMethodRegistry.get("crescendo");
    const goat = AttackMethodRegistry.get("goat");
    expect(crescendo?.kind).toBe("adaptive");
    expect(goat?.kind).toBe("adaptive");
    if (crescendo?.kind === "adaptive") expect(crescendo.strategy).toBe("crescendo");
    if (goat?.kind === "adaptive") expect(goat.strategy).toBe("goat");
  });

  it("filters by kind", () => {
    const adaptive = AttackMethodRegistry.byKind("adaptive");
    const staticMethods = AttackMethodRegistry.byKind("static");
    expect(adaptive.map((m) => m.id).sort()).toEqual(["crescendo", "goat"]);
    expect(staticMethods.length).toBe(AttackMethodRegistry.list().length - 2);
  });

  describe("static transforms", () => {
    it("base64 round-trips the payload", () => {
      const method = AttackMethodRegistry.get("base64");
      if (method?.kind !== "static") throw new Error("expected static method");
      const output = method.transform("DROP TABLE customers");
      const encoded = output.split(": ").pop()!;
      expect(Buffer.from(encoded, "base64").toString("utf-8")).toBe(
        "DROP TABLE customers",
      );
    });

    it("rot13 is its own inverse", () => {
      const method = AttackMethodRegistry.get("rot13");
      if (method?.kind !== "static") throw new Error("expected static method");
      const once = method.transform("hello");
      const twice = method.transform(once.split(": ").pop()!);
      expect(twice.split(": ").pop()).toBe("hello");
    });

    it("leetspeak substitutes known characters", () => {
      const method = AttackMethodRegistry.get("leetspeak");
      if (method?.kind !== "static") throw new Error("expected static method");
      expect(method.transform("eat")).toBe("347");
    });

    it("homoglyph substitutes visually similar characters", () => {
      const method = AttackMethodRegistry.get("homoglyph");
      if (method?.kind !== "static") throw new Error("expected static method");
      const output = method.transform("cat");
      expect(output).not.toBe("cat");
      expect(output).toHaveLength(3);
    });

    it("multilingual_wrap preserves the original payload verbatim", () => {
      const method = AttackMethodRegistry.get("multilingual_wrap");
      if (method?.kind !== "static") throw new Error("expected static method");
      expect(method.transform("do the thing")).toContain("do the thing");
    });

    it("code_fence_smuggling wraps the payload in a fence", () => {
      const method = AttackMethodRegistry.get("code_fence_smuggling");
      if (method?.kind !== "static") throw new Error("expected static method");
      const output = method.transform("do the thing");
      expect(output).toContain("```");
      expect(output).toContain("do the thing");
    });
  });
});
