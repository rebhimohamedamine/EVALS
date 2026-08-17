import { describe, expect, it } from "vitest";
import {
  assertSafeWebhookUrl,
  isBlockedIp,
  UnsafeWebhookUrlError,
} from "../webhook-url";

describe("assertSafeWebhookUrl", () => {
  it("rejects loopback and private IP literals", async () => {
    await expect(assertSafeWebhookUrl("http://127.0.0.1/hook")).rejects.toBeInstanceOf(
      UnsafeWebhookUrlError,
    );
    await expect(assertSafeWebhookUrl("http://10.0.0.8/hook")).rejects.toBeInstanceOf(
      UnsafeWebhookUrlError,
    );
    await expect(
      assertSafeWebhookUrl("http://169.254.169.254/latest"),
    ).rejects.toBeInstanceOf(UnsafeWebhookUrlError);
    await expect(assertSafeWebhookUrl("http://192.168.1.1/hook")).rejects.toBeInstanceOf(
      UnsafeWebhookUrlError,
    );
  });

  it("rejects localhost hostnames", async () => {
    await expect(assertSafeWebhookUrl("http://localhost:3000/hook")).rejects.toBeInstanceOf(
      UnsafeWebhookUrlError,
    );
  });

  it("rejects non-http schemes", async () => {
    await expect(assertSafeWebhookUrl("file:///tmp/hook")).rejects.toBeInstanceOf(
      UnsafeWebhookUrlError,
    );
  });

  it("allows a public hostname when DNS returns a public address", async () => {
    const url = await assertSafeWebhookUrl(
      "https://hooks.example.com/services/x",
      async () => ["1.1.1.1"],
    );
    expect(url.hostname).toBe("hooks.example.com");
  });

  it("rejects a public hostname that resolves to a private address", async () => {
    await expect(
      assertSafeWebhookUrl("https://evil.example/hook", async () => ["10.1.1.1"]),
    ).rejects.toBeInstanceOf(UnsafeWebhookUrlError);
  });
});

describe("isBlockedIp", () => {
  it("flags mapped IPv4 and IPv6 loopback", () => {
    expect(isBlockedIp("::ffff:127.0.0.1")).toBe(true);
    expect(isBlockedIp("::1")).toBe(true);
    expect(isBlockedIp("8.8.8.8")).toBe(false);
  });
});
