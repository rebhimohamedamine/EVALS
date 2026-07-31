import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Pagination } from "../pagination";

describe("Pagination", () => {
  it("renders a page button for every page when totalPages is small", () => {
    render(<Pagination pageIndex={0} totalPages={3} onPageChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "3" })).toBeInTheDocument();
  });

  it("marks the current page with aria-current", () => {
    render(<Pagination pageIndex={1} totalPages={3} onPageChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "2" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "1" })).not.toHaveAttribute("aria-current");
  });

  it("disables Previous on the first page", () => {
    render(<Pagination pageIndex={0} totalPages={5} onPageChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: /Previous/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Next/i })).not.toBeDisabled();
  });

  it("disables Next on the last page", () => {
    render(<Pagination pageIndex={4} totalPages={5} onPageChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: /Next/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Previous/i })).not.toBeDisabled();
  });

  it("fires onPageChange with the next page index when Next is clicked", async () => {
    const onPageChange = vi.fn();
    render(<Pagination pageIndex={1} totalPages={5} onPageChange={onPageChange} />);

    await userEvent.click(screen.getByRole("button", { name: /Next/i }));

    expect(onPageChange).toHaveBeenCalledTimes(1);
    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it("fires onPageChange with the previous page index when Previous is clicked", async () => {
    const onPageChange = vi.fn();
    render(<Pagination pageIndex={2} totalPages={5} onPageChange={onPageChange} />);

    await userEvent.click(screen.getByRole("button", { name: /Previous/i }));

    expect(onPageChange).toHaveBeenCalledTimes(1);
    expect(onPageChange).toHaveBeenCalledWith(1);
  });

  it("fires onPageChange with the zero-based index when a page number is clicked", async () => {
    const onPageChange = vi.fn();
    render(<Pagination pageIndex={0} totalPages={3} onPageChange={onPageChange} />);

    await userEvent.click(screen.getByRole("button", { name: "3" }));

    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it("renders ellipsis items for a large number of pages", () => {
    const { container } = render(
      <Pagination pageIndex={5} totalPages={20} onPageChange={vi.fn()} />,
    );

    expect(container.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "20" })).toBeInTheDocument();
  });

  it("treats a totalPages of zero as a single page", () => {
    render(<Pagination pageIndex={0} totalPages={0} onPageChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Next/i })).toBeDisabled();
  });
});
