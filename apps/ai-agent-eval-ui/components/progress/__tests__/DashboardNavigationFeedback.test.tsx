import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { usePathname, useSearchParams } from "next/navigation";
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  DashboardNavigationFeedback,
  useDashboardNavigationFeedback,
} from "../DashboardNavigationFeedback";

vi.mock("next/navigation", () => ({
  usePathname: vi.fn(() => "/dashboard"),
  useSearchParams: vi.fn(() => new URLSearchParams()),
}));

function ProgrammaticNavigator({ destination }: { destination: string }) {
  const { beginNavigation } = useDashboardNavigationFeedback();
  return (
    <button type="button" onClick={() => beginNavigation(destination)}>
      Go
    </button>
  );
}

function ThrowingConsumer() {
  useDashboardNavigationFeedback();
  return null;
}

beforeEach(() => {
  vi.mocked(usePathname).mockReturnValue("/dashboard");
  vi.mocked(useSearchParams).mockReturnValue(new URLSearchParams() as ReturnType<typeof useSearchParams>);
});

describe("DashboardNavigationFeedback", () => {
  it("throws when useDashboardNavigationFeedback is used outside the provider", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => render(<ThrowingConsumer />)).toThrow(
      "useDashboardNavigationFeedback must be used within DashboardNavigationFeedback.",
    );

    consoleError.mockRestore();
  });

  it("renders children when there is no pending navigation", () => {
    render(
      <DashboardNavigationFeedback>
        <p>Dashboard content</p>
      </DashboardNavigationFeedback>,
    );

    expect(screen.getByText("Dashboard content")).toBeInTheDocument();
    expect(screen.queryByLabelText("Loading page")).not.toBeInTheDocument();
  });

  it("keeps children visible and clickable while showing a progress bar", async () => {
    const onAgain = vi.fn();
    render(
      <DashboardNavigationFeedback>
        <p>Dashboard content</p>
        <button type="button" onClick={onAgain}>
          Again
        </button>
        <ProgrammaticNavigator destination="/dashboard/projects/proj-1" />
      </DashboardNavigationFeedback>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Go" }));

    expect(screen.getByText("Dashboard content")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading page")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Again" }));
    expect(onAgain).toHaveBeenCalled();
  });

  it("ignores soft navigations that only change query params", async () => {
    vi.mocked(usePathname).mockReturnValue(
      "/dashboard/projects/proj-1/observability/all-traces",
    );

    render(
      <DashboardNavigationFeedback>
        <p>Dashboard content</p>
        <ProgrammaticNavigator destination="/dashboard/projects/proj-1/observability/all-traces?tab=agent-graph" />
      </DashboardNavigationFeedback>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Go" }));

    expect(screen.getByText("Dashboard content")).toBeInTheDocument();
    expect(screen.queryByLabelText("Loading page")).not.toBeInTheDocument();
  });

  it("clears the pending navigation once the route changes", async () => {
    const { rerender } = render(
      <DashboardNavigationFeedback>
        <p>Dashboard content</p>
        <ProgrammaticNavigator destination="/dashboard/projects/proj-1" />
      </DashboardNavigationFeedback>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(screen.getByLabelText("Loading page")).toBeInTheDocument();

    vi.mocked(usePathname).mockReturnValue("/dashboard/projects/proj-1");
    rerender(
      <DashboardNavigationFeedback>
        <p>Dashboard content</p>
        <ProgrammaticNavigator destination="/dashboard/projects/proj-1" />
      </DashboardNavigationFeedback>,
    );

    expect(screen.getByText("Dashboard content")).toBeInTheDocument();
    expect(screen.queryByLabelText("Loading page")).not.toBeInTheDocument();
  });

  it("ignores clicks on anchors that open in a new tab", async () => {
    render(
      <DashboardNavigationFeedback>
        <a
          href="/dashboard/projects/proj-1"
          target="_blank"
          rel="noreferrer"
          onClick={(event) => event.preventDefault()}
        >
          Open project
        </a>
      </DashboardNavigationFeedback>,
    );

    await userEvent.click(screen.getByRole("link", { name: "Open project" }));

    expect(screen.queryByLabelText("Loading page")).not.toBeInTheDocument();
  });

  it("triggers navigation feedback when an internal anchor inside children is clicked", async () => {
    render(
      <DashboardNavigationFeedback>
        <a href="/dashboard/prompts" onClick={(event) => event.preventDefault()}>
          Prompt Studio
        </a>
      </DashboardNavigationFeedback>,
    );

    await userEvent.click(screen.getByRole("link", { name: "Prompt Studio" }));

    expect(screen.getByLabelText("Loading page")).toBeInTheDocument();
    expect(screen.getByText("Prompt Studio")).toBeInTheDocument();
  });
});
