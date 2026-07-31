import { render, screen } from "@testing-library/react";
import { usePathname } from "next/navigation";
import { describe, expect, it, vi } from "vitest";
import { ProjectWorkspaceNav } from "../ProjectWorkspaceNav";

vi.mock("next/navigation", () => ({
  usePathname: vi.fn(() => "/dashboard/projects/proj-1/overview"),
}));

vi.mock("@/components/progress/DashboardNavigationFeedback", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/progress/DashboardNavigationFeedback")>();
  return {
    ...actual,
    useNavigationPathname: () => vi.mocked(usePathname)(),
  };
});

describe("ProjectWorkspaceNav", () => {
  it("renders a link for every workspace section with the correct hrefs", () => {
    render(<ProjectWorkspaceNav projectId="proj-1" />);

    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "href",
      "/dashboard/projects/proj-1/overview",
    );
    expect(screen.getByRole("link", { name: "Logs" })).toHaveAttribute(
      "href",
      "/dashboard/projects/proj-1/logs",
    );
    expect(screen.getByRole("link", { name: "Playgrounds" })).toHaveAttribute(
      "href",
      "/dashboard/projects/proj-1/playgrounds",
    );
    expect(screen.getByRole("link", { name: "Experiments" })).toHaveAttribute(
      "href",
      "/dashboard/projects/proj-1/experiments",
    );
    expect(screen.getByRole("link", { name: "Annotations" })).toHaveAttribute(
      "href",
      "/dashboard/projects/proj-1/annotations",
    );
  });

  it("marks the section matching the current pathname as active", () => {
    render(<ProjectWorkspaceNav projectId="proj-1" />);

    expect(screen.getByRole("link", { name: "Overview" })).toHaveClass("bg-gray-900", "text-white");
    expect(screen.getByRole("link", { name: "Logs" })).not.toHaveClass("bg-gray-900");
  });

  it("marks no section active when the pathname does not match any of them", () => {
    vi.mocked(usePathname).mockReturnValue("/dashboard/projects/proj-1/settings");

    render(<ProjectWorkspaceNav projectId="proj-1" />);

    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveClass("bg-gray-900");
    expect(screen.getByRole("link", { name: "Logs" })).not.toHaveClass("bg-gray-900");
  });
});
