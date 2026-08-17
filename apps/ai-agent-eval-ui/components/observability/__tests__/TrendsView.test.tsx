import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { TrendsView } from "../TrendsView";
import type { ObservabilityTrace } from "@/types/observability";

function makeTrace(overrides: Partial<ObservabilityTrace> = {}): ObservabilityTrace {
  return {
    traceId: "t-1",
    streamId: "s-1",
    sessionId: "sess-1",
    createdAt: new Date().toISOString(),
    input: { role: "user", prompt: "hello", context: "" },
    output: "world",
    agentDecision: true,
    toolErrorRate: 0,
    toolSelectionQuality: true,
    spanCount: 2,
    durationMs: 1200,
    model: "gpt-4o",
    status: "ok",
    totalTokens: 40,
    toolCalls: ["search"],
    ...overrides,
  };
}

describe("TrendsView", () => {
  const props = {
    traces: [makeTrace()],
    traceDetailsByTraceId: {},
    detailMetricsByTraceId: {},
    metricValuesByView: { sessions: {}, traces: {}, spans: {} },
  };

  it("groups trends into collapsed slidedown sections", () => {
    render(<TrendsView {...props} />);

    expect(screen.getByRole("button", { name: "At a glance" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("button", { name: "Volume, latency & usage" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.getByRole("button", { name: "Agent quality" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.getByText("Conversations")).toBeInTheDocument();
    expect(screen.getByText("Error rate")).toBeInTheDocument();
    expect(screen.getByText("Tokens")).toBeInTheDocument();
    expect(screen.getByText("Estimated cost")).toBeInTheDocument();
    expect(screen.getByText("Total number of conversations")).toBeInTheDocument();
    expect(screen.getByText("40")).toBeInTheDocument();
    expect(screen.queryByLabelText("Traces trend chart")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Average metric score trend chart")).not.toBeInTheDocument();
  });

  it("slides a section open to reveal its charts", async () => {
    render(<TrendsView {...props} />);

    await userEvent.click(screen.getByRole("button", { name: "Volume, latency & usage" }));

    expect(screen.getByRole("button", { name: "Volume, latency & usage" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByLabelText("Traces trend chart")).toBeInTheDocument();
  });

  it("shows exact glance totals from trace cost and conversation ids", () => {
    render(
      <TrendsView
        traces={[
          makeTrace({
            traceId: "t-1",
            sessionId: "conv-a",
            totalTokens: 0,
            promptTokens: 80,
            completionTokens: 20,
            costUsd: 0.0123,
            status: "ok",
          }),
          makeTrace({
            traceId: "t-2",
            sessionId: "conv-a",
            totalTokens: 50,
            costUsd: 0.004,
            status: "error",
            createdAt: "2020-01-01T00:00:00.000Z",
          }),
        ]}
        traceDetailsByTraceId={{}}
        detailMetricsByTraceId={{}}
        metricValuesByView={{ sessions: {}, traces: {}, spans: {} }}
      />,
    );

    expect(screen.getByText("Total number of conversations").parentElement).toHaveTextContent("1");
    expect(screen.getByText("Share of traces that failed").parentElement).toHaveTextContent("50.0%");
    expect(screen.getByText("Total tokens").parentElement).toHaveTextContent("150");
    expect(screen.getByText("Total estimated cost sum").parentElement).toHaveTextContent("$0.0163");
    expect(screen.getByText("Total trace count").parentElement).toHaveTextContent("2");
  });
});
