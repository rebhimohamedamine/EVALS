import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitContextBar, GitRefDisplay, GitRefRow } from "../GitRefDisplay";
import type { ExperimentRunVariant } from "@/types/repository-experiments";

function makeVariant(overrides: Partial<ExperimentRunVariant> = {}): ExperimentRunVariant {
  return {
    variantId: "variant-1",
    label: "Variant",
    gitRef: "refs/heads/main",
    gitSha: "abcdef1234567890",
    commitMessage: null,
    authorName: null,
    committedAt: null,
    status: "completed",
    result: null,
    errorMessage: null,
    ...overrides,
  };
}

describe("GitRefDisplay", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-06-01T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the branch name, short sha, and full sha tooltip for a branch ref", () => {
    const variant = makeVariant({
      gitRef: "refs/heads/feature/foo",
      gitSha: "abcdef1234567890",
    });
    render(<GitRefDisplay variant={variant} />);

    expect(screen.getByText("feature/foo")).toBeInTheDocument();
    const sha = screen.getByText("abcdef1");
    expect(sha).toHaveAttribute("title", "abcdef1234567890");
  });

  it("renders the commit message and author/time when commit metadata is available", () => {
    const variant = makeVariant({
      gitRef: "refs/heads/main",
      commitMessage: "Fix the retrieval bug",
      authorName: "Jane Doe",
      committedAt: "2024-06-01T11:55:00.000Z",
    });
    render(<GitRefDisplay variant={variant} />);

    expect(screen.getByText("Fix the retrieval bug")).toBeInTheDocument();
    expect(screen.getByText(/Jane Doe/)).toBeInTheDocument();
    expect(screen.getByText(/5m ago/)).toBeInTheDocument();
  });

  it("shows 'Commit info unavailable' when there is no commit metadata", () => {
    const variant = makeVariant({ gitRef: "refs/heads/main" });
    render(<GitRefDisplay variant={variant} />);

    expect(screen.getByText("Commit info unavailable")).toBeInTheDocument();
  });

  it("renders a message-only ref (bare sha, no branch) using the truncated commit message", () => {
    const variant = makeVariant({
      gitRef: "abcdef1234567890",
      gitSha: "abcdef1234567890",
      commitMessage: "Refactor the scoring pipeline for clarity",
    });
    render(<GitRefDisplay variant={variant} />);

    expect(screen.getByText("Refactor the scoring pipeline for clarity")).toBeInTheDocument();
  });

  it("renders 'Unknown ref' when there is no branch and no commit message", () => {
    const variant = makeVariant({ gitRef: "abcdef1234567890", gitSha: "abcdef1234567890" });
    render(<GitRefDisplay variant={variant} />);

    expect(screen.getByText("Unknown ref")).toBeInTheDocument();
  });

  it("does not render the commit detail block when compact is true", () => {
    const variant = makeVariant({ gitRef: "refs/heads/main", commitMessage: "Fix bug" });
    render(<GitRefDisplay variant={variant} compact />);

    expect(screen.queryByText("Fix bug")).not.toBeInTheDocument();
    expect(screen.queryByText("Commit info unavailable")).not.toBeInTheDocument();
  });

  it("prefixes the ref with a Base/Compare role label", () => {
    const variant = makeVariant({ gitRef: "refs/heads/main" });
    render(<GitRefDisplay variant={variant} role="base" />);
    expect(screen.getByText("Base:")).toBeInTheDocument();
  });

  it("prefixes the ref with a Compare label for the compare role", () => {
    const variant = makeVariant({ gitRef: "refs/heads/main" });
    render(<GitRefDisplay variant={variant} role="compare" />);
    expect(screen.getByText("Compare:")).toBeInTheDocument();
  });
});

describe("GitRefRow", () => {
  it("renders nothing when either variant is missing", () => {
    const { container: withoutBaseline } = render(
      <GitRefRow candidate={makeVariant()} />,
    );
    expect(withoutBaseline).toBeEmptyDOMElement();

    const { container: withoutCandidate } = render(
      <GitRefRow baseline={makeVariant()} />,
    );
    expect(withoutCandidate).toBeEmptyDOMElement();
  });

  it("renders both variants compactly when both are provided", () => {
    render(
      <GitRefRow
        baseline={makeVariant({ gitRef: "refs/heads/main" })}
        candidate={makeVariant({ gitRef: "refs/heads/feature/foo" })}
      />,
    );

    expect(screen.getByText("main")).toBeInTheDocument();
    expect(screen.getByText("feature/foo")).toBeInTheDocument();
  });
});

describe("GitContextBar", () => {
  it("renders nothing when either variant is missing", () => {
    const { container } = render(<GitContextBar baseline={makeVariant()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders a GitHub compare link using the repository name and short shas", () => {
    render(
      <GitContextBar
        baseline={makeVariant({ gitSha: "1111111aaaaaaa" })}
        candidate={makeVariant({ gitSha: "2222222bbbbbbb" })}
        repositoryName="acme/widgets"
      />,
    );

    const link = screen.getByRole("link", { name: /View diff on GitHub/ });
    expect(link).toHaveAttribute(
      "href",
      "https://github.com/acme/widgets/compare/1111111...2222222",
    );
  });

  it("falls back to org/repo when no repository name is provided", () => {
    render(
      <GitContextBar baseline={makeVariant()} candidate={makeVariant()} />,
    );

    const link = screen.getByRole("link", { name: /View diff on GitHub/ });
    expect(link.getAttribute("href")).toContain("github.com/org/repo/compare/");
  });
});
