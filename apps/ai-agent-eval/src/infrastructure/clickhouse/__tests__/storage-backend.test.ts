import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assertClickHouseRequired,
  isPostgresOnlyTraceStorageAllowed,
  resolveStorageBackend,
} from "../storage-backend";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("resolveStorageBackend", () => {
  describe("when NODE_ENV is test", () => {
    it("falls back to postgres without ClickHouse", () => {
      process.env.NODE_ENV = "test";
      delete process.env.CLICKHOUSE_URL;
      delete process.env.STORAGE_BACKEND;
      expect(resolveStorageBackend()).toBe("postgres");
    });

    it("allows explicit postgres mode", () => {
      process.env.NODE_ENV = "test";
      delete process.env.CLICKHOUSE_URL;
      process.env.STORAGE_BACKEND = "postgres";
      expect(resolveStorageBackend()).toBe("postgres");
    });
  });

  describe("when not in test mode", () => {
    beforeEach(() => {
      process.env.NODE_ENV = "production";
      delete process.env.VITEST;
    });

    it("throws without CLICKHOUSE_URL", () => {
      delete process.env.CLICKHOUSE_URL;
      delete process.env.STORAGE_BACKEND;
      expect(() => resolveStorageBackend()).toThrow(/CLICKHOUSE_URL is required/);
    });

    it("rejects STORAGE_BACKEND=postgres", () => {
      process.env.CLICKHOUSE_URL = "http://localhost:8124";
      process.env.STORAGE_BACKEND = "postgres";
      expect(() => resolveStorageBackend()).toThrow(
        /only supported in tests/,
      );
    });

    it("defaults to dual when ClickHouse is configured", () => {
      process.env.CLICKHOUSE_URL = "http://localhost:8124";
      delete process.env.STORAGE_BACKEND;
      expect(resolveStorageBackend()).toBe("dual");
    });

    it("honours STORAGE_BACKEND=dual", () => {
      process.env.CLICKHOUSE_URL = "http://localhost:8124";
      process.env.STORAGE_BACKEND = "dual";
      expect(resolveStorageBackend()).toBe("dual");
    });
  });
});

describe("assertClickHouseRequired", () => {
  it("is a no-op in test mode without ClickHouse", () => {
    process.env.NODE_ENV = "test";
    delete process.env.CLICKHOUSE_URL;
    expect(() => assertClickHouseRequired()).not.toThrow();
  });

  it("throws in production without ClickHouse", () => {
    process.env.NODE_ENV = "production";
    delete process.env.VITEST;
    delete process.env.CLICKHOUSE_URL;
    expect(() => assertClickHouseRequired()).toThrow(/CLICKHOUSE_URL is required/);
  });
});

describe("isPostgresOnlyTraceStorageAllowed", () => {
  it("returns true when VITEST is set", () => {
    process.env.VITEST = "true";
    process.env.NODE_ENV = "production";
    expect(isPostgresOnlyTraceStorageAllowed()).toBe(true);
  });
});
