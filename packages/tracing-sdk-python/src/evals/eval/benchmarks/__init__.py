"""Python port of `eval/benchmarks/**` (TypeScript) — client-side BIRD
(HuggingFace-backed) and WikiSQL (local-disk) benchmark loaders, independent
of the thin backend-HTTP `load_benchmark` wrapper in `evals.eval.benchmark`."""

from __future__ import annotations

from .bird import BIRD_VARIANTS, BirdBenchmark, BirdTask, bird_example_to_dataset_row, bird_keyword_coverage, load_bird_dataset_rows, load_bird_examples
from .wikisql import load_wiki_sql_benchmark_from_disk, load_wiki_sql_dataset_rows, load_wiki_sql_examples, wiki_sql_example_to_dataset_row

__all__ = [
    "BirdBenchmark",
    "BirdTask",
    "BIRD_VARIANTS",
    "bird_example_to_dataset_row",
    "load_bird_dataset_rows",
    "load_bird_examples",
    "bird_keyword_coverage",
    "load_wiki_sql_benchmark_from_disk",
    "load_wiki_sql_dataset_rows",
    "load_wiki_sql_examples",
    "wiki_sql_example_to_dataset_row",
]
