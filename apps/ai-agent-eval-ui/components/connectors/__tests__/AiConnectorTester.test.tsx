import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiConnectorTester } from "../AiConnectorTester";
import type { EvalConnector, TestEvalConnectorResult } from "@/types/nocode-pipeline";

const {
  createEvalConnectorMock,
  fetchEvalConnectorsMock,
  testEvalConnectorMock,
  updateEvalConnectorMock,
} = vi.hoisted(() => ({
  createEvalConnectorMock: vi.fn(),
  fetchEvalConnectorsMock: vi.fn(),
  testEvalConnectorMock: vi.fn(),
  updateEvalConnectorMock: vi.fn(),
}));

vi.mock("@/lib/api/evaluation", () => ({
  createEvalConnector: createEvalConnectorMock,
  fetchEvalConnectors: fetchEvalConnectorsMock,
  testEvalConnector: testEvalConnectorMock,
  updateEvalConnector: updateEvalConnectorMock,
}));

const connector: EvalConnector = {
  id: "conn-1",
  projectId: "proj-1",
  name: "Support Agent",
  type: "http",
  config: {
    url: "https://api.example.com/chat",
    method: "POST",
    headers: {},
    payloadTemplate: { question: "{{input.question}}" },
    responsePath: null,
    timeoutMs: 30_000,
    retries: 0,
  },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("AiConnectorTester", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the connector list and selects the first connector by default", () => {
    render(<AiConnectorTester initialConnectors={[connector]} />);

    expect(screen.getAllByText("Support Agent").length).toBeGreaterThan(0);
    expect(screen.getByDisplayValue("https://api.example.com/chat")).toBeInTheDocument();
  });

  it("renders an empty new-connector form when there are no connectors", () => {
    render(<AiConnectorTester initialConnectors={[]} />);

    expect(screen.getAllByText("New connector").length).toBeGreaterThan(0);
    expect(screen.getByPlaceholderText("https://")).toHaveValue("");
  });

  it("resets the form when clicking New connector", async () => {
    render(<AiConnectorTester initialConnectors={[connector]} />);

    await userEvent.click(screen.getByRole("button", { name: "New connector" }));

    expect(screen.getByPlaceholderText("https://")).toHaveValue("");
    expect(screen.getAllByText("New connector").length).toBeGreaterThan(0);
  });

  it("switches to the headers tab and adds a header row", async () => {
    render(<AiConnectorTester initialConnectors={[connector]} />);

    await userEvent.click(screen.getByRole("button", { name: "Headers" }));

    expect(screen.getByText("No custom headers added yet")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "+ Add header" }));

    expect(screen.getByPlaceholderText("Key")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Value")).toBeInTheDocument();
    expect(screen.queryByText("No custom headers added yet")).not.toBeInTheDocument();
  });

  it("pings the selected connector and displays a successful result", async () => {
    const result: TestEvalConnectorResult = {
      output: "The answer is 42.",
      latencyMs: 120,
      request: { url: connector.config.url, method: "POST", headers: {}, body: {} },
      response: { status: 200, ok: true, body: { answer: "The answer is 42." } },
    };
    testEvalConnectorMock.mockResolvedValue(result);

    render(<AiConnectorTester initialConnectors={[connector]} />);

    await userEvent.click(screen.getByRole("button", { name: /Ping/ }));

    await waitFor(() => {
      expect(testEvalConnectorMock).toHaveBeenCalledWith(
        "conn-1",
        expect.objectContaining({ input: { question: "Show the first 5 rows from the connected datasource." } }),
      );
    });
    await waitFor(() => {
      expect(screen.getByText("200 OK")).toBeInTheDocument();
    });
  });

  it("shows an error result when pinging the connector fails", async () => {
    testEvalConnectorMock.mockRejectedValue(new Error("Connector unreachable"));

    render(<AiConnectorTester initialConnectors={[connector]} />);

    await userEvent.click(screen.getByRole("button", { name: /Ping/ }));

    await waitFor(() => {
      expect(screen.getByText("500 Error")).toBeInTheDocument();
    });
    expect(screen.getByText("Connector unreachable")).toBeInTheDocument();
  });

  it("creates a new connector and adds it to the sidebar list", async () => {
    const created: EvalConnector = {
      ...connector,
      id: "conn-2",
      name: "New Weather Agent",
      config: { ...connector.config, url: "https://api.example.com/weather" },
    };
    createEvalConnectorMock.mockResolvedValue(created);

    render(<AiConnectorTester initialConnectors={[]} />);

    await userEvent.click(screen.getByRole("button", { name: "General" }));
    await userEvent.type(screen.getByLabelText("Connector name"), "New Weather Agent");
    await userEvent.type(screen.getByPlaceholderText("https://"), "https://api.example.com/weather");

    // The primary Save button lives in the URL bar; TabActions renders a second
    // "Save" button inside the active tab, so the query must not assume uniqueness.
    await userEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);

    await waitFor(() => {
      expect(createEvalConnectorMock).toHaveBeenCalledWith(
        expect.objectContaining({ name: "New Weather Agent" }),
      );
    });
    await waitFor(() => {
      expect(screen.getAllByText("New Weather Agent").length).toBeGreaterThan(0);
    });
  });

  it("shows a validation error when saving without a name or URL", async () => {
    render(<AiConnectorTester initialConnectors={[]} />);

    await userEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);

    expect(createEvalConnectorMock).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByText("500 Error")).toBeInTheDocument();
    });
  });

  it("refreshes the connector list from the API", async () => {
    fetchEvalConnectorsMock.mockResolvedValue([connector]);

    render(<AiConnectorTester initialConnectors={[]} />);

    await userEvent.click(screen.getByRole("button", { name: "Refresh connectors" }));

    await waitFor(() => {
      expect(fetchEvalConnectorsMock).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.getAllByText("Support Agent").length).toBeGreaterThan(0);
    });
  });
});
