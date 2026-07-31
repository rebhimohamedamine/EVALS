import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Header } from "../Header";

describe("Header", () => {
  it("renders the organization label and search input with the current query", () => {
    render(
      <Header searchQuery="my query" onSearchChange={vi.fn()} onNewProject={vi.fn()} />,
    );

    expect(screen.getByText("Organization:")).toBeInTheDocument();
    expect(screen.getByText("Workspace")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Search projects")).toHaveValue("my query");
  });

  it("calls onSearchChange with the new value when typing in the search input", async () => {
    const onSearchChange = vi.fn();
    render(<Header searchQuery="" onSearchChange={onSearchChange} onNewProject={vi.fn()} />);

    await userEvent.type(screen.getByPlaceholderText("Search projects"), "a");

    expect(onSearchChange).toHaveBeenCalledWith("a");
  });

  it("calls onNewProject when the New project button is clicked", async () => {
    const onNewProject = vi.fn();
    render(<Header searchQuery="" onSearchChange={vi.fn()} onNewProject={onNewProject} />);

    await userEvent.click(screen.getByRole("button", { name: /new project/i }));

    expect(onNewProject).toHaveBeenCalledTimes(1);
  });
});
