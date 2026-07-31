import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { AnnotationFieldModal } from "../AnnotationFieldModal";
import { AnnotationFieldSchema } from "@/types/annotations";

const existingField: AnnotationFieldSchema = {
  id: "field-1",
  name: "Quality",
  type: "text",
  criteria: "",
  showRationale: false,
  appliesTo: ["trace"],
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};

function renderModal(overrides: Partial<React.ComponentProps<typeof AnnotationFieldModal>> = {}) {
  const onClose = vi.fn();
  const onSave = vi.fn();
  const onDelete = vi.fn();
  const props = {
    open: true,
    field: null,
    onClose,
    onSave,
    onDelete,
    ...overrides,
  };
  const utils = render(<AnnotationFieldModal {...props} />);
  return { ...utils, onClose, onSave, onDelete };
}

describe("AnnotationFieldModal", () => {
  it("renders nothing when closed", () => {
    renderModal({ open: false });
    expect(screen.queryByText("Edit Annotation Field")).not.toBeInTheDocument();
  });

  it("renders the form and type options when open", () => {
    renderModal();
    expect(screen.getByText("Edit Annotation Field")).toBeInTheDocument();
    expect(screen.getByText("Thumbs Up & Down")).toBeInTheDocument();
    expect(screen.getByText("Star Rating")).toBeInTheDocument();
    expect(screen.getByText("Numeric Score")).toBeInTheDocument();
    expect(screen.getByText("Categories")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
  });

  it("calls onClose when the close button is clicked", async () => {
    const { onClose } = renderModal();
    await userEvent.click(screen.getByRole("button", { name: "Close modal" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("enables Save Changes once a name is entered and saves a thumbs field by default", async () => {
    const { onSave } = renderModal();

    await userEvent.type(screen.getByPlaceholderText("review"), "My Field");
    const saveButton = screen.getByRole("button", { name: "Save Changes" });
    expect(saveButton).toBeEnabled();

    await userEvent.click(saveButton);

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "My Field",
        type: "thumbs",
        criteria: "",
        showRationale: false,
        categories: undefined,
        numericRangeLabel: undefined,
        appliesTo: ["session", "trace", "span", "evaluation-run", "benchmark-case"],
      }),
    );
  });

  it("saves a star rating field when the Star Rating type is selected", async () => {
    const { onSave } = renderModal();

    await userEvent.type(screen.getByPlaceholderText("review"), "Star Field");
    await userEvent.click(screen.getByText("Star Rating"));
    await userEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ type: "stars", name: "Star Field" }));
  });

  it("keeps Save Changes disabled for the categories type until a category is entered", async () => {
    renderModal();

    await userEvent.type(screen.getByPlaceholderText("review"), "Category Field");
    await userEvent.click(screen.getByText("Categories"));

    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
  });

  it("saves normalized categories once entered", async () => {
    const { onSave } = renderModal();

    await userEvent.type(screen.getByPlaceholderText("review"), "Category Field");
    await userEvent.type(screen.getByPlaceholderText("Enter a category"), "A, B , C");

    const saveButton = screen.getByRole("button", { name: "Save Changes" });
    expect(saveButton).toBeEnabled();
    await userEvent.click(saveButton);

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "categories",
        categories: ["A", "B", "C"],
      }),
    );
  });

  it("saves an updated numeric range label", async () => {
    const { onSave } = renderModal();

    await userEvent.type(screen.getByPlaceholderText("review"), "Numeric Field");
    const numericInput = screen.getByPlaceholderText("10");
    fireEvent.change(numericInput, { target: { value: "42" } });
    await userEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "numeric",
        numericRangeLabel: "A number out of 42",
      }),
    );
  });

  it("prefills the form and shows a Delete button for an existing field", async () => {
    const { onDelete } = renderModal({ field: existingField });

    expect(screen.getByDisplayValue("Quality")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledWith("field-1");
  });
});
