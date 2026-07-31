import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AnnotationQueuesPanel } from "../AnnotationQueuesPanel";
import type { AnnotationQueue } from "@/lib/api/annotation-queues";

const { fetchAnnotationQueuesMock, createAnnotationQueueMock } = vi.hoisted(() => ({
  fetchAnnotationQueuesMock: vi.fn(),
  createAnnotationQueueMock: vi.fn(),
}));

vi.mock("@/lib/api/annotation-queues", () => ({
  fetchAnnotationQueues: fetchAnnotationQueuesMock,
  createAnnotationQueue: createAnnotationQueueMock,
}));

const sampleQueue: AnnotationQueue = {
  id: "queue-1",
  projectId: "project-1",
  name: "Needs review",
  items: [
    { traceId: "trace-1", status: "pending", assignedAt: "2024-01-01T00:00:00.000Z" },
    { traceId: "trace-2", status: "reviewed", assignedAt: "2024-01-01T00:00:00.000Z" },
    { traceId: "trace-3", status: "reviewed", assignedAt: "2024-01-01T00:00:00.000Z" },
  ],
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-02T00:00:00.000Z",
};

beforeEach(() => {
  fetchAnnotationQueuesMock.mockReset();
  createAnnotationQueueMock.mockReset();
});

describe("AnnotationQueuesPanel", () => {
  it("shows a loading state before the queues resolve", async () => {
    let resolveFetch: (queues: AnnotationQueue[]) => void = () => {};
    fetchAnnotationQueuesMock.mockReturnValue(
      new Promise((resolve) => {
        resolveFetch = resolve;
      }),
    );

    render(<AnnotationQueuesPanel projectId="project-1" />);
    expect(screen.getByText("Loading queues…")).toBeInTheDocument();

    resolveFetch([]);
    await waitFor(() => expect(screen.queryByText("Loading queues…")).not.toBeInTheDocument());
  });

  it("fetches queues for the given project and renders them", async () => {
    fetchAnnotationQueuesMock.mockResolvedValue([sampleQueue]);

    render(<AnnotationQueuesPanel projectId="project-1" />);

    expect(fetchAnnotationQueuesMock).toHaveBeenCalledWith("project-1");
    expect(await screen.findByText("Needs review")).toBeInTheDocument();
    expect(screen.getByText("1 pending · 2 reviewed")).toBeInTheDocument();
  });

  it("shows an empty state when there are no queues", async () => {
    fetchAnnotationQueuesMock.mockResolvedValue([]);

    render(<AnnotationQueuesPanel projectId="project-1" />);

    expect(await screen.findByText("No review queues yet.")).toBeInTheDocument();
  });

  it("shows an error message when loading queues fails", async () => {
    fetchAnnotationQueuesMock.mockRejectedValue(new Error("network down"));

    render(<AnnotationQueuesPanel projectId="project-1" />);

    expect(await screen.findByText("network down")).toBeInTheDocument();
  });

  it("does not create a queue when the name is blank", async () => {
    fetchAnnotationQueuesMock.mockResolvedValue([]);
    render(<AnnotationQueuesPanel projectId="project-1" />);
    await screen.findByText("No review queues yet.");

    await userEvent.click(screen.getByRole("button", { name: "Create queue" }));

    expect(createAnnotationQueueMock).not.toHaveBeenCalled();
  });

  it("creates a queue and prepends it to the list", async () => {
    fetchAnnotationQueuesMock.mockResolvedValue([sampleQueue]);
    const newQueue: AnnotationQueue = {
      id: "queue-2",
      projectId: "project-1",
      name: "Escalations",
      items: [],
      createdAt: "2024-02-01T00:00:00.000Z",
      updatedAt: "2024-02-01T00:00:00.000Z",
    };
    createAnnotationQueueMock.mockResolvedValue(newQueue);

    render(<AnnotationQueuesPanel projectId="project-1" />);
    await screen.findByText("Needs review");

    await userEvent.type(screen.getByPlaceholderText("Queue name"), "Escalations");
    await userEvent.click(screen.getByRole("button", { name: "Create queue" }));

    expect(createAnnotationQueueMock).toHaveBeenCalledWith({
      projectId: "project-1",
      name: "Escalations",
    });
    expect(await screen.findByText("Escalations")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Queue name")).toHaveValue("");
  });

  it("shows an error message when creating a queue fails", async () => {
    fetchAnnotationQueuesMock.mockResolvedValue([]);
    createAnnotationQueueMock.mockRejectedValue(new Error("could not create queue"));

    render(<AnnotationQueuesPanel projectId="project-1" />);
    await screen.findByText("No review queues yet.");

    await userEvent.type(screen.getByPlaceholderText("Queue name"), "Escalations");
    await userEvent.click(screen.getByRole("button", { name: "Create queue" }));

    expect(await screen.findByText("could not create queue")).toBeInTheDocument();
  });
});
