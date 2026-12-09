from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional, TypedDict, Union

WikiSqlSplit = Literal["train", "dev", "test"]
WikiSqlAggregator = Literal["none", "max", "min", "count", "sum", "avg"]
WikiSqlConditionOperator = Literal["=", ">", "<", "op"]


class WikiSqlCondition(TypedDict):
    columnIndex: int
    operator: str
    value: Union[str, float, bool, None]


class WikiSqlTable(TypedDict, total=False):
    id: str
    header: List[str]
    types: List[str]
    name: str
    pageTitle: str
    sectionTitle: str
    caption: str
    rows: List[List[Any]]


class WikiSqlExample(TypedDict, total=False):
    id: str
    split: str
    tableId: str
    question: str
    goldenSql: str
    selectColumnIndex: int
    selectColumn: str
    aggregator: str
    conditions: List[WikiSqlCondition]
    table: Optional[WikiSqlTable]
    metadata: Dict[str, Any]


class WikiSqlBenchmarkOptions(TypedDict, total=False):
    dataDir: str
    split: str
    limit: int
    tableIds: List[str]
    includeTableContext: bool


class LoadedWikiSqlBenchmark(TypedDict):
    benchmarkId: str
    split: str
    dataDir: str
    examples: List[WikiSqlExample]
    rows: List[Dict[str, Any]]
    sourceMetadata: Dict[str, Any]
