import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CreateDatasetModal } from "../CreateDatasetModal";

const {
  createEvalDatasetMock,
  uploadDatasetExamplesInBatchesMock,
  createConversationDatasetMock,
  uploadConversationExamplesInBatchesMock,
} = vi.hoisted(() => ({
  createEvalDatasetMock: vi.fn(),
  uploadDatasetExamplesInBatchesMock: vi.fn(),
  createConversationDatasetMock: vi.fn(),
  uploadConversationExamplesInBatchesMock: vi.fn(),
}));

vi.mock("@/lib/api/evaluation", () => ({
  createEvalDataset: createEvalDatasetMock,
  createConversationDataset: createConversationDatasetMock,
}));

vi.mock("@/lib/dataset-example-upload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/dataset-example-upload")>();
  return {
    ...actual,
    uploadDatasetExamplesInBatches: uploadDatasetExamplesInBatchesMock,
  };
});

vi.mock("@/lib/conversation-example-upload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/conversation-example-upload")>();
  return {
    ...actual,
    uploadConversationExamplesInBatches: uploadConversationExamplesInBatchesMock,
  };
});

function makeCsvFile(content: string, name = "cases.csv") {
  const file = new File([content], name, { type: "text/csv" });
  Object.defineProperty(file, "text", {
    value: async () => content,
  });
  return file;
}

describe("CreateDatasetModal", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("creates an empty single-turn dataset", async () => {
    createEvalDatasetMock.mockResolvedValue({
      id: "ds-1",
      name: "My dataset",
      projectId: "proj-1",
      description: "",
      sourceType: "manual",
      sourceMetadata: {},
      currentVersionId: null,
      createdAt: "2024-01-01T00:00:00.000Z",
      updatedAt: "2024-01-01T00:00:00.000Z",
    });

    const onCreated = vi.fn();
    const onClose = vi.fn();

    render(
      <CreateDatasetModal
        open
        projectId="proj-1"
        datasetKind="single-turn"
        onClose={onClose}
        onCreated={onCreated}
      />,
    );

    await userEvent.type(screen.getByTestId("create-dataset-name"), "My dataset");
    await userEvent.click(screen.getByTestId("create-dataset-submit"));

    await waitFor(() => {
      expect(createEvalDatasetMock).toHaveBeenCalledWith({
        projectId: "proj-1",
        name: "My dataset",
        description: "",
        sourceType: "manual",
      });
    });

    expect(uploadDatasetExamplesInBatchesMock).not.toHaveBeenCalled();
    expect(onCreated).toHaveBeenCalledWith({
      id: "ds-1",
      name: "My dataset",
      kind: "single-turn",
      rowCount: 0,
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("uploads mapped CSV rows in batches", async () => {
    const csvContent = "question,answer\nWhat is 2+2?,4";
    const csv = makeCsvFile(csvContent);

    createEvalDatasetMock.mockResolvedValue({
      id: "ds-2",
      name: "CSV dataset",
      projectId: "proj-1",
      description: "",
      sourceType: "manual",
      sourceMetadata: {},
      currentVersionId: null,
      createdAt: "2024-01-01T00:00:00.000Z",
      updatedAt: "2024-01-01T00:00:00.000Z",
    });
    uploadDatasetExamplesInBatchesMock.mockResolvedValue({ count: 1 });

    const onCreated = vi.fn();

    render(
      <CreateDatasetModal
        open
        projectId="proj-1"
        datasetKind="single-turn"
        onClose={vi.fn()}
        onCreated={onCreated}
      />,
    );

    await userEvent.type(screen.getByTestId("create-dataset-name"), "CSV dataset");
    await userEvent.upload(screen.getByTestId("create-dataset-csv-input"), csv);

    await waitFor(() => {
      expect(screen.getByTestId("csv-column-mapper")).toBeInTheDocument();
    });

    await userEvent.selectOptions(screen.getByTestId("csv-map-select-input"), "0");
    await userEvent.selectOptions(screen.getByTestId("csv-map-select-goldenOutput"), "1");
    await userEvent.click(screen.getByTestId("create-dataset-submit"));

    await waitFor(() => {
      expect(uploadDatasetExamplesInBatchesMock).toHaveBeenCalledWith(
        "ds-2",
        expect.arrayContaining([
          expect.objectContaining({
            input: "What is 2+2?",
            goldenOutput: "4",
            versionId: "ds-2:v1",
          }),
        ]),
        expect.objectContaining({
          onProgress: expect.any(Function),
        }),
      );
    });

    expect(onCreated).toHaveBeenCalledWith({
      id: "ds-2",
      name: "CSV dataset",
      kind: "single-turn",
      rowCount: 1,
    });
  });

  it("keeps submit disabled until required CSV columns are mapped", async () => {
    const csv = makeCsvFile("question,answer\nWhat is 2+2?,4");

    render(
      <CreateDatasetModal
        open
        projectId="proj-1"
        datasetKind="single-turn"
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    );

    await userEvent.type(screen.getByTestId("create-dataset-name"), "CSV dataset");
    await userEvent.upload(screen.getByTestId("create-dataset-csv-input"), csv);

    await waitFor(() => {
      expect(screen.getByTestId("csv-column-mapper")).toBeInTheDocument();
    });

    expect(screen.getByTestId("create-dataset-submit")).toBeDisabled();
  });

  it("creates an empty multi-turn dataset", async () => {
    createConversationDatasetMock.mockResolvedValue({
      id: "conv-1",
      name: "Flows",
      projectId: "proj-1",
      description: "",
      sourceType: "manual",
      sourceMetadata: {},
      createdAt: "2024-01-01T00:00:00.000Z",
      updatedAt: "2024-01-01T00:00:00.000Z",
    });

    const onCreated = vi.fn();

    render(
      <CreateDatasetModal
        open
        projectId="proj-1"
        datasetKind="multi-turn"
        onClose={vi.fn()}
        onCreated={onCreated}
      />,
    );

    await userEvent.type(screen.getByTestId("create-dataset-name"), "Flows");
    await userEvent.click(screen.getByTestId("create-dataset-submit"));

    await waitFor(() => {
      expect(createConversationDatasetMock).toHaveBeenCalledWith({
        projectId: "proj-1",
        name: "Flows",
        description: "",
        sourceType: "manual",
      });
    });

    expect(onCreated).toHaveBeenCalledWith({
      id: "conv-1",
      name: "Flows",
      kind: "multi-turn",
      rowCount: 0,
    });
  });

  it("uploads grouped multi-turn CSV conversations in batches", async () => {
    const csvContent =
      "#,Turn,User Message,Golden Response\n1,1,Hi,Hello\n1,2,Bye,Goodbye";
    const csv = makeCsvFile(csvContent);

    createConversationDatasetMock.mockResolvedValue({
      id: "conv-2",
      name: "Flows CSV",
      projectId: "proj-1",
      description: "",
      sourceType: "manual",
      sourceMetadata: {},
      createdAt: "2024-01-01T00:00:00.000Z",
      updatedAt: "2024-01-01T00:00:00.000Z",
    });
    uploadConversationExamplesInBatchesMock.mockResolvedValue({ count: 1 });

    const onCreated = vi.fn();

    render(
      <CreateDatasetModal
        open
        projectId="proj-1"
        datasetKind="multi-turn"
        onClose={vi.fn()}
        onCreated={onCreated}
      />,
    );

    await userEvent.type(screen.getByTestId("create-dataset-name"), "Flows CSV");
    await userEvent.upload(screen.getByTestId("create-dataset-csv-input"), csv);

    await waitFor(() => {
      expect(screen.getByTestId("conversation-csv-column-mapper")).toBeInTheDocument();
    });

    expect(screen.getByTestId("conversation-csv-summary")).toHaveTextContent(
      "1 conversation(s) · 2 turn(s)",
    );

    await userEvent.click(screen.getByTestId("create-dataset-submit"));

    await waitFor(() => {
      expect(uploadConversationExamplesInBatchesMock).toHaveBeenCalledWith(
        "conv-2",
        expect.arrayContaining([
          expect.objectContaining({
            versionId: "conv-2:v1",
            turns: [
              { input: "Hi", groundTruth: "Hello" },
              { input: "Bye", groundTruth: "Goodbye" },
            ],
          }),
        ]),
        expect.objectContaining({
          onProgress: expect.any(Function),
        }),
      );
    });

    expect(onCreated).toHaveBeenCalledWith({
      id: "conv-2",
      name: "Flows CSV",
      kind: "multi-turn",
      rowCount: 1,
    });
  });
});
