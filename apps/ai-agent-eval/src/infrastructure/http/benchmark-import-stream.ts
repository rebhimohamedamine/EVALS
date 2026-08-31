export type BenchmarkProgressEvent = {
  benchmark: string;
  label: string;
  current: number;
  total: number;
  percent: number;
  timestamp: string;
};

type BenchmarkImportStreamMessage =
  | { type: "heartbeat"; timestamp: string }
  | { type: "progress"; event: BenchmarkProgressEvent }
  | { type: "result"; ok: true; data: unknown }
  | { type: "result"; ok: false; error: string };

/** Keep Bun.serve connections alive (idleTimeout max 255s) during long imports. */
const STREAM_HEARTBEAT_MS = 60_000;

export function createBenchmarkImportStreamResponse(
  run: (onProgress: (event: BenchmarkProgressEvent) => void) => Promise<unknown>,
): Response {
  const encoder = new TextEncoder();
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (message: BenchmarkImportStreamMessage) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(message)}\n`));
      };

      heartbeatTimer = setInterval(() => {
        write({ type: "heartbeat", timestamp: new Date().toISOString() });
      }, STREAM_HEARTBEAT_MS);

      try {
        const data = await run((event) => {
          write({ type: "progress", event });
        });
        write({ type: "result", ok: true, data });
      } catch (error) {
        write({
          type: "result",
          ok: false,
          error: error instanceof Error ? error.message : "Internal error",
        });
      } finally {
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 201,
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-cache",
    },
  });
}
