# Functional Eval CLI

The CLI supports:

```bash
evals run [path]
evals report
evals preview
```

Defaults:

- Eval search path: `__evals__`
- File endings: `.eval.ts`, `.eval.mts`
- Output folder: `evals/`
- Result files: `eval-results-<timestamp>.json`
- Report: `evals/index.html`
- Manifest: `evals/manifest.json`

The CLI loads `.env.test` and `.env.evals` from the project cwd.

Do not run evals when the user explicitly says not to test yet.

