import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MetricConfigurationDrawer } from "../MetricConfigurationDrawer";
import type { LLMJudgeIntegration } from "@/lib/api/evaluation";

vi.mock("@/components/integrations/LLMJudgeIntegrations", () => ({
  LLMJudgeIntegrations: ({
    projectId,
    compact,
  }: {
    projectId: string;
    compact?: boolean;
  }) => (
    <div data-testid="llm-judge-integrations" data-project-id={projectId} data-compact={String(compact)} />
  ),
}));

const integrations: LLMJudgeIntegration[] = [];

describe("MetricConfigurationDrawer", () => {
  const originalOverflow = document.body.style.overflow;

  beforeEach(() => {
    document.body.style.overflow = originalOverflow;
  });

  afterEach(() => {
    document.body.style.overflow = originalOverflow;
  });

  it("renders nothing when closed", () => {
    const { container } = render(
      <MetricConfigurationDrawer
        open={false}
        projectId="proj-1"
        integrations={integrations}
        onClose={vi.fn()}
        onIntegrationsChange={vi.fn()}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("renders the header and forwards props to LLMJudgeIntegrations when open", () => {
    render(
      <MetricConfigurationDrawer
        open
        projectId="proj-1"
        integrations={integrations}
        onClose={vi.fn()}
        onIntegrationsChange={vi.fn()}
      />,
    );

    expect(screen.getByText("Metric configuration")).toBeInTheDocument();
    expect(
      screen.getByText("Connect the LLM provider used to evaluate your logs."),
    ).toBeInTheDocument();

    const stub = screen.getByTestId("llm-judge-integrations");
    expect(stub).toHaveAttribute("data-project-id", "proj-1");
    expect(stub).toHaveAttribute("data-compact", "true");
  });

  it("calls onClose when clicking the close button", async () => {
    const onClose = vi.fn();
    render(
      <MetricConfigurationDrawer
        open
        projectId="proj-1"
        integrations={integrations}
        onClose={onClose}
        onIntegrationsChange={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Close metric configuration" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose when clicking the backdrop", async () => {
    const onClose = vi.fn();
    render(
      <MetricConfigurationDrawer
        open
        projectId="proj-1"
        integrations={integrations}
        onClose={onClose}
        onIntegrationsChange={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("presentation"));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not call onClose when clicking inside the panel", async () => {
    const onClose = vi.fn();
    render(
      <MetricConfigurationDrawer
        open
        projectId="proj-1"
        integrations={integrations}
        onClose={onClose}
        onIntegrationsChange={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("dialog"));

    expect(onClose).not.toHaveBeenCalled();
  });

  it("calls onClose when pressing Escape but not other keys", async () => {
    const onClose = vi.fn();
    render(
      <MetricConfigurationDrawer
        open
        projectId="proj-1"
        integrations={integrations}
        onClose={onClose}
        onIntegrationsChange={vi.fn()}
      />,
    );

    await userEvent.keyboard("{Enter}");
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("locks body scroll while open and restores it on close", () => {
    document.body.style.overflow = "auto";
    const { rerender, unmount } = render(
      <MetricConfigurationDrawer
        open
        projectId="proj-1"
        integrations={integrations}
        onClose={vi.fn()}
        onIntegrationsChange={vi.fn()}
      />,
    );

    expect(document.body.style.overflow).toBe("hidden");

    rerender(
      <MetricConfigurationDrawer
        open={false}
        projectId="proj-1"
        integrations={integrations}
        onClose={vi.fn()}
        onIntegrationsChange={vi.fn()}
      />,
    );

    expect(document.body.style.overflow).toBe("auto");
    unmount();
  });
});
