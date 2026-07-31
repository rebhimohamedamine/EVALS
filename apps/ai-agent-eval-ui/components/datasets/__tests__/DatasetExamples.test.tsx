import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConversationExamplesList,
  SingleTurnExamplesTable,
} from "../DatasetExamples";
import type { ConversationExample, DatasetExample } from "@/types/evaluation";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeExample(overrides: Partial<DatasetExample> & { id: string }): DatasetExample {
  return {
    id: overrides.id,
    datasetId: overrides.datasetId ?? "ds-1",
    versionId: overrides.versionId ?? null,
    input: overrides.input ?? `Input for ${overrides.id}`,
    output: overrides.output ?? null,
    goldenOutput: overrides.goldenOutput ?? "Golden answer",
    groundTruth: overrides.groundTruth,
    context: overrides.context ?? null,
    metadata: overrides.metadata ?? {},
    createdAt: overrides.createdAt ?? "2024-01-01T00:00:00.000Z",
  };
}

function makeConversation(
  overrides: Partial<ConversationExample> & { id: string },
): ConversationExample {
  return {
    id: overrides.id,
    datasetId: overrides.datasetId ?? "ds-2",
    versionId: overrides.versionId ?? null,
    turns: overrides.turns ?? [
      { input: "Hi", groundTruth: "Hello", output: null },
    ],
    metadata: overrides.metadata ?? {},
    createdAt: overrides.createdAt ?? "2024-01-01T00:00:00.000Z",
  };
}

describe("SingleTurnExamplesTable", () => {
  it("renders the title, example count, and row data", () => {
    const example = makeExample({ id: "ex-1", input: "What is 2+2?", goldenOutput: "4" });
    render(<SingleTurnExamplesTable title="Golden examples" examples={[example]} />);

    expect(screen.getByRole("heading", { name: "Golden examples" })).toBeInTheDocument();
    expect(screen.getByText("1 example(s)")).toBeInTheDocument();
    expect(screen.getByText("What is 2+2?")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
  });

  it("renders the empty state when there are no examples", () => {
    render(<SingleTurnExamplesTable title="Golden examples" examples={[]} />);

    expect(
      screen.getByText("No examples were found for this dataset."),
    ).toBeInTheDocument();
  });

  it("only shows examples belonging to the latest dataset version", () => {
    const older = makeExample({
      id: "old",
      input: "Old input",
      metadata: { __datasetVersion: 1 },
    });
    const newer = makeExample({
      id: "new",
      input: "New input",
      metadata: { __datasetVersion: 2 },
    });

    render(
      <SingleTurnExamplesTable title="Golden examples" examples={[older, newer]} />,
    );

    expect(screen.getByText("New input")).toBeInTheDocument();
    expect(screen.queryByText("Old input")).not.toBeInTheDocument();
    expect(screen.getByText("1 example(s)")).toBeInTheDocument();
  });

  it("opens a row editor with the selected example's data and closes it", async () => {
    const example = makeExample({
      id: "ex-2",
      input: "Row input",
      goldenOutput: "Row truth",
    });
    render(<SingleTurnExamplesTable title="Golden examples" examples={[example]} />);

    await userEvent.click(screen.getByText("Row input"));

    expect(screen.getByText("Edit dataset row")).toBeInTheDocument();
    const textareas = document.querySelectorAll("textarea");
    expect(textareas[0]).toHaveValue("Row input");
    expect(textareas[2]).toHaveValue("Row truth");

    await userEvent.click(screen.getByRole("button", { name: "Close row editor" }));

    expect(screen.queryByText("Edit dataset row")).not.toBeInTheDocument();
  });

  it("saves a new version and shows a confirmation message", async () => {
    const example = makeExample({
      id: "ex-3",
      datasetId: "ds-save",
      input: "Original input",
      goldenOutput: "Original truth",
    });
    const savedExample = makeExample({
      id: "ex-3",
      datasetId: "ds-save",
      input: "Edited input",
      goldenOutput: "Original truth",
      versionId: "ds-save:v2",
    });

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ examples: [savedExample] }),
      text: async () => "",
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<SingleTurnExamplesTable title="Golden examples" examples={[example]} />);

    await userEvent.click(screen.getByText("Original input"));
    const inputTextarea = document.querySelectorAll("textarea")[0]!;
    await userEvent.clear(inputTextarea);
    await userEvent.type(inputTextarea, "Edited input");

    await userEvent.click(screen.getByRole("button", { name: "Save new version" }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, requestInit] = fetchMock.mock.calls[0]!;
    expect(url).toContain("/evaluation/datasets/ds-save/examples");
    expect(requestInit.method).toBe("POST");

    expect(await screen.findByText("Saved ds-save:v2")).toBeInTheDocument();
    expect(within(screen.getByRole("table")).getByText("Edited input")).toBeInTheDocument();
  });

  it("shows an error message when saving fails", async () => {
    const example = makeExample({ id: "ex-4", input: "Will fail" });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({}),
      text: async () => "Server exploded",
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<SingleTurnExamplesTable title="Golden examples" examples={[example]} />);

    await userEvent.click(screen.getByText("Will fail"));
    await userEvent.click(screen.getByRole("button", { name: "Save new version" }));

    expect(await screen.findByText("Server exploded")).toBeInTheDocument();
  });
});

describe("ConversationExamplesList", () => {
  it("renders the title, conversation count, and first-turn preview", () => {
    const conversation = makeConversation({
      id: "conv-1",
      turns: [
        { input: "Turn one input", groundTruth: "Turn one truth", output: null },
        { input: "Turn two input", groundTruth: "Turn two truth", output: null },
      ],
    });

    render(
      <ConversationExamplesList title="Conversation examples" examples={[conversation]} />,
    );

    expect(
      screen.getByRole("heading", { name: "Conversation examples" }),
    ).toBeInTheDocument();
    expect(screen.getByText("1 conversation example(s)")).toBeInTheDocument();
    expect(screen.getByText("Turn one input")).toBeInTheDocument();
    expect(screen.getByText("Turn one truth")).toBeInTheDocument();
    expect(screen.getByText(/2 turn\(s\)/)).toBeInTheDocument();
  });

  it("renders the empty state when there are no conversation examples", () => {
    render(<ConversationExamplesList title="Conversation examples" examples={[]} />);

    expect(
      screen.getByText("No conversation examples were found for this dataset."),
    ).toBeInTheDocument();
  });

  it("opens a row editor showing the turns JSON for the selected conversation", async () => {
    const conversation = makeConversation({
      id: "conv-2",
      turns: [{ input: "Hello there", groundTruth: "Hi", output: null }],
    });

    render(
      <ConversationExamplesList title="Conversation examples" examples={[conversation]} />,
    );

    await userEvent.click(screen.getByText("Hello there"));

    expect(screen.getByText("Edit conversation row")).toBeInTheDocument();
    const turnsTextarea = document.querySelectorAll("textarea")[0]!;
    expect(turnsTextarea.value).toContain("Hello there");
  });

  it("saves a new conversation version", async () => {
    const conversation = makeConversation({
      id: "conv-3",
      datasetId: "ds-conv",
      turns: [{ input: "Original", groundTruth: "Truth", output: null }],
    });
    const saved = makeConversation({
      id: "conv-3",
      datasetId: "ds-conv",
      versionId: "ds-conv:v2",
      turns: [{ input: "Original", groundTruth: "Truth", output: null }],
    });

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ examples: [saved] }),
      text: async () => "",
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ConversationExamplesList title="Conversation examples" examples={[conversation]} />,
    );

    await userEvent.click(screen.getByText("Original"));
    await userEvent.click(screen.getByRole("button", { name: "Save new version" }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0]!;
    expect(url).toContain("/evaluation/conversations/datasets/ds-conv/examples");
    expect(await screen.findByText("Saved ds-conv:v2")).toBeInTheDocument();
  });
});
