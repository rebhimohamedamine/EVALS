import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "next/navigation";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { ProjectsTable } from "../ProjectsTable";
import { Project } from "@/types/project";

vi.mock("next/navigation", () => ({
  useRouter: vi.fn(() => ({ push: vi.fn(), replace: vi.fn() })),
}));

const beginNavigation = vi.fn();

vi.mock("@/components/progress/DashboardNavigationFeedback", () => ({
  useDashboardNavigationFeedback: () => ({ beginNavigation, pendingPathname: null }),
}));

const projects: Project[] = [
  {
    id: "proj-a",
    name: "Alpha Project",
    isSample: false,
    logStreams: 4,
    experiments: 2,
    lastModified: "2 hours ago",
    created: "3 days ago",
    owner: "Ada Lovelace",
  },
  {
    id: "proj-b",
    name: "Beta Project",
    isSample: true,
    logStreams: 0,
    experiments: 0,
    lastModified: "1 day ago",
    created: "1 week ago",
    owner: "Grace Hopper",
    bookmarked: true,
  },
];

function noop() {}

beforeEach(() => {
  window.localStorage.clear();
  beginNavigation.mockClear();
});

describe("ProjectsTable", () => {
  it("renders a row per project with the results count", () => {
    render(
      <ProjectsTable
        projects={projects}
        activeTab="all"
        onTabChange={noop}
        onToggleBookmark={noop}
      />,
    );

    expect(screen.getByText("Alpha Project")).toBeInTheDocument();
    expect(screen.getByText("Beta Project")).toBeInTheDocument();
    expect(screen.getByText("2 results")).toBeInTheDocument();
  });

  it("shows the Sample badge only for sample projects", () => {
    render(
      <ProjectsTable
        projects={projects}
        activeTab="all"
        onTabChange={noop}
        onToggleBookmark={noop}
      />,
    );

    const betaRow = screen.getByText("Beta Project").closest("tr") as HTMLElement;
    expect(within(betaRow).getByText("Sample")).toBeInTheDocument();

    const alphaRow = screen.getByText("Alpha Project").closest("tr") as HTMLElement;
    expect(within(alphaRow).queryByText("Sample")).not.toBeInTheDocument();
  });

  it("renders a dash for zero experiments and the raw count otherwise", () => {
    render(
      <ProjectsTable
        projects={projects}
        activeTab="all"
        onTabChange={noop}
        onToggleBookmark={noop}
      />,
    );

    const alphaRow = screen.getByText("Alpha Project").closest("tr") as HTMLElement;
    expect(within(alphaRow).getByText("2")).toBeInTheDocument();

    const betaRow = screen.getByText("Beta Project").closest("tr") as HTMLElement;
    expect(within(betaRow).getByText("—")).toBeInTheDocument();
  });

  it("shows a loading skeleton with 8 busy rows instead of project data", () => {
    const { container } = render(
      <ProjectsTable
        projects={projects}
        loading
        activeTab="all"
        onTabChange={noop}
        onToggleBookmark={noop}
      />,
    );

    expect(screen.queryByText("Alpha Project")).not.toBeInTheDocument();
    expect(container.querySelectorAll('tr[aria-busy="true"]')).toHaveLength(8);
  });

  it("shows an empty state message when there are no projects", () => {
    render(
      <ProjectsTable projects={[]} activeTab="all" onTabChange={noop} onToggleBookmark={noop} />,
    );

    expect(screen.getByText("No projects found.")).toBeInTheDocument();
  });

  it("calls onTabChange when the Bookmarked tab is clicked", async () => {
    const onTabChange = vi.fn();
    render(
      <ProjectsTable
        projects={projects}
        activeTab="all"
        onTabChange={onTabChange}
        onToggleBookmark={noop}
      />,
    );

    await userEvent.click(screen.getByRole("tab", { name: "Bookmarked" }));

    expect(onTabChange).toHaveBeenCalledWith("bookmarked");
  });

  it("navigates, stores the active project id and begins navigation feedback when a row is clicked", async () => {
    const push = vi.fn();
    vi.mocked(useRouter).mockReturnValue({ push, replace: vi.fn() } as unknown as ReturnType<
      typeof useRouter
    >);

    render(
      <ProjectsTable
        projects={projects}
        activeTab="all"
        onTabChange={noop}
        onToggleBookmark={noop}
      />,
    );

    await userEvent.click(screen.getByText("Alpha Project"));

    expect(window.localStorage.getItem("evals-active-project-id")).toBe("proj-a");
    expect(beginNavigation).toHaveBeenCalledWith("/dashboard/projects/proj-a");
    expect(push).toHaveBeenCalledWith("/dashboard/projects/proj-a");
  });

  it("toggles the bookmark without triggering row navigation", async () => {
    const onToggleBookmark = vi.fn();
    const push = vi.fn();
    vi.mocked(useRouter).mockReturnValue({ push, replace: vi.fn() } as unknown as ReturnType<
      typeof useRouter
    >);

    render(
      <ProjectsTable
        projects={projects}
        activeTab="all"
        onTabChange={noop}
        onToggleBookmark={onToggleBookmark}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Bookmark project" }));

    expect(onToggleBookmark).toHaveBeenCalledWith(projects[0]);
    expect(push).not.toHaveBeenCalled();
  });

  it("shows 'Remove bookmark' and disables the button for projects currently being bookmarked", () => {
    render(
      <ProjectsTable
        projects={projects}
        activeTab="all"
        onTabChange={noop}
        onToggleBookmark={noop}
        bookmarkingProjectIds={new Set(["proj-b"])}
      />,
    );

    expect(screen.getByRole("button", { name: "Remove bookmark" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Bookmark project" })).toBeEnabled();
  });
});
