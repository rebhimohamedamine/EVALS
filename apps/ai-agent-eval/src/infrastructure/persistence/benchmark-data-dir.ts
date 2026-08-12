import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Filesystem root for on-disk working data that isn't app state: downloaded
// benchmark corpora and raw repository-experiment execution artifacts (agent
// logs, worktree outputs). This is a deliberate exception to "no local JSON
// as a storage backend" — these are large/ephemeral files, not app-generated
// state, so they belong on disk regardless of which database backs the app.
export function getDataDir(): string {
  const configured = process.env["DATA_DIR"];
  return configured && configured.length > 0
    ? configured
    : fileURLToPath(new URL("../../../data", import.meta.url));
}

export function getBenchmarkDataDir(): string {
  return join(getDataDir(), "benchmark");
}
