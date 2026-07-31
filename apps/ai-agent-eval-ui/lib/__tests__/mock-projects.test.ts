import { describe, expect, it } from "vitest";
import { BOOKMARKED_PROJECT_IDS, projects } from "@/lib/mock-projects";

// This module is static fixture/mock data (no transform logic), so these are
// lightweight smoke tests asserting shape and invariants rather than exercising
// behavior.
describe("mock-projects", () => {
  it("has unique project ids", () => {
    const ids = projects.map((project) => project.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("only bookmarks ids that exist in the projects list", () => {
    expect(BOOKMARKED_PROJECT_IDS).toBeInstanceOf(Set);
    const knownIds = new Set(projects.map((project) => project.id));
    for (const bookmarkedId of BOOKMARKED_PROJECT_IDS) {
      expect(knownIds.has(bookmarkedId)).toBe(true);
    }
  });
});
