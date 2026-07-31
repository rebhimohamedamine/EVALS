import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ObservabilityTable } from "../ObservabilityTable";
import { ObservabilityStream } from "@/types/observability";

const { pushMock, beginNavigationMock } = vi.hoisted(() => ({
  pushMock: vi.fn(),
  beginNavigationMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

vi.mock("@/components/progress/DashboardNavigationFeedback", () => ({
  useDashboardNavigationFeedback: () => ({
    beginNavigation: beginNavigationMock,
    pendingPathname: null,
  }),
}));

const rows: ObservabilityStream[] = [
  {
    id: "qa-chats",
    name: "Q&A Chats",
    source: "Web Chat",
    lastActivity: "2m ago",
    traceCount: 12884,
  },
  {
    id: "support-triage",
    name: "Support Triage",
    source: "Zendesk Worker",
    lastActivity: "14m ago",
    traceCount: 3962,
  },
];

describe("ObservabilityTable", () => {
  beforeEach(() => {
    pushMock.mockClear();
    beginNavigationMock.mockClear();
  });

  it("renders column headers and formatted rows", () => {
    render(<ObservabilityTable rows={rows} />);

    expect(screen.getByText("Name")).toBeInTheDocument();
    expect(screen.getByText("Source")).toBeInTheDocument();
    expect(screen.getByText("Last activity")).toBeInTheDocument();
    expect(screen.getByText("Trace count")).toBeInTheDocument();

    expect(screen.getByText("Q&A Chats")).toBeInTheDocument();
    expect(screen.getByText("Web Chat")).toBeInTheDocument();
    expect(screen.getByText("12,884")).toBeInTheDocument();
    expect(screen.getByText("3,962")).toBeInTheDocument();
  });

  it("renders no rows when the list is empty", () => {
    render(<ObservabilityTable rows={[]} />);

    expect(screen.getByText("Name")).toBeInTheDocument();
    expect(screen.queryByText("Q&A Chats")).not.toBeInTheDocument();
  });

  it("navigates to the stream detail page when a row is clicked and projectId is set", async () => {
    render(<ObservabilityTable rows={rows} projectId="my-first-project" />);

    await userEvent.click(screen.getByText("Q&A Chats"));

    expect(beginNavigationMock).toHaveBeenCalledWith(
      "/dashboard/projects/my-first-project/observability/qa-chats",
    );
    expect(pushMock).toHaveBeenCalledWith(
      "/dashboard/projects/my-first-project/observability/qa-chats",
    );
  });

  it("does not navigate when projectId is not provided", async () => {
    render(<ObservabilityTable rows={rows} />);

    await userEvent.click(screen.getByText("Q&A Chats"));

    expect(beginNavigationMock).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("renders a loading skeleton instead of the table", () => {
    const { container } = render(<ObservabilityTable rows={rows} loading />);

    expect(screen.queryByText("Q&A Chats")).not.toBeInTheDocument();
    expect(container.querySelector(".animate-pulse")).toBeInTheDocument();
  });
});
