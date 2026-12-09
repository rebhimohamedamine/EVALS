from __future__ import annotations

import json
import math
import os
import re
from typing import Any, Dict, List, Optional

AGGREGATORS = ["none", "max", "min", "count", "sum", "avg"]
CONDITION_OPERATORS = ["=", ">", "<", "op"]


def _resolve_data_dir(data_dir: Optional[str] = None) -> str:
    configured = (
        data_dir
        or os.environ.get("WIKISQL_DATA_DIR")
        or os.environ.get("WIKISQL_ROOT")
        or os.path.join(os.getcwd(), ".qwery", "benchmarks", "wikisql")
    )
    direct = os.path.abspath(configured)
    nested_data = os.path.abspath(os.path.join(direct, "data"))

    if os.path.exists(os.path.join(direct, "dev.jsonl")):
        return direct
    if os.path.exists(os.path.join(nested_data, "dev.jsonl")):
        return nested_data

    return direct


def _read_jsonl(path: str) -> List[Dict[str, Any]]:
    if not os.path.exists(path):
        raise RuntimeError(
            f"[WikiSQL] Missing {path}. Download WikiSQL from https://github.com/salesforce/WikiSQL, "
            'extract data.tar.bz2, and pass dataDir to load_benchmark("wikisql").'
        )

    with open(path, "r", encoding="utf-8") as handle:
        raw = handle.read()

    return [json.loads(line) for line in raw.splitlines() if line.strip()]


def _quote_identifier(value: str) -> str:
    return '"' + value.replace('"', '""') + '"'


def _sql_literal(value: Any) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, float)):
        return str(value) if math.isfinite(value) else "NULL"
    return "'" + str(value).replace("'", "''") + "'"


def _normalize_aggregator(value: Any) -> str:
    index = value if isinstance(value, int) and not isinstance(value, bool) else 0
    return AGGREGATORS[index] if 0 <= index < len(AGGREGATORS) else "none"


def _normalize_condition_operator(value: Any) -> str:
    index = value if isinstance(value, int) and not isinstance(value, bool) else 3
    return CONDITION_OPERATORS[index] if 0 <= index < len(CONDITION_OPERATORS) else "op"


def _normalize_conditions(value: Any) -> List[Dict[str, Any]]:
    if not isinstance(value, list):
        return []

    conditions = []
    for raw in value:
        if not isinstance(raw, list) or len(raw) < 3:
            continue
        column_index, operator, condition_value = raw[0], raw[1], raw[2]
        if not isinstance(column_index, int) or isinstance(column_index, bool):
            continue
        if isinstance(condition_value, (str, int, float, bool)) or condition_value is None:
            normalized_value = condition_value
        else:
            normalized_value = str(condition_value)
        conditions.append({
            "columnIndex": column_index,
            "operator": _normalize_condition_operator(operator),
            "value": normalized_value,
        })
    return conditions


def _table_from_raw(raw: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    if not isinstance(raw.get("id"), str):
        return None
    header = raw.get("header")
    if not isinstance(header, list) or not all(isinstance(h, str) for h in header):
        return None

    table: Dict[str, Any] = {"id": raw["id"], "header": header}
    types = raw.get("types")
    if isinstance(types, list) and all(isinstance(t, str) for t in types):
        table["types"] = types
    if isinstance(raw.get("name"), str):
        table["name"] = raw["name"]
    if isinstance(raw.get("page_title"), str):
        table["pageTitle"] = raw["page_title"]
    if isinstance(raw.get("section_title"), str):
        table["sectionTitle"] = raw["section_title"]
    if isinstance(raw.get("caption"), str):
        table["caption"] = raw["caption"]
    if isinstance(raw.get("rows"), list):
        table["rows"] = raw["rows"]
    return table


def _load_tables(data_dir: str, split: str) -> Dict[str, Dict[str, Any]]:
    raw_tables = _read_jsonl(os.path.join(data_dir, f"{split}.tables.jsonl"))
    tables: Dict[str, Dict[str, Any]] = {}
    for raw in raw_tables:
        table = _table_from_raw(raw)
        if table:
            tables[table["id"]] = table
    return tables


def _build_wikisql_query(
    *, table_id: str, table: Optional[Dict[str, Any]], select_column_index: int, aggregator: str, conditions: List[Dict[str, Any]]
) -> str:
    columns = table.get("header") if table else []
    select_column = columns[select_column_index] if 0 <= select_column_index < len(columns) else f"col{select_column_index}"
    select_expression = (
        _quote_identifier(select_column)
        if aggregator == "none"
        else f"{aggregator.upper()}({_quote_identifier(select_column)})"
    )

    where_parts = []
    for condition in conditions:
        column_index = condition["columnIndex"]
        column = columns[column_index] if 0 <= column_index < len(columns) else f"col{column_index}"
        where_parts.append(f"{_quote_identifier(column)} {condition['operator']} {_sql_literal(condition['value'])}")
    where = " AND ".join(where_parts)

    query = f"SELECT {select_expression} FROM {_quote_identifier(table_id)}"
    if where:
        query += f" WHERE {where}"
    return query


def _table_context(table: Optional[Dict[str, Any]]) -> Optional[str]:
    if not table:
        return None
    header = ", ".join(table["header"])
    title = table.get("name") or table.get("pageTitle") or table.get("sectionTitle") or table.get("caption")
    parts = ([f"Table: {title}"] if title else []) + [f"Columns: {header}"]
    return "\n".join(parts)


def _example_from_raw(*, raw: Dict[str, Any], index: int, split: str, table: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not isinstance(raw.get("question"), str):
        return None
    if not isinstance(raw.get("table_id"), str):
        return None
    sql = raw.get("sql") or {}
    if not isinstance(sql.get("sel"), int) or isinstance(sql.get("sel"), bool):
        return None

    aggregator = _normalize_aggregator(sql.get("agg"))
    conditions = _normalize_conditions(sql.get("conds"))
    golden_sql = _build_wikisql_query(
        table_id=raw["table_id"], table=table, select_column_index=sql["sel"], aggregator=aggregator, conditions=conditions,
    )

    header = table.get("header") if table else []
    select_column = header[sql["sel"]] if table and 0 <= sql["sel"] < len(header) else f"col{sql['sel']}"

    metadata: Dict[str, Any] = {
        "benchmarkId": "wikisql",
        "benchmarkName": "wikisql",
        "benchmarkTitle": "WikiSQL",
        "benchmarkDataset": "salesforce/WikiSQL",
        "benchmarkSplit": split,
        "benchmarkTask": raw["table_id"],
        "datasourceKind": "benchmark",
        "datasourceBenchmark": "wikisql",
        "wikiSqlTableId": raw["table_id"],
        "wikiSqlSelectColumnIndex": sql["sel"],
        "wikiSqlAggregator": aggregator,
        "wikiSqlConditions": conditions,
        "wikiSqlRawSql": sql,
    }
    if table:
        metadata["wikiSqlTableHeader"] = table.get("header")
        metadata["wikiSqlTableTypes"] = table.get("types")
        metadata["wikiSqlTableName"] = table.get("name")
        metadata["wikiSqlPageTitle"] = table.get("pageTitle")

    example: Dict[str, Any] = {
        "id": f"wikisql:{split}:{raw['table_id']}:{index}",
        "split": split,
        "tableId": raw["table_id"],
        "question": raw["question"],
        "goldenSql": golden_sql,
        "selectColumnIndex": sql["sel"],
        "selectColumn": select_column,
        "aggregator": aggregator,
        "conditions": conditions,
        "metadata": metadata,
    }
    if table:
        example["table"] = table
    return example


def wiki_sql_example_to_dataset_row(example: Dict[str, Any], options: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    options = options or {}
    row: Dict[str, Any] = {
        "id": example["id"],
        "input": example["question"],
        "output": None,
        "groundTruth": example["goldenSql"],
    }
    include_table_context = options.get("includeTableContext")
    if include_table_context is None or include_table_context:
        row["context"] = _table_context(example.get("table"))
    row["metadata"] = {
        **example["metadata"],
        "caseId": example["id"],
        "wikiSqlQuestion": example["question"],
        "wikiSqlGoldenSql": example["goldenSql"],
    }
    return row


def load_wiki_sql_examples(options: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    options = options or {}
    split = options.get("split") or "dev"
    data_dir = _resolve_data_dir(options.get("dataDir"))
    table_filter = set(options["tableIds"]) if options.get("tableIds") else None
    tables = _load_tables(data_dir, split)
    raw_examples = _read_jsonl(os.path.join(data_dir, f"{split}.jsonl"))

    examples: List[Dict[str, Any]] = []
    for index, raw in enumerate(raw_examples):
        if not isinstance(raw.get("table_id"), str):
            continue
        if table_filter and raw["table_id"] not in table_filter:
            continue
        example = _example_from_raw(raw=raw, index=index, split=split, table=tables.get(raw["table_id"]))
        if not example:
            continue
        examples.append(example)
        if options.get("limit") is not None and len(examples) >= options["limit"]:
            break

    if not examples:
        raise RuntimeError(f'[WikiSQL] No examples matched split "{split}".')

    return examples


def load_wiki_sql_dataset_rows(options: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    options = options or {}
    examples = load_wiki_sql_examples(options)
    return [
        wiki_sql_example_to_dataset_row(example, {"includeTableContext": options.get("includeTableContext")})
        for example in examples
    ]


def load_wiki_sql_benchmark_from_disk(options: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    options = options or {}
    split = options.get("split") or "dev"
    data_dir = _resolve_data_dir(options.get("dataDir"))
    examples = load_wiki_sql_examples({**options, "dataDir": data_dir, "split": split})
    rows = [
        wiki_sql_example_to_dataset_row(example, {"includeTableContext": options.get("includeTableContext")})
        for example in examples
    ]

    return {
        "benchmarkId": "wikisql",
        "split": split,
        "dataDir": data_dir,
        "examples": examples,
        "rows": rows,
        "sourceMetadata": {
            "benchmarkId": "wikisql",
            "benchmarkName": "wikisql",
            "benchmarkTitle": "WikiSQL",
            "benchmarkDataset": "salesforce/WikiSQL",
            "benchmarkSplit": split,
            "rowCount": len(rows),
            "dataDir": data_dir,
        },
    }
