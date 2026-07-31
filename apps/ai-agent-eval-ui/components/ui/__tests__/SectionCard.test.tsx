import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SectionCard } from "../SectionCard";

describe("SectionCard", () => {
  it("renders title, description and children", () => {
    render(
      <SectionCard title="Overview" description="Summary details">
        <p>Body content</p>
      </SectionCard>,
    );

    expect(screen.getByRole("heading", { name: "Overview" })).toBeInTheDocument();
    expect(screen.getByText("Summary details")).toBeInTheDocument();
    expect(screen.getByText("Body content")).toBeInTheDocument();
  });

  it("does not render a description when omitted", () => {
    render(
      <SectionCard title="Overview">
        <p>Body content</p>
      </SectionCard>,
    );

    expect(screen.queryByText("Summary details")).not.toBeInTheDocument();
  });

  it("renders the action node", () => {
    render(
      <SectionCard title="Overview" action={<button type="button">Refresh</button>}>
        <p>Body content</p>
      </SectionCard>,
    );

    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });

  it("renders a loading skeleton instead of children when loading is true", () => {
    const { container } = render(
      <SectionCard title="Overview" loading>
        <p>Body content</p>
      </SectionCard>,
    );

    expect(screen.queryByText("Body content")).not.toBeInTheDocument();
    expect(container.querySelector(".animate-pulse")).toBeInTheDocument();
  });

  it("applies custom className and bodyClassName", () => {
    const { container } = render(
      <SectionCard title="Overview" className="custom-section" bodyClassName="custom-body">
        <p>Body content</p>
      </SectionCard>,
    );

    expect(container.querySelector("section")).toHaveClass("custom-section");
    expect(container.querySelector(".custom-body")).toBeInTheDocument();
  });
});
