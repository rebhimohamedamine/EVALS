# Functional Eval CLI

Binary: `evals` from the `evals-cli` package (`tooling/evals/bin/evals.mjs`). Usage text printed by the CLI is `evals run [path] | evals preview`, but `report` also works.

```bash
evals run [path]     # run *.eval.ts / *.eval.mts under path (default __evals__), write results + report
evals report         # rebuild manifest.json and index.html from existing result files (runs no evals)
evals preview        # serve ./evals over http://localhost:3000 (fixed port)
```

Without linking the package you can call it directly: `node <repo>/tooling/evals/bin/evals.mjs run`.

## Behavior (verified)

- **`run [path]`**: `path` is relative to the current directory (a directory, searched recursively for files ending `.eval.ts` / `.eval.mts`). No matching files → `No eval files found under <path>`, exit 1. Files are imported one at a time; within a file, tests run sequentially in definition order (a `describe`'s own tests first, then its nested `describe`s).
- **Environment:** loads `.env.test` then `.env.evals` from the current directory. dotenv never overrides a variable that is already set, so real process env vars win over both files, and for a key present in both files `.env.test` wins. Sets `EVALS_CWD` / `EVALS_PATH` for the runner.
- **Runtime:** it executes `npx tsx <tooling>/bin/run.mjs` with the project as cwd, so `tsx` must be installed in the project. Otherwise: `'tsx' is not recognized as an internal or external command`.
- **Console output:** ` ✓ suite > name 12ms`, ` × suite > name` + error line, ` ↓ suite > name (skipped)`, then `Test Files  N | X passed | Y skipped | Z failed`.
- **Exit code:** 0 when nothing failed, 1 if any case failed (also 1 for no files or a crash). After a failure the CLI prints a Node stack trace for the failed `npx` child; ignore it.
- **Outputs** (relative to the current directory):
  - `evals/eval-results-<ISO timestamp with - instead of : and .>.json`: array of results (below)
  - `evals/manifest.json`: result file names, newest first
  - `evals/index.html`: report (works offline only for the data; the page loads Chart.js from jsdelivr, Lit from esm.sh and Google Fonts)
- **`report`**: regenerates `manifest.json` and `index.html` from whatever `eval-results-*.json` files exist; it does not run anything.
- **`preview`**: static server for `./evals` on port **3000** (fails if the port is taken); `/` serves `index.html`; path traversal returns 403. Stop it with Ctrl+C.

## Result record

```json
{
  "suite": "root > agent behavior",
  "name": "answers a simple question",
  "skipped": false,
  "passed": true,
  "error": "Expected Lyon to be Paris",          // failed cases only
  "expected": "Paris", "received": "Lyon",        // failed expect() assertions only
  "durationMs": 12,
  "model": "gpt-4o",                              // when runEval got `model`
  "usage": { "inputTokens": 12, "outputTokens": 2, "totalTokens": 14 },
  "costs": { "inputUSD": 0.00003, "outputUSD": 0.00002, "totalUSD": 0.00005 },
  "objectEval": { "prompt": "...", "response": "<expected>", "actual": "<agent output>" }
}
```

Skipped cases count as `passed: true, skipped: true`. `costs` is present only when the case has both `model` and `usage`.

## Cost lookup (models.dev)

If any case reports `model` + `usage`, the runner fetches `https://models.dev/api.json` **once** (15 s timeout) and prices tokens as USD per million (`cost.input` / `cost.output`), matching `"<provider>/<model>"` or the bare model id (first provider wins for a bare id, so use `provider/model` when the exact provider matters). Verified: `gpt-4o` with 12 input + 2 output tokens → `$0.00005`. When the lookup fails the run continues with a warning and costs of 0 (`Could not load model pricing from models.dev (...); costs will be 0.`). No network is needed at all when no case reports usage.

(Earlier versions parsed a different response shape and always produced `$0`, and crashed the whole run with no results when models.dev was unreachable; both are fixed in `tooling/evals/src/runner.ts`. If you see zero costs or a crash after a failed fetch, check the runner is current.)

## Setting a project up

1. Depend on the package so `evals-cli` resolves and `evals` is on the path (in this monorepo: a workspace/file dependency on `tooling/evals`; verified working with a link at `node_modules/evals-cli`).
2. `npm i -D tsx` (or the repo's package manager equivalent).
3. Put keys in `.env.evals` (do not commit).
4. Add `evals/` to `.gitignore`.
5. Create `__evals__/<behavior>.eval.ts`, then `evals run`.
