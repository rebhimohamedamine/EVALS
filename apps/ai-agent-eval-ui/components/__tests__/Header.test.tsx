import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Header } from "../Header";
import type { Organization } from "@/lib/api/auth";

const ORG_A: Organization = {
  id: "org-a",
  name: "Guepard",
  role: "admin",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const ORG_B: Organization = {
  id: "org-b",
  name: "Other Org",
  role: "admin",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function renderHeader(overrides: Partial<React.ComponentProps<typeof Header>> = {}) {
  return render(
    <Header
      searchQuery=""
      onSearchChange={vi.fn()}
      onNewProject={vi.fn()}
      organizations={[ORG_A]}
      activeOrgId={ORG_A.id}
      onOrgChange={vi.fn()}
      {...overrides}
    />,
  );
}

describe("Header", () => {
  it("renders the active organization's name and the search input with the current query", () => {
    renderHeader({ searchQuery: "my query" });

    expect(screen.getByText("Guepard")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Search projects")).toHaveValue("my query");
  });

  it("calls onSearchChange with the new value when typing in the search input", async () => {
    const onSearchChange = vi.fn();
    renderHeader({ onSearchChange });

    await userEvent.type(screen.getByPlaceholderText("Search projects"), "a");

    expect(onSearchChange).toHaveBeenCalledWith("a");
  });

  it("calls onNewProject when the New project button is clicked", async () => {
    const onNewProject = vi.fn();
    renderHeader({ onNewProject });

    await userEvent.click(screen.getByRole("button", { name: /new project/i }));

    expect(onNewProject).toHaveBeenCalledTimes(1);
  });

  it("opens the organization dropdown and calls onOrgChange when another org is picked", async () => {
    const onOrgChange = vi.fn();
    renderHeader({ organizations: [ORG_A, ORG_B], onOrgChange });

    await userEvent.click(screen.getByRole("button", { name: /switch organization/i }));
    await userEvent.click(screen.getByRole("button", { name: "Other Org" }));

    expect(onOrgChange).toHaveBeenCalledWith(ORG_B.id);
  });

  it("renders a disabled 'No organization' state when the caller belongs to none", () => {
    renderHeader({ organizations: [], activeOrgId: null });

    expect(screen.getByText("No organization")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /switch organization/i })).toBeDisabled();
  });
});
