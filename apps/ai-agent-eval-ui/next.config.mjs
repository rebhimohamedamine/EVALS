import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Self-contained server bundle (.next/standalone) for a lean Docker
  // runtime image — copies only the traced production node_modules subset
  // instead of requiring the full monorepo node_modules at runtime.
  output: "standalone",
  experimental: {
    // Without this, Next.js's dependency tracer can't find the pnpm
    // workspace root from inside apps/ai-agent-eval-ui and silently
    // produces an EMPTY .next/standalone/node_modules — the standalone
    // server then crashes on boot with "Cannot find module 'next'". Points
    // at the actual monorepo root (two levels up), not just this package's
    // own directory. Still nested under `experimental` in Next.js 14.x — a
    // top-level outputFileTracingRoot is silently ignored on this version
    // (confirmed by the "Unrecognized key(s)" build warning); it only
    // moved out of experimental in Next 15.
    outputFileTracingRoot: path.join(__dirname, "../../"),
  },
};

export default nextConfig;
