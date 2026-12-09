import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ProgressJobsProvider,
  useProgressJobs,
  type ProgressBatch,
} from "../ProgressJobsProvider";

const STORAGE_KEY = "evals-progress-jobs";

function Consumer({ retry }: { retry?: () => void }) {
  const { enqueueJobs, setJobStatus, startOperation, finishOperation } = useProgressJobs();
  const [batch, setBatch] = useState<ProgressBatch | null>(null);
  const [opId, setOpId] = useState<string | null>(null);

  return (
    <div>
      <button
        onClick={() =>
          setBatch(
            enqueueJobs({
              jobs: [{ entityId: "job-1", metrics: ["accuracy"], displayLabel: "Job One" }],
              retry,
            }),
          )
        }
      >
        Enqueue
      </button>
      <button onClick={() => batch && setJobStatus(batch.jobIds["job-1"], "done")}>
        Finish job
      </button>
      <button
        onClick={() => batch && setJobStatus(batch.jobIds["job-1"], "error", { error: "boom" })}
      >
        Fail job
      </button>
      <button
        onClick={() =>
          setOpId(
            startOperation({ title: "Loading widgets", label: "Widgets", dedupeKey: "widgets" }),
          )
        }
      >
        Start op
      </button>
      <button onClick={() => opId && finishOperation(opId)}>Finish op</button>
    </div>
  );
}

function ThrowingConsumer() {
  useProgressJobs();
  return null;
}

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ProgressJobsProvider", () => {
  it("throws when useProgressJobs is used outside the provider", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => render(<ThrowingConsumer />)).toThrow(
      "useProgressJobs must be used within ProgressJobsProvider.",
    );

    consoleError.mockRestore();
  });

  it("renders children without a progress panel when there are no jobs", () => {
    render(
      <ProgressJobsProvider>
        <Consumer />
      </ProgressJobsProvider>,
    );

    expect(screen.getByText("Enqueue")).toBeInTheDocument();
    expect(screen.queryByText("Computing metrics")).not.toBeInTheDocument();
  });

  it("shows the panel with the active title and job label after enqueuing a job", async () => {
    render(
      <ProgressJobsProvider>
        <Consumer />
      </ProgressJobsProvider>,
    );

    await userEvent.click(screen.getByText("Enqueue"));

    expect(screen.getByText("Computing metrics")).toBeInTheDocument();
    expect(screen.getByText("Job One")).toBeInTheDocument();
  });

  it("flips the title and completion count once the only job finishes successfully", async () => {
    render(
      <ProgressJobsProvider>
        <Consumer />
      </ProgressJobsProvider>,
    );

    await userEvent.click(screen.getByText("Enqueue"));
    await userEvent.click(screen.getByText("Finish job"));

    expect(screen.getByText("Metrics computed")).toBeInTheDocument();
    expect(screen.getByText("1 of 1 completed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close progress panel" })).toBeInTheDocument();
  });

  it("shows the error title and calls the retry callback when Retry failed is clicked", async () => {
    const retry = vi.fn();
    render(
      <ProgressJobsProvider>
        <Consumer retry={retry} />
      </ProgressJobsProvider>,
    );

    await userEvent.click(screen.getByText("Enqueue"));
    await userEvent.click(screen.getByText("Fail job"));

    expect(screen.getByText("Completed with errors")).toBeInTheDocument();
    const retryButton = screen.getByRole("button", { name: "Retry failed" });
    expect(retryButton).toBeEnabled();

    await userEvent.click(retryButton);

    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Completed with errors")).not.toBeInTheDocument();
  });

  it("cancels active jobs, marking them as errored with retry disabled when no retry callback exists", async () => {
    render(
      <ProgressJobsProvider>
        <Consumer />
      </ProgressJobsProvider>,
    );

    await userEvent.click(screen.getByText("Enqueue"));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByText("Completed with errors")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry failed" })).toBeDisabled();
  });

  it("collapses the panel and shows a compact completion fraction when the header is clicked", async () => {
    render(
      <ProgressJobsProvider>
        <Consumer />
      </ProgressJobsProvider>,
    );

    await userEvent.click(screen.getByText("Enqueue"));
    await userEvent.click(screen.getByText("Computing metrics"));

    expect(screen.getByText("0/1")).toBeInTheDocument();
  });

  it("removes the panel after the closing animation once dismissed", () => {
    vi.useFakeTimers();
    render(
      <ProgressJobsProvider>
        <Consumer />
      </ProgressJobsProvider>,
    );

    fireEvent.click(screen.getByText("Enqueue"));
    fireEvent.click(screen.getByText("Finish job"));
    fireEvent.click(screen.getByRole("button", { name: "Close progress panel" }));

    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(screen.queryByText("Metrics computed")).not.toBeInTheDocument();
  });

  it("auto-dismisses 4 seconds after all jobs succeed without user interaction", () => {
    vi.useFakeTimers();
    render(
      <ProgressJobsProvider>
        <Consumer />
      </ProgressJobsProvider>,
    );

    fireEvent.click(screen.getByText("Enqueue"));
    fireEvent.click(screen.getByText("Finish job"));
    expect(screen.getByText("Metrics computed")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(screen.queryByText("Metrics computed")).not.toBeInTheDocument();
  });

  it("persists the job list to sessionStorage after enqueuing", () => {
    vi.useFakeTimers();
    render(
      <ProgressJobsProvider>
        <Consumer />
      </ProgressJobsProvider>,
    );

    fireEvent.click(screen.getByText("Enqueue"));

    // Persistence is debounced by 400ms (see ProgressJobsProvider.tsx).
    act(() => {
      vi.advanceTimersByTime(400);
    });

    const stored = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(stored.jobs).toHaveLength(1);
    expect(stored.jobs[0].entityId).toBe("job-1");
  });

  it("marks jobs left running or waiting in sessionStorage as interrupted on mount", () => {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        jobs: [
          {
            id: "batch-1:job-1",
            batchId: "batch-1",
            entityId: "job-1",
            metrics: [],
            displayLabel: "Persisted Job",
            status: "running",
            startedAt: Date.now() - 1000,
            activeTitle: "Computing metrics",
            successTitle: "Metrics computed",
            errorTitle: "Completed with errors",
          },
        ],
      }),
    );

    render(
      <ProgressJobsProvider>
        <Consumer />
      </ProgressJobsProvider>,
    );

    expect(screen.getByText("Completed with errors")).toBeInTheDocument();
    expect(screen.getByText("Persisted Job")).toBeInTheDocument();
  });

  it("dedupes concurrent startOperation calls and only completes after every matching finishOperation resolves", () => {
    vi.useFakeTimers();
    render(
      <ProgressJobsProvider>
        <Consumer />
      </ProgressJobsProvider>,
    );

    fireEvent.click(screen.getByText("Start op"));
    fireEvent.click(screen.getByText("Start op"));
    expect(screen.getAllByText("Widgets")).toHaveLength(1);

    fireEvent.click(screen.getByText("Finish op"));
    expect(screen.getByText("Loading widgets")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Finish op"));
    act(() => {
      vi.advanceTimersByTime(50);
    });

    expect(screen.getByText("Loaded widgets")).toBeInTheDocument();
  });
});
