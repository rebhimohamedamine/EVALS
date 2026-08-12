import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { usePathname, useRouter } from "next/navigation";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { Sidebar } from "../Sidebar";
import { fetchHomeProjects } from "@/lib/api/dashboard";
import { getMe, logout } from "@/lib/api/auth";
import { Project } from "@/types/project";

vi.mock("next/navigation", () => ({
  usePathname: vi.fn(() => "/dashboard"),
  useRouter: vi.fn(() => ({ push: vi.fn(), replace: vi.fn() })),
}));

vi.mock("@/components/progress/DashboardNavigationFeedback", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/progress/DashboardNavigationFeedback")>();
  return {
    ...actual,
    useDashboardNavigationFeedback: () => ({
      beginNavigation: vi.fn(),
      pendingPathname: null,
    }),
    useNavigationPathname: () => vi.mocked(usePathname)(),
  };
});

vi.mock("@/lib/api/dashboard", () => ({
  fetchHomeProjects: vi.fn(),
}));

vi.mock("@/lib/api/auth", () => ({
  getMe: vi.fn(),
  logout: vi.fn(),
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
  },
];

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(usePathname).mockReturnValue("/dashboard");
  vi.mocked(useRouter).mockReturnValue({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  } as unknown as ReturnType<typeof useRouter>);
  vi.mocked(fetchHomeProjects).mockResolvedValue(projects);
  vi.mocked(getMe).mockResolvedValue(null);
  vi.mocked(logout).mockResolvedValue(undefined);
});

describe("Sidebar", () => {
  it("marks Home active for the exact /dashboard path and renders the resource nav", async () => {
    render(<Sidebar />);

    expect(await screen.findByText("Alpha Project")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Home/ })).toHaveClass("bg-accent-soft");
    expect(screen.getByRole("link", { name: /Connectors/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Pipelines/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Datasets/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Prompt Studio/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Metrics/ })).toBeInTheDocument();
  });

  it("does not mark Home active on a nested dashboard route", async () => {
    vi.mocked(usePathname).mockReturnValue("/dashboard/connectors");

    render(<Sidebar />);

    await screen.findByText("Alpha Project");
    expect(screen.getByRole("link", { name: /Home/ })).not.toHaveClass("bg-accent-soft");
    expect(screen.getByRole("link", { name: /Connectors/ })).toHaveClass("bg-accent-soft");
  });

  it("shows the current project derived from the pathname and its workspace nav links", async () => {
    vi.mocked(usePathname).mockReturnValue("/dashboard/projects/proj-b/logs");

    render(<Sidebar />);

    expect(await screen.findByTitle("Beta Project")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Test Runs/ })).toHaveAttribute(
      "href",
      "/dashboard/projects/proj-b/test-runs",
    );
    expect(screen.getByRole("link", { name: /Red Team/ })).toHaveAttribute(
      "href",
      "/dashboard/projects/proj-b/red-team",
    );
  });

  it("persists the active project id from the pathname to localStorage", async () => {
    vi.mocked(usePathname).mockReturnValue("/dashboard/projects/proj-a/overview");

    render(<Sidebar />);

    await screen.findByTitle("Alpha Project");
    expect(window.localStorage.getItem("evals-active-project-id")).toBe("proj-a");
  });

  it("opens the project picker, lists fetched projects, and switches on selection", async () => {
    const push = vi.fn();
    vi.mocked(useRouter).mockReturnValue({ push, replace: vi.fn() } as unknown as ReturnType<
      typeof useRouter
    >);
    vi.mocked(usePathname).mockReturnValue("/dashboard/projects/proj-a/logs");

    render(<Sidebar />);
    await screen.findByTitle("Alpha Project");

    await userEvent.click(screen.getByRole("button", { name: "Switch project" }));

    const picker = screen.getByText("Beta Project", { selector: "button span" }).closest("button");
    expect(picker).not.toBeNull();
    await userEvent.click(picker as HTMLElement);

    expect(window.localStorage.getItem("evals-active-project-id")).toBe("proj-b");
    expect(push).toHaveBeenCalledWith("/dashboard/projects/proj-b/logs");
  });

  it("shows 'No projects available' in the picker when fetching projects fails", async () => {
    vi.mocked(fetchHomeProjects).mockRejectedValue(new Error("network error"));

    render(<Sidebar />);

    await userEvent.click(screen.getByRole("button", { name: "Switch project" }));

    expect(await screen.findByText("No projects available")).toBeInTheDocument();
  });

  it("ignores a stale/foreign project id left in localStorage and falls back to the caller's own first project", async () => {
    // Simulates a browser previously used to sign in as a different
    // account: nothing in the current session's own (server-scoped)
    // project list matches this id.
    window.localStorage.setItem("evals-active-project-id", "proj-foreign");

    render(<Sidebar />);

    expect(await screen.findByTitle("Alpha Project")).toBeInTheDocument();
    expect(screen.queryByTitle("proj-foreign")).not.toBeInTheDocument();
    await vi.waitFor(() => {
      expect(window.localStorage.getItem("evals-active-project-id")).toBeNull();
    });
  });

  it("clears the stored project id on logout", async () => {
    vi.mocked(usePathname).mockReturnValue("/dashboard/projects/proj-a/overview");
    vi.mocked(getMe).mockResolvedValue({
      identity: { userId: "user-1", isSiteAdmin: false, apiKeyId: null, apiKeyProjectId: null },
      user: {
        id: "user-1",
        email: "person@example.com",
        isSiteAdmin: false,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      organizations: [],
    });

    render(<Sidebar />);
    await screen.findByTitle("Alpha Project");
    expect(window.localStorage.getItem("evals-active-project-id")).toBe("proj-a");

    const logoutButton = await screen.findByRole("button", { name: "Sign out" });
    await userEvent.click(logoutButton);

    expect(window.localStorage.getItem("evals-active-project-id")).toBeNull();
  });

  it("collapses the sidebar and hides text labels when the collapse toggle is clicked", async () => {
    const { container } = render(<Sidebar />);
    await screen.findByText("Alpha Project");

    expect(screen.getByText("Evals")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    expect(container.querySelector("aside")).toHaveClass("w-16");
    expect(screen.queryByText("Evals")).not.toBeInTheDocument();
  });
});
