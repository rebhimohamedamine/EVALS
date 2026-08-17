import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, beforeEach } from "vitest";

import { OrganizationMembersTab } from "../OrganizationMembersTab";
import {
  addOrganizationMember,
  listOrganizationMembers,
  type Organization,
} from "@/lib/api/auth";

vi.mock("@/lib/api/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/auth")>();
  return {
    ...actual,
    listOrganizationMembers: vi.fn(),
    addOrganizationMember: vi.fn(),
    updateOrganizationMember: vi.fn(),
    removeOrganizationMember: vi.fn(),
  };
});

const org: Organization = {
  id: "org-1",
  name: "Acme",
  role: "admin",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("OrganizationMembersTab", () => {
  beforeEach(() => {
    vi.mocked(listOrganizationMembers).mockResolvedValue([
      {
        userId: "user-1",
        orgId: "org-1",
        role: "admin",
        email: "owner@example.com",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ]);
  });

  it("lists members and invites another user by email", async () => {
    vi.mocked(addOrganizationMember).mockResolvedValue({
      userId: "user-2",
      orgId: "org-1",
      role: "member",
      email: "teammate@example.com",
      createdAt: "2026-01-02T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    });

    render(<OrganizationMembersTab organization={org} />);

    expect(await screen.findByText("owner@example.com")).toBeInTheDocument();

    await userEvent.type(screen.getByPlaceholderText("user@example.com"), "teammate@example.com");
    await userEvent.click(screen.getByRole("button", { name: /Add member/ }));

    expect(addOrganizationMember).toHaveBeenCalledWith("org-1", "teammate@example.com", "member");
    expect(await screen.findByText("teammate@example.com")).toBeInTheDocument();
  });
});
