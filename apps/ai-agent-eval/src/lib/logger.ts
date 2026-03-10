import pino from "pino";

type Logger = pino.Logger;

let logger: Logger | undefined;

export async function getLogger(): Promise<Logger> {
  if (!logger) {
    logger = pino({
      level: process.env["LOG_LEVEL"] ?? "info",
    });
  }
  return logger;
}
