import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

export type DownloadProgressTick = (
  label: string,
  current: number,
  total: number,
) => void;

export type StreamDownloadOptions = {
  label?: string;
  onProgress?: DownloadProgressTick;
};

function googleDriveConfirmUrl(html: string): string | null {
  const href = html.match(/href="([^"]*\/uc\?export=download[^"]*)"/)?.[1];
  if (href) {
    const decoded = href.replace(/&amp;/g, "&");
    return decoded.startsWith("http") ? decoded : `https://drive.google.com${decoded}`;
  }

  const action = html.match(/<form[^>]*id="download-form"[^>]*action="([^"]+)"/)?.[1];
  if (!action) return null;

  const url = new URL(action.replace(/&amp;/g, "&"));
  for (const match of html.matchAll(
    /<input[^>]*type="hidden"[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g,
  )) {
    url.searchParams.set(match[1], match[2].replace(/&amp;/g, "&"));
  }
  return url.toString();
}

async function streamBodyToFile(
  body: ReadableStream<Uint8Array>,
  destinationPath: string,
  options: {
    label: string;
    contentLength: number;
    onProgress?: DownloadProgressTick;
  },
): Promise<number> {
  const reader = body.getReader();
  const fileStream = createWriteStream(destinationPath);
  let received = 0;
  let lastReportedPercent = -1;

  const report = () => {
    const total = options.contentLength > 0 ? options.contentLength : received;
    const percent =
      options.contentLength > 0
        ? Math.floor((received / options.contentLength) * 100)
        : Math.floor(received / (5 * 1024 * 1024));
    if (percent === lastReportedPercent) return;
    lastReportedPercent = percent;
    options.onProgress?.(
      `downloading ${options.label}`,
      received,
      total,
    );
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const canContinue = fileStream.write(value);
      received += value.byteLength;
      report();

      if (!canContinue) {
        await new Promise<void>((resolve, reject) => {
          fileStream.once("drain", resolve);
          fileStream.once("error", reject);
        });
      }
    }

    await new Promise<void>((resolve, reject) => {
      fileStream.end(() => resolve());
      fileStream.on("error", reject);
    });
  } catch (error) {
    fileStream.destroy();
    throw error;
  }

  options.onProgress?.(`downloaded ${options.label}`, received, received || 1);
  return received;
}

export async function streamDownloadToFile(
  url: string,
  destinationPath: string,
  options: StreamDownloadOptions = {},
): Promise<void> {
  const label = options.label ?? "benchmark datasource";
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${label} download returned ${response.status}`);
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("text/html")) {
    const html = await response.text();
    const confirmed = googleDriveConfirmUrl(html);
    if (confirmed && confirmed !== url) {
      return streamDownloadToFile(confirmed, destinationPath, options);
    }
    throw new Error(
      `${label} download returned an HTML page instead of an archive.`,
    );
  }

  await mkdir(dirname(destinationPath), { recursive: true });

  const contentLength = Number(response.headers.get("content-length"));
  if (response.body) {
    await streamBodyToFile(response.body, destinationPath, {
      label,
      contentLength: Number.isFinite(contentLength) && contentLength > 0 ? contentLength : 0,
      onProgress: options.onProgress,
    });
    return;
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  const readable = Readable.from(buffer);
  await pipeline(readable, createWriteStream(destinationPath));
  options.onProgress?.(`downloaded ${label}`, buffer.byteLength, buffer.byteLength);
}
