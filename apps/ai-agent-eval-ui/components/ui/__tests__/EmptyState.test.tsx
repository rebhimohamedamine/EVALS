import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EmptyState } from "../EmptyState";

describe("EmptyState", () => {
  it("renders title and description", () => {
    render(<EmptyState title="Nothing here" description="Try adding a resource." />);

    expect(screen.getByRole("heading", { name: "Nothing here" })).toBeInTheDocument();
    expect(screen.getByText("Try adding a resource.")).toBeInTheDocument();
  });

  it("renders actions when provided", () => {
    render(
      <EmptyState
        title="Empty"
        description="No data"
        actions={<button type="button">Create</button>}
      />,
    );

    expect(screen.getByRole("button", { name: "Create" })).toBeInTheDocument();
  });
});
