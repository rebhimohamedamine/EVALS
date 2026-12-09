import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    // Default 5s is too tight once ~75 jsdom environments + istanbul
    // instrumentation run in parallel on a loaded (CI) machine; individual
    // tests are fast in isolation, but wall-clock scheduling under full-suite
    // contention can exceed it.
    testTimeout: 20000,
    hookTimeout: 20000,
    coverage: {
      provider: "istanbul",
      reporter: ["text", "lcov"],
      include: ["app/**/*.{ts,tsx}", "components/**/*.{ts,tsx}", "lib/**/*.{ts,tsx}"],
      exclude: ["**/*.stories.tsx", "**/__tests__/**"],
    },
  },
});
