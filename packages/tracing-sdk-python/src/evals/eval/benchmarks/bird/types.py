from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional, TypedDict

BirdVariantId = Literal["bird-mini", "bird-dev", "bird-train"]
BirdSplit = str
BirdDifficulty = Literal["simple", "moderate", "challenging"]


class BirdVariantConfig(TypedDict):
    id: str
    title: str
    hfDataset: str
    defaultSplit: str
    splits: List[str]
    exampleCount: int


BIRD_VARIANTS: Dict[str, BirdVariantConfig] = {
    "bird-mini": {
        "id": "bird-mini",
        "title": "BIRD mini dev",
        "hfDataset": "birdsql/bird_mini_dev",
        "defaultSplit": "mini_dev_sqlite",
        "splits": ["mini_dev_sqlite", "mini_dev_mysql", "mini_dev_pg"],
        "exampleCount": 500,
    },
    "bird-dev": {
        "id": "bird-dev",
        "title": "BIRD dev",
        "hfDataset": "birdsql/bird_sql_dev_20251106",
        "defaultSplit": "dev_20251106",
        "splits": ["dev_20251106"],
        "exampleCount": 1534,
    },
    "bird-train": {
        "id": "bird-train",
        "title": "BIRD train",
        "hfDataset": "xu3kev/BIRD-SQL-data-train",
        "defaultSplit": "train",
        "splits": ["train"],
        "exampleCount": 9428,
    },
}


class BirdExample(TypedDict, total=False):
    id: str
    dbId: str
    question: str
    goldenSql: str
    evidence: str
    difficulty: Optional[BirdDifficulty]


class BirdMetricResult(TypedDict, total=False):
    name: str
    score: float
    passed: bool
    detail: str


class BirdCaseResult(TypedDict, total=False):
    id: str
    dbId: str
    difficulty: Optional[BirdDifficulty]
    question: str
    goldenSql: str
    generatedOutput: str
    score: float
    passed: bool
    metrics: List[BirdMetricResult]
    durationMs: float
    error: str


class BirdBenchmarkOptions(TypedDict, total=False):
    variant: str
    tasks: List[str]
    split: str
    limit: int
    difficulty: List[BirdDifficulty]
    includeEvidence: bool


class BirdEvaluateOptions(TypedDict, total=False):
    agentVersion: str
    datasetName: str
    baseUrl: str
    projectId: str
    concurrency: int


class BirdBenchmarkMeta(TypedDict, total=False):
    benchmarkId: str
    split: str
    tasks: List[str]
    difficulty: List[BirdDifficulty]
    exampleCount: int
