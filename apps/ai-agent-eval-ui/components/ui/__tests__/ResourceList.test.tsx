import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ResourceList } from "../ResourceList";

describe("ResourceList", () => {
  it("renders title and items", () => {
    render(<ResourceList title="Datasets" items={["Dataset A", "Dataset B"]} />);

    expect(screen.getByRole("heading", { name: "Datasets" })).toBeInTheDocument();
    expect(screen.getByText("Dataset A")).toBeInTheDocument();
    expect(screen.getByText("Dataset B")).toBeInTheDocument();
  });

  it("renders an empty list without error when items is empty", () => {
    render(<ResourceList title="Datasets" items={[]} />);

    expect(screen.getByRole("heading", { name: "Datasets" })).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("does not render an action button when actionLabel is omitted", () => {
    render(<ResourceList title="Datasets" items={["Item"]} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders the action button and fires onActionClick", async () => {
    const onActionClick = vi.fn();
    render(
      <ResourceList
        title="Datasets"
        items={["Item"]}
        actionLabel="View all"
        onActionClick={onActionClick}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "View all" }));

    expect(onActionClick).toHaveBeenCalledTimes(1);
  });
});
