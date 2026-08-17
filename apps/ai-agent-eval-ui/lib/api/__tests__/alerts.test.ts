import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAlertRule,
  deleteAlertRule,
  fetchAlertConfiguration,
  fetchAlertHistory,
  testAlertRule,
  updateAlertRule,
} from "@/lib/api/alerts";

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

function errorResponse(status: number, message: string) {
  return {
    ok: false,
    status,
    text: async () => message,
  } as Response;
}

describe("alerts", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("fetchAlertConfiguration", () => {
    it("fetches metrics and rules in parallel and merges the results", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("/alerts/metrics")) {
          return jsonResponse({ metrics: [{ id: "m1" }] });
        }
        return jsonResponse({ rules: [{ id: "r1" }] });
      });

      const result = await fetchAlertConfiguration("proj-1", "stream-1");

      expect(mockFetch).toHaveBeenCalledTimes(2);
      const urls = mockFetch.mock.calls.map(([url]: [string]) => url).sort();
      expect(urls).toEqual([
        "http://localhost:4097/alerts/metrics?projectId=proj-1",
        "http://localhost:4097/alerts/rules?projectId=proj-1&streamId=stream-1",
      ]);
      expect(result).toEqual({ metrics: [{ id: "m1" }], rules: [{ id: "r1" }] });
    });

    it("sends the auth header and no content-type on GET requests", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ metrics: [], rules: [] }));

      await fetchAlertConfiguration("proj-1", "stream-1");

      const [, init] = mockFetch.mock.calls[0];
      expect(init.cache).toBe("no-store");
      expect(init.credentials).toBe("include");
      expect(init.headers).toEqual({});
    });

    it("omits empty query values from the request URL", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ metrics: [], rules: [] }));

      await fetchAlertConfiguration("proj-1", "");

      const ruleCall = mockFetch.mock.calls.find(([url]: [string]) => url.includes("/rules"));
      expect(ruleCall?.[0]).toBe("http://localhost:4097/alerts/rules?projectId=proj-1");
    });

    it("throws when either request fails", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("/alerts/metrics")) {
          return errorResponse(500, "metrics down");
        }
        return jsonResponse({ rules: [] });
      });

      await expect(fetchAlertConfiguration("proj-1", "stream-1")).rejects.toThrow(
        "Alert API request failed (500): metrics down",
      );
    });
  });

  describe("createAlertRule", () => {
    it("posts the rule input and returns the created rule", async () => {
      const rule = { id: "rule-1", name: "Latency spike" };
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ rule }));

      const input = {
        projectId: "proj-1",
        streamId: "stream-1",
        name: "Latency spike",
        severity: "warning" as const,
        windowMinutes: 5,
        enabled: true,
        conditions: [],
      };

      const result = await createAlertRule(input);

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/alerts/rules");
      expect(init.method).toBe("POST");
      expect(init.credentials).toBe("include");
      expect(init.headers).toEqual({
        "Content-Type": "application/json",
      });
      expect(JSON.parse(init.body as string)).toEqual(input);
      expect(result).toEqual(rule);
    });

    it("throws with the response status and body on failure", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(errorResponse(422, "invalid rule"));

      await expect(
        createAlertRule({
          projectId: "proj-1",
          streamId: "stream-1",
          name: "bad",
          severity: "critical",
          windowMinutes: 1,
          enabled: false,
          conditions: [],
        }),
      ).rejects.toThrow("Alert API request failed (422): invalid rule");
    });
  });

  describe("updateAlertRule", () => {
    it("patches the rule by id and encodes it in the URL", async () => {
      const rule = { id: "rule with space" };
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ rule }));

      const input = {
        name: "Renamed",
        severity: "info" as const,
        windowMinutes: 10,
        enabled: true,
        conditions: [],
      };

      const result = await updateAlertRule("rule with space", input);

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/alerts/rules/rule%20with%20space");
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(init.body as string)).toEqual(input);
      expect(result).toEqual(rule);
    });
  });

  describe("deleteAlertRule", () => {
    it("sends a DELETE request for the given id", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ deleted: true }));

      await deleteAlertRule("rule-1");

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/alerts/rules/rule-1");
      expect(init.method).toBe("DELETE");
    });
  });

  describe("fetchAlertHistory", () => {
    it("requests history with optional stream and rule filters", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ history: [{ id: "h1" }] }));

      const result = await fetchAlertHistory("proj-1", {
        streamId: "stream-1",
        ruleId: "rule-1",
        limit: 20,
      });

      expect(mockFetch.mock.calls[0][0]).toBe(
        "http://localhost:4097/alerts/history?projectId=proj-1&streamId=stream-1&ruleId=rule-1&limit=20",
      );
      expect(result).toEqual([{ id: "h1" }]);
    });
  });

  describe("testAlertRule", () => {
    it("posts to the test endpoint for the rule id", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(
        jsonResponse({ webhookStatus: "sent", history: { id: "h1" } }),
      );

      const result = await testAlertRule("rule-1");

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/alerts/rules/rule-1/test");
      expect(init.method).toBe("POST");
      expect(result.webhookStatus).toBe("sent");
    });
  });
});
