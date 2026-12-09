import { afterEach, describe, expect, it } from "vitest";

import {
  clearFreshCredentials,
  FRESH_CREDENTIALS_STORAGE_KEY,
  peekFreshCredentials,
  stashFreshCredentials,
} from "@/lib/setup/fresh-credentials";

describe("fresh-credentials storage", () => {
  afterEach(() => {
    window.sessionStorage.clear();
  });

  it("round-trips credentials through sessionStorage", () => {
    stashFreshCredentials({
      apiKey: "sk-boot",
      projectId: null,
      source: "bootstrap",
      createdAt: 123,
    });

    expect(peekFreshCredentials()).toEqual({
      apiKey: "sk-boot",
      projectId: null,
      source: "bootstrap",
      createdAt: 123,
    });
  });

  it("clears stored credentials", () => {
    stashFreshCredentials({
      apiKey: "sk-boot",
      projectId: "demo",
      source: "project-create",
    });
    clearFreshCredentials();
    expect(peekFreshCredentials()).toBeNull();
    expect(window.sessionStorage.getItem(FRESH_CREDENTIALS_STORAGE_KEY)).toBeNull();
  });

  it("ignores corrupt session payloads", () => {
    window.sessionStorage.setItem(FRESH_CREDENTIALS_STORAGE_KEY, "{not-json");
    expect(peekFreshCredentials()).toBeNull();
  });
});
