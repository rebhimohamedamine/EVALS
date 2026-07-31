"use client";

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ObservabilityTabs } from "../ObservabilityTabs";

describe("ObservabilityTabs", () => {
  it("highlights the active tab immediately and calls onTabChange", async () => {
    const onTabChange = vi.fn();

    render(<ObservabilityTabs activeTab="logs" onTabChange={onTabChange} />);

    expect(screen.getByRole("tab", { name: /Logs/i })).toHaveAttribute("aria-selected", "true");

    await userEvent.click(screen.getByRole("tab", { name: /Agent map/i }));

    expect(onTabChange).toHaveBeenCalledWith("agent-graph");
  });

  it("does not call onTabChange when the active tab is clicked again", async () => {
    const onTabChange = vi.fn();

    render(<ObservabilityTabs activeTab="trends" onTabChange={onTabChange} />);

    await userEvent.click(screen.getByRole("tab", { name: /Trends/i }));

    expect(onTabChange).not.toHaveBeenCalled();
  });
});
