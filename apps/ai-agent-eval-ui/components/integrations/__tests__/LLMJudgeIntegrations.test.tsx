import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LLMJudgeIntegrations } from "../LLMJudgeIntegrations";
import type { LLMJudgeIntegration } from "@/lib/api/evaluation";

const {
  deleteLLMJudgeIntegrationMock,
  fetchLLMJudgeIntegrationsMock,
  fetchLLMJudgeModelsMock,
  saveLLMJudgeIntegrationMock,
  setDefaultLLMJudgeIntegrationMock,
  testLLMJudgeIntegrationMock,
} = vi.hoisted(() => ({
  deleteLLMJudgeIntegrationMock: vi.fn(),
  fetchLLMJudgeIntegrationsMock: vi.fn(),
  fetchLLMJudgeModelsMock: vi.fn(),
  saveLLMJudgeIntegrationMock: vi.fn(),
  setDefaultLLMJudgeIntegrationMock: vi.fn(),
  testLLMJudgeIntegrationMock: vi.fn(),
}));

vi.mock("@/lib/api/evaluation", () => ({
  deleteLLMJudgeIntegration: deleteLLMJudgeIntegrationMock,
  fetchLLMJudgeIntegrations: fetchLLMJudgeIntegrationsMock,
  fetchLLMJudgeModels: fetchLLMJudgeModelsMock,
  saveLLMJudgeIntegration: saveLLMJudgeIntegrationMock,
  setDefaultLLMJudgeIntegration: setDefaultLLMJudgeIntegrationMock,
  testLLMJudgeIntegration: testLLMJudgeIntegrationMock,
}));

const integration: LLMJudgeIntegration = {
  id: "int-1",
  projectId: "proj-1",
  name: "Prod Judge",
  provider: "openai",
  config: {
    model: "gpt-4o-mini",
    endpoint: undefined,
    headers: {},
  },
  enabled: true,
  isDefault: true,
  hasApiKey: true,
  hasServiceAccount: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("LLMJudgeIntegrations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the provider catalog grouped by category", () => {
    render(<LLMJudgeIntegrations projectId="proj-1" initialIntegrations={[]} />);

    expect(screen.getByText("Model providers")).toBeInTheDocument();
    expect(screen.getByText("Cloud providers")).toBeInTheDocument();
    expect(screen.getByText("Custom")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OpenAI" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /\+ Custom endpoint/ })).toBeInTheDocument();
  });

  it("shows an empty message when there are no saved connections", () => {
    render(<LLMJudgeIntegrations projectId="proj-1" initialIntegrations={[]} />);

    expect(screen.getByText("No saved connections")).toBeInTheDocument();
    expect(screen.queryByText("New connection")).not.toBeInTheDocument();
  });

  it("opens a new connection form when clicking + New", async () => {
    render(<LLMJudgeIntegrations projectId="proj-1" initialIntegrations={[]} />);

    await userEvent.click(screen.getByRole("button", { name: "+ New" }));

    expect(screen.getByText("New connection")).toBeInTheDocument();
  });

  it("renders the saved connection row with provider and model", () => {
    render(<LLMJudgeIntegrations projectId="proj-1" initialIntegrations={[integration]} />);

    expect(screen.getByText("Prod Judge")).toBeInTheDocument();
    expect(screen.getByText(/OpenAI · gpt-4o-mini/)).toBeInTheDocument();
    expect(screen.getByText("Default")).toBeInTheDocument();
    expect(screen.getByText(`Editing: ${integration.name}`)).toBeInTheDocument();
  });

  it("tests the selected connection and shows a success message", async () => {
    testLLMJudgeIntegrationMock.mockResolvedValue({ ok: true, model: "gpt-4o-mini" });
    render(<LLMJudgeIntegrations projectId="proj-1" initialIntegrations={[integration]} />);

    await userEvent.click(screen.getByRole("button", { name: /Test connection/ }));

    expect(testLLMJudgeIntegrationMock).toHaveBeenCalledWith("int-1");
    await waitFor(() => {
      expect(screen.getByText("Connection valid · gpt-4o-mini")).toBeInTheDocument();
    });
  });

  it("shows an error message when testing the connection fails", async () => {
    testLLMJudgeIntegrationMock.mockRejectedValue(new Error("Authentication rejected"));
    render(<LLMJudgeIntegrations projectId="proj-1" initialIntegrations={[integration]} />);

    await userEvent.click(screen.getByRole("button", { name: /Test connection/ }));

    await waitFor(() => {
      expect(screen.getByText("Authentication rejected")).toBeInTheDocument();
    });
  });

  it("saves the connection and refreshes the list", async () => {
    const saved = { ...integration, name: "Prod Judge Updated" };
    saveLLMJudgeIntegrationMock.mockResolvedValue(saved);
    fetchLLMJudgeIntegrationsMock.mockResolvedValue([saved]);
    const onIntegrationsChange = vi.fn();

    render(
      <LLMJudgeIntegrations
        projectId="proj-1"
        initialIntegrations={[integration]}
        onIntegrationsChange={onIntegrationsChange}
      />,
    );

    const nameInput = screen.getByPlaceholderText("e.g. production-judge");
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, "Prod Judge Updated");
    await userEvent.click(screen.getByRole("button", { name: /^Save$/ }));

    await waitFor(() => {
      expect(saveLLMJudgeIntegrationMock).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: "proj-1", name: "Prod Judge Updated" }),
        "int-1",
      );
    });
    await waitFor(() => {
      expect(screen.getByText("Connection saved.")).toBeInTheDocument();
    });
    expect(fetchLLMJudgeIntegrationsMock).toHaveBeenCalledWith("proj-1");
    expect(onIntegrationsChange).toHaveBeenCalledWith([saved]);
  });

  it("shows an error message when saving fails", async () => {
    saveLLMJudgeIntegrationMock.mockRejectedValue(new Error("Model or deployment name is required."));
    render(<LLMJudgeIntegrations projectId="proj-1" initialIntegrations={[integration]} />);

    await userEvent.click(screen.getByRole("button", { name: /^Save$/ }));

    await waitFor(() => {
      expect(screen.getByText("Model or deployment name is required.")).toBeInTheDocument();
    });
  });

  it("deletes the selected connection and shows the empty state again", async () => {
    deleteLLMJudgeIntegrationMock.mockResolvedValue({ deleted: true });
    fetchLLMJudgeIntegrationsMock.mockResolvedValue([]);

    render(<LLMJudgeIntegrations projectId="proj-1" initialIntegrations={[integration]} />);

    await userEvent.click(screen.getByRole("button", { name: /Delete/ }));

    await waitFor(() => {
      expect(deleteLLMJudgeIntegrationMock).toHaveBeenCalledWith("int-1");
    });
    await waitFor(() => {
      expect(screen.getByText("No saved connections")).toBeInTheDocument();
    });
  });

  it("disables the save button while the connection name is empty", async () => {
    render(<LLMJudgeIntegrations projectId="proj-1" initialIntegrations={[]} />);

    await userEvent.click(screen.getByRole("button", { name: "+ New" }));

    expect(screen.getByRole("button", { name: /^Save$/ })).toBeDisabled();
  });
});
