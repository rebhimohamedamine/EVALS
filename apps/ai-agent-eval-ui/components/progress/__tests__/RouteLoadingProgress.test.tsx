import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RouteLoadingProgress } from "../RouteLoadingProgress";
import { useProgressJobs } from "../ProgressJobsProvider";

vi.mock("../ProgressJobsProvider", () => ({
  useProgressJobs: vi.fn(),
}));

describe("RouteLoadingProgress", () => {
  it("starts a dedupable operation on mount and finishes it on unmount", () => {
    const startOperation = vi.fn(() => "operation-1");
    const finishOperation = vi.fn();
    vi.mocked(useProgressJobs).mockReturnValue({ startOperation, finishOperation } as unknown as ReturnType<
      typeof useProgressJobs
    >);

    const { unmount } = render(<RouteLoadingProgress title="Loading logs" label="Logs" />);

    expect(startOperation).toHaveBeenCalledWith({
      title: "Loading logs",
      label: "Logs",
      dedupeKey: "route:loading logs:logs",
    });
    expect(finishOperation).not.toHaveBeenCalled();

    unmount();

    expect(finishOperation).toHaveBeenCalledWith("operation-1");
  });

  it("renders the list-variant skeleton when variant is 'list'", () => {
    vi.mocked(useProgressJobs).mockReturnValue({
      startOperation: vi.fn(() => "operation-1"),
      finishOperation: vi.fn(),
    } as unknown as ReturnType<typeof useProgressJobs>);

    const { container } = render(
      <RouteLoadingProgress title="Loading prompts" label="Prompts" variant="list" />,
    );

    expect(container.querySelector(".divide-y")).toBeInTheDocument();
  });
});
