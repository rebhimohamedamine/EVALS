from __future__ import annotations

import json
from typing import Any, Dict, List, Optional, Set
from urllib import error as urlerror
from urllib import parse as urlparse
from urllib import request as urlrequest

from .types import BIRD_VARIANTS, BirdVariantConfig

HF_ROWS_URL = "https://datasets-server.huggingface.co/rows"
HF_SPLITS_URL = "https://datasets-server.huggingface.co/splits"
PAGE_SIZE = 100
BIRD_ANNOTATION_DEFINITIONS = {
    "correctness": {"type": "categorical", "labels": ["correct", "incorrect"]},
    "difficulty": {"type": "categorical", "labels": ["simple", "moderate", "challenging"]},
    "confidence": {"type": "continuous", "range": [0, 1]},
}


def _resolve_bird_variant(options: Dict[str, Any]) -> BirdVariantConfig:
    return BIRD_VARIANTS[options.get("variant") or "bird-mini"]


def _is_bird_difficulty(value: Any) -> bool:
    return value in ("simple", "moderate", "challenging")


def _normalize_limit(limit: Any) -> Optional[int]:
    if limit is None:
        return None
    try:
        limit = float(limit)
    except (TypeError, ValueError):
        return None
    if limit <= 0:
        return None
    import math

    return int(math.floor(limit))


def _request_json(url: str, *, error_prefix: str, attempt: int = 0) -> Dict[str, Any]:
    # The TS source's per-status "should retry" check is effectively dead code:
    # a non-retryable bad status still throws inside the same try block that the
    # outer catch wraps, so every failure — retryable or not — gets retried up
    # to two more times while attempt < 2. Mirrored here rather than "fixed".
    try:
        try:
            with urlrequest.urlopen(url) as response:  # noqa: S310
                return json.loads(response.read().decode("utf-8"))
        except urlerror.HTTPError as exc:
            raise RuntimeError(f"HuggingFace dataset server returned {exc.code}") from exc
    except Exception as exc:  # noqa: BLE001
        if attempt < 2:
            return _request_json(url, error_prefix=error_prefix, attempt=attempt + 1)
        raise RuntimeError(f"{error_prefix}: {exc}") from exc


def _fetch_page(url: str) -> Dict[str, Any]:
    return _request_json(url, error_prefix="[BirdBenchmark] Failed to fetch BIRD examples")


def _fetch_splits(hf_dataset: str) -> Dict[str, Any]:
    url = f"{HF_SPLITS_URL}?dataset={urlparse.quote(hf_dataset)}"
    return _request_json(url, error_prefix="[BirdBenchmark] Failed to resolve BIRD split metadata")


def _resolve_config_for_split(hf_dataset: str, split: str) -> str:
    payload = _fetch_splits(hf_dataset)
    splits = payload.get("splits") if isinstance(payload.get("splits"), list) else []
    exact = next((e for e in splits if e.get("split") == split and isinstance(e.get("config"), str)), None)
    if exact and exact.get("config"):
        return exact["config"]
    config_match = next((e for e in splits if e.get("config") == split and isinstance(e.get("config"), str)), None)
    if config_match and config_match.get("config"):
        return config_match["config"]
    return split


def _parse_row(raw: Dict[str, Any], row_index: int) -> Optional[Dict[str, Any]]:
    row = raw.get("row")
    if not row:
        return None
    if not isinstance(row.get("db_id"), str):
        return None
    if not isinstance(row.get("question"), str):
        return None
    if not isinstance(row.get("SQL"), str):
        return None

    question_id_raw = row.get("question_id")
    question_id = str(question_id_raw) if isinstance(question_id_raw, (int, float, str)) else str(row_index)
    difficulty = row.get("difficulty") if _is_bird_difficulty(row.get("difficulty")) else None

    example: Dict[str, Any] = {
        "id": f"{row['db_id']}__{question_id}",
        "dbId": row["db_id"],
        "question": row["question"],
        "goldenSql": row["SQL"],
        "evidence": row.get("evidence") if isinstance(row.get("evidence"), str) else "",
    }
    if difficulty:
        example["difficulty"] = difficulty
    return example


def load_bird_examples(options: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    options = options or {}
    variant = _resolve_bird_variant(options)
    split = options.get("split") or variant["defaultSplit"]
    config = _resolve_config_for_split(variant["hfDataset"], split)
    limit = _normalize_limit(options.get("limit"))
    task_filter: Optional[Set[str]] = set(options["tasks"]) if options.get("tasks") else None
    difficulty_filter: Optional[Set[str]] = set(options["difficulty"]) if options.get("difficulty") else None

    examples: List[Dict[str, Any]] = []
    offset = 0
    total_rows: Optional[int] = None

    while True:
        if limit is not None and len(examples) >= limit:
            break
        if total_rows is not None and offset >= total_rows:
            break

        length = min(PAGE_SIZE, limit - len(examples)) if limit is not None else PAGE_SIZE
        url = (
            f"{HF_ROWS_URL}?dataset={urlparse.quote(variant['hfDataset'])}"
            f"&config={urlparse.quote(config)}"
            f"&split={urlparse.quote(split)}"
            f"&offset={offset}"
            f"&length={length}"
        )

        page = _fetch_page(url)
        rows = page.get("rows") if isinstance(page.get("rows"), list) else []
        if isinstance(page.get("num_rows_total"), int):
            total_rows = page["num_rows_total"]

        if not rows:
            break

        for raw in rows:
            row_index = raw.get("row_idx") if isinstance(raw.get("row_idx"), int) else offset + len(examples)
            example = _parse_row(raw, row_index)
            if not example:
                continue
            if task_filter and example["dbId"] not in task_filter:
                continue
            if difficulty_filter and example.get("difficulty") not in difficulty_filter:
                continue
            examples.append(example)
            if limit is not None and len(examples) >= limit:
                break

        offset += len(rows)

    if not examples:
        raise RuntimeError(
            f"[BirdBenchmark] No {variant['title']} examples matched the requested filters for split \"{split}\"."
        )

    return examples


def bird_example_to_dataset_row(example: Dict[str, Any], options: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    options = options or {}
    variant = BIRD_VARIANTS[options.get("variant") or "bird-mini"]
    split = options.get("split") or variant["defaultSplit"]
    include_evidence = options.get("includeEvidence", True)

    ground_truth_annotations: List[Dict[str, Any]] = [
        {"key": "correctness", "type": "categorical", "value": "correct", "source": "heuristic"},
    ]
    if example.get("difficulty"):
        ground_truth_annotations.append({
            "key": "difficulty",
            "type": "categorical",
            "value": example["difficulty"],
            "source": "heuristic",
        })

    metadata: Dict[str, Any] = {
        "benchmarkId": variant["id"],
        "benchmarkName": options.get("benchmarkName") or f"{variant['id']}-{split}",
        "benchmarkTitle": variant["title"],
        "benchmarkDataset": variant["hfDataset"],
        "benchmarkSplit": split,
        "benchmarkTask": example["dbId"],
        "birdDbId": example["dbId"],
        "birdQuestion": example["question"],
        "birdEvidence": example["evidence"],
        "birdGoldenSql": example["goldenSql"],
        "annotationDefinitions": BIRD_ANNOTATION_DEFINITIONS,
        "groundTruthAnnotations": ground_truth_annotations,
    }
    if example.get("difficulty"):
        metadata["birdDifficulty"] = example["difficulty"]

    return {
        "id": example["id"],
        "input": (
            f"[Evidence: {example['evidence']}]\n\n{example['question']}"
            if include_evidence and example.get("evidence")
            else example["question"]
        ),
        "output": None,
        "groundTruth": example["goldenSql"],
        "metadata": metadata,
    }


def load_bird_dataset_rows(options: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    options = options or {}
    variant = _resolve_bird_variant(options)
    examples = load_bird_examples(options)
    return [
        bird_example_to_dataset_row(example, {
            "variant": variant["id"],
            "split": options.get("split") or variant["defaultSplit"],
            "includeEvidence": options.get("includeEvidence"),
        })
        for example in examples
    ]
