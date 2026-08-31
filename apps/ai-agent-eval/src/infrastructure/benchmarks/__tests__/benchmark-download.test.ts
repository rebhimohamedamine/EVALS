// @vitest-environment node
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { streamDownloadToFile } from "../benchmark-download";

describe("when streaming a benchmark archive download", () => {
  let server: ReturnType<typeof createServer> | undefined;
  let tempDir: string | undefined;

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      if (!server) {
        resolve();
        return;
      }
      server.close((error) => (error ? reject(error) : resolve()));
    });
    server = undefined;
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
      tempDir = undefined;
    }
  });

  it("writes the response body to disk without buffering the full payload", async () => {
    const payload = Buffer.alloc(256 * 1024, 7);
    const progress: Array<{ current: number; total: number }> = [];

    server = createServer((_request, response) => {
      response.writeHead(200, {
        "content-type": "application/zip",
        "content-length": String(payload.byteLength),
      });
      response.end(payload);
    });

    await new Promise<void>((resolve) => {
      server!.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("expected bound TCP port");
    }

    tempDir = await mkdtemp(join(tmpdir(), "benchmark-download-"));
    const destinationPath = join(tempDir, "archive.zip");

    await streamDownloadToFile(
      `http://127.0.0.1:${address.port}/archive.zip`,
      destinationPath,
      {
        label: "test archive",
        onProgress: (_label, current, total) => {
          progress.push({ current, total });
        },
      },
    );

    const written = await readFile(destinationPath);
    expect(written.equals(payload)).toBe(true);
    expect(progress.length).toBeGreaterThan(0);
    expect(progress.at(-1)?.current).toBe(payload.byteLength);
  });
});
